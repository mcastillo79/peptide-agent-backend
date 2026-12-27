// Stack items parsed from a routine-style reply.
// Side-effect, expectation, instruction, and schedule labels are not items.
(function(root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.RoutineStack = api;
})(typeof window !== 'undefined' ? window : globalThis, function() {
  var SECTION_SKIP = [
    /what\s+to\s+expect/,
    /side[\s-]+effects?/,
    /\bunlikely\b/,
    /\bpossible\b/,
    /\bwarnings?\b/,
    /\bcaution\b/,
    /\brisks?\b/,
    /\bbenefits?\b/,
    /\bbest\s+for\b/,
    /\bpros\b/,
    /\bcons\b/,
    /\bnotes?\b/,
    /\btips?\b/,
    /\bsigns?\b/,
    /\bsymptoms?\b/,
    /\bavoid\b/,
    /\bif\s+you\b/,
    /\btroubleshoot/,
    /\breconstitution\b/,
    /\bstorage\b/,
    /\bwhy\b/,
    /how\s+it\s+works/,
    /\bsummary\b/,
    /\bsources?\b/
  ];

  var GENERIC_LABELS = {
    'best for': 1,
    pros: 1,
    cons: 1,
    note: 1,
    notes: 1,
    tip: 1,
    tips: 1,
    goal: 1,
    goals: 1,
    why: 1,
    how: 1,
    when: 1,
    cost: 1,
    costs: 1,
    result: 1,
    results: 1,
    benefit: 1,
    benefits: 1,
    expect: 1,
    expectation: 1,
    expectations: 1,
    'what to expect': 1,
    dose: 1,
    doses: 1,
    dosage: 1,
    dosages: 1,
    dosing: 1,
    timing: 1,
    frequency: 1,
    schedule: 1,
    duration: 1,
    route: 1,
    cycle: 1,
    cycling: 1,
    administration: 1,
    reconstitution: 1,
    storage: 1,
    warning: 1,
    warnings: 1,
    caution: 1,
    purpose: 1,
    monitor: 1,
    monitoring: 1,
    labs: 1,
    lab: 1,
    diet: 1,
    food: 1,
    foods: 1,
    hydration: 1,
    lifestyle: 1,
    'side effects': 1,
    'side effect': 1,
    safety: 1,
    'pair with': 1,
    'pairs with': 1,
    'combine with': 1,
    'combined with': 1,
    'stack with': 1,
    avoid: 1,
    'stop if': 1,
    restart: 1,
    titration: 1,
    'gradual titration': 1,
    maintenance: 1,
    loading: 1,
    tapering: 1,
    taper: 1,
    protocol: 1,
    routine: 1,
    instructions: 1,
    instruction: 1
  };

  var PAIR_LABELS = {
    'pair with': 1,
    'pairs with': 1,
    'combine with': 1,
    'combined with': 1,
    'stack with': 1
  };

  var TIME_OF_DAY = {
    morning: 1,
    afternoon: 1,
    evening: 1,
    night: 1,
    bedtime: 1,
    am: 1,
    pm: 1,
    'pre-workout': 1,
    'pre workout': 1,
    'post-workout': 1,
    'post workout': 1,
    'with meals': 1,
    'with meal': 1,
    fasted: 1,
    midday: 1,
    noon: 1
  };

  var HEADER_BLOCK = /\b(?:protocol|routine|schedule|titration|restart|support|healing|peptides?|updated|option|expect|warning|caution|daily|weekly|monthly|summary|notes?|tips?)\b/i;

  var NAME_VERB = /^(?:reduc(?:e|ed|ing)|rotat(?:e|ed|ing)|tak(?:e|es|ing|en)|stop(?:s|ped|ping)?|increas(?:e|ed|ing)|resum(?:e|ed|ing)|lower(?:s|ed|ing)?|rais(?:e|ed|ing)|decreas(?:e|ed|ing)|discontinu(?:e|ed|ing)|if|then|when)\b/i;

  var DOSE_RE = /\d+(?:\.\d+)?(?:\s*[-\u2013\u2014]\s*\d+(?:\.\d+)?)?\s*(?:mcg|mg|µg|μg|ug|iu|mls?|grams?|g|capsules?|caps?|tablets?|tabs?|drops?|scoops?|units?)\b(?!\/)/i;

  var TIMING_RE = [
    /\b\d+\s*[-\u2013\u2014]\s*\d+\s*x\b/i,
    /\b\d+\s*x\b/i,
    /\b(?:daily|weekly|nightly|monthly)\b/i,
    /\b(?:morning|evening|bedtime)\b/i,
    /\bbefore\s+bed\b/i,
    /\bevery\s+other\s+day\b/i,
    /\bevery\s+\d+\s*(?:hours?|hrs?|days?|weeks?)\b/i,
    /\b(?:a|p)\.?\s*m\.?\b/i,
    /\b(?:[01]?\d|2[0-3]):[0-5]\d\b/,
    /\b(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day)?(?:\s*\/\s*(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day)?)+\b/i,
    /\b[mtwrfsu](?:\s*\/\s*[mtwrfsu])+\b/i
  ];

  var ADJUST_RE = /\b(?:reduce|increase|lower|raise|drop|cut|decrease)\s+to\b|\bthen\s+resume\b/i;

  function routineSourceText(content) {
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content.map(function(part) {
        if (typeof part === 'string') return part;
        if (part && typeof part.text === 'string') return part.text;
        return '';
      }).join('\n');
    }
    return '';
  }

  function normalizeLabel(name) {
    return String(name || '').toLowerCase().replace(/[:.]+$/g, '').replace(/\s+/g, ' ').trim();
  }

  function routineHeaderText(line) {
    var match = String(line || '').trim().match(/^\*\*([^*]+)\*\*\s*:?\s*$/);
    if (!match) return '';
    return match[1].replace(/\s*:\s*$/, '').trim();
  }

  function routineBulletBody(line) {
    var match = String(line || '').trim().match(/^[-*•–—]\s+(.+)$/);
    if (!match) return '';
    return match[1].trim();
  }

  function colonOutsideParens(text) {
    var depth = 0;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (ch === '(') depth += 1;
      else if (ch === ')' && depth) depth -= 1;
      else if (ch === ':' && depth === 0) return i;
    }
    return -1;
  }

  function dashOutsideParens(text) {
    var depth = 0;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (ch === '(') depth += 1;
      else if (ch === ')' && depth) depth -= 1;
      else if (depth === 0 && (ch === '\u2014' || ch === '\u2013' || ch === '-')) {
        var prev = i > 0 ? text.charAt(i - 1) : '';
        var next = i + 1 < text.length ? text.charAt(i + 1) : '';
        if (/\s/.test(prev) && /\s/.test(next)) return i;
      }
    }
    return -1;
  }

  function splitTimeFromDetails(details) {
    var text = String(details || '');
    if (!text) return null;
    var re = /(?:\s[—–-]\s*|[—–]\s*)(\d{1,2}(?::\d{2})?\s*(?:a\.?\s*m\.?|p\.?\s*m\.?)|\d{1,2}:\d{2})\b/gi;
    var match = null;
    var found;
    while ((found = re.exec(text))) match = found;
    if (!match) return null;
    return {
      dose: text.slice(0, match.index).replace(/[\s—–-]+$/g, '').trim(),
      time: match[1].replace(/\s+/g, ' ').trim()
    };
  }

  function frequencyPhrase(text) {
    var source = String(text || '');
    if (!source) return '';
    var patterns = [
      /\b\d+\s*[–-]\s*\d+\s*x\s*(?:daily|weekly|a\s+week|per\s+week|a\s+day|per\s+day)\b/i,
      /\b\d+\s*x\s*(?:daily|weekly|a\s+week|per\s+week|a\s+day|per\s+day|\/day|\/week)\b/i,
      /\b(?:once|twice|three\s+times|\d+\s+times)\s+(?:daily|a\s+day|per\s+day|weekly|a\s+week|per\s+week)\b/i,
      /\bevery\s+other\s+day\b/i,
      /\bevery\s+day\b/i,
      /\b(?:daily|weekly|nightly)\b/i
    ];
    for (var i = 0; i < patterns.length; i++) {
      var found = source.match(patterns[i]);
      if (found) return found[0].replace(/\s+/g, ' ').trim();
    }
    return '';
  }

  function trailingNote(details) {
    var text = String(details || '').trim();
    var match = text.match(/^(.*\S)\s*\(([^)]+)\)\s*$/);
    if (!match) return { details: text, notes: '' };
    var inner = match[2].trim();
    if (!inner) return { details: text, notes: '' };
    if (doseIndex(inner) >= 0 || timingIndex(inner) >= 0) return { details: text, notes: '' };
    if (/^(?:yes|no)\b/i.test(inner)) return { details: text, notes: '' };
    return { details: match[1].trim(), notes: inner };
  }

  function parseRoutineBullet(body, header) {
    var text = String(body || '').replace(/\*\*/g, '').trim();
    if (!text) return null;
    var name = '';
    var details = '';
    var colon = colonOutsideParens(text);
    if (colon > 0) {
      name = text.slice(0, colon).trim();
      details = text.slice(colon + 1).trim();
    } else {
      var dash = dashOutsideParens(text);
      if (dash > 0) {
        name = text.slice(0, dash).trim();
        details = text.slice(dash + 1).trim();
        var leftWrapped = name.match(/^([^():]+?)\s*\(([^)]*)\)\s*$/);
        if (leftWrapped) {
          name = leftWrapped[1].trim();
          details = leftWrapped[2].trim() + (details ? (' \u2014 ' + details) : '');
        }
      } else {
        var wrapped = text.match(/^([^():]+?)\s*\(([^)]*)\)\s*(.*)$/);
        if (!wrapped) return null;
        name = wrapped[1].trim();
        details = wrapped[2].trim();
        var tail = wrapped[3].trim();
        if (tail) details = details ? (details + ' ' + tail) : tail;
      }
    }
    if (!name || !/[A-Za-z0-9]/.test(name)) return null;
    var noted = trailingNote(details);
    details = noted.details;
    var split = splitTimeFromDetails(details);
    var dose = split ? split.dose : details;
    var schedule = frequencyPhrase(details) || header;
    return {
      name: name,
      dose: dose,
      time: split ? split.time : '',
      group: header,
      schedule: schedule,
      notes: noted.notes
    };
  }

  function routineSectionSkipped(header) {
    var text = String(header || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (!text) return false;
    for (var i = 0; i < SECTION_SKIP.length; i++) {
      if (SECTION_SKIP[i].test(text)) return true;
    }
    return false;
  }

  function genericLabel(name) {
    var key = normalizeLabel(name);
    return !!GENERIC_LABELS[key];
  }

  function pairLabel(name) {
    return !!PAIR_LABELS[normalizeLabel(name)];
  }

  function scheduleLabel(name) {
    var key = normalizeLabel(name);
    if (!key) return false;
    if (TIME_OF_DAY[key]) return true;
    if (/^(?:weeks?|days?|months?)\s+\d+(?:\s*[-\u2013\u2014]\s*\d+)?(?:\s*\([^)]*\))?$/.test(key)) return true;
    if (/^(?:phase|step|stage)\s+\d+(?:\s*[-\u2013\u2014]\s*\d+)?(?:\s*\([^)]*\))?$/.test(key)) return true;
    return false;
  }

  function blockedItemName(name) {
    return genericLabel(name) || scheduleLabel(name) || pairLabel(name);
  }

  function plausibleItemName(name) {
    var text = String(name || '').replace(/\s+/g, ' ').trim();
    if (!text || !/[A-Za-z]/.test(text)) return false;
    var words = text.split(' ');
    if (words.length > 6) return false;
    if (NAME_VERB.test(text)) return false;
    if (blockedItemName(text)) return false;
    return true;
  }

  function headerLooksLikeCompound(header) {
    var text = String(header || '').replace(/\s+/g, ' ').trim();
    if (!text || routineSectionSkipped(text) || blockedItemName(text)) return false;
    if (HEADER_BLOCK.test(text)) return false;
    if (!plausibleItemName(text)) return false;
    if (text.split(' ').length > 4) return false;
    if (/[?]/.test(text)) return false;
    return true;
  }

  function startsWithOutcomeMark(text) {
    var plain = String(text || '').replace(/\*\*/g, '').trim();
    return /^(?:✅|❌|⚠|✔️|✔|✖️|✖|✘)(?:\uFE0F)?/.test(plain);
  }

  function firstMatchIndex(text, re) {
    var flags = re.ignoreCase ? 'i' : '';
    if (re.global) flags += 'g';
    var copy = new RegExp(re.source, flags);
    var found = copy.exec(text);
    return found ? found.index : -1;
  }

  function doseIndex(text) {
    var re = new RegExp(DOSE_RE.source, 'gi');
    var match;
    while ((match = re.exec(text))) {
      var before = text.slice(Math.max(0, match.index - 32), match.index);
      if (/\b(?:reduce|increase|lower|raise|drop|cut|decrease)\s+to\s*$/i.test(before)) continue;
      return match.index;
    }
    return -1;
  }

  function timingIndex(text) {
    var at = -1;
    for (var i = 0; i < TIMING_RE.length; i++) {
      var found = firstMatchIndex(text, TIMING_RE[i]);
      if (found >= 0 && (at < 0 || found < at)) at = found;
    }
    return at;
  }

  function isAdjustmentLine(text) {
    var source = String(text || '');
    if (ADJUST_RE.test(source)) return true;
    if (/^\s*if\b/i.test(source)) return true;
    var ifAt = firstMatchIndex(source, /\bif\b/i);
    if (ifAt < 0) return false;
    var doseAt = doseIndex(source);
    var timeAt = timingIndex(source);
    var signal = -1;
    if (doseAt >= 0) signal = doseAt;
    if (timeAt >= 0 && (signal < 0 || timeAt < signal)) signal = timeAt;
    return signal < 0 || ifAt < signal;
  }

  function hasStackSignal(text) {
    return doseIndex(text) >= 0 || timingIndex(text) >= 0;
  }

  function splitPairChunks(details) {
    var text = String(details || '').trim();
    if (!text) return [];
    var chunks = [];
    var current = '';
    var depth = 0;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (ch === '(') depth += 1;
      else if (ch === ')' && depth) depth -= 1;
      var rest = text.slice(i);
      var andMatch = depth === 0 ? rest.match(/^\s+(?:and|&|plus)\s+/i) : null;
      if (depth === 0 && (ch === ',' || ch === ';')) {
        if (current.trim()) chunks.push(current.trim());
        current = '';
        continue;
      }
      if (andMatch) {
        if (current.trim()) chunks.push(current.trim());
        current = '';
        i += andMatch[0].length - 1;
        continue;
      }
      current += ch;
    }
    if (current.trim()) chunks.push(current.trim());
    return chunks;
  }

  function parseCompoundChunk(chunk, header) {
    var text = String(chunk || '').replace(/\*\*/g, '').trim();
    if (!text) return null;
    var name = '';
    var details = '';
    var wrapped = text.match(/^([^():,]+?)\s*\(([^)]*)\)\s*(.*)$/);
    var doseAt = doseIndex(text);
    var timeAt = timingIndex(text);
    if (wrapped && (doseAt < 0 || wrapped[1].length <= doseAt)) {
      name = wrapped[1].trim();
      details = wrapped[2].trim();
      var tail = wrapped[3].trim();
      if (tail) details = details ? (details + ' ' + tail) : tail;
    } else if (doseAt > 0) {
      name = text.slice(0, doseAt).replace(/[\s,;:–—-]+$/g, '').trim();
      details = text.slice(doseAt).trim();
    } else if (timeAt > 0) {
      name = text.slice(0, timeAt).replace(/[\s,;:–—-]+$/g, '').trim();
      details = text.slice(timeAt).trim();
    } else {
      return null;
    }
    name = name.replace(/^(?:and|&|plus)\s+/i, '').trim();
    if (!plausibleItemName(name)) return null;
    var noted = trailingNote(details);
    details = noted.details;
    var split = splitTimeFromDetails(details);
    var dose = split ? split.dose : details;
    return {
      name: name,
      dose: dose,
      time: split ? split.time : '',
      group: header,
      schedule: frequencyPhrase(details) || header,
      notes: noted.notes
    };
  }

  function expandPairItems(details, header) {
    var items = [];
    splitPairChunks(details).forEach(function(chunk) {
      var parsed = parseCompoundChunk(chunk, header);
      if (parsed) items.push(parsed);
    });
    return items;
  }

  function harvestMeta(current, parsed) {
    if (!parsed) return current;
    var out = current || { dose: '', time: '', schedule: '', notes: '' };
    var key = normalizeLabel(parsed.name);
    var detail = parsed.dose || '';
    var timingOnly = key === 'timing' || key === 'frequency' || key === 'schedule' || !!TIME_OF_DAY[normalizeLabel(detail)];
    if (timingOnly) {
      if (parsed.time) out.time = parsed.time;
      else if (detail) out.time = detail;
      if (parsed.schedule && parsed.schedule !== parsed.group) out.schedule = parsed.schedule;
    } else {
      if (detail) out.dose = detail;
      if (parsed.time) out.time = parsed.time;
      if (parsed.schedule) out.schedule = parsed.schedule;
    }
    if (parsed.notes) out.notes = parsed.notes;
    return out;
  }

  function itemFromHeader(header, harvested) {
    if (!headerLooksLikeCompound(header) || !harvested) return null;
    if (!harvested.dose && !harvested.time) return null;
    return {
      name: header,
      dose: harvested.dose || '',
      time: harvested.time || '',
      group: header,
      schedule: harvested.schedule || frequencyPhrase(harvested.dose) || header,
      notes: harvested.notes || ''
    };
  }

  function itemKey(name) {
    return String(name || '').toLowerCase().replace(/[^a-z0-9+]+/g, '');
  }

  function richerItem(current, next) {
    if (!current) return next;
    var currentScore = (current.dose ? 2 : 0) + (current.time ? 1 : 0) + (current.notes ? 1 : 0);
    var nextScore = (next.dose ? 2 : 0) + (next.time ? 1 : 0) + (next.notes ? 1 : 0);
    if (nextScore > currentScore) return next;
    if (nextScore === currentScore && String(next.dose || '').length > String(current.dose || '').length) return next;
    return current;
  }

  function dedupeItems(items) {
    var order = [];
    var byKey = {};
    (items || []).forEach(function(item) {
      if (!item || !item.name) return;
      var key = itemKey(item.name);
      if (!key) return;
      if (!byKey[key]) {
        byKey[key] = item;
        order.push(key);
        return;
      }
      byKey[key] = richerItem(byKey[key], item);
    });
    return order.map(function(key) { return byKey[key]; });
  }

  // header + bullet body -> stack item, or null when the line is not one.
  function routineStackCandidate(header, body) {
    if (routineSectionSkipped(header)) return null;
    var text = String(body || '').replace(/\*\*/g, '').trim();
    if (!text) return null;
    if (startsWithOutcomeMark(text)) return null;
    if (isAdjustmentLine(text)) return null;
    var parsed = parseRoutineBullet(text, header);
    if (!parsed || !parsed.name) return null;
    if (blockedItemName(parsed.name)) return null;
    if (!plausibleItemName(parsed.name)) return null;
    if (!hasStackSignal(text)) return null;
    return parsed;
  }

  function routineStackCandidates(header, body) {
    if (routineSectionSkipped(header)) return [];
    var text = String(body || '').replace(/\*\*/g, '').trim();
    if (!text) return [];
    if (startsWithOutcomeMark(text)) return [];
    if (isAdjustmentLine(text)) return [];
    var parsed = parseRoutineBullet(text, header);
    if (!parsed || !parsed.name) return [];
    if (pairLabel(parsed.name)) {
      var pairDetails = parsed.dose || '';
      if (parsed.notes) pairDetails = pairDetails ? (pairDetails + ' (' + parsed.notes + ')') : parsed.notes;
      if (!hasStackSignal(text) && !hasStackSignal(pairDetails)) return [];
      return expandPairItems(pairDetails || text, header).map(function(item) {
        if (parsed.notes && !item.notes) item.notes = parsed.notes;
        return item;
      });
    }
    var single = routineStackCandidate(header, body);
    return single ? [single] : [];
  }

  function parseRoutineCandidates(content) {
    var raw = routineSourceText(content).replace(/\r\n/g, '\n');
    if (!raw.trim()) return [];
    var lines = raw.split('\n');
    var header = '';
    var items = [];
    var sectionCount = 0;
    var harvested = null;

    function flushSection() {
      if (sectionCount === 0) {
        var fromHeader = itemFromHeader(header, harvested);
        if (fromHeader) items.push(fromHeader);
      }
      sectionCount = 0;
      harvested = null;
    }

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      var nextHeader = routineHeaderText(line);
      if (nextHeader) {
        flushSection();
        header = nextHeader;
        continue;
      }
      if (!header) continue;
      var body = routineBulletBody(line);
      if (!body) continue;
      var parsedLine = parseRoutineBullet(String(body).replace(/\*\*/g, '').trim(), header);
      if (parsedLine && blockedItemName(parsedLine.name) && !pairLabel(parsedLine.name)) {
        harvested = harvestMeta(harvested, parsedLine);
      }
      var found = routineStackCandidates(header, body);
      found.forEach(function(item) {
        if (item && item.name) {
          items.push(item);
          sectionCount += 1;
        }
      });
    }
    flushSection();
    return dedupeItems(items);
  }

  function parseRoutineReply(content) {
    var items = parseRoutineCandidates(content);
    if (!items || items.length < 2) return null;
    return items;
  }

  return {
    routineStackCandidate: routineStackCandidate,
    routineStackCandidates: routineStackCandidates,
    parseRoutineCandidates: parseRoutineCandidates,
    parseRoutineReply: parseRoutineReply
  };
});
