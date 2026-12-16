#!/usr/bin/env node
// A finished model reply must not lose its ending when cleanup rewrites earlier
// characters, and a length stop must not be saved as a completed answer.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { loadCatalogs } = require('../lib/catalogs');
const { createFilteredSession, CUTOFF_NOTE } = require('../lib/chat-stream');
const { streamAnswer, outputTokenBudget, withContinuation, CONTINUE_NOTE } = require('../lib/chat-rounds');
const { createJobRegistry } = require('../lib/chat-jobs');
const { EDUCATIONAL_REMINDER } = require('../lib/educational-disclaimer');

const catalogs = loadCatalogs();
const policy = {
  showProtocol: false,
  objection: null,
  stackNames: [],
  substantiveTurn: true,
  allowAddOffer: false,
  retaSourcing: false
};

const QUESTION_LIST = [
  'Can you tell me:',
  '',
  '1. What is his actual diet? (high-protein, balanced macro, keto-lite, standard Western, etc.?)',
  '2. What peptides is he on? (you mentioned peptides + testosterone, but which peptides specifically?)',
  '3. What\'s his testosterone dose + protocol? (how many mg/week, what ester, frequency?)',
  '4. **Any supplements, medications, or conditions** (thyroid, blood pressure, sleep, injuries) I should account for?',
  '',
  'Once I have those details I can tailor the educational overview to his situation.'
].join('\n');

function spaced(text) {
  return String(text).split('\n').map(function(line, i) {
    return line && i % 2 === 0 ? line + '   ' : line;
  }).join('\n');
}

function sseEvents(text, stopReason) {
  const events = String(text).split(/(\s+)/).filter(Boolean).map(function(piece) {
    return 'data: ' + JSON.stringify({
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text: piece }
    }) + '\n\n';
  });
  events.push('data: ' + JSON.stringify({
    type: 'message_delta',
    delta: { stop_reason: stopReason || 'end_turn', stop_sequence: null },
    usage: { output_tokens: 32 }
  }) + '\n\n');
  events.push('data: {"type":"message_stop"}\n\n');
  return events;
}

function flowingStream(events) {
  let started = false;
  return new Readable({
    read: function() {
      if (started) return;
      started = true;
      const stream = this;
      events.forEach(function(event) { stream.push(event); });
      stream.push(null);
    }
  });
}

function assertFullList(text, label) {
  assert.ok(text.indexOf('**Any supplements, medications, or conditions**') !== -1, label + ' dropped question 4: ' + text);
  assert.ok(text.indexOf('Once I have those details') !== -1, label + ' dropped the ending: ' + text);
  assert.ok(text.endsWith(EDUCATIONAL_REMINDER), label + ' reminder missing: ' + text);
  assert.strictEqual((text.match(/Educational and hypothetical only/g) || []).length, 1, label + ' reminder repeated: ' + text);
  assert.ok(text.indexOf('4. **Any s\n') === -1, label + ' still ends mid-word: ' + text);
  assert.ok(text.indexOf(CUTOFF_NOTE) === -1, label + ' marked a finished answer as cut off: ' + text);
}

(async function() {
  assert.strictEqual(outputTokenBudget(undefined), 8000);
  assert.strictEqual(outputTokenBudget(5000), 8000);
  assert.strictEqual(outputTokenBudget(8000), 8000);
  assert.strictEqual(outputTokenBudget(20000), 16000);
  assert.strictEqual(outputTokenBudget(0), 8000);

  const continued = withContinuation([{ role: 'user', content: 'Question' }], 'Partial');
  assert.strictEqual(continued.length, 3);
  assert.strictEqual(continued[1].role, 'assistant');
  assert.strictEqual(continued[1].content, 'Partial');
  assert.strictEqual(continued[2].content, CONTINUE_NOTE);

  const serverSource = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.ok(serverSource.indexOf('streamAnswer') !== -1, 'server does not continue a length stop');
  assert.ok(serverSource.indexOf('outputTokenBudget(max_tokens)') !== -1, 'server still uses the old token default');
  assert.ok(serverSource.indexOf('max_tokens || 1000') === -1, 'server still falls back to 1000 output tokens');

  const legacy = createFilteredSession(
    flowingStream(sseEvents(spaced(QUESTION_LIST), 'end_turn')),
    catalogs,
    'diet and peptides',
    policy
  );
  const legacyResult = await legacy.finished;
  assert.strictEqual(legacyResult.status, 'complete');
  assertFullList(legacyResult.text, 'legacy');

  const registry = createJobRegistry({
    persist: function() { return Promise.resolve(); },
    partialIntervalMs: 60000,
    timeoutMs: 60000
  });
  const job = registry.createJob({ email: 'person@example.com', messageId: 'asstcutoff1' });
  const session = createFilteredSession(null, catalogs, 'diet and peptides', policy);
  registry.followSession(job, session);
  const result = await streamAnswer(session, function(convo, round) {
    assert.strictEqual(round, 0);
    return flowingStream(sseEvents(spaced(QUESTION_LIST), 'end_turn'));
  }, [{ role: 'user', content: 'Can you tell me about his diet and peptides?' }]);
  assert.strictEqual(result.status, 'complete');
  assertFullList(result.text, 'rounds');
  assert.strictEqual(job.status, 'complete');
  assert.strictEqual(registry.view(job).text, result.text);

  const cutMark = '4. **Any s';
  const cutAt = QUESTION_LIST.indexOf(cutMark) + cutMark.length;
  const head = QUESTION_LIST.slice(0, cutAt);
  const tail = QUESTION_LIST.slice(cutAt);
  assert.ok(head.endsWith(cutMark), head.slice(-20));
  assert.ok(tail.indexOf('upplements') === 0, tail.slice(0, 24));

  const continuedSession = createFilteredSession(null, catalogs, 'diet and peptides', policy);
  const continuedJob = registry.createJob({ email: 'person@example.com', messageId: 'asstcutoff2' });
  registry.followSession(continuedJob, continuedSession);
  let rounds = 0;
  const continuedResult = await streamAnswer(continuedSession, function() {
    rounds += 1;
    if (rounds === 1) return flowingStream(sseEvents(head, 'max_tokens'));
    if (rounds === 2) return flowingStream(sseEvents(tail, 'end_turn'));
    throw new Error('continued for ' + rounds + ' rounds');
  }, [{ role: 'user', content: 'Follow-up questions' }]);
  assert.strictEqual(rounds, 2, 'length stop was finalized instead of continued');
  assertFullList(continuedResult.text, 'continued');
  assert.strictEqual(continuedJob.status, 'complete');
  assert.ok(continuedResult.text.indexOf('4. **Any supplements') !== -1, continuedResult.text);

  const stopped = createFilteredSession(null, catalogs, 'diet and peptides', policy);
  const stoppedResult = await streamAnswer(stopped, function(convo, round) {
    if (round === 0) return flowingStream(sseEvents(head, 'max_tokens'));
    return null;
  }, [{ role: 'user', content: 'Follow-up questions' }]);
  assert.strictEqual(stoppedResult.status, 'complete');
  assert.ok(stoppedResult.text.indexOf(CUTOFF_NOTE) !== -1, stoppedResult.text);
  assert.ok(stoppedResult.text.indexOf(cutMark) !== -1, stoppedResult.text);
  assert.ok(stoppedResult.text.indexOf(cutMark + '\n\n' + EDUCATIONAL_REMINDER) === -1, stoppedResult.text);
  assert.ok(stoppedResult.text.indexOf(CUTOFF_NOTE) < stoppedResult.text.indexOf(EDUCATIONAL_REMINDER), stoppedResult.text);

  const sourced = [
    'Several physicians discuss this as education only.',
    '',
    'For pharmaceutical-grade peptides through our licensed 503A compounding pharmacy partner, see: https://bit.ly/RXpeptides (Florida).',
    '',
    'Once I have those details I can tailor the educational overview to his situation.'
  ].join('\n');
  const guarded = await streamAnswer(
    createFilteredSession(null, catalogs, 'Where can I source HCG?', policy),
    function() { return flowingStream(sseEvents(spaced(sourced), 'end_turn')); },
    [{ role: 'user', content: 'Where can I source HCG?' }]
  );
  assert.ok(guarded.text.indexOf('bit.ly/RXpeptides') === -1, guarded.text);
  assert.ok(guarded.text.indexOf('Once I have those details') !== -1, guarded.text);
  assert.ok(/prescribing physician/i.test(guarded.text), guarded.text);
  assert.ok(guarded.text.endsWith(EDUCATIONAL_REMINDER), guarded.text);

  console.log('answer cutoff smoke ok');
})().catch(function(err) {
  console.error(err);
  process.exit(1);
});
