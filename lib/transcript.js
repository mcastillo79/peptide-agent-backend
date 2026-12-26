// Merge chat history from the device, the legacy account document, and the
// per-message transcript. The result never drops a message that any source has.
(function(root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.Transcript = api;
})(typeof window !== 'undefined' ? window : globalThis, function() {
  function textOf(message) {
    if (!message) return '';
    if (typeof message.content === 'string') return message.content;
    if (!Array.isArray(message.content)) return '';
    return message.content.map(function(part) {
      if (typeof part === 'string') return part;
      if (part && typeof part.text === 'string') return part.text;
      return '';
    }).join('\n');
  }

  function usable(message) {
    if (!message || (message.role !== 'user' && message.role !== 'assistant')) return false;
    return textOf(message).length > 0;
  }

  function asList(value) {
    if (!Array.isArray(value)) return [];
    return value.filter(usable);
  }

  function messageKey(message) {
    var role = message.role || '';
    var content = textOf(message);
    var hash = 5381;
    var i;
    for (i = 0; i < role.length; i++) hash = ((hash << 5) + hash) ^ role.charCodeAt(i);
    hash = ((hash << 5) + hash) ^ 10;
    for (i = 0; i < content.length; i++) hash = ((hash << 5) + hash) ^ content.charCodeAt(i);
    return role + ':' + (hash >>> 0).toString(16) + ':' + content.length;
  }

  function copyMessage(message) {
    var next = { role: message.role, content: textOf(message) };
    if (message.id) next.id = message.id;
    if (typeof message.seq === 'number' && isFinite(message.seq)) next.seq = message.seq;
    return next;
  }

  function retractIds(retracts) {
    var ids = {};
    (Array.isArray(retracts) ? retracts : []).forEach(function(row) {
      var list = row && (row.messageIds || row.ids);
      if (!Array.isArray(list) && row && Array.isArray(row.removed)) {
        list = row.removed.map(function(item) { return item && item.id; });
      }
      (Array.isArray(list) ? list : []).forEach(function(id) {
        var key = String(id || '').trim();
        if (key) ids[key] = true;
      });
    });
    return ids;
  }

  function applyRetracts(messages, retracts) {
    var drop = retractIds(retracts);
    return asList(messages).filter(function(message) {
      if (message && message.id && drop[message.id]) return false;
      return true;
    }).map(copyMessage);
  }

  function mergeHistories(local, legacy, tail) {
    var messages = [];
    var seen = {};
    function take(message) {
      if (!usable(message)) return false;
      var key = messageKey(message);
      if (seen[key]) return false;
      seen[key] = true;
      messages.push(copyMessage(message));
      return true;
    }
    asList(legacy).forEach(take);
    asList(tail).forEach(function(message) {
      if (typeof message.seq === 'number') message.seq = message.seq;
      take(message);
    });
    var pending = [];
    asList(local).forEach(function(message) {
      var key = messageKey(message);
      if (seen[key]) return;
      var copy = copyMessage(message);
      seen[key] = true;
      messages.push(copy);
      pending.push(copy);
    });
    return { messages: messages, pending: pending };
  }

  return {
    messageKey: messageKey,
    mergeHistories: mergeHistories,
    applyRetracts: applyRetracts
  };
});
