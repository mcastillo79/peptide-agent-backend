#!/usr/bin/env node
// Stop must cancel an in-flight chat job, and Edit must replace the last user
// turn in both the visible chat and saved history.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');
const { Readable } = require('stream');
const express = require('express');
const { loadCatalogs } = require('../lib/catalogs');
const { createFilteredSession } = require('../lib/chat-stream');
const { streamAnswer } = require('../lib/chat-rounds');
const { createJobRegistry } = require('../lib/chat-jobs');
const { applyRetracts } = require('../lib/transcript');

const ROOT = path.join(__dirname, '..');
const HTML_PATH = path.join(ROOT, 'public', 'index.html');
const html = fs.readFileSync(HTML_PATH, 'utf8');
const catalogs = loadCatalogs();
const policy = { showProtocol: false, objection: null, stackNames: [], substantiveTurn: true, allowAddOffer: false };

function fail(message) {
  console.error('FAIL ' + message);
  process.exit(1);
}

function check(condition, message) {
  if (!condition) fail(message);
}

function ssePieces(text) {
  return String(text).split(/(\s+)/).filter(Boolean).map(function(piece) {
    return 'data: ' + JSON.stringify({
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text: piece }
    }) + '\n\n';
  });
}

function listen(server) {
  return new Promise(function(resolve) {
    server.listen(0, '127.0.0.1', function() { resolve(server.address().port); });
  });
}

function request(port, options, body) {
  return new Promise(function(resolve, reject) {
    const req = http.request(Object.assign({ hostname: '127.0.0.1', port: port }, options), function(res) {
      const chunks = [];
      res.on('data', function(chunk) { chunks.push(chunk); });
      res.on('end', function() {
        resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function contentType(filePath) {
  const ext = path.extname(filePath);
  if (ext === '.html') return 'text/html; charset=utf-8';
  if (ext === '.js') return 'text/javascript';
  if (ext === '.png') return 'image/png';
  if (ext === '.webmanifest') return 'application/manifest+json';
  return 'application/octet-stream';
}

function chromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/local/bin/google-chrome'
  ].filter(Boolean);
  return candidates.find(function(candidate) { return fs.existsSync(candidate); }) || '';
}

function connectCdp(wsUrl) {
  return new Promise(function(resolve, reject) {
    const ws = new WebSocket(wsUrl);
    let nextId = 0;
    const pending = new Map();
    const api = {
      send: function(method, params) {
        const id = ++nextId;
        return new Promise(function(res, rej) {
          pending.set(id, { res: res, rej: rej });
          ws.send(JSON.stringify({ id: id, method: method, params: params || {} }));
        });
      },
      on: function(fn) { api.listeners.push(fn); },
      listeners: [],
      close: function() { try { ws.close(); } catch (e) {} }
    };
    ws.addEventListener('open', function() { resolve(api); });
    ws.addEventListener('error', function() { reject(new Error('CDP websocket failed')); });
    ws.addEventListener('message', function(ev) {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const waiter = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) waiter.rej(new Error(msg.error.message || JSON.stringify(msg.error)));
        else waiter.res(msg.result || {});
        return;
      }
      api.listeners.forEach(function(fn) {
        try { fn(msg); } catch (e) {}
      });
    });
  });
}

function waitFor(cdp, method, timeoutMs) {
  return new Promise(function(resolve, reject) {
    const timer = setTimeout(function() { reject(new Error('timed out waiting for ' + method)); }, timeoutMs || 15000);
    cdp.on(function(msg) {
      if (msg.method !== method) return;
      clearTimeout(timer);
      resolve(msg.params || {});
    });
  });
}

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('GET ' + url + ' -> ' + res.status);
  return res.json();
}

async function waitForJson(url) {
  let last = '';
  for (let i = 0; i < 50; i++) {
    try {
      return await getJson(url);
    } catch (err) {
      last = err.message;
      await new Promise(function(resolve) { setTimeout(resolve, 200); });
    }
  }
  throw new Error('debugger never came up: ' + last);
}

async function evaluate(cdp, expression) {
  const result = await cdp.send('Runtime.evaluate', {
    expression: expression,
    awaitPromise: true,
    returnByValue: true
  });
  if (result.exceptionDetails) {
    const details = result.exceptionDetails;
    const text = (details.exception && details.exception.description) || details.text || JSON.stringify(details);
    fail('page error: ' + text);
  }
  return result.result && result.result.value;
}

async function waitForEval(cdp, expression, timeoutMs) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < (timeoutMs || 8000)) {
    last = await evaluate(cdp, expression);
    if (last) return last;
    await new Promise(function(resolve) { setTimeout(resolve, 80); });
  }
  fail('timed out waiting for ' + expression + ' last=' + JSON.stringify(last));
}

function startUiServer() {
  const publicDir = path.join(ROOT, 'public');
  const jobs = new Map();
  const cancelledRequests = new Set();
  const server = http.createServer(function(req, res) {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    if (req.method === 'POST' && urlPath === '/chat') {
      const chunks = [];
      req.on('data', function(chunk) { chunks.push(chunk); });
      req.on('end', function() {
        let body = {};
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (err) { body = {}; }
        const requestId = String(body.chatRequestId || '');
        if (requestId && cancelledRequests.has(requestId)) {
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'Stopped.' }, cancelled: true }));
          return;
        }
        const jobId = 'job' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        const messageId = String(body.assistantMessageId || ('m' + Date.now().toString(36)));
        const job = { id: jobId, requestId: requestId, status: 'running', text: '', timer: null };
        jobs.set(jobId, job);
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          'X-Chat-Job-Id': jobId,
          'X-Chat-Message-Id': messageId,
          'Access-Control-Expose-Headers': 'X-Chat-Job-Id, X-Chat-Message-Id'
        });
        res.write('data: ' + JSON.stringify({ type: 'job', id: jobId, messageId: messageId, status: 'running' }) + '\n\n');
        const reply = 'This is a long Scout reply about BPC-157 for recovery. It keeps streaming so Stop can interrupt it before the answer finishes.';
        const pieces = reply.split(/(\s+)/).filter(Boolean);
        let index = 0;
        job.timer = setInterval(function() {
          if (job.status !== 'running') return;
          if (index >= pieces.length) {
            clearInterval(job.timer);
            job.status = 'complete';
            res.write('data: ' + JSON.stringify({ type: 'message_stop' }) + '\n\n');
            res.end();
            return;
          }
          const piece = pieces[index++];
          job.text += piece;
          res.write('data: ' + JSON.stringify({
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'text_delta', text: piece }
          }) + '\n\n');
        }, 90);
        req.on('close', function() {});
      });
      return;
    }
    if (req.method === 'POST' && (urlPath === '/api/chat-cancel' || /\/api\/chat-jobs\/[^/]+\/cancel$/.test(urlPath))) {
      const chunks = [];
      req.on('data', function(chunk) { chunks.push(chunk); });
      req.on('end', function() {
        let body = {};
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (err) { body = {}; }
        const fromPath = (urlPath.match(/\/api\/chat-jobs\/([^/]+)\/cancel$/) || [])[1];
        const jobId = fromPath || body.jobId || '';
        const requestId = String(body.requestId || body.chatRequestId || '');
        if (requestId) cancelledRequests.add(requestId);
        let job = jobId ? jobs.get(jobId) : null;
        if (!job && requestId) {
          jobs.forEach(function(item) {
            if (item.requestId === requestId) job = item;
          });
        }
        if (job && job.status === 'running') {
          job.status = 'cancelled';
          if (job.timer) clearInterval(job.timer);
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, job: job ? { id: job.id, status: job.status, text: job.text } : null }));
      });
      return;
    }
    if (req.method === 'GET' && urlPath.indexOf('/api/chat-jobs/') === 0) {
      const id = urlPath.split('/')[3];
      const job = jobs.get(id);
      if (!job) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'missing' } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: job.id, status: job.status, text: job.text }));
      return;
    }
    if (urlPath === '/lab-markers.js' || urlPath === '/lab-compare.js' || urlPath === '/routine-stack.js' || urlPath === '/stack-chips.js' || urlPath === '/resume-history.js' || urlPath === '/known-facts.js' || urlPath === '/transcript.js' || urlPath === '/educational-disclaimer.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      res.end(fs.readFileSync(path.join(ROOT, 'lib', path.basename(urlPath))));
      return;
    }
    const rel = urlPath === '/' ? '/index.html' : urlPath;
    const full = path.normalize(path.join(publicDir, rel));
    if (!full.startsWith(publicDir)) {
      res.writeHead(403);
      res.end();
      return;
    }
    fs.readFile(full, function(err, data) {
      if (err) {
        res.writeHead(404);
        res.end('missing');
        return;
      }
      res.writeHead(200, { 'Content-Type': contentType(full) });
      res.end(data);
    });
  });
  return new Promise(function(resolve) {
    server.listen(0, '127.0.0.1', function() {
      resolve({ server: server, port: server.address().port, jobs: jobs });
    });
  });
}

(async function() {
  check(html.includes('function stopGenerating'), 'Stop handler missing');
  check(html.includes('function beginEditLastUser'), 'Edit handler missing');
  check(html.includes('function truncateLastUserTurn'), 'edit history truncation missing');
  check(html.includes('id="edit-chip"'), 'editing state chip missing');
  check(html.includes('aria-label="Stop"') || html.includes("aria-label', 'Stop'"), 'Stop button is not labelled');
  check(html.includes('/api/chat-cancel'), 'client does not call chat cancel');
  check(html.includes('/cancel'), 'client does not cancel the active job');
  check(html.includes('chatRequestId'), 'client does not send a cancel token');
  check(!/sbtn'\)\.disabled = true/.test(html), 'send button is still disabled while generating');

  const scripts = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g)).map(function(match) {
    return match[1];
  });
  scripts.forEach(function(code, index) {
    try {
      new vm.Script(code, { filename: 'inline-' + index + '.js' });
    } catch (err) {
      fail('inline script ' + index + ' did not parse: ' + err.message);
    }
  });

  const retracted = applyRetracts([
    { id: 'keep', role: 'user', content: 'Hello' },
    { id: 'drop-user', role: 'user', content: 'Typo' },
    { id: 'drop-bot', role: 'assistant', content: 'Wrong answer' }
  ], [{ messageIds: ['drop-user', 'drop-bot'] }]);
  assert.strictEqual(retracted.length, 1);
  assert.strictEqual(retracted[0].id, 'keep');

  const persisted = [];
  const registry = createJobRegistry({
    persist: function(record) {
      persisted.push(JSON.parse(JSON.stringify(record)));
      return Promise.resolve();
    },
    partialIntervalMs: 60000,
    timeoutMs: 60000
  });
  const app = express();
  app.use(express.json());
  const held = {};
  app.post('/stream', function(req, res) {
    const upstream = new Readable({ read: function() {} });
    const job = registry.createJob({
      email: 'person@example.com',
      messageId: 'asststop1',
      requestId: 'reqstop1'
    });
    const session = createFilteredSession(upstream, catalogs, 'Tell me about BPC-157', policy);
    registry.followSession(job, session);
    held.upstream = upstream;
    held.job = job;
    held.session = session;
    registry.attach(job, req, res, { replay: true });
  });
  registry.register(app);
  const server = http.createServer(app);
  const port = await listen(server);

  const started = await new Promise(function(resolve, reject) {
    let buf = '';
    const req = http.request({ hostname: '127.0.0.1', port: port, path: '/stream', method: 'POST' }, function(res) {
      held.jobId = res.headers['x-chat-job-id'];
      ssePieces([
        'Several physicians, including Dr. Seeds and Dr. Bachmeyer, discuss BPC-157 as a research peptide.',
        'This reply is hypothetical and for education.',
        'Ask the prescribing physician before you change anything you already take.',
        'The question was about recovery, and the answer should stay on that point without inventing a vendor or a dose.',
        'Scout is an educational tool, so this stays a general explanation of what those physicians have said about recovery peptides.'
      ].join(' ')).forEach(function(event) {
        held.upstream.push(event);
      });
      res.on('data', function(chunk) {
        buf += chunk.toString('utf8');
        if (buf.indexOf('BPC') !== -1) resolve(buf);
      });
    });
    req.on('error', reject);
    req.end();
    setTimeout(function() { reject(new Error('partial stream never arrived: ' + buf)); }, 4000);
  });
  check(started.indexOf('BPC') !== -1, 'client saw no partial text');
  assert.strictEqual(held.job.status, 'running');

  const cancelled = await request(port, {
    path: '/api/chat-jobs/' + held.job.id + '/cancel',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, '{}');
  assert.strictEqual(cancelled.status, 200);
  const cancelledBody = JSON.parse(cancelled.body);
  assert.strictEqual(cancelledBody.status, 'cancelled');
  assert.ok(cancelledBody.text.indexOf('BPC') !== -1, cancelledBody.text);
  assert.strictEqual(held.job.status, 'cancelled');
  assert.strictEqual(held.session.getStatus(), 'cancelled');

  ssePieces(' This extra sentence must not complete the job.').forEach(function(event) {
    held.upstream.push(event);
  });
  held.upstream.push('data: {"type":"message_stop"}\n\n');
  held.upstream.push(null);
  await held.session.finished;
  await registry.flush(held.job);
  assert.strictEqual(held.job.status, 'cancelled', 'cancelled job later completed');
  assert.ok(held.job.text.indexOf('must not complete') === -1, held.job.text);

  const status = await request(port, { path: '/api/chat-jobs/' + held.job.id, method: 'GET' });
  assert.strictEqual(JSON.parse(status.body).status, 'cancelled');
  const replay = await request(port, { path: '/api/chat-jobs/' + held.job.id + '/stream', method: 'GET' });
  assert.ok(replay.body.indexOf('"type":"cancelled"') !== -1, replay.body);
  assert.ok(replay.body.indexOf('"type":"error"') === -1, replay.body);

  const finals = persisted.filter(function(record) { return record.reason === 'message'; });
  assert.strictEqual(finals.length, 0, 'cancelled job was stored as a finished message');

  const early = createJobRegistry({ timeoutMs: 60000, partialIntervalMs: 60000 });
  early.cancelRequest({ requestId: 'reqearly1' });
  assert.strictEqual(early.isRequestCancelled('reqearly1'), true);
  const earlyJob = early.createJob({ requestId: 'reqearly1', messageId: 'asstearly1' });
  const earlySession = createFilteredSession(null, catalogs, 'Hello', policy);
  early.followSession(earlyJob, earlySession);
  assert.strictEqual(earlyJob.status, 'cancelled', 'late job kept running after an early cancel');

  const roundSession = createFilteredSession(null, catalogs, 'Hello', policy);
  const roundJob = registry.createJob({ requestId: 'reqround1', messageId: 'asstround1' });
  registry.followSession(roundJob, roundSession);
  const roundPromise = streamAnswer(roundSession, function() {
    const upstream = new Readable({ read: function() {} });
    setTimeout(function() {
      ssePieces('Several physicians discuss recovery peptides in educational terms, and this round keeps enough text in the stream that a Stop request can cancel it before the answer is finished.').forEach(function(event) { upstream.push(event); });
      registry.cancel(roundJob);
    }, 20);
    return upstream;
  }, [{ role: 'user', content: 'Hello' }]);
  const roundResult = await roundPromise;
  assert.strictEqual(roundResult.status, 'cancelled');
  assert.strictEqual(roundJob.status, 'cancelled');

  await new Promise(function(resolve) { server.close(resolve); });

  const ui = await startUiServer();
  const bin = chromePath();
  if (!bin) fail('google-chrome is not installed');
  const userData = fs.mkdtempSync(path.join(require('os').tmpdir(), 'stop-edit-'));
  const debugPort = 9444 + Math.floor(Math.random() * 400);
  const chrome = spawn(bin, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--hide-scrollbars',
    '--remote-debugging-port=' + debugPort,
    '--user-data-dir=' + userData,
    '--allow-insecure-localhost',
    'about:blank'
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  let cdp;
  try {
    const version = await waitForJson('http://127.0.0.1:' + debugPort + '/json/version');
    const browser = await connectCdp(version.webSocketDebuggerUrl);
    const created = await browser.send('Target.createTarget', { url: 'about:blank' });
    const targets = await getJson('http://127.0.0.1:' + debugPort + '/json/list');
    const page = targets.find(function(target) { return target.id === created.targetId; }) || targets.find(function(target) { return target.type === 'page'; });
    if (!page || !page.webSocketDebuggerUrl) fail('no page target');
    cdp = await connectCdp(page.webSocketDebuggerUrl);
    cdp.on(function(msg) {
      if (msg.method !== 'Fetch.requestPaused') return;
      const body = Buffer.from('/* firebase stub for stop/edit smoke */').toString('base64');
      cdp.send('Fetch.fulfillRequest', {
        requestId: msg.params.requestId,
        responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'text/javascript' }],
        body: body
      }).catch(function() {});
    });
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*firebasejs*', requestStage: 'Request' }, { urlPattern: '*gstatic.com*', requestStage: 'Request' }] });
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: "try{localStorage.setItem('peptideUserProfile', JSON.stringify({name:'Alex',age:'34',state:'Florida',goal:'Longevity',conditions:'None noted',experience:'No prior peptide experience'})); localStorage.setItem('peptideTheme','light'); localStorage.removeItem('peptideUserEmail'); localStorage.removeItem('peptideChatHistory'); localStorage.removeItem('peptideChatRetracts'); localStorage.removeItem('peptideInflightJob');}catch(e){}"
    });
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: true
    });
    const loaded = waitFor(cdp, 'Page.loadEventFired', 20000);
    await cdp.send('Page.navigate', { url: 'http://127.0.0.1:' + ui.port + '/' });
    await loaded;
    await evaluate(cdp, "new Promise(function(resolve){ if (document.getElementById('cinput') && typeof stopGenerating === 'function') resolve(true); else document.addEventListener('DOMContentLoaded', function(){ resolve(true); }); })");
    await waitForEval(cdp, "historyReady === true");

    await evaluate(cdp, `(function() {
      var input = document.getElementById('cinput');
      input.value = 'Tell me about BPC-157 typoo';
      sendMsgFromInput();
      return true;
    })()`);
    const stopping = await waitForEval(cdp, `(function() {
      var btn = document.getElementById('sbtn');
      var bots = document.querySelectorAll('#msgs .msg.bot');
      var last = bots[bots.length - 1];
      var text = last ? (last.innerText || '') : '';
      return btn && btn.textContent === 'Stop' && btn.disabled === false && text.indexOf('BPC-157') !== -1 ? { label: btn.getAttribute('aria-label'), text: text, width: btn.getBoundingClientRect().width, height: btn.getBoundingClientRect().height } : null;
    })()`);
    check(stopping.label === 'Stop', 'mobile composer did not become Stop');
    check(stopping.height >= 44, 'Stop button is shorter than 44px');
    check(stopping.width >= 44, 'Stop button is narrower than 44px');

    await evaluate(cdp, "document.getElementById('sbtn').click()");
    const stopped = await waitForEval(cdp, `(function() {
      var btn = document.getElementById('sbtn');
      var err = document.getElementById('stream-error');
      var bots = Array.prototype.slice.call(document.querySelectorAll('#msgs .msg.bot, #msgs .msg.stopped-note'));
      var last = bots[bots.length - 1];
      var text = last ? (last.innerText || '') : '';
      if (!btn || btn.textContent === 'Stop' || busy) return null;
      return { send: btn.textContent, error: !!err, text: text, inflight: localStorage.getItem('peptideInflightJob') };
    })()`);
    check(stopped.send === '↑', 'composer did not return to Send');
    check(!stopped.error, 'Stop showed an error toast');
    check(!stopped.inflight, 'stopped job stayed marked in flight');
    check(stopped.text.indexOf('BPC-157') !== -1 || stopped.text.indexOf('Stopped') !== -1, 'partial reply was discarded: ' + stopped.text);

    const editReady = await waitForEval(cdp, `(function() {
      var btn = document.querySelector('#msgs .msg.usr .msg-edit');
      if (!btn) return null;
      var box = btn.getBoundingClientRect();
      return { width: box.width, height: box.height, label: btn.getAttribute('aria-label') };
    })()`);
    check(editReady.label === 'Edit', 'Edit action missing on the last user message');
    check(editReady.width >= 32 && editReady.height >= 32, 'Edit action is too small for touch');

    await evaluate(cdp, "document.querySelector('#msgs .msg.usr .msg-edit').click()");
    const editing = await waitForEval(cdp, `(function() {
      var chip = document.getElementById('edit-chip');
      var input = document.getElementById('cinput');
      if (!chip || chip.hidden) return null;
      return { value: input.value, chip: document.getElementById('edit-chip-text').textContent };
    })()`);
    check(editing.value.indexOf('typoo') !== -1, 'Edit did not load the last user message');
    check(/Editing/.test(editing.chip), 'Editing state was not shown');
    const cancelBox = await evaluate(cdp, `(function() {
      var btn = document.getElementById('edit-chip-cancel');
      var schedule = document.getElementById('schedule-btn');
      if (!btn) return null;
      var box = btn.getBoundingClientRect();
      var sched = schedule ? schedule.getBoundingClientRect() : { left: 9999 };
      return { width: box.width, height: box.height, visible: box.width > 0 && box.right <= sched.left + 1 };
    })()`);
    check(cancelBox && cancelBox.visible && cancelBox.height >= 32, 'Cancel edit is hidden behind Schedule');

    await evaluate(cdp, `(function() {
      var input = document.getElementById('cinput');
      input.value = 'Tell me about BPC-157';
      sendMsgFromInput();
      return true;
    })()`);
    const resent = await waitForEval(cdp, `(function() {
      var users = Array.prototype.slice.call(document.querySelectorAll('#msgs .msg.usr')).map(function(el) { return el.innerText || ''; });
      var joined = users.join('\\n');
      if (joined.indexOf('Tell me about BPC-157') === -1) return null;
      if (joined.indexOf('typoo') !== -1) return null;
      var stored = [];
      try { stored = JSON.parse(localStorage.getItem('peptideChatHistory') || '[]'); } catch (e) { stored = []; }
      var storedText = stored.map(function(item) { return item && item.content; }).join('\\n');
      if (storedText.indexOf('typoo') !== -1) return null;
      return { users: users, stored: storedText };
    })()`, 10000);
    check(resent.users.some(function(text) { return text.indexOf('Tell me about BPC-157') !== -1; }), 'corrected message was not sent');
    check(resent.stored.indexOf('Tell me about BPC-157 typoo') === -1, 'mistaken prompt stayed in saved history');

    await evaluate(cdp, "document.getElementById('sbtn').click()");
    await waitForEval(cdp, "document.getElementById('sbtn').textContent !== 'Stop' && busy === false");

    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false
    });
    await evaluate(cdp, `(function() {
      var input = document.getElementById('cinput');
      input.value = 'Desktop stop check';
      sendMsgFromInput();
      return true;
    })()`);
    const desktopStop = await waitForEval(cdp, `(function() {
      var btn = document.getElementById('sbtn');
      return btn && btn.textContent === 'Stop' ? { label: btn.getAttribute('aria-label'), visible: btn.getBoundingClientRect().width > 0 } : null;
    })()`);
    check(desktopStop.label === 'Stop' && desktopStop.visible, 'desktop Stop button missing');
    await evaluate(cdp, "stopGenerating()");
    await waitForEval(cdp, "busy === false");
  } finally {
    try { if (cdp) cdp.close(); } catch (e) {}
    try { chrome.kill('SIGKILL'); } catch (e) {}
    await new Promise(function(resolve) { ui.server.close(resolve); });
  }

  console.log('stop/edit smoke ok');
})().catch(function(err) {
  console.error(err);
  process.exit(1);
});
