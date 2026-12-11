#!/usr/bin/env node
// A mention of iron or magnesium must not end in an add-to-stack offer.
// Recognized items get an opt-in chip. An explicit add command still opts in.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { loadCatalogs, catalogChipItems } = require('../lib/catalogs');
const { applyReplyPolicy, buildChatGuidance, userAskedToAdd } = require('../lib/reply-policy');
const chips = require('../lib/stack-chips');

const ROOT = path.join(__dirname, '..');

function fail(message) {
  console.error('FAIL ' + message);
  process.exit(1);
}

const MENTION = 'Iron and magnesium come up often in general nutrition talks. Dr. Huberman and Dr. Rhonda Patrick have both discussed those minerals as background, not as a prescription.';
const NAG = MENTION + '\n\nWant me to add magnesium to your stack? Would you like me to add iron to your protocol?';

const mention = buildChatGuidance({
  messages: [{ role: 'user', content: 'What do you think about iron and magnesium?' }],
  activeStack: []
});
const cleaned = applyReplyPolicy(NAG, mention.policy);
assert.strictEqual(mention.policy.allowAddOffer, false);
assert.ok(!/want me to add/i.test(cleaned), cleaned);
assert.ok(!/would you like me to add/i.test(cleaned), cleaned);
assert.ok(/iron/i.test(cleaned) && /magnesium/i.test(cleaned), cleaned);

const explicit = buildChatGuidance({
  messages: [{ role: 'user', content: 'add magnesium to my stack' }],
  activeStack: []
});
assert.strictEqual(userAskedToAdd('add magnesium to my stack'), true);
assert.strictEqual(userAskedToAdd('Can you add iron and zinc to my protocol?'), true);
assert.strictEqual(userAskedToAdd('Should I add magnesium to my stack?'), false);
assert.strictEqual(explicit.policy.allowAddOffer, true);
assert.strictEqual(explicit.policy.showProtocol, true);
const kept = applyReplyPolicy(NAG, explicit.policy);
assert.ok(/want me to add magnesium to your stack/i.test(kept), kept);
assert.deepStrictEqual(chips.explicitAddNames('add magnesium to my stack'), ['Magnesium']);
assert.deepStrictEqual(chips.explicitAddNames('Please add iron and vitamin D to my protocol'), ['Iron', 'Vitamin D']);
assert.deepStrictEqual(chips.explicitAddNames('What do you think about iron and magnesium?'), []);

const rendered = chips.renderReply(MENTION, []);
assert.ok(rendered.indexOf('>Iron<') !== -1 || rendered.indexOf('Iron') !== -1, rendered);
assert.ok(rendered.indexOf('data-add-name="Iron"') !== -1, rendered);
assert.ok(rendered.indexOf('data-add-name="Magnesium"') !== -1, rendered);
assert.strictEqual((rendered.match(/\+ Add to stack/g) || []).length, 2, rendered);
assert.ok(rendered.indexOf('aria-label="Add Iron to stack"') !== -1, rendered);
assert.ok(rendered.indexOf('aria-label="Add Magnesium to stack"') !== -1, rendered);
assert.ok(rendered.indexOf('Want me to add') === -1, rendered);

const rich = chips.renderReply('Iron-rich foods are different from a magnesium supplement.', []);
assert.ok(rich.indexOf('data-add-name="Iron"') === -1, rich);
assert.ok(rich.indexOf('data-add-name="Magnesium"') !== -1, rich);

const bold = chips.renderReply('**Magnesium** is the one often discussed for sleep.', []);
assert.ok(bold.indexOf('<strong>Magnesium</strong>') !== -1, bold);
assert.ok(bold.indexOf('data-add-name="Magnesium"') !== -1, bold);

const catalogs = loadCatalogs();
const bpc = chips.renderReply('BPC-157 has been studied in tissue-repair models.', catalogChipItems(catalogs));
assert.ok(bpc.indexOf('data-add-name="BPC-157"') !== -1, bpc);
assert.strictEqual((bpc.match(/data-add-name="BPC-157"/g) || []).length, 1, bpc);
const glow = chips.findStackItemMentions('A healthy glow is not a product.', catalogChipItems(catalogs));
assert.ok(!glow.some(function(item) { return item.name === 'Glow'; }), JSON.stringify(glow));
const glowName = chips.findStackItemMentions('Glow is the research stack name.', catalogChipItems(catalogs));
assert.ok(glowName.some(function(item) { return item.name === 'Glow'; }), JSON.stringify(glowName));

const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
[
  'src="/stack-chips.js"',
  '.add-stack-chip',
  'function openAddChip',
  'function userWantsStackAdd',
  'if (!userWantsStackAdd(userText)) return;',
  'function mergeExplicitAdds',
  'openAddChip(chip)',
  'openRoutineSheet([item], btn)',
  'Not medical advice. All information is hypothetical and for educational purposes only. Always consult a licensed physician.',
  'Add to My Stack?',
  'offerStackSuggestions(msgDiv, fullText, latestUserText())'
].forEach(function(needle) {
  if (html.indexOf(needle) === -1) fail('index.html missing ' + needle);
});

const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
[
  "sendLibScript(res, 'stack-chips.js')",
  'catalogChipItems(productCatalogs)',
  "app.post('/api/suggested-items'"
].forEach(function(needle) {
  if (server.indexOf(needle) === -1) fail('server.js missing ' + needle);
});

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

console.log('stack chip smoke ok');
