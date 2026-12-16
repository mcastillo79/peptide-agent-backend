#!/usr/bin/env node
// Scout should not reprint the saved protocol after an ordinary answer,
// and a cost or plan-B objection should yield alternatives instead of
// another pitch of the same product.

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { Readable } = require('stream');
const { loadCatalogs, catalogAvailability, sourcingContextText } = require('../lib/catalogs');
const { pipeFilteredChatStream } = require('../lib/chat-stream');
const {
  buildChatGuidance,
  standingRules,
  applyReplyPolicy,
  userAskedForProtocol,
  userChangedProtocol,
  userAskedToAdd
} = require('../lib/reply-policy');
const { EDUCATIONAL_REMINDER } = require('../lib/educational-disclaimer');

const ROOT = path.join(__dirname, '..');

function fail(message) {
  console.error('FAIL ' + message);
  process.exit(1);
}

function countName(text, name) {
  const re = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  return (String(text).match(re) || []).length;
}

const STACK = [
  { name: 'FerroGlow', dose: '1 cap', schedule: 'daily', status: 'taking' },
  { name: 'BPC-157', dose: '', schedule: 'daily', status: 'taking' }
];

const ORDINARY = 'BPC-157 has been studied in preclinical tissue-repair models. Dr. Seeds and Dr. Bachmeyer both discuss that research, and it is not a prescription or a substitute for medical care.';

const RECAP = ORDINARY + '\n\n**Your current protocol**\n\n- FerroGlow 1 cap, daily\n- BPC-157\n\nAdd your current protocol if anything here has changed.';

const ASK_ONLY = 'Magnesium is often discussed alongside sleep by Dr. Huberman and Dr. Rhonda Patrick. That is general context, not a prescription.\n\nIf you haven\'t already, add your current protocol so I can tailor this.';

function guidanceFor(userText, extra) {
  const input = extra || {};
  return buildChatGuidance({
    messages: input.messages || [{ role: 'user', content: userText }],
    activeStack: input.activeStack === undefined ? STACK : input.activeStack,
    stackChanged: input.stackChanged === true
  });
}

assert.strictEqual(userAskedForProtocol('What protocol for ARA-290?'), false);
assert.strictEqual(userAskedForProtocol('What protocol should I use for BPC-157?'), false);
assert.strictEqual(userAskedForProtocol('Best beginner peptide stack?'), false);
assert.strictEqual(userAskedForProtocol('What\'s my current protocol?'), true);
assert.strictEqual(userAskedForProtocol('Show me my stack'), true);
assert.strictEqual(userAskedForProtocol('What am I taking?'), true);

assert.strictEqual(userChangedProtocol('Should I add magnesium to my stack?'), false);
assert.strictEqual(userChangedProtocol('I stopped by the pharmacy'), false);
assert.strictEqual(userChangedProtocol('I started taking notes on sleep'), false);
assert.strictEqual(userChangedProtocol('I stopped FerroGlow'), true);
assert.strictEqual(userChangedProtocol('Please update my protocol'), true);
assert.strictEqual(userChangedProtocol('Add magnesium to my stack'), true);

const ordinary = guidanceFor('What does BPC-157 do?');
assert.strictEqual(ordinary.policy.showProtocol, false);
assert.strictEqual(ordinary.policy.objection, null);
assert.ok(ordinary.turnNote.indexOf('PROTOCOL NOTE: HIDE') !== -1, ordinary.turnNote);
assert.ok(ordinary.turnNote.indexOf('Still answer a question about a compound') !== -1, ordinary.turnNote);
assert.ok(ordinary.turnNote.indexOf('Do not mention these notes') !== -1, ordinary.turnNote);
assert.strictEqual(ordinary.sourcingOptions, null);
const ordinaryClean = applyReplyPolicy(RECAP, ordinary.policy);
assert.ok(ordinaryClean.indexOf('preclinical tissue-repair') !== -1, ordinaryClean);
assert.ok(!/current protocol/i.test(ordinaryClean), ordinaryClean);
assert.ok(ordinaryClean.indexOf('FerroGlow') === -1, ordinaryClean);
assert.ok(ordinaryClean.indexOf('Add your current protocol') === -1, ordinaryClean);

const introClean = applyReplyPolicy(ORDINARY + '\n\nYou\'re currently taking:\n- FerroGlow 1 cap, daily\n- BPC-157', ordinary.policy);
assert.strictEqual(introClean, ORDINARY);

const askClean = applyReplyPolicy(ASK_ONLY, ordinary.policy);
assert.ok(askClean.indexOf('Magnesium is often discussed') !== -1, askClean);
assert.ok(!/current protocol/i.test(askClean), askClean);
assert.ok(!/add your current protocol/i.test(askClean), askClean);

const physicianClose = ORDINARY + ' Talk with your physician before you add a peptide to your stack.';
assert.ok(applyReplyPolicy(physicianClose, ordinary.policy).indexOf('add a peptide to your stack') !== -1);

const MENTION = 'Iron and magnesium come up often in general nutrition talks. Dr. Huberman and Dr. Rhonda Patrick have both discussed those minerals as background, not as a prescription.';
const NAG = MENTION + '\n\nWant me to add magnesium to your stack?';
const mention = guidanceFor('What do you think about iron and magnesium?');
assert.strictEqual(mention.policy.allowAddOffer, false);
assert.ok(mention.turnNote.indexOf('ADD NOTE') !== -1, mention.turnNote);
assert.ok(mention.turnNote.indexOf('Do not offer to add') !== -1, mention.turnNote);
assert.ok(mention.standingRules.indexOf('Want me to add it to your stack?') !== -1, mention.standingRules);
const mentionClean = applyReplyPolicy(NAG, mention.policy);
assert.ok(mentionClean.indexOf('Iron and magnesium come up often') !== -1, mentionClean);
assert.ok(/magnesium/i.test(mentionClean), mentionClean);
assert.ok(!/want me to add/i.test(mentionClean), mentionClean);
assert.ok(!/add magnesium to your stack/i.test(mentionClean), mentionClean);
[
  'Would you like me to add iron to your protocol?',
  'Should I add magnesium to your stack?',
  'I can add magnesium to your stack if you want.',
  'Let me know if you want me to add it to your protocol.'
].forEach(function(offer) {
  const cleaned = applyReplyPolicy(MENTION + ' ' + offer, mention.policy);
  assert.ok(cleaned.indexOf(offer) === -1, cleaned);
  assert.ok(cleaned.indexOf('Iron and magnesium come up often') !== -1, cleaned);
});

const askedAdd = guidanceFor('add magnesium to my stack');
assert.strictEqual(userAskedToAdd('add magnesium to my stack'), true);
assert.strictEqual(userAskedToAdd('Please add iron to my protocol'), true);
assert.strictEqual(userAskedToAdd('Should I add magnesium to my stack?'), false);
assert.strictEqual(userAskedToAdd('What do you think about iron and magnesium?'), false);
assert.strictEqual(askedAdd.policy.allowAddOffer, true);
assert.strictEqual(askedAdd.policy.showProtocol, true);
assert.ok(/explicitly asked to add/i.test(askedAdd.turnNote), askedAdd.turnNote);
const keptOffer = applyReplyPolicy(NAG, askedAdd.policy);
assert.ok(/want me to add magnesium to your stack/i.test(keptOffer), keptOffer);

const asked = guidanceFor('What\'s my current protocol?');
assert.strictEqual(asked.policy.showProtocol, true);
assert.ok(asked.turnNote.indexOf('PROTOCOL NOTE: SHOW') !== -1, asked.turnNote);
assert.strictEqual(applyReplyPolicy(RECAP, asked.policy), RECAP + '\n\n' + EDUCATIONAL_REMINDER);

const changedFlag = guidanceFor('What does BPC-157 do?', { stackChanged: true });
assert.strictEqual(changedFlag.policy.showProtocol, true);
assert.strictEqual(applyReplyPolicy(RECAP, changedFlag.policy), RECAP + '\n\n' + EDUCATIONAL_REMINDER);

const changedWords = guidanceFor('I stopped FerroGlow and I am now taking a plain iron supplement.');
assert.strictEqual(changedWords.policy.showProtocol, true);

const emptyAsk = guidanceFor('What\'s in my stack?', { activeStack: [] });
assert.strictEqual(emptyAsk.policy.showProtocol, true);
assert.ok(emptyAsk.turnNote.indexOf('nothing is saved') !== -1, emptyAsk.turnNote);

const rules = standingRules();
assert.ok(rules.indexOf('PROTOCOL DISPLAY') !== -1);
assert.ok(rules.indexOf('BUDGET AND ALTERNATIVES') !== -1);
assert.ok(rules.indexOf('every product') !== -1);
assert.ok(rules.indexOf('ferrous sulfate') !== -1);
assert.ok(rules.indexOf('ferrous bisglycinate') !== -1);
assert.ok(rules.indexOf('vitamin C') !== -1);
assert.ok(rules.indexOf('tea, coffee, and calcium') !== -1);
assert.ok(rules.indexOf('Never invent doses') !== -1);
assert.ok(rules.indexOf('FDA-approved') !== -1);
assert.ok(rules.indexOf('research-use-only') !== -1);
assert.strictEqual(ordinary.standingRules, rules);

const ironMessages = [
  { role: 'assistant', content: 'FerroGlow is the product I would use to raise your iron.' },
  { role: 'user', content: 'I need a plan B option for FerroGlow to help raise iron. FerroGlow isn\'t economical at the moment. Would a regular iron supplement be a good option?' }
];
const iron = guidanceFor(ironMessages[1].content, { messages: ironMessages });
assert.ok(iron.policy.objection, 'iron objection missing');
assert.strictEqual(iron.policy.objection.product, 'FerroGlow');
assert.strictEqual(iron.policy.objection.ironTopic, true);
assert.strictEqual(iron.policy.showProtocol, false);
assert.ok(iron.turnNote.indexOf('PROTOCOL NOTE: HIDE') !== -1);
assert.ok(iron.turnNote.indexOf('ALTERNATIVE NOTE') !== -1, iron.turnNote);
assert.ok(iron.turnNote.indexOf('Do not recommend FerroGlow') !== -1, iron.turnNote);
assert.ok(iron.turnNote.indexOf('ferrous sulfate') !== -1, iron.turnNote);
assert.ok(iron.turnNote.indexOf('ferrous bisglycinate') !== -1, iron.turnNote);
assert.ok(iron.turnNote.indexOf('iron-rich foods') !== -1, iron.turnNote);
assert.ok(iron.turnNote.indexOf('vitamin C') !== -1, iron.turnNote);
assert.ok(iron.turnNote.indexOf('tea, coffee, and calcium') !== -1, iron.turnNote);
assert.ok(iron.turnNote.indexOf('once') !== -1, iron.turnNote);
assert.ok(/plain alternative would work/i.test(iron.turnNote), iron.turnNote);
assert.ok(iron.retrievalQuery.indexOf('FerroGlow') === -1, iron.retrievalQuery);
assert.ok(iron.retrievalQuery.indexOf('ferrous bisglycinate') !== -1, iron.retrievalQuery);
assert.ok(iron.sourcingOptions && iron.sourcingOptions.objection === true);

const pronoun = guidanceFor('That isn\'t economical right now. What else can I use, and would a regular iron supplement work?', {
  messages: [
    { role: 'assistant', content: 'FerroGlow is the product I would use to raise your iron.' },
    { role: 'user', content: 'That isn\'t economical right now. What else can I use, and would a regular iron supplement work?' }
  ]
});
assert.strictEqual(pronoun.policy.objection && pronoun.policy.objection.product, 'FerroGlow');
assert.strictEqual(pronoun.policy.objection.ironTopic, true);

const peptideObjection = guidanceFor('BPC-157 is too expensive. What\'s a cheaper alternative?', {
  messages: [
    { role: 'assistant', content: 'BPC-157 is the compound I would look at for that goal.' },
    { role: 'user', content: 'BPC-157 is too expensive. What\'s a cheaper alternative?' }
  ]
});
assert.strictEqual(peptideObjection.policy.objection && peptideObjection.policy.objection.product, 'BPC-157');
assert.strictEqual(peptideObjection.policy.objection.ironTopic, false);
assert.ok(peptideObjection.turnNote.indexOf('Do not recommend BPC-157') !== -1, peptideObjection.turnNote);
assert.ok(peptideObjection.turnNote.indexOf('ferrous sulfate') === -1, peptideObjection.turnNote);

const pitched = [
  'A standard over-the-counter iron supplement can raise iron for many people.',
  'Ferrous sulfate and ferrous bisglycinate are the usual forms, in general terms, with no dose filled in.',
  'Pair iron with vitamin C, and take it apart from tea, coffee, and calcium.',
  'Iron-rich foods such as red meat, lentils, and spinach help too.',
  'I would still keep you on FerroGlow, since it remains the better option.',
  'FerroGlow is worth staying with even if the cost is high.',
  'You could come back to FerroGlow later if your budget changes.'
].join(' ');
const alternatives = applyReplyPolicy(pitched, iron.policy);
assert.ok(alternatives.indexOf('over-the-counter iron supplement can raise iron') !== -1, alternatives);
assert.ok(alternatives.indexOf('Ferrous sulfate') !== -1, alternatives);
assert.ok(alternatives.indexOf('bisglycinate') !== -1, alternatives);
assert.ok(alternatives.indexOf('vitamin C') !== -1, alternatives);
assert.ok(alternatives.indexOf('tea, coffee, and calcium') !== -1, alternatives);
assert.ok(alternatives.indexOf('Iron-rich foods') !== -1, alternatives);
assert.ok(alternatives.indexOf('keep you on') === -1, alternatives);
assert.ok(alternatives.indexOf('worth staying') === -1, alternatives);
assert.strictEqual(countName(alternatives, 'FerroGlow'), 1, alternatives);

const catalogs = loadCatalogs();
const history = [
  { role: 'user', content: 'What about BPC-157?' },
  { role: 'assistant', content: 'BPC-157 is used in tissue-repair protocols. FerroGlow would help your iron.' },
  { role: 'user', content: ironMessages[1].content }
];
const blocked = sourcingContextText(catalogs, history, STACK, iron.sourcingOptions);
assert.ok(blocked.indexOf('BPC-157') === -1, blocked);
assert.ok(blocked.indexOf('FerroGlow') === -1, blocked);
const blockedAvailability = catalogAvailability(catalogs, blocked);
assert.deepStrictEqual(blockedAvailability.pharmacy, []);
assert.deepStrictEqual(blockedAvailability.altura, []);
const stillThere = sourcingContextText(catalogs, history, STACK);
assert.ok(stillThere.indexOf('BPC-157') !== -1, stillThere);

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

function chunkEvents(text) {
  const events = [];
  for (let i = 0; i < text.length; i += 18) {
    events.push('data: ' + JSON.stringify({
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text: text.slice(i, i + 18) }
    }) + '\n\n');
  }
  events.push('data: {"type":"message_stop"}\n\n');
  return events;
}

function runStream(events, contextText, policy) {
  return new Promise(function(resolve, reject) {
    const upstream = new Readable({ read: function() {} });
    let output = '';
    const res = {
      write: function(chunk) { output += chunk; },
      end: function() { resolve(output); }
    };
    pipeFilteredChatStream(upstream, res, catalogs, contextText, policy);
    upstream.on('error', reject);
    events.forEach(function(event) { upstream.push(event); });
    upstream.push(null);
  });
}

const serverSource = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
[
  'buildChatGuidance',
  'guidance.standingRules',
  'guidance.turnNote',
  'guidance.retrievalQuery',
  'guidance.sourcingOptions',
  'guidance.policy',
  'stackChanged: body.stackChanged === true',
  'This list is private context. Do not repeat it in the answer unless the PROTOCOL NOTE says SHOW.'
].forEach(function(needle) {
  if (serverSource.indexOf(needle) === -1) fail('server.js missing ' + needle);
});

const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
[
  'function chatRequestBody',
  'stackChanged: stackChanged',
  'lastSentStackKey !== null && key !== lastSentStackKey',
  'chatRequestBody(opts.maxTokens || 5000, assistantMessageId)',
  'maxTokens: 8000'
].forEach(function(needle) {
  if (html.indexOf(needle) === -1) fail('index.html missing ' + needle);
});

(async function() {
  const hidden = streamedText(await runStream(chunkEvents(RECAP), 'What does BPC-157 do?', ordinary.policy));
  assert.ok(hidden.indexOf('preclinical tissue-repair') !== -1, hidden);
  assert.ok(!/current protocol/i.test(hidden), hidden);
  assert.ok(hidden.indexOf('FerroGlow') === -1, hidden);

  const shown = streamedText(await runStream(chunkEvents(RECAP), 'What is my current protocol?', asked.policy));
  assert.ok(/current protocol/i.test(shown), shown);
  assert.ok(shown.indexOf('FerroGlow 1 cap, daily') !== -1, shown);

  const budgeted = streamedText(await runStream(chunkEvents(pitched), ironMessages[1].content, iron.policy));
  assert.ok(budgeted.indexOf('over-the-counter iron supplement can raise iron') !== -1, budgeted);
  assert.ok(budgeted.indexOf('Ferrous sulfate') !== -1, budgeted);
  assert.ok(budgeted.indexOf('bisglycinate') !== -1, budgeted);
  assert.ok(budgeted.indexOf('vitamin C') !== -1, budgeted);
  assert.ok(budgeted.indexOf('tea, coffee, and calcium') !== -1, budgeted);
  assert.ok(budgeted.indexOf('keep you on') === -1, budgeted);
  assert.ok(budgeted.indexOf('worth staying') === -1, budgeted);
  assert.ok(countName(budgeted, 'FerroGlow') <= 1, budgeted);

  const noOffer = streamedText(await runStream(chunkEvents(NAG), 'What do you think about iron and magnesium?', mention.policy));
  assert.ok(noOffer.indexOf('Iron and magnesium come up often') !== -1, noOffer);
  assert.ok(!/want me to add/i.test(noOffer), noOffer);
  assert.ok(!/add magnesium to your stack/i.test(noOffer), noOffer);

  const keptStream = streamedText(await runStream(chunkEvents(NAG), 'add magnesium to my stack', askedAdd.policy));
  assert.ok(/want me to add magnesium to your stack/i.test(keptStream), keptStream);

  const advice = 'ARA-290 has been studied in preclinical models. The word protocol can appear in a normal explanation of research use without listing what the user is already taking.';
  const untouched = streamedText(await runStream(chunkEvents(advice), 'What protocol for ARA-290?', ordinary.policy));
  assert.strictEqual(untouched, advice);

  console.log('reply policy smoke ok');
})().catch(function(err) {
  console.error(err);
  process.exit(1);
});
