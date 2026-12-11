// Recognized supplements and peptides in a reply, and the opt-in add chip.
// Safe to load in the browser and in Node. Nothing is added by rendering a chip.
(function(root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.StackChips = api;
})(typeof window !== 'undefined' ? window : globalThis, function() {
  var AMBIGUOUS = {
    glow: 1, summit: 1, sunset: 1, reforge: 1, traverse: 1, basecamp: 1, riptide: 1, everest: 1, vip: 1
  };

  var ADD_STOP = {
    it: 1, this: 1, that: 1, them: 1, these: 1, those: 1, some: 1, the: 1, a: 1, an: 1,
    my: 1, please: 1, also: 1, just: 1, your: 1, to: 1, stack: 1, protocol: 1, routine: 1
  };

  // Longer aliases are listed first so "magnesium glycinate" wins over "magnesium".
  var BUILTIN = [
    { name: 'Magnesium glycinate', aliases: ['magnesium bisglycinate', 'magnesium glycinate'] },
    { name: 'Magnesium citrate', aliases: ['magnesium citrate'] },
    { name: 'Magnesium threonate', aliases: ['magnesium l-threonate', 'magnesium threonate'] },
    { name: 'Magnesium', aliases: ['magnesium'] },
    { name: 'Ferrous bisglycinate', aliases: ['ferrous bisglycinate'] },
    { name: 'Ferrous sulfate', aliases: ['ferrous sulphate', 'ferrous sulfate'] },
    { name: 'Iron', aliases: ['iron'] },
    { name: 'Vitamin D', aliases: ['cholecalciferol', 'vitamin d3', 'vitamin d'] },
    { name: 'Vitamin C', aliases: ['ascorbic acid', 'vitamin c'] },
    { name: 'Vitamin B12', aliases: ['vitamin b-12', 'vitamin b12', 'cobalamin'] },
    { name: 'Vitamin K2', aliases: ['vitamin k2'] },
    { name: 'Omega-3', aliases: ['omega-3s', 'omega-3', 'omega 3', 'fish oil'] },
    { name: 'Zinc', aliases: ['zinc'] },
    { name: 'Creatine', aliases: ['creatine'] },
    { name: 'NAD+', aliases: ['nad plus', 'nad+'] },
    { name: 'CoQ10', aliases: ['coenzyme q10', 'coq10'] },
    { name: 'BPC-157', aliases: ['bpc 157', 'bpc-157', 'bpc157'] },
    { name: 'TB-500', aliases: ['tb 500', 'tb-500', 'tb500'] },
    { name: 'CJC-1295', aliases: ['cjc 1295', 'cjc-1295', 'cjc1295'] },
    { name: 'Ipamorelin', aliases: ['ipamorelin'] },
    { name: 'Tesamorelin', aliases: ['tesamorelin'] },
    { name: 'Sermorelin', aliases: ['sermorelin'] },
    { name: 'GHK-Cu', aliases: ['ghk cu', 'ghk-cu', 'ghkcu'] },
    { name: 'Epitalon', aliases: ['epithalon', 'epitalon'] },
    { name: 'Thymosin alpha-1', aliases: ['thymosin alpha 1', 'thymosin alpha-1', 'ta-1'] },
    { name: 'MOTS-c', aliases: ['mots c', 'mots-c', 'motsc'] },
    { name: 'SS-31', aliases: ['ss 31', 'ss-31', 'elamipretide'] },
    { name: 'AOD-9604', aliases: ['aod 9604', 'aod-9604'] },
    { name: 'Semax', aliases: ['semax'] },
    { name: 'Selank', aliases: ['selank'] },
    { name: 'PT-141', aliases: ['bremelanotide', 'pt 141', 'pt-141'] },
    { name: 'Melanotan', aliases: ['melanotan ii', 'melanotan 2', 'melanotan'] },
    { name: 'Kisspeptin', aliases: ['kisspeptin'] },
    { name: 'MK-677', aliases: ['ibutamoren', 'mk 677', 'mk-677'] },
    { name: 'Hexarelin', aliases: ['hexarelin'] },
    { name: 'LL-37', aliases: ['ll 37', 'll-37'] },
    { name: 'KPV', aliases: ['kpv'] },
    { name: 'ARA-290', aliases: ['ara 290', 'ara-290'] },
    { name: 'IGF-1', aliases: ['igf 1', 'igf-1'] },
    { name: 'Retatrutide', aliases: ['retatrutide', 'reta'] },
    { name: 'Semaglutide', aliases: ['semaglutide'] },
    { name: 'Tirzepatide', aliases: ['tirzepatide'] }
  ];

  function lettersOnly(value) {
    return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function aliasText(alias) {
    if (alias && typeof alias === 'object') return String(alias.text || '');
    return String(alias || '');
  }

  function aliasSensitive(alias) {
    if (alias && typeof alias === 'object' && alias.sensitive) return true;
    return !!AMBIGUOUS[lettersOnly(aliasText(alias))];
  }

  function userAskedToAdd(text) {
    var t = String(text || '');
    if (/\bshould i\b/i.test(t)) return false;
    if (/\bwhat if\b/i.test(t)) return false;
    if (/\b(?:do you think|would it|is it worth)\b/i.test(t)) return false;
    return /\b(?:please\s+)?(?:add|put)\s+\S[\s\S]{0,80}?\s+(?:to|on|into)\s+(?:my\s+)?(?:stack|protocol|routine)\b/i.test(t);
  }

  function titleCase(text) {
    return String(text || '').replace(/\w\S*/g, function(word) {
      if (/[0-9]/.test(word) || /[A-Z]/.test(word.slice(1))) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    });
  }

  function cleanAddFragment(raw) {
    var text = String(raw || '').replace(/^["'“”]+|["'“”]+$/g, '').trim();
    text = text.replace(/^(?:please|also|just)\s+/i, '').trim();
    text = text.replace(/^(?:a|an|the|some|my)\s+/i, '').trim();
    text = text.replace(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|µg|ug|iu|ml|g)\b/gi, '').replace(/\s+/g, ' ').trim();
    text = text.replace(/[.?!,;:]+$/g, '').trim();
    if (!text || text.length > 40) return '';
    var words = text.split(/\s+/).filter(Boolean);
    if (!words.length || words.length > 4) return '';
    if (words.every(function(word) { return ADD_STOP[word.toLowerCase().replace(/[^a-z0-9]/g, '')]; })) return '';
    if (!/[A-Za-z]/.test(text)) return '';
    return text;
  }

  function findSpans(text, alias, sensitive) {
    var flags = sensitive ? 'g' : 'gi';
    var body = escapeRegExp(alias);
    if (lettersOnly(alias) === 'iron') body += '(?![-\\s]*(?:rich|containing|clad|ore)\\b)';
    var re = new RegExp('(^|[^A-Za-z0-9])(' + body + ')(?![A-Za-z0-9])', flags);
    var spans = [];
    var match;
    while ((match = re.exec(text))) {
      var start = match.index + match[1].length;
      spans.push({ start: start, end: start + match[2].length });
      if (match.index === re.lastIndex) re.lastIndex += 1;
    }
    return spans;
  }

  function inUrl(text, start, end) {
    var from = Math.max(0, start - 80);
    var slice = text.slice(from, end);
    var rel = start - from;
    var url = /https?:\/\/[^\s)]+/gi;
    var match;
    while ((match = url.exec(slice))) {
      var urlStart = match.index;
      var urlEnd = match.index + match[0].length;
      if (rel < urlEnd && end - from > urlStart) return true;
    }
    return false;
  }

  function itemKey(item) {
    return lettersOnly(item && item.name);
  }

  function pushMatcher(matchers, item, alias) {
    var text = aliasText(alias).replace(/\s+/g, ' ').trim();
    if (text.length < 3 || text.length > 80) return;
    if (!/[A-Za-z]/.test(text)) return;
    matchers.push({
      alias: text,
      sensitive: aliasSensitive(alias),
      length: text.length,
      item: item
    });
  }

  function catalogItem(extra) {
    if (!extra || typeof extra.name !== 'string' || !extra.name.trim()) return null;
    return {
      name: extra.name.replace(/\s+/g, ' ').trim(),
      source: extra.source || '',
      sourceLabel: extra.sourceLabel || '',
      disclaimer: extra.disclaimer || '',
      aliases: Array.isArray(extra.aliases) && extra.aliases.length ? extra.aliases : [extra.name]
    };
  }

  function findStackItemMentions(text, extras) {
    var source = String(text || '');
    if (!source.trim()) return [];
    var matchers = [];
    var byKey = {};
    (extras || []).forEach(function(extra) {
      var item = catalogItem(extra);
      if (!item) return;
      var key = itemKey(item);
      if (!key || byKey[key]) return;
      byKey[key] = item;
      item.aliases.forEach(function(alias) { pushMatcher(matchers, item, alias); });
    });
    BUILTIN.forEach(function(entry) {
      var key = lettersOnly(entry.name);
      if (byKey[key]) return;
      var item = { name: entry.name, source: '', sourceLabel: '', disclaimer: '', aliases: entry.aliases };
      byKey[key] = item;
      entry.aliases.forEach(function(alias) { pushMatcher(matchers, item, alias); });
    });
    matchers.sort(function(a, b) { return b.length - a.length; });
    var hits = [];
    matchers.forEach(function(matcher) {
      findSpans(source, matcher.alias, matcher.sensitive).forEach(function(span) {
        if (inUrl(source, span.start, span.end)) return;
        hits.push({
          start: span.start,
          end: span.end,
          item: matcher.item
        });
      });
    });
    hits.sort(function(a, b) {
      return (b.end - b.start) - (a.end - a.start) || a.start - b.start;
    });
    var kept = [];
    hits.forEach(function(hit) {
      var overlaps = kept.some(function(other) {
        return hit.start < other.end && hit.end > other.start;
      });
      if (!overlaps) kept.push(hit);
    });
    kept.sort(function(a, b) { return a.start - b.start; });
    var mentions = [];
    var seen = {};
    kept.forEach(function(hit) {
      var key = itemKey(hit.item);
      if (!key || seen[key]) return;
      seen[key] = true;
      mentions.push({
        name: hit.item.name,
        start: hit.start,
        end: hit.end,
        source: hit.item.source || '',
        sourceLabel: hit.item.sourceLabel || '',
        disclaimer: hit.item.disclaimer || ''
      });
    });
    return mentions;
  }

  function canonicalAddName(raw) {
    var text = cleanAddFragment(raw);
    if (!text) return '';
    var mentions = findStackItemMentions(text, []);
    for (var i = 0; i < mentions.length; i++) {
      if (text.slice(mentions[i].start, mentions[i].end).toLowerCase() === text.toLowerCase()) return mentions[i].name;
    }
    return titleCase(text);
  }

  function explicitAddNames(text) {
    if (!userAskedToAdd(text)) return [];
    var re = /\b(?:please\s+)?(?:add|put)\s+(.+?)\s+(?:to|on|into)\s+(?:my\s+)?(?:stack|protocol|routine)\b/gi;
    var names = [];
    var seen = {};
    var match;
    while ((match = re.exec(String(text || '')))) {
      String(match[1] || '').split(/\s*(?:,|&|\band\b|\bplus\b)\s*/i).forEach(function(part) {
        var name = canonicalAddName(part);
        var key = lettersOnly(name);
        if (!name || !key || seen[key]) return;
        seen[key] = true;
        names.push(name);
      });
      if (match.index === re.lastIndex) re.lastIndex += 1;
    }
    return names.slice(0, 8);
  }

  function formatPlain(text) {
    var t = String(text || '');
    t = t.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^\)]+)\)/g, '<a href="$2" target="_blank">$1</a>');
    t = t.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank">$1</a>');
    t = t.replace(/\n\n/g, '<br><br>');
    t = t.replace(/\n/g, '<br>');
    return t;
  }

  function chipButton(item) {
    var name = item.name;
    return '<button type="button" class="add-stack-chip" data-add-name="' + escapeHtml(name) +
      '" data-add-source="' + escapeHtml(item.source || '') +
      '" data-add-label="' + escapeHtml(item.sourceLabel || '') +
      '" data-add-disclaimer="' + escapeHtml(item.disclaimer || '') +
      '" aria-label="' + escapeHtml('Add ' + name + ' to stack') + '">+ Add to stack</button>';
  }

  function chipInsertAt(text, end) {
    if (text.slice(end, end + 2) === '**') return end + 2;
    return end;
  }

  function pairStart(text, start) {
    if (text.slice(start - 2, start) === '**') return start - 2;
    return start;
  }

  function renderReply(text, extras) {
    var source = String(text || '');
    var mentions = findStackItemMentions(source, extras);
    if (!mentions.length) return formatPlain(source);
    var marked = '';
    var cursor = 0;
    mentions.forEach(function(mention, index) {
      var at = chipInsertAt(source, mention.end);
      var from = pairStart(source, mention.start);
      if (from < cursor) from = cursor;
      marked += source.slice(cursor, from);
      marked += '<span class="add-stack-pair">' + source.slice(from, at) + '\uE000CHIP' + index + '\uE001</span>';
      cursor = at;
    });
    marked += source.slice(cursor);
    var html = formatPlain(marked);
    mentions.forEach(function(mention, index) {
      html = html.split('\uE000CHIP' + index + '\uE001').join(chipButton(mention));
    });
    return html;
  }

  return {
    userAskedToAdd: userAskedToAdd,
    explicitAddNames: explicitAddNames,
    findStackItemMentions: findStackItemMentions,
    renderReply: renderReply,
    formatPlain: formatPlain
  };
});
