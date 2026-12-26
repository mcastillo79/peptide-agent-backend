const OUTPUT_TOKEN_FLOOR = 8000;
const OUTPUT_TOKEN_CEILING = 16000;
const MAX_ROUNDS = 3;
const CONTINUE_NOTE = 'Continue from the exact character where you stopped. Output only the rest of the same answer, with no introduction and no repetition. If you stopped mid-word, finish that word first.';

function outputTokenBudget(requested) {
  const n = Number(requested);
  const chosen = Number.isFinite(n) && n > 0 ? Math.floor(n) : OUTPUT_TOKEN_FLOOR;
  return Math.max(OUTPUT_TOKEN_FLOOR, Math.min(chosen, OUTPUT_TOKEN_CEILING));
}

function withContinuation(messages, partial) {
  return (Array.isArray(messages) ? messages : []).concat([
    { role: 'assistant', content: String(partial || '') },
    { role: 'user', content: CONTINUE_NOTE }
  ]);
}

// Reads one or more model streams into the same session. A length stop starts
// another round from the text so far. The session is finalized once, after
// the model stops for a reason other than length or the round limit is hit.
async function streamAnswer(session, openRound, messages) {
  const original = Array.isArray(messages) ? messages : [];
  let convo = original;
  let stop = '';
  if (!session || typeof session.readUpstream !== 'function') {
    throw new Error('Missing chat session');
  }
  for (let round = 0; round < MAX_ROUNDS; round++) {
    let upstream = null;
    try {
      upstream = await openRound(convo, round);
    } catch (err) {
      const message = err && err.message ? err.message : err;
      console.error('Chat round failed:', String(message).replace(/key=[^&\s]+/gi, 'key=redacted'));
      upstream = null;
    }
    if (!upstream) {
      stop = 'error';
      break;
    }
    stop = await session.readUpstream(upstream);
    console.log('[chat] round=' + (round + 1) + ' stop=' + (stop || 'end') + ' chars=' + session.getRaw().length);
    if (stop === 'cancelled' || session.getStatus() === 'cancelled') {
      return session.finished;
    }
    if (stop !== 'max_tokens' || !session.getRaw()) break;
    if (round + 1 >= MAX_ROUNDS) break;
    convo = withContinuation(original, session.getRaw());
  }
  const state = session.getStatus();
  if (state !== 'complete' && state !== 'error' && state !== 'cancelled') {
    const lengthStop = stop === 'max_tokens' || session.getStopReason() === 'max_tokens';
    session.finish({ allowTruncated: lengthStop || stop === 'error' });
  }
  return session.finished;
}

module.exports = {
  OUTPUT_TOKEN_FLOOR: OUTPUT_TOKEN_FLOOR,
  OUTPUT_TOKEN_CEILING: OUTPUT_TOKEN_CEILING,
  MAX_ROUNDS: MAX_ROUNDS,
  CONTINUE_NOTE: CONTINUE_NOTE,
  outputTokenBudget: outputTokenBudget,
  withContinuation: withContinuation,
  streamAnswer: streamAnswer
};
