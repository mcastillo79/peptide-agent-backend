#!/usr/bin/env node
// Step 1 Continue stays pinned under the goal list, and a missed restore
// points a new person back to that path.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

function fail(message) {
  console.error('FAIL ' + message);
  process.exit(1);
}

function between(start, end) {
  const from = html.indexOf(start);
  const to = html.indexOf(end, from === -1 ? 0 : from + start.length);
  if (from === -1 || to === -1) fail('could not slice ' + start + ' .. ' + end);
  return html.slice(from, to);
}

const NEW_LINE = 'New here? Pick a goal below and tap Continue to get started.';
const RESTORE_MISS = 'No saved account found for that email. New to Scout? Tap Back, pick a goal and tap Continue.';
const DISCLAIMER = 'Not medical advice. All information is hypothetical and for educational purposes only. Always consult a licensed physician.';

const step1 = between('id="quiz-step-1"', 'id="quiz-step-2"');
const step2 = between('id="quiz-step-2"', 'id="quiz-step-3"');
const step3 = between('id="quiz-step-3"', 'id="intake-restore"');

if (step1.indexOf(NEW_LINE) === -1) fail('new-user line missing');
const signinAt = step1.indexOf('id="intake-signin"');
const newAt = step1.indexOf('id="intake-new"');
const goalsAt = step1.indexOf('id="goal-pills"');
if (signinAt === -1 || newAt === -1 || goalsAt === -1) fail('step 1 markers missing');
if (!(signinAt < newAt && newAt < goalsAt)) fail('new-user line is not above the primary goal list');
if (step1.indexOf('Already have an account? Sign in with your email') === -1) fail('sign-in label changed');
if (step1.indexOf('onclick="showRestorePanel(false)"') === -1) fail('sign-in action changed');

function footerContains(step, needle, label) {
  const foot = step.indexOf('class="quiz-step-foot"');
  const bodyEnd = step.indexOf('class="quiz-step-body"');
  if (foot === -1 || bodyEnd === -1) fail(label + ' is missing a scrolling body or pinned footer');
  if (step.indexOf(needle) === -1) fail(label + ' is missing ' + needle);
  if (step.indexOf(needle) < foot) fail(label + ' action is not in the pinned footer');
}

footerContains(step1, 'onclick="quizNext(2)"', 'step 1');
footerContains(step1, '>Continue<', 'step 1');
footerContains(step2, 'onclick="quizNext(3)"', 'step 2');
footerContains(step2, 'onclick="quizBack(1)"', 'step 2');
footerContains(step3, 'onclick="saveIntake()"', 'step 3');
footerContains(step3, 'onclick="skipIntake()"', 'step 3');
footerContains(step3, 'onclick="quizBack(2)"', 'step 3');

if (html.indexOf('Choose a primary goal to continue.') === -1) fail('goal validation missing');
if (html.indexOf(RESTORE_MISS) === -1) fail('restore hint missing');
if (html.indexOf('Double check you typed it exactly as before.') !== -1) fail('old restore dead-end still present');
if (html.indexOf(DISCLAIMER) === -1) fail('disclaimer missing');
if (between('id="intake-disclaimer"', 'id="quiz-step-1"').indexOf(DISCLAIMER) === -1) fail('intake disclaimer changed');

const signinCssStart = html.indexOf('#intake-signin {');
const signinCssEnd = html.indexOf('#intake-signin:hover');
if (signinCssStart === -1 || signinCssEnd <= signinCssStart) fail('sign-in style missing');
const signinCss = html.slice(signinCssStart, signinCssEnd);
if (signinCss.indexOf('2px solid var(--accent)') !== -1) fail('sign-in still looks like the primary button');
if (signinCss.indexOf('var(--text-soft)') === -1 || signinCss.indexOf('1px solid var(--border-col)') === -1) {
  fail('sign-in is not visually secondary');
}
if (!/\.quiz-step-foot\s*\{[^}]*flex-shrink:\s*0/.test(html)) fail('footer is not pinned');
if (!/\.quiz-step-body\s*\{[^}]*overflow-y:\s*auto/.test(html)) fail('goal list does not scroll');
if (!/\.quiz-top,\s*#quiz-track,\s*#quiz-error,\s*#intake-restore\s*\{\s*flex-shrink:\s*0/.test(html)) {
  fail('restore link is no longer pinned');
}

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

console.log('intake continue smoke ok');
