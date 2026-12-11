#!/usr/bin/env node
// A fact from one session must still be in the next session's model context
// after the older turns have fallen out of the message window.

const fs = require('fs');
const path = require('path');
const facts = require('../lib/known-facts');
const { buildMemoryContext } = require('../lib/memory-context');
const { partitionMessagesForModel } = require('../lib/history-window');
const { standingRules, buildChatGuidance } = require('../lib/reply-policy');

const ROOT = path.join(__dirname, '..');

function fail(message) {
  console.error('FAIL ' + message);
  process.exit(1);
}

function assert(condition, message) {
  if (!condition) fail(message);
}

function hasFact(profile, key) {
  return (profile.items || []).some(function(item) { return item.key === key; });
}

function factText(profile, key) {
  const item = (profile.items || []).find(function(entry) { return entry.key === key; });
  return item ? item.text : '';
}

const stated = facts.absorbMessages(facts.emptyFacts(), [
  { role: 'user', content: "I'm on testosterone." },
  { role: 'assistant', content: 'Thanks for telling me.' }
]);
assert(hasFact(stated, 'medication:testosterone'), 'TRT statement was not saved: ' + JSON.stringify(stated));
assert(factText(stated, 'medication:testosterone').indexOf('Testosterone') !== -1, factText(stated, 'medication:testosterone'));

const colloquial = facts.absorbMessages(facts.emptyFacts(), [
  { role: 'user', content: 'You know I take testosterone' }
]);
assert(hasFact(colloquial, 'medication:testosterone'), 'colloquial TRT reminder was not saved');

const trt = facts.absorbMessages(facts.emptyFacts(), [
  { role: 'user', content: "I'm on TRT and I take BPC-157." }
]);
assert(hasFact(trt, 'medication:testosterone'), 'TRT abbreviation missed');
assert(hasFact(trt, 'peptide:bpc-157'), 'BPC-157 missed');

const question = facts.absorbMessages(facts.emptyFacts(), [
  { role: 'user', content: 'Should I take testosterone?' }
]);
assert(!hasFact(question, 'medication:testosterone'), 'a question was stored as a current medication');

const hypothetical = facts.absorbMessages(stated, [
  { role: 'user', content: "I'm on testosterone." },
  { role: 'user', content: 'What peptides help if I am not on TRT?' }
]);
assert(hasFact(hypothetical, 'medication:testosterone'), 'a hypothetical cleared a real fact');

const stopped = facts.absorbMessages(stated, [
  { role: 'user', content: "I'm on testosterone." },
  { role: 'user', content: 'I stopped testosterone.' }
]);
assert(!hasFact(stopped, 'medication:testosterone'), 'stopping TRT left the fact in place');

const notes = facts.absorbMessages(facts.emptyFacts(), [
  { role: 'user', content: 'I started taking notes on sleep.' }
]);
assert(!notes.items.length, 'note-taking became a medication: ' + JSON.stringify(notes.items));

const upload = facts.absorbMessages(facts.emptyFacts(), [
  { role: 'user', content: 'I have uploaded my file. Here is the extracted data.' }
]);
assert(!upload.items.some(function(item) { return item.category === 'condition'; }), 'an upload was stored as a condition');

const profile = facts.absorbMessages(facts.emptyFacts(), [
  { role: 'user', content: 'My profile: Name: Mike. Age/Sex: 45 male. State: Florida. Primary goal: Longevity. Conditions/medications: TRT, high blood pressure. Peptide experience: No prior peptide experience.' }
]);
assert(hasFact(profile, 'medication:testosterone'), 'profile TRT missed');
assert(hasFact(profile, 'condition:high-blood-pressure'), 'profile condition missed: ' + JSON.stringify(profile.items));
assert(factText(profile, 'goal:primary') === 'Longevity', factText(profile, 'goal:primary'));
assert(factText(profile, 'preference:location').indexOf('Florida') !== -1, factText(profile, 'preference:location'));

const dismissed = facts.dismissFact(stated, 'medication:testosterone');
const stillGone = facts.absorbMessages(dismissed, [
  { role: 'user', content: "I'm on testosterone." },
  { role: 'user', content: 'What should I watch for with sleep?' }
]);
assert(!hasFact(stillGone, 'medication:testosterone'), 'a removed fact came back from old history');
const restated = facts.absorbMessages(dismissed, [
  { role: 'user', content: "I'm on testosterone." },
  { role: 'user', content: 'You know I take testosterone' }
]);
assert(hasFact(restated, 'medication:testosterone'), 'restating a removed fact did not bring it back');

const edited = facts.editFact(stated, 'medication:testosterone', 'Testosterone cypionate, as prescribed to me');
const keptEdit = facts.absorbMessages(edited, [
  { role: 'user', content: "I'm on testosterone." },
  { role: 'user', content: 'How is sleep affected?' }
]);
assert(factText(keptEdit, 'medication:testosterone').indexOf('cypionate') !== -1, factText(keptEdit, 'medication:testosterone'));

const withLabs = facts.absorbMessages(facts.emptyFacts(), [
  { role: 'user', content: 'What should I keep an eye on?' }
], {
  labs: [{
    date: '2026-02-01',
    biomarkers: [
      { name: 'Hematocrit', value: '52', unit: '%', flag: 'high' },
      { name: 'Sodium', value: '140', unit: 'mmol/L', flag: 'normal' }
    ]
  }]
});
assert(hasFact(withLabs, 'lab:hematocrit'), 'flagged lab was not saved');
assert(!hasFact(withLabs, 'lab:sodium'), 'an ordinary lab marker was saved');

const cleared = facts.normalizeFacts({ version: 1, items: [], dismissed: [] });
assert(!cleared.items.length && !cleared.dismissed.length, 'empty profile is not empty');

const filler = ' Background on recovery, sleep, and training. '.repeat(80);
const history = [
  { role: 'user', content: 'My profile: Name: Mike. Age/Sex: 45 male. State: Florida. Primary goal: Longevity. Conditions/medications: None noted. Peptide experience: No prior peptide experience.' },
  { role: 'assistant', content: 'Thanks Mike. Your profile is saved.' },
  { role: 'user', content: "I'm on testosterone." },
  { role: 'assistant', content: 'I will keep that in mind for later recommendations.' }
];
for (let i = 0; i < 12; i++) {
  history.push({ role: 'user', content: 'Tell me more about recovery option ' + i + '.' + filler });
  history.push({ role: 'assistant', content: 'Dr. Seeds and Dr. Bachmeyer discuss recovery option ' + i + '.' + filler });
}
history.push({ role: 'user', content: 'What should I keep in mind before adding a recovery peptide?' });

const first = buildMemoryContext({
  rawMessages: history,
  knownFacts: facts.emptyFacts(),
  labs: [],
  activeStack: [{ name: 'BPC-157', status: 'taking', dose: '' }]
});
const sent = first.messages.map(function(message) { return String(message.content); }).join('\n');
assert(first.omittedCount > 0, 'long history did not omit older turns');
assert(sent.indexOf("I'm on testosterone") === -1, 'the TRT turn was still inside the model message window');
assert(first.prompt.indexOf('Testosterone (TRT)') !== -1, first.prompt);
assert(first.prompt.indexOf('Hematocrit') === -1, 'labs were invented');
assert(/earlier conversation summary/i.test(first.summary), first.summary);
assert(/testosterone/i.test(first.summary), 'omitted TRT turn was not summarized');
assert(first.prompt.indexOf('Never say you remembered') !== -1, 'memory instruction missing');

const second = buildMemoryContext({
  rawMessages: [
    { role: 'user', content: 'What should I keep in mind before adding a recovery peptide?' }
  ],
  knownFacts: first.knownFacts,
  labs: [],
  activeStack: []
});
const secondMessages = second.messages.map(function(message) { return String(message.content); }).join('\n');
assert(secondMessages.indexOf("I'm on testosterone") === -1, 'session 2 restated the original sentence');
assert(second.prompt.indexOf('Testosterone (TRT)') !== -1, 'session 2 prompt dropped TRT');
assert(second.reminder.indexOf('APPLY THESE FACTS IN THIS REPLY: Testosterone (TRT)') === 0, second.reminder);
assert(second.reminder.indexOf('name each of these') !== -1, second.reminder);
assert(second.messages[second.messages.length - 1].content.indexOf('recovery peptide') !== -1, 'session 2 dropped the new question');

const labsPrompt = buildMemoryContext({
  rawMessages: [{ role: 'user', content: 'Anything I should factor in?' }],
  knownFacts: facts.emptyFacts(),
  labs: [{
    date: '2026-02-01',
    biomarkers: [
      { name: 'Hematocrit', value: '52', unit: '%', flag: 'high' },
      { name: 'Sodium', value: '140', unit: 'mmol/L', flag: 'normal' }
    ]
  }]
});
assert(labsPrompt.prompt.indexOf('Hematocrit') !== -1, labsPrompt.prompt);
assert(labsPrompt.prompt.indexOf('Sodium') === -1, 'normal sodium was dumped into the prompt');

const short = partitionMessagesForModel([
  { role: 'user', content: 'Hello' },
  { role: 'assistant', content: 'Hi' },
  { role: 'user', content: 'Thanks' }
]);
assert(short.omitted.length === 0, 'a short chat dropped turns');
assert(short.messages.length === 3, 'a short chat changed length');
assert(short.messages[2].content === 'Thanks', 'a short chat changed text');

const rules = standingRules();
assert(rules.indexOf('PROTOCOL DISPLAY') !== -1, 'protocol rule removed');
assert(rules.indexOf('BUDGET AND ALTERNATIVES') !== -1, 'budget rule removed');
assert(rules.indexOf('Never invent doses') !== -1, 'dose rule removed');
assert(rules.indexOf('Do not present an Altura research-use-only item as something to take') !== -1, 'Altura rule removed');
assert(rules.indexOf('FDA-approved') !== -1, 'FDA rule removed');
assert(rules.indexOf('KNOWN FACTS') !== -1, 'known-facts rule missing');
assert(rules.indexOf('Never say you remembered') !== -1, 'do-not-invent-memory rule missing');
const note = buildChatGuidance({ messages: [{ role: 'user', content: 'What does BPC-157 do?' }], activeStack: [] }).turnNote;
assert(note.indexOf('MEMORY NOTE') !== -1, note);
assert(note.indexOf('Do not mention these notes') !== -1, note);
assert(note.indexOf('PROTOCOL NOTE: HIDE') !== -1, note);

const serverSource = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const jobSource = fs.readFileSync(path.join(ROOT, 'lib', 'chat-jobs.js'), 'utf8');
const chatSource = serverSource + '\n' + jobSource;
[
  'NEVER use the brand name "Greenstone"',
  'Do NOT mention the user\'s physician',
  'Do not go into RETA\'s pharmacology',
  'buildMemoryContext',
  'type: \'known_facts\'',
  'This list is private context. Do not repeat it in the answer unless the PROTOCOL NOTE says SHOW.',
  'guidance.standingRules',
  'guidance.turnNote'
].forEach(function(needle) {
  if (chatSource.indexOf(needle) === -1) fail('chat path missing ' + needle);
});

const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
[
  'src="/known-facts.js"',
  'id="known-facts-list"',
  'What Scout remembers',
  'peptideKnownFacts',
  'knownFacts: loadKnownFacts()',
  'labs: recentLabsPayload()',
  'Third-party research-use-only product (Altura). Not medical advice. Not for human consumption.',
  'localStorage.removeItem(\'peptideKnownFacts\')',
  'knownFacts: { version: 1, items: [], dismissed: [] }'
].forEach(function(needle) {
  if (html.indexOf(needle) === -1) fail('index.html missing ' + needle);
});

console.log('known facts smoke ok');
console.log('session 2 includes Testosterone (TRT) without the user restating it');
