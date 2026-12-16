#!/usr/bin/env node
// HCG is not a partner product. Scout must not invent a pharmacy for it
// or attach a partner link. A pharmacy the user named is not a sourcing option.

const assert = require('assert');
const { Readable } = require('stream');
const { loadCatalogs, catalogAvailability, formatAvailabilityNote, sourcingContextText } = require('../lib/catalogs');
const { guardSourcingText } = require('../lib/source-guard');
const { pipeFilteredChatStream } = require('../lib/chat-stream');
const facts = require('../lib/known-facts');
const { standingRules } = require('../lib/reply-policy');

const PHARMACY_FL = 'https://bit.ly/RXpeptides';
const PHARMACY_NY = 'http://bit.ly/sterile503aPpharmacyNY';
const ALTURA = 'https://bit.ly/AlturaUSASups';

function fail(message) {
  console.error('FAIL ' + message);
  process.exit(1);
}

const catalogs = loadCatalogs();
const hcg = catalogAvailability(catalogs, 'Where can I source HCG?');
assert.deepStrictEqual(hcg.pharmacy, [], 'HCG pharmacy list');
assert.deepStrictEqual(hcg.altura, [], 'HCG Altura list');
assert.strictEqual(hcg.hcgMentioned, true);
assert.strictEqual(hcg.hcgPharmacy, false);
assert.strictEqual(hcg.hcgAltura, false);
assert.strictEqual(hcg.sourcingLine, '');
const note = formatAvailabilityNote(hcg);
assert.ok(note.indexOf('HCG is not in the pharmacy catalog and not in the Altura catalog') !== -1, note);
assert.ok(note.indexOf('prescribing physician') !== -1, note);
assert.ok(note.indexOf('Do not invent a pharmacy name') !== -1, note);
assert.ok(note.indexOf(PHARMACY_FL) === -1, 'HCG note included a pharmacy link');
assert.ok(note.indexOf(ALTURA) === -1, 'HCG note included an Altura link');

const bpc = catalogAvailability(catalogs, 'Where can I source BPC-157?');
assert.ok(bpc.pharmacy.indexOf('BPC-157') !== -1);
assert.ok(bpc.altura.indexOf('BPC-157') !== -1);
assert.ok(formatAvailabilityNote(bpc).indexOf('HCG is not in the pharmacy catalog') === -1);

const hcgContext = sourcingContextText(catalogs, [
  { role: 'user', content: 'Where can I source HCG?' }
], [{ name: 'BPC-157', status: 'taking' }]);
assert.ok(hcgContext.indexOf('BPC-157') === -1, 'HCG question pulled the stack into sourcing context: ' + hcgContext);
assert.deepStrictEqual(catalogAvailability(catalogs, hcgContext).pharmacy, []);

const screenshot = [
  'HCG Sourcing',
  '',
  'HCG is typically available through your 503A pharmacy (Rite-Away or similar).',
  '',
  'You may already have a source since you\'re on TRT. If not, ask your TRT provider — HCG is a standard companion to TRT.',
  '',
  'If you need to source it:',
  '- Ask your prescribing physician for HCG prescription',
  '- Our licensed 503A compounding pharmacy partner can compound it: ' + PHARMACY_FL + ' (Florida) and ' + PHARMACY_NY + ' (New York).'
].join('\n');

const cleaned = guardSourcingText(screenshot, catalogs, 'Where can I source HCG?');
assert.ok(!/rite[-\s]?away/i.test(cleaned), cleaned);
assert.ok(cleaned.indexOf(PHARMACY_FL) === -1, cleaned);
assert.ok(cleaned.indexOf(PHARMACY_NY) === -1, cleaned);
assert.ok(cleaned.indexOf(ALTURA) === -1, cleaned);
assert.ok(/prescribing physician/i.test(cleaned), cleaned);
assert.ok(/TRT/i.test(cleaned), cleaned);
assert.ok(!/your 503A pharmacy/i.test(cleaned), cleaned);

const onlyPitch = guardSourcingText(
  'HCG is typically available through your 503A pharmacy (Rite-Away or similar).',
  catalogs,
  'Where can I source HCG?'
);
assert.ok(!/rite[-\s]?away/i.test(onlyPitch), onlyPitch);
assert.strictEqual(onlyPitch, 'Ask the prescribing physician.');

const vial = guardSourcingText(
  'The TA-1 vial you uploaded is from Rite-Away Pharmacy. Ask the prescribing physician about HCG.',
  catalogs,
  'Where can I source HCG?'
);
assert.ok(/Rite-Away Pharmacy/i.test(vial), 'a label reference was removed: ' + vial);
assert.ok(vial.indexOf(PHARMACY_FL) === -1);

const cvsPitch = guardSourcingText(
  'You said your pharmacy is CVS. HCG is available through CVS. Ask the prescribing physician.',
  catalogs,
  'My pharmacy is CVS. Where can I source HCG?'
);
assert.ok(/CVS/i.test(cvsPitch), cvsPitch);
assert.ok(!/available through CVS/i.test(cvsPitch), cvsPitch);

const implied = guardSourcingText([
  'Since you\'re on TRT, ask your prescribing physician.',
  'They can write a prescription that you fill through a compounding pharmacy of their recommendation.',
  'Many TRT clinics stock it or have established relationships with pharmacies that do.'
].join(' '), catalogs, 'Where can I source HCG?');
assert.ok(/prescribing physician/i.test(implied), implied);
assert.ok(!/compounding pharmacy/i.test(implied), implied);
assert.ok(!/pharmacies that/i.test(implied), implied);
const supplier = guardSourcingText('The best path is to ask your prescribing physician. They can source it through a pharmacy they work with, or they may have an established supplier.', catalogs, 'Where can I source HCG?');
assert.ok(/prescribing physician/i.test(supplier), supplier);
assert.ok(!/through a pharmacy/i.test(supplier), supplier);
assert.ok(!/supplier/i.test(supplier), supplier);

const bpcReply = 'BPC-157 is in both catalogs. For pharmaceutical-grade BPC-157 through our licensed 503A compounding pharmacy partner, see: ' + PHARMACY_FL + ' and ' + PHARMACY_NY + '. Altura USA Sups: ' + ALTURA + '.';
const bpcKept = guardSourcingText(bpcReply, catalogs, 'Tell me about BPC-157');
assert.ok(bpcKept.indexOf(PHARMACY_FL) !== -1, bpcKept);
assert.ok(bpcKept.indexOf(ALTURA) !== -1, bpcKept);

const label = 'I have uploaded my file. Pharmacy | Rite-Away Pharmacy | Medication | Thymosin Alpha-1. I\'m on testosterone.';
const remembered = facts.absorbMessages(facts.emptyFacts(), [
  { role: 'user', content: label },
  { role: 'assistant', content: 'Your vial is from Rite-Away Pharmacy.' }
]);
assert.ok(remembered.items.some(function(item) { return item.key === 'medication:testosterone'; }), JSON.stringify(remembered.items));
assert.ok(!remembered.items.some(function(item) { return /rite[-\s]?away|pharmacy/i.test(item.text); }), JSON.stringify(remembered.items));

const rules = standingRules();
assert.ok(rules.indexOf('PHARMACIES AND VENDORS') !== -1);
assert.ok(rules.indexOf('Never invent doses') !== -1);
assert.ok(rules.indexOf('Do not present an Altura research-use-only item as something to take') !== -1);
assert.ok(rules.indexOf('Retatrutide still follows rule 2') !== -1);
const serverSource = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
assert.ok(serverSource.indexOf('Do NOT mention the user\'s physician') !== -1, 'RETA physician rule was removed');
assert.ok(serverSource.indexOf('research-grade') !== -1);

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

function runStream(events, contextText) {
  return new Promise(function(resolve, reject) {
    const upstream = new Readable({ read: function() {} });
    let output = '';
    const res = {
      write: function(chunk) { output += chunk; },
      end: function() { resolve(output); }
    };
    pipeFilteredChatStream(upstream, res, catalogs, contextText, { showProtocol: false, objection: null, stackNames: [] });
    upstream.on('error', reject);
    events.forEach(function(event) { upstream.push(event); });
    upstream.push(null);
  });
}

(async function() {
  const events = screenshot.split(/(\s+)/).filter(Boolean).map(function(piece) {
    return 'data: ' + JSON.stringify({
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text: piece }
    }) + '\n\n';
  }).concat(['data: {"type":"message_stop"}\n\n']);
  const streamed = streamedText(await runStream(events, 'Where can I source HCG?'));
  assert.ok(!/rite[-\s]?away/i.test(streamed), streamed);
  assert.ok(streamed.indexOf(PHARMACY_FL) === -1, streamed);
  assert.ok(streamed.indexOf(ALTURA) === -1, streamed);
  assert.ok(/prescribing physician/i.test(streamed), streamed);
  console.log('source guard smoke ok');
  console.log('HCG is in neither the Altura catalog nor the pharmacy catalog');
})().catch(function(err) {
  console.error(err);
  process.exit(1);
});
