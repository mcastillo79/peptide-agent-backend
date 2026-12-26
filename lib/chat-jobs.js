const crypto = require('crypto');

const JOB_TTL_MS = 30 * 60 * 1000;
const JOB_TIMEOUT_MS = 9 * 60 * 1000;
const PARTIAL_INTERVAL_MS = 1500;
const SNAPSHOT_TEXT_MAX = 200000;

function safeEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  if (!email || email.length > 200) return '';
  if (!/^[^@\s/]+@[^@\s/]+\.[^@\s/]+$/.test(email)) return '';
  return email;
}

function safeMessageId(value) {
  const id = String(value || '').trim();
  if (!/^[A-Za-z0-9_-]{6,80}$/.test(id)) return '';
  return id;
}

function newJobId() {
  return crypto.randomBytes(16).toString('hex');
}

function newMessageId() {
  return 'm' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
}

// One assistant snapshot document. Never the user account document, and never
// a user message. Firestore rules allow create only, so each write is a new doc.
function snapshotBody(record) {
  const message = record && Array.isArray(record.messages) ? record.messages[0] : null;
  if (!message || message.role !== 'assistant') return null;
  const content = String(message.content || '').slice(0, SNAPSHOT_TEXT_MAX);
  if (!content) return null;
  const reason = record.reason === 'message' ? 'message' : 'job';
  return {
    fields: {
      email: { stringValue: String(record.email || '') },
      reason: { stringValue: reason },
      jobId: { stringValue: String(record.jobId || '') },
      status: { stringValue: String(record.status || '') },
      messageCount: { integerValue: '1' },
      messages: {
        arrayValue: {
          values: [{
            mapValue: {
              fields: {
                id: { stringValue: String(message.id || '') },
                role: { stringValue: 'assistant' },
                content: { stringValue: content },
                seq: { integerValue: String(Math.floor(Number(message.seq) || Date.now())) }
              }
            }
          }]
        }
      }
    }
  };
}

function createJobRegistry(options) {
  const opts = options || {};
  const persist = typeof opts.persist === 'function' ? opts.persist : function() { return Promise.resolve(); };
  const ttlMs = Number.isFinite(opts.ttlMs) ? opts.ttlMs : JOB_TTL_MS;
  const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : JOB_TIMEOUT_MS;
  const partialIntervalMs = Number.isFinite(opts.partialIntervalMs) ? opts.partialIntervalMs : PARTIAL_INTERVAL_MS;
  const jobs = new Map();
  const requestJobs = new Map();
  const cancelledRequests = new Map();

  function sweep() {
    const now = Date.now();
    jobs.forEach(function(job, id) {
      if (job.status === 'running') return;
      if (now - job.updatedAt > ttlMs) jobs.delete(id);
    });
    cancelledRequests.forEach(function(at, id) {
      if (now - at > ttlMs) cancelledRequests.delete(id);
    });
    requestJobs.forEach(function(jobId, requestId) {
      if (!jobs.has(jobId)) requestJobs.delete(requestId);
    });
  }

  function rememberCancelledRequest(requestId) {
    const id = safeMessageId(requestId);
    if (!id) return '';
    cancelledRequests.set(id, Date.now());
    return id;
  }

  function isRequestCancelled(requestId) {
    sweep();
    const id = safeMessageId(requestId);
    return !!(id && cancelledRequests.has(id));
  }

  function clearTimer(job, name) {
    if (job[name]) {
      clearTimeout(job[name]);
      job[name] = null;
    }
  }

  function notify(job, event) {
    job.listeners.forEach(function(fn) {
      try {
        fn(event);
      } catch (err) {}
    });
  }

  function writePersist(job, final) {
    if (!job.email || !job.text) return Promise.resolve();
    const reason = final && job.status === 'complete' ? 'message' : 'job';
    const record = {
      email: job.email,
      reason: reason,
      jobId: job.id,
      status: job.status,
      messageCount: 1,
      messages: [{
        id: job.messageId,
        role: 'assistant',
        content: job.text,
        seq: job.seq
      }]
    };
    job.lastPersistAt = Date.now();
    job.persisting = Promise.resolve().then(function() {
      return persist(record);
    }).catch(function(err) {
      const message = err && err.message ? err.message : err;
      console.error('Job snapshot skipped:', String(message).replace(/key=[^&\s]+/gi, 'key=redacted'));
    });
    return job.persisting;
  }

  function queuePersist(job, final) {
    if (!job.email || !job.text) return;
    if (final) {
      clearTimer(job, 'persistTimer');
      writePersist(job, true);
      return;
    }
    const now = Date.now();
    if (partialIntervalMs <= 0 || now - job.lastPersistAt >= partialIntervalMs) {
      writePersist(job, false);
      return;
    }
    if (job.persistTimer) return;
    job.persistTimer = setTimeout(function() {
      job.persistTimer = null;
      if (job.status === 'running' && job.text) writePersist(job, false);
    }, Math.max(0, partialIntervalMs - (now - job.lastPersistAt)));
    if (job.persistTimer.unref) job.persistTimer.unref();
  }

  function view(job) {
    return {
      id: job.id,
      messageId: job.messageId,
      status: job.status,
      text: job.text,
      error: job.error,
      knownFacts: job.knownFacts || null,
      updatedAt: job.updatedAt
    };
  }

  function createJob(meta) {
    sweep();
    const src = meta || {};
    const requestId = safeMessageId(src.requestId);
    const job = {
      id: newJobId(),
      messageId: safeMessageId(src.messageId) || newMessageId(),
      requestId: requestId,
      email: safeEmail(src.email),
      status: 'running',
      text: '',
      error: null,
      knownFacts: src.knownFacts || null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      listeners: new Set(),
      lastPersistAt: 0,
      persistTimer: null,
      timeoutTimer: null,
      persisting: Promise.resolve(),
      seq: Date.now(),
      cancel: null
    };
    jobs.set(job.id, job);
    if (requestId) requestJobs.set(requestId, job.id);
    if (timeoutMs > 0) {
      job.timeoutTimer = setTimeout(function() {
        fail(job, 'The agent could not finish that answer. Please try again.');
        if (typeof job.cancel === 'function') {
          try { job.cancel(); } catch (err) {}
        }
      }, timeoutMs);
      if (job.timeoutTimer.unref) job.timeoutTimer.unref();
    }
    return job;
  }

  function setText(job, text) {
    if (!job || job.status !== 'running') return;
    if (typeof text !== 'string' || text === job.text) return;
    job.text = text;
    job.updatedAt = Date.now();
    notify(job, { type: 'text', text: text });
    queuePersist(job, false);
  }

  function complete(job, text) {
    if (!job || job.status !== 'running') return;
    clearTimer(job, 'timeoutTimer');
    job.status = 'complete';
    job.error = null;
    if (typeof text === 'string') job.text = text;
    job.updatedAt = Date.now();
    notify(job, { type: 'text', text: job.text });
    notify(job, { type: 'done', text: job.text });
    queuePersist(job, true);
  }

  function fail(job, message) {
    if (!job || job.status !== 'running') return;
    clearTimer(job, 'timeoutTimer');
    clearTimer(job, 'persistTimer');
    job.status = 'error';
    job.error = message || 'The agent could not finish that answer. Please try again.';
    job.updatedAt = Date.now();
    notify(job, { type: 'error', message: job.error });
    if (job.text) writePersist(job, false);
  }

  function cancel(job) {
    if (!job || job.status !== 'running') return job || null;
    clearTimer(job, 'timeoutTimer');
    clearTimer(job, 'persistTimer');
    job.status = 'cancelled';
    job.error = null;
    job.updatedAt = Date.now();
    if (job.requestId) rememberCancelledRequest(job.requestId);
    if (typeof job.cancel === 'function') {
      try { job.cancel(); } catch (err) {}
    }
    notify(job, { type: 'cancelled', text: job.text });
    if (job.text) writePersist(job, false);
    return job;
  }

  function cancelById(id) {
    return cancel(get(id));
  }

  function cancelRequest(meta) {
    const src = meta || {};
    const requestId = rememberCancelledRequest(src.requestId || src.chatRequestId);
    const jobId = String(src.jobId || src.id || '').trim();
    let job = jobId ? get(jobId) : null;
    if (!job && requestId && requestJobs.has(requestId)) job = get(requestJobs.get(requestId));
    if (job) cancel(job);
    return job;
  }

  function followSession(job, session) {
    if (!job || !session) return function() {};
    if (typeof session.cancel === 'function') job.cancel = session.cancel;
    if (job.requestId && isRequestCancelled(job.requestId)) cancel(job);
    return session.subscribe(function(event) {
      if (event.type === 'text') setText(job, event.text);
      else if (event.type === 'done') complete(job, event.text);
      else if (event.type === 'error') fail(job, event.message);
      else if (event.type === 'cancelled') cancel(job);
    });
  }

  function get(id) {
    sweep();
    return jobs.get(String(id || '')) || null;
  }

  function whenPersisted(job) {
    return job && job.persisting ? job.persisting : Promise.resolve();
  }

  function flush(job) {
    if (!job) return Promise.resolve();
    clearTimer(job, 'persistTimer');
    if (job.status === 'running' && job.text) return writePersist(job, false);
    return whenPersisted(job);
  }

  function safeWrite(res, state, obj) {
    if (state.closed || !res || res.writableEnded || res.destroyed) return false;
    try {
      res.write('data: ' + JSON.stringify(obj) + '\n\n');
      return true;
    } catch (err) {
      state.closed = true;
      return false;
    }
  }

  function safeEnd(res, state) {
    if (state.closed || !res || res.writableEnded) return;
    state.closed = true;
    try { res.end(); } catch (err) {}
  }

  // Replay and live deltas for one response. Closing the socket unsubscribes
  // that response only; the job keeps generating.
  function attach(job, req, res, options) {
    const replay = !options || options.replay !== false;
    const state = { closed: false, sent: '' };
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('X-Chat-Job-Id', job.id);
    res.setHeader('X-Chat-Message-Id', job.messageId);
    res.setHeader('Access-Control-Expose-Headers', 'X-Chat-Job-Id, X-Chat-Message-Id');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    function sendFull(text) {
      if (!text || text === state.sent) return;
      if (!state.sent && text) {
        safeWrite(res, state, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: text } });
        state.sent = text;
        return;
      }
      if (text.indexOf(state.sent) === 0) {
        const delta = text.slice(state.sent.length);
        if (delta) safeWrite(res, state, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: delta } });
        state.sent = text;
        return;
      }
      safeWrite(res, state, { type: 'replace', text: text });
      state.sent = text;
    }

    safeWrite(res, state, { type: 'job', id: job.id, messageId: job.messageId, status: job.status });
    if (job.knownFacts) safeWrite(res, state, { type: 'known_facts', facts: job.knownFacts });
    if (replay && job.text) sendFull(job.text);

    if (job.status === 'complete') {
      sendFull(job.text);
      safeWrite(res, state, { type: 'message_stop' });
      safeEnd(res, state);
      return function() {};
    }
    if (job.status === 'error') {
      safeWrite(res, state, { type: 'error', error: { type: 'job_error', message: job.error } });
      safeEnd(res, state);
      return function() {};
    }
    if (job.status === 'cancelled') {
      sendFull(job.text);
      safeWrite(res, state, { type: 'cancelled', text: job.text || '' });
      safeEnd(res, state);
      return function() {};
    }

    let unsubscribe = function() {};
    function detach() {
      if (state.closed) {
        unsubscribe();
        return;
      }
      state.closed = true;
      unsubscribe();
    }
    unsubscribe = (function() {
      const stop = job.listeners.add.bind(job.listeners);
      const fn = function(event) {
        if (state.closed) return;
        if (event.type === 'text') {
          sendFull(event.text);
          return;
        }
        if (event.type === 'done') {
          sendFull(event.text || job.text);
          safeWrite(res, state, { type: 'message_stop' });
          safeEnd(res, state);
          detach();
          return;
        }
        if (event.type === 'error') {
          safeWrite(res, state, { type: 'error', error: { type: 'job_error', message: event.message || job.error } });
          safeEnd(res, state);
          detach();
          return;
        }
        if (event.type === 'cancelled') {
          sendFull(event.text || job.text);
          safeWrite(res, state, { type: 'cancelled', text: event.text || job.text || '' });
          safeEnd(res, state);
          detach();
        }
      };
      stop(fn);
      return function() { job.listeners.delete(fn); };
    })();

    if (res && typeof res.on === 'function') {
      res.on('error', detach);
      res.on('close', detach);
    }
    return detach;
  }

  function statusHandler(req, res) {
    const job = get(req.params.id);
    if (!job) {
      res.status(404).json({ error: { message: 'That answer is no longer available. Please ask again.' } });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(view(job));
  }

  function streamHandler(req, res) {
    const job = get(req.params.id);
    if (!job) {
      res.status(404).json({ error: { message: 'That answer is no longer available. Please ask again.' } });
      return;
    }
    attach(job, req, res, { replay: true });
  }

  function cancelHandler(req, res) {
    const job = get(req.params.id);
    if (!job) {
      res.status(404).json({ error: { message: 'That answer is no longer available. Please ask again.' } });
      return;
    }
    cancel(job);
    res.setHeader('Cache-Control', 'no-store');
    res.json(view(job));
  }

  function cancelRequestHandler(req, res) {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const job = cancelRequest(body);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, job: job ? view(job) : null });
  }

  function register(app) {
    app.get('/api/chat-jobs/:id/stream', streamHandler);
    app.get('/api/chat-jobs/:id', statusHandler);
    app.post('/api/chat-jobs/:id/cancel', cancelHandler);
    app.post('/api/chat-cancel', cancelRequestHandler);
  }

  return {
    createJob: createJob,
    get: get,
    view: view,
    setText: setText,
    complete: complete,
    fail: fail,
    cancel: cancel,
    cancelById: cancelById,
    cancelRequest: cancelRequest,
    isRequestCancelled: isRequestCancelled,
    followSession: followSession,
    attach: attach,
    flush: flush,
    whenPersisted: whenPersisted,
    register: register,
    statusHandler: statusHandler,
    streamHandler: streamHandler,
    cancelHandler: cancelHandler
  };
}

module.exports = {
  createJobRegistry: createJobRegistry,
  snapshotBody: snapshotBody,
  safeEmail: safeEmail,
  safeMessageId: safeMessageId,
  SNAPSHOT_TEXT_MAX: SNAPSHOT_TEXT_MAX
};
