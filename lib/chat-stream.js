const { StringDecoder } = require('string_decoder');
const { stripUnauthorizedPharmacySourcing, hasPharmacyLink } = require('./catalogs');
const { applyReplyPolicy, replyHoldIndex, tailHoldback } = require('./reply-policy');
const { guardSourcingText, sourcingHoldIndex } = require('./source-guard');
const { ensureEducationalReminder, unreleasedReminder } = require('./educational-disclaimer');

const HOLDBACK = 96;

function offerStart(text) {
  const match = /bit\.ly\/RX|bit\.ly\/sterile|RXpeptides|sterile503a|pharmaceutical-grade|pharmaceutical grade|compounding pharmacy|503A|Option 2/i.exec(String(text || ''));
  const linkAt = match ? match.index : -1;
  const vendorAt = sourcingHoldIndex(text);
  if (linkAt === -1) return vendorAt;
  if (vendorAt === -1) return linkAt;
  return Math.min(linkAt, vendorAt);
}

function releaseBoundary(assembled, done, policy) {
  const start = offerStart(assembled);
  if (!policy) {
    if (start !== -1) return start;
    if (done) return assembled.length;
    return Math.max(0, assembled.length - HOLDBACK);
  }
  const tail = tailHoldback(policy);
  let boundary = done ? assembled.length : Math.max(0, assembled.length - Math.max(HOLDBACK, tail));
  if (start !== -1) boundary = Math.min(boundary, start);
  if (!done) {
    const hold = replyHoldIndex(assembled, policy);
    if (hold !== -1) boundary = Math.min(boundary, hold);
  }
  return boundary;
}

function textDelta(block) {
  const lines = String(block || '').split('\n');
  let dataLine = '';
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].indexOf('data:') === 0) {
      dataLine = lines[i];
      break;
    }
  }
  if (!dataLine) return null;
  const raw = dataLine.replace(/^data:\s?/, '').trim();
  if (!raw || raw === '[DONE]') return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.type !== 'content_block_delta' || !parsed.delta) return null;
    if (parsed.delta.type !== 'text_delta' || typeof parsed.delta.text !== 'string') return null;
    return { text: parsed.delta.text, index: parsed.index || 0 };
  } catch (err) {
    return null;
  }
}

function isTerminalEvent(block) {
  return /"type"\s*:\s*"(content_block_stop|message_delta|message_stop)"/.test(String(block || ''));
}

// Reads the model stream to completion and applies the same guards whether or
// not a browser is still attached. Listener failures must not finish the session.
function createFilteredSession(upstream, catalogs, contextText, policy) {
  const decoder = new StringDecoder('utf8');
  let pending = '';
  let assembled = '';
  let released = '';
  let emitted = '';
  let blockIndex = 0;
  const trailing = [];
  let closed = false;
  let status = 'running';
  let failure = '';
  const listeners = new Set();
  let resolveFinished = function() {};
  const finished = new Promise(function(resolve) { resolveFinished = resolve; });

  function notify(event) {
    listeners.forEach(function(fn) {
      try {
        fn(event);
      } catch (err) {}
    });
  }

  function settle() {
    resolveFinished({ status: status, text: emitted, error: failure });
  }

  function finalize(text) {
    const sourced = stripUnauthorizedPharmacySourcing(text, catalogs, contextText);
    const guarded = guardSourcingText(sourced, catalogs, contextText);
    if (!policy) return ensureEducationalReminder(guarded, null);
    return applyReplyPolicy(guarded, policy);
  }

  function emitChunk(chunk) {
    notify({ type: 'chunk', chunk: chunk });
  }

  function emitText(text) {
    if (!text) return;
    emitted += text;
    notify({ type: 'text', text: emitted, delta: text });
    const payload = JSON.stringify({
      type: 'content_block_delta',
      index: blockIndex,
      delta: { type: 'text_delta', text: text }
    });
    emitChunk('data: ' + payload + '\n\n');
  }

  function releaseThrough(text) {
    if (!text || text.length <= released.length) return;
    if (text.indexOf(released) !== 0) return;
    emitText(text.slice(released.length));
    released = text;
  }

  function processEvent(block) {
    if (!block || !String(block).trim()) return;
    const delta = textDelta(block);
    if (delta) {
      blockIndex = delta.index;
      assembled += delta.text;
      releaseThrough(assembled.slice(0, releaseBoundary(assembled, false, policy)));
      return;
    }
    if (isTerminalEvent(block)) {
      trailing.push(block);
      return;
    }
    emitChunk(block + '\n\n');
  }

  function finish() {
    if (closed) return;
    closed = true;
    const cleaned = finalize(assembled);
    if (!released || cleaned.indexOf(released) === 0) {
      releaseThrough(cleaned);
    } else if (!policy) {
      const rest = stripUnauthorizedPharmacySourcing(assembled.slice(released.length), catalogs, contextText);
      if (rest && !hasPharmacyLink(rest)) emitText(rest);
    }
    const extra = unreleasedReminder(cleaned, emitted);
    if (extra) emitText(extra);
    trailing.forEach(function(block) {
      emitChunk(block + '\n\n');
    });
    status = 'complete';
    notify({ type: 'done', text: emitted });
    notify({ type: 'end' });
    settle();
  }

  function fail(message) {
    if (closed) return;
    closed = true;
    status = 'error';
    failure = message || 'The agent could not answer just now. Please try again.';
    notify({ type: 'error', message: failure });
    notify({ type: 'end' });
    settle();
  }

  if (upstream && typeof upstream.on === 'function') {
    upstream.on('data', function(chunk) {
      try {
        pending += decoder.write(chunk).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        let sep = pending.indexOf('\n\n');
        while (sep !== -1) {
          const block = pending.slice(0, sep);
          pending = pending.slice(sep + 2);
          processEvent(block);
          sep = pending.indexOf('\n\n');
        }
      } catch (err) {
        console.error('Stream error:', err);
        finish();
      }
    });

    upstream.on('end', function() {
      try {
        pending += decoder.end();
        if (pending.trim()) processEvent(pending);
      } catch (err) {
        console.error('Stream error:', err);
      }
      finish();
    });

    upstream.on('error', function(err) {
      console.error('Stream error:', err);
      if (!assembled && !emitted) {
        fail('The agent could not answer just now. Please try again.');
        return;
      }
      try {
        finish();
      } catch (finishErr) {
        fail('The agent could not answer just now. Please try again.');
      }
    });
  }

  return {
    subscribe: function(fn) {
      listeners.add(fn);
      return function() { listeners.delete(fn); };
    },
    cancel: function() {
      try {
        if (upstream && typeof upstream.destroy === 'function') upstream.destroy();
      } catch (err) {}
    },
    finished: finished,
    getText: function() { return emitted; },
    getStatus: function() { return status; }
  };
}

function pipeFilteredChatStream(upstream, res, catalogs, contextText, policy) {
  const session = createFilteredSession(upstream, catalogs, contextText, policy);
  let detached = false;
  function detach() { detached = true; }
  if (res && typeof res.on === 'function') {
    res.on('error', detach);
    res.on('close', detach);
  }
  session.subscribe(function(event) {
    if (detached || !res) return;
    if (event.type === 'chunk') {
      try {
        if (res.writableEnded || res.destroyed) {
          detach();
          return;
        }
        res.write(event.chunk);
      } catch (err) {
        detach();
      }
    } else if (event.type === 'end') {
      try {
        if (!res.writableEnded && !res.destroyed) res.end();
      } catch (err) {
        detach();
      }
    }
  });
  return session;
}

module.exports = {
  pipeFilteredChatStream: pipeFilteredChatStream,
  createFilteredSession: createFilteredSession,
  releaseBoundary: releaseBoundary
};
