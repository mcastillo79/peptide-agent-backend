#!/usr/bin/env node
// Pure filter for "Add all to My Stack".
// Side-effect and expectation sections contribute nothing.
// A morning/bedtime routine contributes its dosed lines.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const stack = require('../lib/routine-stack');
const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');

function fail(message) {
  console.error('FAIL ' + message);
  process.exit(1);
}

function assert(condition, message) {
  if (!condition) fail(message);
}

const NOISE = [
  '**Option B: Reduce to maintenance dose**',
  '- Best for: Cost savings, maintenance-phase immune support',
  '**What to Expect (Side Effects)**',
  '- \u2705 Nothing \u2014 silent efficacy',
  '- \u2705 Better sleep \u2014 immune system calming',
  '- \u2705 Reduced anxiety',
  '**Unlikely but possible (usually indicates dose too high or reconstitution issue)**',
  '- Mild local reaction at injection site \u2014 redness, itching',
  '- Mild systemic response \u2014 fatigue, body ache \u2014 reduce to 0.25 mg and then resume if it settles'
].join('\n');

const GOOD = [
  '**Morning**',
  '- BPC-157: 250 mcg \u2014 8:00 AM',
  '- TB-500: 2 mg \u2014 2x weekly',
  '**Bedtime**',
  '- Magnesium glycinate: 400 mg'
].join('\n');

const ROUTINE = [
  '**Your Updated Protocol**',
  '**Daily peptides:**',
  '- TA-1: 0.5 mg (0.1 mL) \u2014 7 AM \u2190 NEW, replacing the morning capsule',
  '- BPC-157: 500 mcg',
  '**2\u20133x weekly:**',
  '- TB-500: 2.5 mg',
  '**Acute mast cell support (while healing):**',
  '- Quercetin: 500 mg, 2x daily',
  '**Gut healing (ongoing):**',
  '- L-glutamine: 5\u201310 g daily'
].join('\n');

const noise = stack.parseRoutineCandidates(NOISE);
assert(noise.length === 0, 'side-effect sections produced ' + JSON.stringify(noise));
assert(stack.parseRoutineReply(NOISE) === null, 'side-effect reply should not show the button');

[
  ['Option B: Reduce to maintenance dose', 'Best for: Cost savings, maintenance-phase immune support'],
  ['What to Expect (Side Effects)', '\u2705 Nothing \u2014 silent efficacy'],
  ['What to Expect (Side Effects)', '\u2705 Better sleep \u2014 immune system calming'],
  ['What to Expect (Side Effects)', '\u2705 Reduced anxiety'],
  ['Unlikely but possible (usually indicates dose too high or reconstitution issue)', 'Mild local reaction at injection site \u2014 redness, itching'],
  ['Unlikely but possible (usually indicates dose too high or reconstitution issue)', 'Mild systemic response \u2014 fatigue, body ache \u2014 reduce to 0.25 mg and then resume if it settles'],
  ['What to Expect (Side Effects)', 'BPC-157: 250 mcg daily'],
  ['Daily peptides', 'Best for: 10 mg daily'],
  ['Daily peptides', '\u2705 BPC-157: 250 mcg'],
  ['Daily peptides', '\u274C Skip this: 250 mcg'],
  ['Daily peptides', '\u26A0\uFE0F Watch this: 1 mg daily'],
  ['Daily peptides', 'Reduce the dose: 0.25 mg daily'],
  ['Daily peptides', 'Increase to 1 mg daily'],
  ['Daily peptides', 'BPC-157: 250 mcg then resume tomorrow'],
  ['Daily peptides', 'If flushing starts, reduce to 0.25 mg'],
  ['Daily peptides', 'Mild local reaction at the injection site: 1 mg daily'],
  ['Notes', 'BPC-157: 250 mcg daily'],
  ['How it works', 'TB-500: 2 mg weekly']
].forEach(function(pair) {
  const got = stack.routineStackCandidate(pair[0], pair[1]);
  assert(got === null, 'kept a non-item ' + JSON.stringify(pair) + ' -> ' + JSON.stringify(got));
});

const good = stack.parseRoutineCandidates(GOOD);
assert(good.length === 3, 'expected 3 routine items, got ' + JSON.stringify(good));
assert(stack.parseRoutineReply(GOOD).length === 3, 'positive reply should show the button');
assert(good[0].name === 'BPC-157' && good[0].dose === '250 mcg' && good[0].time === '8:00 AM' && good[0].group === 'Morning' && good[0].schedule === 'Morning', 'BPC ' + JSON.stringify(good[0]));
assert(good[1].name === 'TB-500' && good[1].dose === '2 mg \u2014 2x weekly' && good[1].time === '' && good[1].schedule === '2x weekly' && good[1].group === 'Morning', 'TB-500 ' + JSON.stringify(good[1]));
assert(good[2].name === 'Magnesium glycinate' && good[2].dose === '400 mg' && good[2].time === '' && good[2].group === 'Bedtime' && good[2].schedule === 'Bedtime', 'magnesium ' + JSON.stringify(good[2]));

const kept = stack.routineStackCandidate('Option B: Reduce to maintenance dose', 'Thymosin Alpha-1: 0.5 mg \u2014 2x weekly');
assert(kept && kept.name === 'Thymosin Alpha-1' && kept.dose === '0.5 mg \u2014 2x weekly' && kept.schedule === '2x weekly', 'maintenance dose item ' + JSON.stringify(kept));

const mixed = stack.parseRoutineCandidates(NOISE + '\n**Bedtime**\n- Magnesium glycinate: 400 mg\n- Zinc: 25 mg, daily');
assert(mixed.map(function(item) { return item.name; }).join('|') === 'Magnesium glycinate|Zinc', 'mixed reply kept ' + JSON.stringify(mixed));

assert(stack.parseRoutineReply('**Daily:**\n- A: 1 mg') === null, 'one dosed line should not show the button');
const pair = stack.parseRoutineReply('**Daily:**\n- A: 1 mg\n- B: 2 mg');
assert(pair && pair.map(function(item) { return item.name; }).join('|') === 'A|B', 'two dosed lines should count ' + JSON.stringify(pair));
assert(stack.parseRoutineReply('- A: 1 mg\n- B: 2 mg\n- C: 3 mg') === null, 'bullets without a header should not count');

const routine = stack.parseRoutineReply(ROUTINE);
assert(routine && routine.length === 5, 'sample protocol ' + JSON.stringify(routine));
const byName = {};
routine.forEach(function(item) { byName[item.name] = item; });
assert(byName['TA-1'].dose === '0.5 mg (0.1 mL)' && byName['TA-1'].time === '7 AM' && byName['TA-1'].group === 'Daily peptides' && byName['TA-1'].schedule === 'Daily peptides', 'TA-1 ' + JSON.stringify(byName['TA-1']));
assert(byName['BPC-157'].dose === '500 mcg' && byName['BPC-157'].schedule === 'Daily peptides', 'BPC ' + JSON.stringify(byName['BPC-157']));
assert(byName['TB-500'].dose === '2.5 mg' && byName['TB-500'].group === '2\u20133x weekly' && byName['TB-500'].schedule === '2\u20133x weekly', 'TB ' + JSON.stringify(byName['TB-500']));
assert(byName['Quercetin'].dose === '500 mg, 2x daily' && byName['Quercetin'].schedule === '2x daily', 'quercetin ' + JSON.stringify(byName['Quercetin']));
assert(byName['L-glutamine'].dose === '5\u201310 g daily' && byName['L-glutamine'].schedule === 'daily', 'glutamine ' + JSON.stringify(byName['L-glutamine']));

const paren = stack.parseRoutineReply('**Evening:**\n- Magnesium (400 mg)\n- Vitamin D (5000 IU) \u2014 8 PM\n- Zinc (25 mg, daily)');
assert(paren && paren.length === 3, 'paren routine ' + JSON.stringify(paren));
assert(paren[0].name === 'Magnesium' && paren[0].dose === '400 mg' && paren[0].schedule === 'Evening', 'paren magnesium ' + JSON.stringify(paren[0]));
assert(paren[1].name === 'Vitamin D' && paren[1].dose === '5000 IU' && paren[1].time === '8 PM', 'paren D ' + JSON.stringify(paren[1]));
assert(paren[2].schedule === 'daily', 'paren zinc ' + JSON.stringify(paren[2]));

const nameless = stack.parseRoutineReply('**Daily:**\n- : missing\n- OK: 1 mg\n- Also (2 mg)\n- Third: 3 mg');
assert(nameless && nameless.map(function(item) { return item.name; }).join('|') === 'OK|Also|Third', 'nameless ' + JSON.stringify(nameless));

assert(stack.routineStackCandidate('Weekly', 'BPC-157: M/W/F').name === 'BPC-157', 'weekday timing');
assert(stack.routineStackCandidate('Night', 'Magnesium glycinate: before bed').name === 'Magnesium glycinate', 'before bed');
assert(stack.routineStackCandidate('Daily', 'TB-500: every 8 hours').name === 'TB-500', 'every N hours');
assert(stack.routineStackCandidate('Morning', 'TB-500: 3x').name === 'TB-500', '3x');
assert(stack.routineStackCandidate('Morning', 'BPC-157: 8:00 AM').name === 'BPC-157', 'clock time');

const LABEL_REPLY = [
  '**When you DO restart (Week 2)**',
  '- **Dose:** 1 cap every 7 days (yes, weekly; not daily)',
  '- **Timing:** Morning with ground beef',
  '- **Pair with:** L-glutamine 5g daily, Zinc carnosine 75 mg daily (keep gut lining strong)',
  '- **Pair with:** Electrolytes (maintain 4\u20135g Na, 3\u20134g K, 750 mg Mg daily)',
  '**Gradual titration**',
  '- **Week 1 (of restart):** 1 cap weekly',
  '- **Week 2:** 1 cap every 5 days',
  '- **Tirzepatide:** 1 cap every 7 days',
  '- **BPC-157:** 250 mcg daily',
  '- **TB-500:** 2 mg weekly',
  '- **Magnesium glycinate:** 400 mg bedtime',
  '- **NAD+:** 50 mg daily',
  '- **Retatrutide:** 2 mg weekly'
].join('\n');

const DASH_LABEL_REPLY = [
  '**When you DO restart (Week 2)**',
  '- **Dose** \u2014 1 cap every 7 days (yes, weekly; not daily)',
  '- **Timing** \u2014 Morning with ground beef',
  '- **Pair with** \u2014 L-glutamine 5g daily, Zinc carnosine 75 mg daily (keep gut lining strong)',
  '- **Pair with** \u2014 Electrolytes (maintain 4\u20135g Na, 3\u20134g K, 750 mg Mg daily)',
  '**Gradual titration**',
  '- **Week 1 (of restart)** \u2014 1 cap weekly',
  '- **Week 2** \u2014 1 cap every 5 days',
  '- **Magnesium:** 400 mg daily',
  '- **BPC-157:** 250 mcg daily'
].join('\n');

const LABELS_ONLY = [
  '**When you DO restart (Week 2)**',
  '- **Dose:** 1 cap every 7 days (yes, weekly; not daily)',
  '- **Timing:** Morning with ground beef',
  '**Gradual titration**',
  '- **Week 1 (of restart):** 1 cap weekly',
  '- **Week 2:** 1 cap every 5 days',
  '- **Diet:** ground beef daily',
  '- **Hydration:** electrolytes with meals'
].join('\n');

[
  ['When you DO restart (Week 2)', 'Dose: 1 cap every 7 days (yes, weekly; not daily)'],
  ['When you DO restart (Week 2)', '**Dose:** 1 cap every 7 days (yes, weekly; not daily)'],
  ['When you DO restart (Week 2)', 'Dosage: 250 mcg daily'],
  ['When you DO restart (Week 2)', 'Dosing: 1 mg weekly'],
  ['When you DO restart (Week 2)', 'Timing: Morning with ground beef'],
  ['When you DO restart (Week 2)', '**Timing** \u2014 Morning with ground beef'],
  ['When you DO restart (Week 2)', 'Frequency: daily'],
  ['When you DO restart (Week 2)', 'Schedule: weekly'],
  ['When you DO restart (Week 2)', 'Duration: 8 weeks'],
  ['When you DO restart (Week 2)', 'Route: oral'],
  ['When you DO restart (Week 2)', 'Cycle: 4 weeks on'],
  ['When you DO restart (Week 2)', 'Administration: morning'],
  ['When you DO restart (Week 2)', 'Pair with: L-glutamine 5g daily'],
  ['When you DO restart (Week 2)', 'Combine with: Zinc 25 mg daily'],
  ['When you DO restart (Week 2)', 'Stack with: Magnesium 400 mg'],
  ['Gradual titration', 'Week 1 (of restart): 1 cap weekly'],
  ['Gradual titration', '**Week 1 (of restart)** \u2014 1 cap weekly'],
  ['Gradual titration', 'Week 2: 1 cap every 5 days'],
  ['Gradual titration', 'Weeks 1\u20134: 1 cap weekly'],
  ['Gradual titration', 'Day 1: 1 cap'],
  ['Gradual titration', 'Days 1\u20133: 1 cap daily'],
  ['Gradual titration', 'Month 1: 2.5 mg weekly'],
  ['Gradual titration', 'Phase 1: 250 mcg daily'],
  ['Gradual titration', 'Step 1: 1 cap weekly'],
  ['Gradual titration', 'Stage 1: 2 mg weekly'],
  ['Daily', 'Morning: 400 mg'],
  ['Daily', 'Evening: 200 mg'],
  ['Daily', 'Bedtime: 400 mg'],
  ['Daily', 'AM: 1 cap'],
  ['Daily', 'PM: 1 cap'],
  ['Daily', 'Pre-workout: 5 g'],
  ['Daily', 'Post-workout: 5 g'],
  ['Daily', 'With meals: 1 cap'],
  ['Daily', 'Fasted: 1 cap'],
  ['Notes', 'Goal: stay consistent daily'],
  ['Daily', 'Purpose: gut support 5 g daily'],
  ['Daily', 'Why: 5 g daily'],
  ['Daily', 'How: mix 5 g daily'],
  ['Daily', 'When: morning'],
  ['Daily', 'Monitor: labs monthly'],
  ['Daily', 'Labs: monthly'],
  ['Daily', 'Diet: ground beef daily'],
  ['Daily', 'Food: protein daily'],
  ['Daily', 'Hydration: 3 L daily'],
  ['Daily', 'Lifestyle: walk daily'],
  ['Daily', 'Side effects: nausea daily'],
  ['Daily', 'Safety: stop if swelling'],
  ['Daily', 'Avoid: alcohol daily'],
  ['Daily', 'Stop if: rash appears daily'],
  ['Daily', 'Restart: 1 cap weekly'],
  ['Daily', 'Titration: 1 cap weekly'],
  ['Daily', 'Maintenance: 1 mg weekly'],
  ['Daily', 'Loading: 2 mg daily'],
  ['Daily', 'Tapering: 1 mg weekly']
].forEach(function(pair) {
  const got = stack.routineStackCandidate(pair[0], pair[1]);
  assert(got === null, 'kept a protocol label ' + JSON.stringify(pair) + ' -> ' + JSON.stringify(got));
});

const labeled = stack.parseRoutineCandidates(LABEL_REPLY);
const labeledNames = labeled.map(function(item) { return item.name; });
assert(labeledNames.join('|') === 'L-glutamine|Zinc carnosine|Electrolytes|Tirzepatide|BPC-157|TB-500|Magnesium glycinate|NAD+|Retatrutide', 'label reply names ' + labeledNames.join('|'));
assert(labeledNames.indexOf('Dose') === -1 && labeledNames.indexOf('Timing') === -1 && labeledNames.indexOf('Pair with') === -1, 'label reply kept metadata ' + labeledNames.join('|'));
assert(labeledNames.indexOf('Week 1 (of restart)') === -1 && labeledNames.indexOf('Week 2') === -1 && labeledNames.indexOf('Gradual titration') === -1, 'label reply kept schedule names ' + labeledNames.join('|'));
const labeledByName = {};
labeled.forEach(function(item) { labeledByName[item.name] = item; });
assert(labeledByName['L-glutamine'].dose === '5g daily' && labeledByName['L-glutamine'].notes === 'keep gut lining strong', 'glutamine pair ' + JSON.stringify(labeledByName['L-glutamine']));
assert(labeledByName['Zinc carnosine'].dose === '75 mg daily', 'zinc pair ' + JSON.stringify(labeledByName['Zinc carnosine']));
assert(labeledByName['Electrolytes'].dose.indexOf('750 mg Mg daily') !== -1, 'electrolytes pair ' + JSON.stringify(labeledByName['Electrolytes']));
assert(labeledByName['Tirzepatide'].dose === '1 cap every 7 days', 'tirzepatide ' + JSON.stringify(labeledByName['Tirzepatide']));
assert(labeledByName['BPC-157'].dose === '250 mcg daily' && labeledByName['TB-500'].dose === '2 mg weekly', 'peptides ' + JSON.stringify(labeled));
assert(labeledByName['NAD+'].dose === '50 mg daily' && labeledByName['Retatrutide'].dose === '2 mg weekly', 'catalog compounds ' + JSON.stringify(labeled));
assert(stack.parseRoutineReply(LABEL_REPLY).length === 9, 'label reply should show the button');

const dashed = stack.parseRoutineCandidates(DASH_LABEL_REPLY);
assert(dashed.map(function(item) { return item.name; }).join('|') === 'L-glutamine|Zinc carnosine|Electrolytes|Magnesium|BPC-157', 'dash label reply ' + JSON.stringify(dashed));

assert(stack.parseRoutineCandidates(LABELS_ONLY).length === 0, 'labels-only reply produced ' + JSON.stringify(stack.parseRoutineCandidates(LABELS_ONLY)));
assert(stack.parseRoutineReply(LABELS_ONLY) === null, 'labels-only reply should not show the button');

const headerOnly = stack.parseRoutineReply('**BPC-157**\n- **Dose:** 250 mcg daily\n- **Timing:** Morning\n**TB-500**\n- **Dose:** 2 mg weekly\n- **Timing:** Evening');
assert(headerOnly && headerOnly.map(function(item) { return item.name; }).join('|') === 'BPC-157|TB-500', 'header compounds ' + JSON.stringify(headerOnly));
assert(headerOnly[0].dose === '250 mcg daily' && headerOnly[0].time === 'Morning', 'header BPC harvest ' + JSON.stringify(headerOnly[0]));
assert(headerOnly[1].dose === '2 mg weekly' && headerOnly[1].time === 'Evening', 'header TB harvest ' + JSON.stringify(headerOnly[1]));

const duped = stack.parseRoutineCandidates('**Daily**\n- BPC-157: 250 mcg daily\n- BPC-157: 250 mcg daily\n- TB-500: 2 mg weekly');
assert(duped.map(function(item) { return item.name; }).join('|') === 'BPC-157|TB-500', 'duplicate compounds ' + JSON.stringify(duped));

const pairOnly = stack.parseRoutineCandidates('**Gut support**\n- Pair with: L-glutamine 5g daily, Zinc carnosine 75 mg daily\n- Pair with: Electrolytes (maintain 4\u20135g Na, 3\u20134g K, 750 mg Mg daily)');
assert(pairOnly.map(function(item) { return item.name; }).join('|') === 'L-glutamine|Zinc carnosine|Electrolytes', 'pair-only reply ' + JSON.stringify(pairOnly));
assert(stack.routineStackCandidates('Gut support', 'Pair with: L-glutamine 5g daily and Zinc carnosine 75 mg daily').map(function(item) { return item.name; }).join('|') === 'L-glutamine|Zinc carnosine', 'and-separated pair');

assert(html.includes('<script src="/routine-stack.js"></script>'), 'page should load the stack filter');
assert(html.includes('function parseRoutineReply'), 'page wrapper missing');
assert(html.includes('RoutineStack.parseRoutineReply'), 'page should call the shared parser');
assert(!html.includes('items.length < 3'), 'the old 3-line threshold should be gone');

const scripts = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g)).map(function(match) { return match[1]; });
scripts.forEach(function(code, index) {
  try {
    new vm.Script(code, { filename: 'inline-' + index + '.js' });
  } catch (err) {
    fail('inline script ' + index + ' did not parse: ' + err.message);
  }
});

console.log('routine stack filter passed');
