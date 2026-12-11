#!/usr/bin/env node
// A disconnected browser must still be able to fetch the finished, guarded answer.
// Resuming that answer must not duplicate the user turn or the reply.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { Readable } = require('stream');
const express = require('express');
const { loadCatalogs } = require('../lib/catalogs');
const { createFilteredSession, pipeFilteredChatStream } = require('../lib/chat-stream');
const { createJobRegistry, snapshotBody } = require('../lib/chat-jobs');
const { commitAssistant, visibleTranscript, mergeStreamText } = require('../lib/resume-history');
const { mergeHistories } = require('../lib/transcript');
const { EDUCATIONAL_REMINDER } = require('../lib/educational-disclaimer');
const { standingRules } = require('../lib/reply-policy');

const PHARMACY = 'https://bit.ly/RXpeptides';
const catalogs = loadCatalogs();
const policy = { showProtocol: false, objection: null, stackNames: [], substantiveTurn: true, allowAddOffer: false };
const contextText = 'Where can I source HCG?';
const head = [
  'Several physicians, including Dr. Seeds and Dr. Bachmeyer, discuss BPC-157 as a research peptide.',
  'This reply is hypothetical and for education.',
  'Ask the prescribing physician before you change anything you already take.',
  'The question was about sourcing, and the answer should stay on that point without inventing a vendor or a dose.',
  'Scout is an educational tool, so this stays a general explanation of what those physicians have said about recovery peptides.'
].join(' ');
const tail = [
  '',
  'You are already on TRT, and HCG was the compound you asked about.',
  '',
  'HCG is typically available through your 503A pharmacy (Rite-Away or similar).',
  '',
  'For pharmaceutical-grade peptides through our licensed 503A compounding pharmacy partner, see: ' + PHARMACY + ' (Florida) and http://bit.ly/sterile503aPpharmacyNY (New York).',
  '',
  'Want me to add magnesium to your stack?',
  '',
  'Your current protocol',
  '',
  '- BPC-157 250 mcg daily'
].join('\n');

function fail(message) {
  console.error('FAIL ' + message);
  process.exit(1);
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

function pushPieces(upstream, text) {
  ssePieces(text).forEach(function(event) { upstream.push(event); });
}

function streamedText(output) {
  let text = '';
  String(output || '').split('\n').forEach(function(line) {
    if (line.indexOf('data:') !== 0) return;
    try {
      const parsed = JSON.parse(line.replace(/^data:\s?/, ''));
      if (parsed.type === 'replace' && typeof parsed.text === 'string') {
        text = parsed.text;
        return;
      }
      if (parsed.delta && typeof parsed.delta.text === 'string') text += parsed.delta.text;
    } catch (err) {}
  });
  return text;
}

function assertGuarded(text, label) {
  assert.ok(text && text.length > 80, label + ' text too short: ' + text);
  assert.ok(!/rite[-\s]?away/i.test(text), label + ' kept an unapproved pharmacy: ' + text);
  assert.ok(text.indexOf(PHARMACY) === -1, label + ' kept a pharmacy link: ' + text);
  assert.ok(text.indexOf('sterile503a') === -1, label + ' kept the New York pharmacy link: ' + text);
  assert.ok(/prescribing physician/i.test(text), label + ' dropped the physician line: ' + text);
  assert.ok(text.indexOf('250 mcg') === -1, label + ' kept an invented dose: ' + text);
  assert.ok(text.indexOf(EDUCATIONAL_REMINDER) !== -1, label + ' dropped the educational reminder: ' + text);
  assert.ok(text.indexOf('Your current protocol') === -1, label + ' kept a protocol recap: ' + text);
  assert.ok(!/want me to add/i.test(text), label + ' kept an add-to-stack offer: ' + text);
}

function listen(server) {
  return new Promise(function(resolve) {
    server.listen(0, '127.0.0.1', function() { resolve(server.address().port); });
  });
}

function getText(port, pathName) {
  return new Promise(function(resolve, reject) {
    const req = http.get({ hostname: '127.0.0.1', port: port, path: pathName }, function(res) {
      const chunks = [];
      res.on('data', function(chunk) { chunks.push(chunk); });
      res.on('end', function() {
        resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') });
      });
    });
    req.on('error', reject);
  });
}

function sliceFn(source, start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  if (from === -1 || to === -1) fail('missing ' + start);
  return source.slice(from, to);
}

(async function() {
  const persisted = [];
  const registry = createJobRegistry({
    persist: function(record) {
      persisted.push(JSON.parse(JSON.stringify(record)));
      return Promise.resolve();
    },
    partialIntervalMs: 60000,
    timeoutMs: 60000
  });
  const held = { closed: false };
  const app = express();
  app.post('/stream', function(req, res) {
    req.on('error', function() {});
    res.on('error', function() {});
    res.on('close', function() { held.closed = true; });
    const upstream = new Readable({ read: function() {} });
    const job = registry.createJob({
      email: 'person@example.com',
      messageId: 'asstresume1',
      knownFacts: { items: [] }
    });
    const session = createFilteredSession(upstream, catalogs, contextText, policy);
    registry.followSession(job, session);
    held.upstream = upstream;
    held.job = job;
    held.session = session;
    registry.attach(job, req, res, { replay: true });
  });
  registry.register(app);
  const server = http.createServer(app);
  const port = await listen(server);

  const received = await new Promise(function(resolve, reject) {
    let buf = '';
    let cut = false;
    const req = http.request({
      hostname: '127.0.0.1',
      port: port,
      path: '/stream',
      method: 'POST'
    }, function(res) {
      held.jobId = res.headers['x-chat-job-id'];
      held.messageId = res.headers['x-chat-message-id'];
      pushPieces(held.upstream, head);
      res.on('data', function(chunk) {
        buf += chunk.toString('utf8');
        if (cut || buf.indexOf('BPC') === -1) return;
        cut = true;
        req.destroy();
      });
      res.on('error', function() {});
    });
    req.on('error', function() {});
    req.end();
    const started = Date.now();
    const timer = setInterval(function() {
      if (held.closed && cut) {
        clearInterval(timer);
        resolve(buf);
        return;
      }
      if (Date.now() - started > 4000) {
        clearInterval(timer);
        reject(new Error('client did not disconnect mid-stream; received=' + buf.length + ' closed=' + held.closed + ' cut=' + cut));
      }
    }, 15);
  });

  assert.ok(received.indexOf('BPC') !== -1, 'client saw no partial answer before the drop');
  assert.ok(held.closed, 'server still held the dropped socket open');
  assert.strictEqual(held.job.status, 'running', 'job stopped when the client disconnected');
  await registry.flush(held.job);
  pushPieces(held.upstream, tail);
  held.upstream.push('data: {"type":"message_stop"}\n\n');
  held.upstream.push(null);
  const finished = await held.session.finished;
  assert.strictEqual(finished.status, 'complete');
  await registry.flush(held.job);
  await registry.whenPersisted(held.job);

  const fetched = await getText(port, '/api/chat-jobs/' + held.job.id);
  assert.strictEqual(fetched.status, 200);
  const payload = JSON.parse(fetched.body);
  assert.strictEqual(payload.status, 'complete');
  assert.strictEqual(payload.id, held.jobId);
  assert.strictEqual(payload.messageId, 'asstresume1');
  assertGuarded(payload.text, 'fetched');
  assert.strictEqual(payload.text, finished.text);

  const reattached = await getText(port, '/api/chat-jobs/' + held.job.id + '/stream');
  assert.strictEqual(reattached.status, 200);
  assertGuarded(streamedText(reattached.body), 'reattached');
  assert.strictEqual(streamedText(reattached.body), payload.text);

  const partials = persisted.filter(function(record) { return record.reason === 'job'; });
  const finals = persisted.filter(function(record) { return record.reason === 'message'; });
  assert.ok(partials.length >= 1, 'partial text was not persisted');
  assert.strictEqual(finals.length, 1, 'final snapshot count ' + finals.length);
  persisted.forEach(function(record) {
    assert.strictEqual(record.messages.length, 1);
    assert.strictEqual(record.messages[0].role, 'assistant');
    assert.notStrictEqual(record.messages[0].role, 'user');
    const body = snapshotBody(record);
    assert.ok(body);
    assert.strictEqual(body.fields.reason.stringValue, record.reason);
    assert.strictEqual(body.fields.messages.arrayValue.values.length, 1);
    assert.strictEqual(body.fields.messages.arrayValue.values[0].mapValue.fields.role.stringValue, 'assistant');
    assert.ok(body.fields.messages.arrayValue.values[0].mapValue.fields.content.stringValue.length <= 200000);
  });
  assert.strictEqual(finals[0].messages[0].content, payload.text);
  assert.ok(partials[0].messages[0].content.length < payload.text.length, 'partial snapshot was already the full answer');
  assert.strictEqual(snapshotBody({
    email: 'person@example.com',
    reason: 'message',
    messages: [{ role: 'user', content: 'Where can I source HCG?' }]
  }), null);

  const hist = [{ id: 'user1', role: 'user', content: contextText, seq: 1 }];
  const assistant = { id: payload.messageId, role: 'assistant', content: payload.text, seq: 2 };
  assert.strictEqual(commitAssistant(hist, assistant).added, true);
  assert.strictEqual(commitAssistant(hist, assistant).added, false);
  assert.strictEqual(commitAssistant(hist, { id: 'user2', role: 'user', content: contextText }).added, false);
  assert.strictEqual(hist.length, 2, 'history length ' + hist.length);
  assert.strictEqual(hist[0].role, 'user');
  assert.strictEqual(hist[1].role, 'assistant');
  assert.strictEqual(hist[1].content, payload.text);

  const visible = visibleTranscript([
    { reason: 'job', messages: [{ id: assistant.id, role: 'assistant', content: partials[0].messages[0].content, seq: 2 }] },
    { reason: 'message', messages: [{ id: 'user1', role: 'user', content: contextText, seq: 1 }] },
    { reason: 'message', messages: [assistant] },
    { reason: 'message', messages: [assistant] }
  ]);
  const merged = mergeHistories(hist, [], visible);
  assert.strictEqual(merged.messages.length, 2, 'merged length ' + merged.messages.length);
  assert.strictEqual(merged.pending.length, 0, 'resume uploaded the reply again');
  assert.strictEqual(merged.messages.filter(function(message) { return message.role === 'user'; }).length, 1);
  assert.strictEqual(merged.messages.filter(function(message) { return message.role === 'assistant'; }).length, 1);

  assert.strictEqual(mergeStreamText('Hello', 'Hello there', false), 'Hello there');
  assert.strictEqual(mergeStreamText('Hello there', 'Hello', false), 'Hello there');
  assert.strictEqual(mergeStreamText('Hello there', 'Hello there. Done.', true), 'Hello there. Done.');

  const upstream = new Readable({ read: function() {} });
  let writes = 0;
  const dropped = {
    write: function() {
      writes += 1;
      if (writes > 1) throw new Error('EPIPE');
    },
    end: function() {}
  };
  const session = pipeFilteredChatStream(upstream, dropped, catalogs, contextText, policy);
  pushPieces(upstream, head + '\n\n' + tail);
  upstream.push('data: {"type":"message_stop"}\n\n');
  upstream.push(null);
  const afterDrop = await session.finished;
  assert.strictEqual(afterDrop.status, 'complete');
  assertGuarded(afterDrop.text, 'write-error');
  assert.ok(writes > 1, 'the dropped response was never written');

  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const serverSource = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.ok(html.indexOf('Not medical advice. All information is hypothetical and for educational purposes only.') !== -1);
  assert.ok(html.indexOf('peptideInflightJob') !== -1, 'client does not store the in-flight job');
  assert.ok(html.indexOf('visibilitychange') !== -1);
  assert.ok(html.indexOf('pageshow') !== -1);
  assert.ok(html.indexOf("addEventListener('online'") !== -1);
  assert.ok(html.indexOf('/api/chat-jobs/') !== -1);
  assert.ok(html.indexOf('commitAssistant') !== -1);
  assert.ok(html.indexOf('class="err-retry"') !== -1);
  const retry = sliceFn(html, 'function retryLastAnswer', 'function showStreamError');
  assert.ok(retry.indexOf('appendHist') === -1, 'retry appends another user message');
  assert.ok(retry.indexOf("addMsg('usr'") === -1, 'retry renders another user message');
  assert.ok(retry.indexOf('postChat') !== -1);
  const post = sliceFn(html, 'function postChat', 'function sendMsg');
  assert.ok(post.indexOf('assistantMessageId') !== -1);
  const persist = sliceFn(serverSource, 'async function persistChatJobSnapshot', 'async function firestoreRequest');
  assert.ok(persist.indexOf('/snapshots?key=') !== -1, 'snapshots are not created');
  assert.ok(persist.indexOf('snapshotBody') !== -1);
  assert.ok(!/delete|PATCH/i.test(persist), 'snapshot persist deletes or patches');
  assert.ok(serverSource.indexOf('Generation runs to completion') !== -1);
  assert.ok(serverSource.indexOf('guidance.standingRules') !== -1);
  assert.ok(standingRules().indexOf('Never invent doses') !== -1);
  assert.ok(serverSource.indexOf('createFilteredSession') !== -1);

  const stayed = await new Promise(function(resolve, reject) {
    const req = http.request({
      hostname: '127.0.0.1',
      port: port,
      path: '/stream',
      method: 'POST'
    }, function(res) {
      const chunks = [];
      res.on('data', function(chunk) { chunks.push(chunk); });
      res.on('end', function() { resolve(Buffer.concat(chunks).toString('utf8')); });
      res.on('error', reject);
      pushPieces(held.upstream, head + '\n\n' + tail);
      held.upstream.push('data: {"type":"message_stop"}\n\n');
      held.upstream.push(null);
    });
    req.on('error', reject);
    req.end();
  });
  assertGuarded(streamedText(stayed), 'stayed-connected');

  await new Promise(function(resolve) { server.close(resolve); });
  console.log('resume smoke ok');
})().catch(function(err) {
  console.error(err);
  process.exit(1);
});
