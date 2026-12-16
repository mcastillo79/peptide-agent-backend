#!/usr/bin/env node
// Scout states that its information is hypothetical and educational,
// and substantive replies carry a one-line reminder when the model omits it.

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { Readable } = require('stream');
const { loadCatalogs } = require('../lib/catalogs');
const { pipeFilteredChatStream } = require('../lib/chat-stream');
const { buildChatGuidance, standingRules, applyReplyPolicy } = require('../lib/reply-policy');
const disclaimer = require('../lib/educational-disclaimer');

const ROOT = path.join(__dirname, '..');
const CHAT = disclaimer.CHAT_DISCLAIMER;
const REMINDER = disclaimer.EDUCATIONAL_REMINDER;

function fail(message) {
  console.error('FAIL ' + message);
  process.exit(1);
}

assert.strictEqual(CHAT, 'Not medical advice. All information is hypothetical and for educational purposes only. Always consult a licensed physician.');
assert.strictEqual(disclaimer.FOOTER_TEXT, 'Not medical advice. Independent educational AI tool. Hypothetical and educational only. No products sold. Always consult a physician.');
assert.strictEqual(REMINDER, 'Educational and hypothetical only, not medical advice. Review with your physician.');

assert.strictEqual(disclaimer.userTurnIsSubstantive('What does BPC-157 do?'), false);
assert.strictEqual(disclaimer.userTurnIsSubstantive('Thanks, that was helpful.'), false);
assert.strictEqual(disclaimer.userTurnIsSubstantive('Best beginner peptide stack?'), true);
assert.strictEqual(disclaimer.userTurnIsSubstantive('Where can I source peptides safely and legally?'), true);
assert.strictEqual(disclaimer.userTurnIsSubstantive('What bloodwork should I monitor on peptides?'), true);
assert.strictEqual(disclaimer.userTurnIsSubstantive('What protocol for ARA-290?'), true);
assert.strictEqual(disclaimer.userAskedRetaSourcing('Where can I source RETA?'), true);
assert.strictEqual(disclaimer.userTurnIsSubstantive('Where can I source RETA?'), false);
assert.strictEqual(disclaimer.userAskedRetaSourcing('What is the protocol for retatrutide?'), false);

const casual = applyReplyPolicy('You\'re welcome.', { showProtocol: true, substantiveTurn: false, retaSourcing: false });
assert.strictEqual(casual, 'You\'re welcome.');

const general = 'BPC-157 has been studied in preclinical tissue-repair models. Dr. Seeds and Dr. Bachmeyer both discuss that research, and it is not a prescription or a substitute for medical care.';
assert.strictEqual(applyReplyPolicy(general, { showProtocol: false, substantiveTurn: false, retaSourcing: false }), general);

const protocol = 'A hypothetical beginner stack discussed in the research is BPC-157 for tissue repair. This is educational context, not a prescription.';
const protocolOut = applyReplyPolicy(protocol, { showProtocol: false, substantiveTurn: true, retaSourcing: false });
assert.strictEqual(protocolOut, protocol + '\n\n' + REMINDER);
assert.strictEqual(applyReplyPolicy(protocolOut, { showProtocol: false, substantiveTurn: true, retaSourcing: false }), protocolOut);

const sourcing = 'For USA third-party-tested lyophilized powders, see Altura USA Sups: https://bit.ly/AlturaUSASups (code FGP15). Remember bacteriostatic water.';
assert.ok(applyReplyPolicy(sourcing, { showProtocol: false, substantiveTurn: false, retaSourcing: false }).endsWith(REMINDER));

const labs = 'Your ferritin is 61 ng/mL, inside the reference range. That is one marker, not a diagnosis.';
assert.ok(applyReplyPolicy(labs, { showProtocol: false, substantiveTurn: false, retaSourcing: false }).endsWith(REMINDER));

const longAsk = 'Sleep researchers, including Dr. Huberman and Dr. Rhonda Patrick, talk about light, caffeine timing, and a consistent wind-down. That is general context for the question you asked.';
assert.ok(longAsk.length >= 160, 'fixture too short');
assert.ok(applyReplyPolicy(longAsk, { showProtocol: false, substantiveTurn: true, retaSourcing: false }).endsWith(REMINDER));
assert.strictEqual(applyReplyPolicy(longAsk, { showProtocol: false, substantiveTurn: false, retaSourcing: false }), longAsk);

const reta = 'Retatrutide is available by special request. Submit this form: https://form.typeform.com/to/A1ojtRP6. We will follow up after you submit it.';
assert.strictEqual(applyReplyPolicy(reta, { showProtocol: false, substantiveTurn: false, retaSourcing: true }), reta);
const retaProtocol = 'A hypothetical protocol for retatrutide would still be educational context only, with no dose filled in here.';
assert.strictEqual(applyReplyPolicy(retaProtocol, { showProtocol: false, substantiveTurn: true, retaSourcing: true }), retaProtocol);

const stackAsk = buildChatGuidance({ messages: [{ role: 'user', content: 'Best beginner peptide stack?' }] });
assert.strictEqual(stackAsk.policy.substantiveTurn, true);
assert.strictEqual(stackAsk.policy.retaSourcing, false);
assert.ok(stackAsk.turnNote.indexOf(REMINDER) !== -1, stackAsk.turnNote);
assert.ok(stackAsk.turnNote.indexOf('EDUCATIONAL NOTE') !== -1, stackAsk.turnNote);

const hello = buildChatGuidance({ messages: [{ role: 'user', content: 'Hello' }] });
assert.strictEqual(hello.policy.substantiveTurn, false);
assert.ok(hello.turnNote.indexOf('Do not append an educational reminder') !== -1, hello.turnNote);
assert.ok(hello.turnNote.indexOf(REMINDER) === -1, hello.turnNote);

const retaAsk = buildChatGuidance({ messages: [{ role: 'user', content: 'Where can I buy retatrutide?' }] });
assert.strictEqual(retaAsk.policy.retaSourcing, true);
assert.strictEqual(retaAsk.policy.substantiveTurn, false);
assert.ok(retaAsk.turnNote.indexOf('Follow rule 2') !== -1, retaAsk.turnNote);
assert.ok(retaAsk.turnNote.indexOf(REMINDER) === -1, retaAsk.turnNote);
assert.ok(retaAsk.turnNote.indexOf('EDUCATIONAL NOTE') !== -1, retaAsk.turnNote);

const rules = standingRules();
assert.ok(rules.indexOf('Never invent doses') !== -1);
assert.ok(rules.indexOf('Do not present an Altura research-use-only item as something to take') !== -1);
assert.ok(rules.indexOf('PHARMACIES AND VENDORS') !== -1);
assert.ok(rules.indexOf('Retatrutide still follows rule 2') !== -1);

const copied = disclaimer.withExportDisclaimer(protocolOut);
assert.ok(copied.indexOf(REMINDER) !== -1, copied);
assert.ok(copied.indexOf(CHAT) !== -1, copied);
assert.strictEqual(disclaimer.withExportDisclaimer(copied), copied);
assert.strictEqual(disclaimer.withExportDisclaimer(''), '');
assert.strictEqual(disclaimer.withExportDisclaimer('   '), '');

const serverSource = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
[
  'EDUCATIONAL FRAMING',
  '${EDUCATIONAL_REMINDER}',
  'Do not add that line',
  'Retatrutide sourcing replies still follow rule 2',
  'Do NOT mention the user\'s physician',
  'NEVER use the brand name "Greenstone"',
  'https://form.typeform.com/to/A1ojtRP6',
  'sendLibScript(res, \'educational-disclaimer.js\')'
].forEach(function(needle) {
  if (serverSource.indexOf(needle) === -1) fail('server.js missing ' + needle);
});
if (serverSource.indexOf('omit the disclaimer since the footer') !== -1) fail('sourcing replies still skip the reminder');

const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const visibleCount = html.split(CHAT).length - 1;
if (visibleCount < 6) fail('visible disclaimer count ' + visibleCount);
[
  disclaimer.FOOTER_TEXT,
  'id="chat-disclaimer"',
  'id="intake-disclaimer"',
  'id="intake-ack"',
  'function ackDisclaimerOrExplain',
  'disclaimerAcknowledged: true',
  'function withExportDisclaimer',
  'src="/educational-disclaimer.js"',
  'For illustrative purposes only. Not medical advice.',
  'Third-party research-use-only product (Altura). Not medical advice. Not for human consumption.',
  'visibleDisclaimer()'
].forEach(function(needle) {
  if (html.indexOf(needle) === -1) fail('index.html missing ' + needle);
});
function between(startId, endId) {
  const start = html.indexOf('id="' + startId + '"');
  const end = html.indexOf('id="' + endId + '"');
  if (start === -1 || end === -1 || end <= start) fail('could not slice ' + startId + ' to ' + endId);
  return html.slice(start, end);
}
['panel-chat', 'panel-stack', 'panel-labs', 'panel-sources'].forEach(function(id, index, ids) {
  const next = ids[index + 1] || 'ftr';
  if (between(id, next).indexOf(CHAT) === -1) fail(id + ' is missing the disclaimer');
});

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

function runStream(events, policy) {
  return new Promise(function(resolve, reject) {
    const upstream = new Readable({ read: function() {} });
    let output = '';
    const res = {
      write: function(chunk) { output += chunk; },
      end: function() { resolve(output); }
    };
    pipeFilteredChatStream(upstream, res, loadCatalogs(), '', policy);
    upstream.on('error', reject);
    events.forEach(function(event) { upstream.push(event); });
    upstream.push(null);
  });
}

function chunkEvents(text) {
  const events = [];
  for (let i = 0; i < text.length; i += 17) {
    events.push('data: ' + JSON.stringify({
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text: text.slice(i, i + 17) }
    }) + '\n\n');
  }
  events.push('data: {"type":"message_stop"}\n\n');
  return events;
}

(async function() {
  const added = streamedText(await runStream(chunkEvents(protocol), { showProtocol: false, substantiveTurn: true, retaSourcing: false }));
  assert.ok(added.indexOf('hypothetical beginner stack') !== -1, added);
  assert.ok(added.endsWith(REMINDER), added);
  assert.strictEqual((added.match(/Educational and hypothetical only/g) || []).length, 1, added);

  const skipped = streamedText(await runStream(chunkEvents('Glad that helped.'), { showProtocol: false, substantiveTurn: false, retaSourcing: false }));
  assert.strictEqual(skipped, 'Glad that helped.');

  const kept = streamedText(await runStream(chunkEvents(reta), { showProtocol: false, substantiveTurn: false, retaSourcing: true }));
  assert.strictEqual(kept, reta);

  console.log('educational disclaimer smoke ok');
})().catch(function(err) {
  console.error(err);
  process.exit(1);
});
