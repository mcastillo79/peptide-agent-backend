// Commit a resumed assistant reply once, and ignore in-progress job snapshots
// when rebuilding chat history. Partials stay out of the transcript.
(function(root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ResumeHistory = api;
})(typeof window !== 'undefined' ? window : globalThis, function() {
  function textOf(message) {
    if (!message) return '';
    if (typeof message.content === 'string') return message.content;
    return '';
  }

  function commitAssistant(hist, message) {
    var list = Array.isArray(hist) ? hist : [];
    var content = textOf(message);
    if (!message || message.role !== 'assistant' || !content) return { hist: list, added: false };
    var i;
    if (message.id) {
      for (i = 0; i < list.length; i++) {
        if (list[i] && list[i].id === message.id) return { hist: list, added: false };
      }
    }
    for (i = list.length - 1; i >= 0; i--) {
      if (!list[i]) continue;
      if (list[i].role === 'assistant' && textOf(list[i]) === content) return { hist: list, added: false };
      if (list[i].role === 'user') break;
    }
    list.push({
      id: message.id || ('m' + Date.now().toString(36)),
      role: 'assistant',
      content: content,
      seq: typeof message.seq === 'number' && isFinite(message.seq) ? message.seq : Date.now()
    });
    return { hist: list, added: true };
  }

  function visibleTranscript(rows) {
    var messages = [];
    (Array.isArray(rows) ? rows : []).forEach(function(row) {
      if (!row || row.reason !== 'message' || !Array.isArray(row.messages)) return;
      row.messages.forEach(function(item) {
        if (!item || !item.content || (item.role !== 'user' && item.role !== 'assistant')) return;
        messages.push({
          id: item.id,
          role: item.role,
          content: item.content,
          seq: item.seq
        });
      });
    });
    return messages;
  }

  function mergeStreamText(local, remote, done) {
    var current = String(local || '');
    var next = String(remote || '');
    if (done) return next || current;
    if (!current) return next;
    if (!next) return current;
    if (next.indexOf(current) === 0) return next;
    if (current.indexOf(next) === 0) return current;
    return next.length >= current.length ? next : current;
  }

  return {
    commitAssistant: commitAssistant,
    visibleTranscript: visibleTranscript,
    mergeStreamText: mergeStreamText
  };
});
