#!/usr/bin/env node
// A shorter cloud copy must not erase messages that exist only on the device,
// and a shorter device copy must not erase the cloud copy.

const fs = require('fs');
const path = require('path');
const { mergeHistories, messageKey, applyRetracts } = require('../lib/transcript');

function fail(message) {
  console.error('FAIL ' + message);
  process.exit(1);
}

function assert(condition, message) {
  if (!condition) fail(message);
}

function msg(role, content) {
  return { role: role, content: content };
}

const legacy = [
  msg('user', 'My profile: Name: Mike.'),
  msg('assistant', 'Welcome back.'),
  msg('user', 'I had a visit on Monday.'),
  msg('assistant', 'Noted.')
];
const local = legacy.concat([
  msg('user', 'Where can I source HCG?'),
  msg('assistant', 'Ask the prescribing physician.')
]);
const grown = mergeHistories(local, legacy, []);
assert(grown.messages.length === 6, 'local tail was dropped: ' + grown.messages.length);
assert(grown.pending.length === 2, 'pending count ' + grown.pending.length);
assert(grown.messages[4].content === 'Where can I source HCG?');
assert(grown.messages[5].content.indexOf('prescribing physician') !== -1);

const shrunkLocal = legacy.slice(0, 2);
const keptCloud = mergeHistories(shrunkLocal, legacy, []);
assert(keptCloud.messages.length === 4, 'cloud history was shrunk to the device copy');
assert(keptCloud.pending.length === 0, 'device prefix was uploaded again');

const tail = [{ role: 'user', content: 'Saved after the account document filled up.', seq: 10, id: 'm1' }];
const withTail = mergeHistories(shrunkLocal, legacy, tail);
assert(withTail.messages.length === 5, 'transcript tail missing');
assert(withTail.messages[4].id === 'm1');
assert(withTail.pending.length === 0);

const again = mergeHistories(withTail.messages, legacy, tail);
assert(again.messages.length === 5, 'merge duplicated messages');
assert(again.pending.length === 0, 'already stored tail was pending');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
assert(html.indexOf('mergeHistories') !== -1, 'page does not merge histories');
assert(html.indexOf("reason: 'message'") !== -1, 'page does not store new messages as snapshot records');
assert(html.indexOf("where('reason', '==', 'message')") !== -1, 'page does not load saved messages');
function sliceFn(source, start, end) {
  var from = source.indexOf(start);
  var to = source.indexOf(end, from + start.length);
  if (from === -1 || to === -1) fail('missing ' + start);
  return source.slice(from, to);
}
var autoSave = sliceFn(html, 'function saveConversationAuto', 'function writeSnapshot');
var emailSave = sliceFn(html, 'function saveEmailAndConversation', 'var pendingFiles');
assert(autoSave.indexOf('messages:') === -1, 'auto-save still replaces the cloud transcript');
assert(emailSave.indexOf('messages:') === -1, 'email save still replaces the cloud transcript');

const same = messageKey(msg('user', 'hello'));
assert(same === messageKey(msg('user', 'hello')));
assert(same !== messageKey(msg('assistant', 'hello')));
assert(same !== messageKey(msg('user', 'hello!')));

const kept = applyRetracts([
  { id: 'u1', role: 'user', content: 'Keep me' },
  { id: 'u2', role: 'user', content: 'Typo mesage' },
  { id: 'a2', role: 'assistant', content: 'Partial reply' }
], [{ messageIds: ['u2', 'a2'] }]);
assert(kept.length === 1, 'retract left ' + kept.length + ' messages');
assert(kept[0].id === 'u1', 'retract dropped the wrong message');
assert(html.indexOf('applyRetracts') !== -1, 'page does not apply history retracts');
assert(html.indexOf("reason: 'retract'") !== -1, 'page does not persist retract records');

console.log('transcript smoke ok');
