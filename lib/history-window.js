// Messages sent to the model. Saved history in the browser and Firebase stays intact.
// The first exchange is kept, then the most recent turns that fit. Everything
// between them is returned as `omitted` so the caller can summarize it instead
// of dropping it on the floor.

const HISTORY_CHAR_BUDGET = 60000;
const CONTEXT_PAIR_CHAR_CAP = 20000;

function plainText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map(part => {
    if (typeof part === 'string') return part;
    if (part && typeof part.text === 'string') return part.text;
    return '';
  }).join(' ');
}

function messageChars(message) {
  if (!message) return 0;
  if (typeof message.content === 'string') return message.content.length;
  try {
    return JSON.stringify(message.content).length;
  } catch (err) {
    return 0;
  }
}

function hasMessageContent(content) {
  if (typeof content === 'string') return content.trim().length > 0;
  if (!Array.isArray(content) || content.length === 0) return false;
  return content.some(part => {
    if (typeof part === 'string') return part.trim().length > 0;
    if (!part || typeof part !== 'object') return false;
    if (part.type && part.type !== 'text') return true;
    return typeof part.text === 'string' && part.text.trim().length > 0;
  });
}

function mergeConsecutive(messages) {
  const merged = [];
  messages.forEach(message => {
    const prev = merged[merged.length - 1];
    const ids = message._ids || [];
    if (prev && prev.role === message.role) {
      const prevText = typeof prev.content === 'string' ? prev.content : plainText(prev.content);
      const nextText = typeof message.content === 'string' ? message.content : plainText(message.content);
      prev.content = prevText + '\n\n' + nextText;
      prev._ids = (prev._ids || []).concat(ids);
    } else {
      merged.push({ role: message.role, content: message.content, _ids: ids.slice() });
    }
  });
  return merged;
}

function capMessage(message, maxChars, keep) {
  const copy = { role: message.role, content: message.content, _ids: (message._ids || []).slice() };
  if (maxChars < 1) maxChars = 1;
  if (messageChars(copy) <= maxChars) return copy;
  if (typeof copy.content !== 'string') {
    copy.content = copy.role === 'assistant' ? '[truncated]' : '[Earlier message truncated for length.]';
    return copy;
  }
  const marker = keep === 'end' ? '[…]\n' : '\n[…]';
  if (maxChars <= marker.length + 1) {
    copy.content = keep === 'end' ? copy.content.slice(-maxChars) : copy.content.slice(0, maxChars);
    return copy;
  }
  const room = maxChars - marker.length;
  copy.content = keep === 'end'
    ? marker + copy.content.slice(copy.content.length - room)
    : copy.content.slice(0, room) + marker;
  return copy;
}

function capContextPair(first, second, cap) {
  const limit = cap || CONTEXT_PAIR_CHAR_CAP;
  let a = { role: first.role, content: first.content, _ids: (first._ids || []).slice() };
  let b = { role: second.role, content: second.content, _ids: (second._ids || []).slice() };
  if (messageChars(a) + messageChars(b) <= limit) return [a, b];
  const replyBudget = Math.min(messageChars(b), 4000);
  const userBudget = Math.max(500, limit - replyBudget);
  if (messageChars(a) > userBudget) a = capMessage(a, Math.min(userBudget, limit - 200), 'start');
  const left = limit - messageChars(a);
  if (messageChars(b) > left) b = capMessage(b, Math.max(200, left), 'start');
  return [a, b];
}

function totalChars(messages) {
  return messages.reduce((sum, message) => sum + messageChars(message), 0);
}

function takeFittingSuffix(messages, budget) {
  const picked = [];
  let used = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const len = messageChars(messages[i]);
    if (!picked.length) {
      const message = len > budget ? capMessage(messages[i], budget, 'end') : messages[i];
      picked.unshift(message);
      used += messageChars(message);
      continue;
    }
    if (used + len > budget) break;
    picked.unshift(messages[i]);
    used += len;
  }
  return picked;
}

function selectRecent(rest, budget) {
  if (!rest.length) return [];
  const room = budget < 1 ? 1 : budget;
  let lastUserIndex = -1;
  for (let i = rest.length - 1; i >= 0; i--) {
    if (rest[i].role === 'user') {
      lastUserIndex = i;
      break;
    }
  }
  if (lastUserIndex === -1) return takeFittingSuffix(rest, room);

  const original = rest[lastUserIndex];
  const latest = messageChars(original) > room ? capMessage(original, room, 'end') : original;
  let remaining = room - messageChars(latest);
  const keptAfter = [];
  for (let i = lastUserIndex + 1; i < rest.length; i++) {
    const len = messageChars(rest[i]);
    if (len > remaining) break;
    keptAfter.push(rest[i]);
    remaining -= len;
  }
  const keptBefore = [];
  for (let i = lastUserIndex - 1; i >= 0; i--) {
    const len = messageChars(rest[i]);
    if (len > remaining) break;
    keptBefore.unshift(rest[i]);
    remaining -= len;
  }
  return keptBefore.concat([latest], keptAfter);
}

function joinHeadAndTail(head, tail) {
  let next = tail.slice();
  if (head.length && next.length && head[head.length - 1].role === next[0].role && next.length > 1) {
    next = next.slice(1);
  }
  const combined = mergeConsecutive(head.concat(next));
  if (totalChars(combined) <= HISTORY_CHAR_BUDGET || !combined.length) return combined;
  const last = combined[combined.length - 1];
  const others = totalChars(combined) - messageChars(last);
  if (others < HISTORY_CHAR_BUDGET) {
    combined[combined.length - 1] = capMessage(last, HISTORY_CHAR_BUDGET - others, 'end');
  }
  return combined;
}

function publicMessage(message) {
  return { role: message.role, content: message.content };
}

function partitionMessagesForModel(raw) {
  if (!Array.isArray(raw)) return { messages: [], omitted: [] };
  const cleaned = [];
  raw.forEach(message => {
    if (!message || typeof message !== 'object') return;
    if (message.role !== 'user' && message.role !== 'assistant') return;
    if (!hasMessageContent(message.content)) return;
    cleaned.push({ role: message.role, content: message.content, _ids: [cleaned.length] });
  });

  let messages = mergeConsecutive(cleaned);
  while (messages.length && messages[0].role !== 'user') messages.shift();
  if (!messages.length) return { messages: [], omitted: [] };

  let head = [];
  let rest = messages;
  if (messages.length >= 2) {
    head = capContextPair(messages[0], messages[1]);
    rest = messages.slice(2);
  }

  const budget = Math.max(1, HISTORY_CHAR_BUDGET - totalChars(head));
  let combined = joinHeadAndTail(head, selectRecent(rest, budget));
  while (combined.length && combined[0].role !== 'user') combined.shift();
  combined = combined.filter(message => hasMessageContent(message.content));

  const kept = new Set();
  combined.forEach(message => {
    (message._ids || []).forEach(id => kept.add(id));
  });
  const omitted = cleaned.filter(message => !kept.has(message._ids[0])).map(publicMessage);
  return {
    messages: combined.map(publicMessage),
    omitted: omitted
  };
}

function prepareMessagesForModel(raw) {
  return partitionMessagesForModel(raw).messages;
}

module.exports = {
  HISTORY_CHAR_BUDGET: HISTORY_CHAR_BUDGET,
  CONTEXT_PAIR_CHAR_CAP: CONTEXT_PAIR_CHAR_CAP,
  plainText: plainText,
  totalChars: totalChars,
  prepareMessagesForModel: prepareMessagesForModel,
  partitionMessagesForModel: partitionMessagesForModel
};
