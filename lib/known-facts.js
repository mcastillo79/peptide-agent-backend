// Durable facts Scout should keep for a user: medications, peptides, goals,
// conditions, labs they have stated, and preferences. Safe to load in the
// browser and in Node.
(function(root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.KnownFacts = api;
})(typeof window !== 'undefined' ? window : globalThis, function() {
  var CATEGORIES = ['medication', 'peptide', 'goal', 'condition', 'lab', 'preference'];
  var CATEGORY_LABELS = {
    medication: 'Medications and hormones',
    peptide: 'Peptides',
    goal: 'Goals',
    condition: 'Conditions',
    lab: 'Labs',
    preference: 'Preferences'
  };
  var MAX_ITEMS = 40;
  var MAX_TEXT = 160;

  var CANON = [
    { category: 'medication', key: 'medication:testosterone', text: 'Testosterone (TRT)', re: /\b(?:trt|testosterone(?:\s+(?:cypionate|enanthate|propionate|gel|cream|replacement(?:\s+therapy)?))?)\b/i },
    { category: 'medication', key: 'medication:hcg', text: 'HCG', re: /\b(?:hcg|human chorionic gonadotropin)\b/i },
    { category: 'medication', key: 'medication:anastrozole', text: 'Anastrozole', re: /\b(?:anastrozole|arimidex)\b/i },
    { category: 'medication', key: 'medication:enclomiphene', text: 'Enclomiphene', re: /\benclomiphene\b/i },
    { category: 'medication', key: 'medication:clomiphene', text: 'Clomiphene', re: /\b(?:clomiphene|clomid)\b/i },
    { category: 'medication', key: 'medication:finasteride', text: 'Finasteride', re: /\b(?:finasteride|propecia)\b/i },
    { category: 'medication', key: 'medication:dutasteride', text: 'Dutasteride', re: /\bdutasteride\b/i },
    { category: 'medication', key: 'medication:minoxidil', text: 'Minoxidil', re: /\bminoxidil\b/i },
    { category: 'medication', key: 'medication:metformin', text: 'Metformin', re: /\bmetformin\b/i },
    { category: 'medication', key: 'medication:semaglutide', text: 'Semaglutide', re: /\b(?:semaglutide|ozempic|wegovy)\b/i },
    { category: 'medication', key: 'medication:tirzepatide', text: 'Tirzepatide', re: /\b(?:tirzepatide|mounjaro|zepbound)\b/i },
    { category: 'peptide', key: 'peptide:retatrutide', text: 'Retatrutide', re: /\b(?:retatrutide|reta)\b/i },
    { category: 'medication', key: 'medication:levothyroxine', text: 'Levothyroxine', re: /\b(?:levothyroxine|synthroid)\b/i },
    { category: 'medication', key: 'medication:liothyronine', text: 'Liothyronine', re: /\b(?:liothyronine|cytomel)\b/i },
    { category: 'medication', key: 'medication:dhea', text: 'DHEA', re: /\bdhea\b/i },
    { category: 'medication', key: 'medication:pregnenolone', text: 'Pregnenolone', re: /\bpregnenolone\b/i },
    { category: 'medication', key: 'medication:progesterone', text: 'Progesterone', re: /\bprogesterone\b/i },
    { category: 'medication', key: 'medication:estradiol', text: 'Estradiol', re: /\b(?:estradiol|oestrogen|estrogen)\b/i },
    { category: 'medication', key: 'medication:tadalafil', text: 'Tadalafil', re: /\b(?:tadalafil|cialis)\b/i },
    { category: 'medication', key: 'medication:sildenafil', text: 'Sildenafil', re: /\b(?:sildenafil|viagra)\b/i },
    { category: 'medication', key: 'medication:atorvastatin', text: 'Atorvastatin', re: /\b(?:atorvastatin|lipitor)\b/i },
    { category: 'medication', key: 'medication:rosuvastatin', text: 'Rosuvastatin', re: /\b(?:rosuvastatin|crestor)\b/i },
    { category: 'medication', key: 'medication:lisinopril', text: 'Lisinopril', re: /\blisinopril\b/i },
    { category: 'medication', key: 'medication:losartan', text: 'Losartan', re: /\blosartan\b/i },
    { category: 'medication', key: 'medication:metoprolol', text: 'Metoprolol', re: /\bmetoprolol\b/i },
    { category: 'medication', key: 'medication:sertraline', text: 'Sertraline', re: /\b(?:sertraline|zoloft)\b/i },
    { category: 'medication', key: 'medication:hrt', text: 'HRT', re: /\bhrt\b/i },
    { category: 'medication', key: 'medication:statin', text: 'A statin', re: /\bstatins?\b/i },
    { category: 'medication', key: 'medication:magnesium', text: 'Magnesium', re: /\bmagnesium\b/i },
    { category: 'medication', key: 'medication:vitamin-d', text: 'Vitamin D', re: /\bvitamin\s+d3?\b/i },
    { category: 'medication', key: 'medication:iron', text: 'Iron', re: /\b(?:iron(?![-\s]*(?:rich|containing|clad|ore)\b)|ferrous(?:\s+(?:sulfate|sulphate|bisglycinate|fumarate|gluconate))?)\b/i },
    { category: 'medication', key: 'medication:zinc', text: 'Zinc', re: /\bzinc\b/i },
    { category: 'medication', key: 'medication:vitamin-c', text: 'Vitamin C', re: /\bvitamin\s+c\b/i },
    { category: 'medication', key: 'medication:omega-3', text: 'Omega-3', re: /\b(?:omega[\s-]?3s?|fish oil)\b/i },
    { category: 'medication', key: 'medication:coq10', text: 'CoQ10', re: /\b(?:coq10|coenzyme q10)\b/i },
    { category: 'medication', key: 'medication:creatine', text: 'Creatine', re: /\bcreatine\b/i },
    { category: 'medication', key: 'medication:nad', text: 'NAD+', re: /\bnad\+?\b/i },
    { category: 'peptide', key: 'peptide:bpc-157', text: 'BPC-157', re: /\bbpc[\s-]?157\b/i },
    { category: 'peptide', key: 'peptide:tb-500', text: 'TB-500', re: /\btb[\s-]?500\b/i },
    { category: 'peptide', key: 'peptide:cjc-1295', text: 'CJC-1295', re: /\bcjc(?:[\s-]?1295)?\b/i },
    { category: 'peptide', key: 'peptide:ipamorelin', text: 'Ipamorelin', re: /\bipamorelin\b/i },
    { category: 'peptide', key: 'peptide:tesamorelin', text: 'Tesamorelin', re: /\b(?:tesamorelin|egrifta)\b/i },
    { category: 'peptide', key: 'peptide:sermorelin', text: 'Sermorelin', re: /\bsermorelin\b/i },
    { category: 'peptide', key: 'peptide:ghk-cu', text: 'GHK-Cu', re: /\bghk[\s-]?cu\b/i },
    { category: 'peptide', key: 'peptide:epitalon', text: 'Epitalon', re: /\bepi(?:tal|thal)on\b/i },
    { category: 'peptide', key: 'peptide:thymosin-alpha-1', text: 'Thymosin alpha-1', re: /\b(?:thymosin(?:\s+alpha[\s-]?1)?|ta[\s-]?1)\b/i },
    { category: 'peptide', key: 'peptide:mots-c', text: 'MOTS-c', re: /\bmots[\s-]?c\b/i },
    { category: 'peptide', key: 'peptide:ss-31', text: 'SS-31', re: /\b(?:ss[\s-]?31|elamipretide)\b/i },
    { category: 'peptide', key: 'peptide:aod-9604', text: 'AOD-9604', re: /\baod[\s-]?9604\b/i },
    { category: 'peptide', key: 'peptide:semax', text: 'Semax', re: /\bsemax\b/i },
    { category: 'peptide', key: 'peptide:selank', text: 'Selank', re: /\bselank\b/i },
    { category: 'peptide', key: 'peptide:pt-141', text: 'PT-141', re: /\b(?:pt[\s-]?141|bremelanotide)\b/i },
    { category: 'peptide', key: 'peptide:melanotan', text: 'Melanotan', re: /\bmelanotan(?:\s*[i12]+)?\b/i },
    { category: 'peptide', key: 'peptide:kisspeptin', text: 'Kisspeptin', re: /\bkisspeptin\b/i },
    { category: 'peptide', key: 'peptide:gonadorelin', text: 'Gonadorelin', re: /\bgonadorelin\b/i },
    { category: 'peptide', key: 'peptide:mk-677', text: 'MK-677', re: /\b(?:mk[\s-]?677|ibutamoren)\b/i },
    { category: 'peptide', key: 'peptide:hexarelin', text: 'Hexarelin', re: /\bhexarelin\b/i },
    { category: 'peptide', key: 'peptide:ll-37', text: 'LL-37', re: /\bll[\s-]?37\b/i },
    { category: 'peptide', key: 'peptide:kpv', text: 'KPV', re: /\bkpv\b/i },
    { category: 'peptide', key: 'peptide:ara-290', text: 'ARA-290', re: /\bara[\s-]?290\b/i },
    { category: 'peptide', key: 'peptide:igf-1', text: 'IGF-1', re: /\bigf[\s-]?1(?:\s*lr3)?\b/i }
  ];

  var STOP = {
    it: 1, them: 1, this: 1, that: 1, these: 1, those: 1, one: 1, ones: 1, some: 1, any: 1,
    anything: 1, something: 1, everything: 1, peptides: 1, peptide: 1, supplements: 1,
    supplement: 1, medications: 1, medication: 1, meds: 1, hormones: 1, hormone: 1,
    therapy: 1, replacement: 1, protocol: 1, stack: 1, notes: 1, note: 1, question: 1,
    questions: 1, bloodwork: 1, labs: 1, lab: 1, diet: 1, cut: 1, cycle: 1, fence: 1,
    board: 1, track: 1, page: 1, way: 1, time: 1, day: 1, week: 1, both: 1, all: 1,
    now: 1, currently: 1, still: 1, also: 1, just: 1, only: 1, not: 1, no: 1, yes: 1,
    well: 1, good: 1, bad: 1, new: 1, old: 1, you: 1, me: 1, us: 1, daily: 1, weekly: 1,
    nightly: 1, today: 1, tonight: 1, morning: 1, evening: 1, looking: 1, thinking: 1,
    trying: 1, going: 1, getting: 1, feeling: 1, using: 1, taking: 1, advice: 1, help: 1,
    info: 1, information: 1, recommendation: 1, recommendations: 1, none: 1, nothing: 1,
    great: 1, fine: 1, empty: 1, full: 1, working: 1, same: 1, other: 1, others: 1,
    stuff: 1, things: 1, thing: 1, lot: 1, bit: 1, few: 1
  };

  var NONE_VALUE = /^(?:none(?:\s+noted)?|n\/a|na|no|nothing|not specified|no prior peptide experience|general wellness and optimization)$/i;
  var CONDITIONISH = /\b(?:blood pressure|cholesterol|diabetes|anxiety|depression|apnea|arthritis|cancer|injury|injuries|recovery|sleep|weight|fat loss|muscle|pain|fatigue|libido|mood|energy|insomnia|hypertension|hypothyroid|hyperthyroid|obesity|deficiency|deficient|anemi[ac]|anaemi[ac])\b/i;
  var INSTRUCTION_LABEL = /^(?:dose|doses|dosing|dosage|timing|schedule|frequency|amount|duration|pair with|notes?|when|how|administration|instructions?)$/i;
  var TAKING_RE = /\b(?:i(?:'m| am)\s+(?:(?:already|also|still|currently)\s+)*(?:on|taking)|i\s+(?:(?:already|also|still)\s+)?take|i\s+started\s+taking|i(?:'ve| have)\s+been\s+(?:(?:already|also|still)\s+)?(?:on|taking)|i(?:'m| am)\s+prescribed|i was prescribed|my (?:doctor|physician|clinic) prescribed|(?:already|still|currently)\s+(?:on|taking)|i(?:'m| am)\s+supplementing\s+with)\s+([^.\n?]{2,100})/gi;
  var DRUG_SUFFIX = /(?:ide|olol|pril|sartan|statin|pine|mab|nib|cin|azole)$/i;
  var LAB_MARKERS = [
    ['testosterone', /\b(?:free\s+)?testosterone\b/i],
    ['estradiol', /\bestradiol\b/i],
    ['igf-1', /\bigf-?1\b/i],
    ['tsh', /\btsh\b/i],
    ['hba1c', /\b(?:hba1c|a1c)\b/i],
    ['ferritin', /\bferritin\b/i],
    ['psa', /\bpsa\b/i],
    ['hematocrit', /\bhematocrit\b/i],
    ['hemoglobin', /\bhemoglobin\b/i],
    ['prolactin', /\bprolactin\b/i],
    ['shbg', /\bshbg\b/i],
    ['cortisol', /\bcortisol\b/i],
    ['vitamin d', /\bvitamin\s+d\b/i],
    ['glucose', /\b(?:fasting\s+)?glucose\b/i]
  ];
  var RELEVANT_LAB = /\b(?:testosterone|estradiol|e2|igf|tsh|t3|t4|a1c|hba1c|glucose|psa|ferritin|hematocrit|hemoglobin|prolactin|lh\b|fsh|shbg|cortisol|crp|ldl|hdl|triglyceride|vitamin\s*d|insulin)\b/i;

  function emptyFacts() {
    return { version: 1, items: [], dismissed: [] };
  }

  function plain(content) {
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return '';
    return content.map(function(part) {
      if (typeof part === 'string') return part;
      if (part && typeof part.text === 'string') return part.text;
      return '';
    }).join(' ');
  }

  function slug(text) {
    return String(text || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9+.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  }

  function clip(text, max) {
    var value = String(text || '').replace(/\s+/g, ' ').trim();
    if (value.length <= max) return value;
    return value.slice(0, max - 1).replace(/\s+\S*$/, '').trim() || value.slice(0, max);
  }

  function isStopWord(word) {
    return !!STOP[String(word || '').toLowerCase()];
  }

  function isInstructionLabel(text) {
    var value = String(text || '').replace(/[:\-–—]+$/g, '').replace(/\s+/g, ' ').trim();
    return INSTRUCTION_LABEL.test(value);
  }

  function looksLikeCondition(phrase) {
    var text = String(phrase || '');
    if (CONDITIONISH.test(text)) return true;
    return /\b(?:low|high)\s+[a-z0-9]/i.test(text);
  }

  function stripSupplementWords(text) {
    return String(text || '').replace(/\b(?:supplements?|supplementation)\b/ig, ' ').replace(/\s+/g, ' ').trim();
  }

  function clipField(value, max) {
    return clip(value, max || 80);
  }

  function normalizeProfile(input) {
    if (!input || typeof input !== 'object') return null;
    var profile = {
      name: clipField(input.name, 80),
      age: clipField(input.age, 40),
      state: clipField(input.state, 40),
      goal: clipField(input.goal, 80),
      conditions: clipField(input.conditions, 200),
      experience: clipField(input.experience, 120)
    };
    if (!profile.name && !profile.age && !profile.state && !profile.goal && !profile.conditions && !profile.experience) return null;
    return profile;
  }

  function profileAsText(profile) {
    var src = normalizeProfile(profile);
    if (!src) return '';
    return 'My profile: Name: ' + (src.name || 'Not specified') + '. Age/Sex: ' + (src.age || 'Not specified') + '. State: ' + (src.state || 'Not specified') + '. Primary goal: ' + (src.goal || 'Not specified') + '. Conditions/medications: ' + (src.conditions || 'None noted') + '. Peptide experience: ' + (src.experience || 'Not specified') + '.';
  }

  function matchCanonical(phrase) {
    var text = String(phrase || '');
    for (var i = 0; i < CANON.length; i++) {
      var re = new RegExp(CANON[i].re.source, 'i');
      if (re.test(text)) return CANON[i];
    }
    return null;
  }

  function doseNote(phrase) {
    var match = String(phrase || '').match(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|µg|ug|iu|ml|units?)\b(?:\s*(?:\/\s*(?:week|day|wk)|weekly|daily|twice\s+weekly|per\s+week|a\s+week|per\s+day))?/i);
    if (!match) return '';
    return match[0].replace(/\s+/g, ' ').trim();
  }

  function withDose(label, phrase) {
    var dose = doseNote(phrase);
    if (!dose) return label;
    if (label.toLowerCase().indexOf(dose.toLowerCase()) !== -1) return label;
    return clip(label + ' (user reported ' + dose + ')', MAX_TEXT);
  }

  function itemFromCanon(canon, phrase, source) {
    return {
      category: canon.category,
      key: canon.key,
      text: withDose(canon.text, phrase),
      source: source || 'conversation'
    };
  }

  function freeFormItem(phrase) {
    var text = stripSupplementWords(String(phrase || '').replace(/[()[\]]/g, ' ').replace(/\s+/g, ' ').trim());
    text = text.replace(/^(?:a|an|the|my|some)\s+/i, '').trim();
    if (!text || text.length < 3 || text.length > 48) return null;
    if (NONE_VALUE.test(text) || CONDITIONISH.test(text) || isInstructionLabel(text)) return null;
    if (!/^[A-Za-z0-9][A-Za-z0-9+.' /-]*$/.test(text)) return null;
    var words = text.split(' ').filter(Boolean);
    if (!words.length || words.length > 3) return null;
    for (var i = 0; i < words.length; i++) {
      if (isStopWord(words[i].replace(/[.'+]+$/g, ''))) return null;
    }
    var substantial = false;
    for (var j = 0; j < words.length; j++) {
      if (words[j].length >= 4 || DRUG_SUFFIX.test(words[j])) substantial = true;
    }
    if (!substantial) return null;
    var display = text.charAt(0).toUpperCase() + text.slice(1);
    return {
      category: 'medication',
      key: 'medication:' + slug(display),
      text: withDose(display, phrase),
      source: 'conversation'
    };
  }

  function cutClause(raw) {
    var text = String(raw || '').replace(/\s+/g, ' ').trim();
    var question = text.indexOf('?');
    if (question !== -1) text = text.slice(0, question);
    var stop = text.search(/\b(?:but|because|so that|which|if|should|could|would|when|while|although|though)\b/i);
    if (stop > 0) text = text.slice(0, stop);
    return text.replace(/[\s,;:.]+$/g, '').trim();
  }

  function splitItems(phrase) {
    return cutClause(phrase).split(/\s*(?:,|;|\/|\band\b|\bplus\b|&)\s*/i).map(function(part) {
      return stripSupplementWords(part.replace(/^(?:a|an|the|my|some)\s+/i, '').replace(/[\s,;:.]+$/g, '').trim());
    }).filter(function(part) {
      return part && !NONE_VALUE.test(part) && !isInstructionLabel(part);
    });
  }

  function itemsFromPhrase(phrase, allowFreeform, source) {
    var found = [];
    var seen = {};
    splitItems(phrase).forEach(function(part) {
      if (!part) return;
      var canon = matchCanonical(part);
      var item = canon ? itemFromCanon(canon, part, source) : (allowFreeform ? freeFormItem(part) : null);
      if (!item || seen[item.key]) return;
      seen[item.key] = true;
      item.source = source || 'conversation';
      found.push(item);
    });
    if (!found.length) {
      var whole = matchCanonical(phrase);
      if (whole && !seen[whole.key]) found.push(itemFromCanon(whole, phrase, source));
    }
    return found;
  }

  function hypothetical(sentence, index) {
    var before = sentence.slice(Math.max(0, index - 48), index);
    return /\b(?:if|whether|unless)\b/i.test(before);
  }

  function isSuggestion(sentence, index) {
    var before = sentence.slice(Math.max(0, index - 24), index);
    return /\b(?:should|could|would|can|do|did|to)\s+$/i.test(before);
  }

  function looksLikeVendor(text) {
    return /\b(?:pharmacy|pharmacies|compounding pharmacy|rite[-\s]?away|greenstone|biogenics|trugenx|reptides|biolongevity)\b/i.test(String(text || ''));
  }

  function remember(state, item) {
    if (!item || !item.key || looksLikeVendor(item.text) || isInstructionLabel(item.text)) return;
    delete state.removed[item.key];
    state.items[item.key] = item;
  }

  function forget(state, item) {
    if (!item || !item.key) return;
    delete state.items[item.key];
    state.removed[item.key] = true;
  }

  function collectMatches(sentence, regex, allowFreeform, source, state, adding) {
    var flags = regex.ignoreCase ? 'i' : '';
    if (regex.global) flags += 'g';
    var copy = new RegExp(regex.source, flags.indexOf('g') === -1 ? flags + 'g' : flags);
    var match;
    while ((match = copy.exec(sentence))) {
      if (hypothetical(sentence, match.index) || isSuggestion(sentence, match.index)) continue;
      itemsFromPhrase(match[1] || '', allowFreeform, source).forEach(function(item) {
        if (adding) remember(state, item);
        else forget(state, item);
      });
      if (!copy.global) break;
    }
  }

  function extractProfile(text, state) {
    var source = String(text || '');
    if (!/My profile\s*:/i.test(source) && !/Primary goal\s*:/i.test(source) && !/Conditions\/medications\s*:/i.test(source)) return;
    var goal = source.match(/Primary goal\s*:\s*([^.]*)/i);
    if (goal && !NONE_VALUE.test(goal[1].trim())) {
      remember(state, {
        category: 'goal',
        key: 'goal:primary',
        text: clip(goal[1], 80),
        source: 'profile'
      });
    }
    var conditions = source.match(/Conditions\/medications\s*:\s*([^.]*)/i);
    if (conditions) {
      splitItems(conditions[1]).forEach(function(part) {
        var canon = matchCanonical(part);
        if (canon) {
          remember(state, itemFromCanon(canon, part, 'profile'));
          return;
        }
        if (NONE_VALUE.test(part) || part.length < 3) return;
        remember(state, {
          category: 'condition',
          key: 'condition:' + slug(part),
          text: clip(part.charAt(0).toUpperCase() + part.slice(1), 80),
          source: 'profile'
        });
      });
    }
    var stateField = source.match(/(?:^|[.]\s*)State\s*:\s*([^.]*)/i);
    if (stateField && !NONE_VALUE.test(stateField[1].trim()) && stateField[1].trim().length > 1) {
      remember(state, {
        category: 'preference',
        key: 'preference:location',
        text: 'Lives in ' + clip(stateField[1], 40),
        source: 'profile'
      });
    }
    var experience = source.match(/Peptide experience\s*:\s*([^.]*)/i);
    if (experience && /\b(?:using|taking|on|currently)\b/i.test(experience[1])) {
      itemsFromPhrase(experience[1], false, 'profile').forEach(function(item) {
        remember(state, item);
      });
    }
  }

  function extractSentence(sentence, state) {
    var text = String(sentence || '').trim();
    if (!text || /^\s*if\b/i.test(text)) return;
    var question = /\?/.test(text) || /^(?:should|could|would|what|can|do|does|is|are|how|why|when|where|did)\b/i.test(text);
    collectMatches(text, /\b(?:i\s+(?:stopped|quit|discontinued|dropped)(?:\s+taking)?|i(?:'m| am)\s+no longer\s+(?:on|taking|using)|i\s+(?:do not|don't)\s+(?:take|use)|i(?:'m| am)\s+not\s+(?:on|taking|using)|i went off)\s+([^.\n?]{2,90})/gi, true, 'conversation', state, false);
    collectMatches(text, TAKING_RE, !question, 'conversation', state, true);
    collectMatches(text, /\b(?:i\s+use|i(?:'m| am)\s+using)\s+([^.\n?]{2,80})/gi, false, 'conversation', state, true);
    collectMatches(text, /\bmy (?:current\s+)?(?:protocol|stack|regimen|meds|medications|hormones)\s+(?:includes?|is|has)\s+([^.\n?]{2,90})/gi, !question, 'conversation', state, true);
    if (question) return;
    var goal = text.match(/\b(?:my (?:main |primary )?goal is|i(?:'m| am) focused on)\s+([^.\n?]{3,80})/i);
    if (goal && !hypothetical(text, goal.index) && !NONE_VALUE.test(cutClause(goal[1]))) {
      remember(state, {
        category: 'goal',
        key: 'goal:primary',
        text: clip(cutClause(goal[1]), 80),
        source: 'conversation'
      });
    }
    var condition = text.match(/\bI (?:have|was diagnosed with|have been diagnosed with|'ve been diagnosed with)\s+([^.\n?]{3,80})/i);
    if (condition && !hypothetical(text, condition.index)) {
      var phrase = cutClause(condition[1]);
      if (phrase && !/^(?:a |an )?(?:question|problem|look|sec|second|minute|moment|file|uploaded|been|not|no|never)\b/i.test(phrase) && !NONE_VALUE.test(phrase)) {
        var canon = matchCanonical(phrase);
        if (looksLikeCondition(phrase)) canon = null;
        if (canon && canon.category === 'medication' && /\blow\b/i.test(phrase)) canon = null;
        if (canon && canon.category !== 'peptide') {
          remember(state, itemFromCanon(canon, phrase, 'conversation'));
        } else if (!canon) {
          remember(state, {
            category: 'condition',
            key: 'condition:' + slug(phrase),
            text: clip(phrase.charAt(0).toUpperCase() + phrase.slice(1), 80),
            source: 'conversation'
          });
        }
      }
    }
    var preference = text.match(/\b(?:I prefer|I(?:'d| would) rather)\s+([^.\n?]{3,80})/i);
    if (preference && !hypothetical(text, preference.index)) {
      var pref = clip(cutClause(preference[1]), 80);
      if (pref && !NONE_VALUE.test(pref) && !isStopWord(pref)) {
        remember(state, {
          category: 'preference',
          key: 'preference:' + slug(pref),
          text: pref.charAt(0).toUpperCase() + pref.slice(1),
          source: 'conversation'
        });
      }
    }
    var labRe = /\bmy\s+((?:free\s+)?testosterone|estradiol|igf-?1|tsh|hba1c|a1c|ferritin|psa|hematocrit|hemoglobin|prolactin|shbg|cortisol|vitamin\s+d|fasting\s+glucose|glucose)\s+(?:is|was|came back(?: at)?|tested at|level (?:is|was))\s*(\d+(?:\.\d+)?)/ig;
    var labMatch;
    while ((labMatch = labRe.exec(text))) {
      if (hypothetical(text, labMatch.index)) continue;
      var marker = labMatch[1].replace(/\s+/g, ' ').toLowerCase();
      if (marker === 'a1c') marker = 'hba1c';
      remember(state, {
        category: 'lab',
        key: 'lab:' + slug(marker),
        text: clip(labMatch[1].replace(/\s+/g, ' ') + ' ' + labMatch[2] + ' (stated)', 80),
        source: 'conversation'
      });
    }
  }

  function extractFromUserText(text) {
    var state = { items: {}, removed: {} };
    extractProfile(text, state);
    String(text || '').split(/\n+|(?<=[.!?])\s+/).forEach(function(sentence) {
      extractSentence(sentence, state);
    });
    var remove = [];
    Object.keys(state.removed).forEach(function(key) {
      if (!state.items[key]) remove.push({ key: key });
    });
    return {
      add: Object.keys(state.items).map(function(key) { return state.items[key]; }),
      remove: remove
    };
  }

  function applyExtraction(state, extracted) {
    (extracted.remove || []).forEach(function(item) {
      delete state.items[item.key];
      state.removed[item.key] = true;
    });
    (extracted.add || []).forEach(function(item) {
      delete state.removed[item.key];
      state.items[item.key] = item;
    });
  }

  function keyAllowed(key) {
    return typeof key === 'string' && /^[a-z]+:[a-z0-9.+-]{1,80}$/.test(key);
  }

  function normalizeFacts(input) {
    var src = input && typeof input === 'object' ? input : {};
    var dismissed = [];
    var seenDismissed = {};
    var list = Array.isArray(src.dismissed) ? src.dismissed : [];
    list.forEach(function(key) {
      if (!keyAllowed(key) || seenDismissed[key]) return;
      seenDismissed[key] = true;
      dismissed.push(key);
    });
    var items = [];
    var seen = {};
    (Array.isArray(src.items) ? src.items : []).forEach(function(item) {
      if (!item || typeof item !== 'object') return;
      var category = CATEGORIES.indexOf(item.category) === -1 ? '' : item.category;
      var text = clip(item.text, MAX_TEXT);
      var key = keyAllowed(item.key) ? item.key : '';
      if (!key && category && text) key = category + ':' + slug(text);
      if (!category && key) category = key.split(':')[0];
      if (CATEGORIES.indexOf(category) === -1 || !keyAllowed(key) || !text || seen[key] || seenDismissed[key] || isInstructionLabel(text)) return;
      seen[key] = true;
      var source = item.source === 'user' || item.source === 'profile' || item.source === 'labs' ? item.source : 'conversation';
      var next = { key: key, category: category, text: text, source: source };
      if (typeof item.updatedAt === 'string' && item.updatedAt.length <= 40) next.updatedAt = item.updatedAt;
      items.push(next);
    });
    items.sort(function(a, b) {
      var sourceRank = { user: 0, profile: 1, conversation: 2, labs: 3 };
      var catRank = { medication: 0, peptide: 1, condition: 2, goal: 3, lab: 4, preference: 5 };
      var diff = (sourceRank[a.source] || 9) - (sourceRank[b.source] || 9);
      if (diff) return diff;
      diff = (catRank[a.category] || 9) - (catRank[b.category] || 9);
      if (diff) return diff;
      return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    });
    if (items.length > MAX_ITEMS) items = items.slice(0, MAX_ITEMS);
    dismissed.sort();
    return { version: 1, items: items, dismissed: dismissed };
  }

  function latestUserText(messages) {
    var list = Array.isArray(messages) ? messages : [];
    for (var i = list.length - 1; i >= 0; i--) {
      if (list[i] && list[i].role === 'user') return plain(list[i].content);
    }
    return '';
  }

  function sameItem(a, b) {
    return a && b && a.key === b.key && a.text === b.text && a.source === b.source;
  }

  function mergeStored(stored, state, latestExtract) {
    var norm = normalizeFacts(stored);
    var dismissed = {};
    norm.dismissed.forEach(function(key) { dismissed[key] = true; });
    (latestExtract.add || []).forEach(function(item) { delete dismissed[item.key]; });
    (latestExtract.remove || []).forEach(function(item) {
      dismissed[item.key] = true;
      delete state.items[item.key];
      state.removed[item.key] = true;
    });
    var byKey = {};
    norm.items.forEach(function(item) {
      if (dismissed[item.key]) return;
      if (state.removed[item.key]) return;
      byKey[item.key] = item;
    });
    Object.keys(state.items).forEach(function(key) {
      if (dismissed[key]) return;
      var incoming = state.items[key];
      var prev = byKey[key];
      var latestHit = false;
      (latestExtract.add || []).forEach(function(item) {
        if (item.key === key) latestHit = true;
      });
      if (prev && prev.source === 'user' && !latestHit) return;
      if (prev && sameItem(prev, incoming) && prev.updatedAt) incoming.updatedAt = prev.updatedAt;
      else if (prev && prev.source === 'user' && latestHit) incoming.source = 'conversation';
      byKey[key] = incoming;
    });
    return {
      version: 1,
      items: Object.keys(byKey).map(function(key) { return byKey[key]; }),
      dismissed: Object.keys(dismissed)
    };
  }

  function labDisplay(item) {
    var name = String(item.name || '').replace(/\s+/g, ' ').trim();
    var value = String(item.value == null ? '' : item.value).replace(/\s+/g, ' ').trim();
    if (!name || !value) return '';
    var unit = String(item.unit || '').replace(/\s+/g, ' ').trim();
    var flag = String(item.flag || '').toLowerCase();
    var text = name + ' ' + value + (unit ? ' ' + unit : '');
    if (flag === 'high' || flag === 'low') text += ' (' + flag + ')';
    return clip(text, 80);
  }

  function labIsRelevant(item, text) {
    var flag = String(item && item.flag || '').toLowerCase();
    if (flag === 'high' || flag === 'low') return true;
    return RELEVANT_LAB.test(text);
  }

  function labFactsFromLabs(labs) {
    var panels = recentPanels(labs);
    var found = [];
    var seen = {};
    panels.forEach(function(panel) {
      (panel.biomarkers || []).forEach(function(item) {
        var text = labDisplay(item);
        if (!text || !labIsRelevant(item, text)) return;
        var key = 'lab:' + slug(item.name);
        if (!keyAllowed(key) || seen[key]) return;
        seen[key] = true;
        var dated = panel.date ? text + ' on ' + clip(String(panel.date), 10) : text;
        found.push({
          category: 'lab',
          key: key,
          text: clip(dated, MAX_TEXT),
          source: 'labs'
        });
      });
    });
    return found.slice(0, 16);
  }

  function applyLabFacts(facts, labs) {
    var norm = normalizeFacts(facts);
    var fresh = labFactsFromLabs(labs);
    var freshKeys = {};
    fresh.forEach(function(item) { freshKeys[item.key] = item; });
    var dismissed = {};
    norm.dismissed.forEach(function(key) { dismissed[key] = true; });
    var items = norm.items.filter(function(item) {
      if (item.source !== 'labs') return true;
      return !!freshKeys[item.key];
    });
    fresh.forEach(function(item) {
      if (dismissed[item.key]) return;
      var idx = -1;
      for (var i = 0; i < items.length; i++) {
        if (items[i].key === item.key) idx = i;
      }
      if (idx === -1) items.push(item);
      else if (items[idx].source !== 'user') {
        if (items[idx].text === item.text && items[idx].updatedAt) item.updatedAt = items[idx].updatedAt;
        items[idx] = item;
      }
    });
    return normalizeFacts({ version: 1, items: items, dismissed: norm.dismissed });
  }

  function mergeFacts(left, right) {
    var a = normalizeFacts(left);
    var b = normalizeFacts(right);
    var dismissed = {};
    a.dismissed.concat(b.dismissed).forEach(function(key) { dismissed[key] = true; });
    var byKey = {};
    function rank(item) {
      if (!item) return 9;
      if (item.source === 'user') return 0;
      if (item.source === 'profile') return 1;
      if (item.source === 'conversation') return 2;
      return 3;
    }
    a.items.concat(b.items).forEach(function(item) {
      if (!item || dismissed[item.key]) return;
      var prev = byKey[item.key];
      if (!prev || rank(item) < rank(prev)) byKey[item.key] = item;
      else if (rank(item) === rank(prev) && String(item.updatedAt || '') > String(prev.updatedAt || '')) byKey[item.key] = item;
    });
    return normalizeFacts({
      version: 1,
      items: Object.keys(byKey).map(function(key) { return byKey[key]; }),
      dismissed: Object.keys(dismissed)
    });
  }

  function stackFactItems(stack) {
    var found = [];
    var seen = {};
    (Array.isArray(stack) ? stack : []).forEach(function(item) {
      var name = '';
      var status = '';
      if (typeof item === 'string') name = item;
      else if (item && typeof item === 'object') {
        if (item.status === 'stopped' || item.status === 'paused') return;
        if (!item.status && (item.active === false || item.paused === true)) return;
        name = item.name;
        status = item.status || '';
      }
      name = clip(name, 80);
      if (!name || isInstructionLabel(name) || looksLikeVendor(name)) return;
      var canon = matchCanonical(name);
      var fact = canon ? itemFromCanon(canon, name, 'profile') : {
        category: 'medication',
        key: 'medication:' + slug(name),
        text: name,
        source: 'profile'
      };
      if (!fact || !keyAllowed(fact.key) || seen[fact.key]) return;
      if (status === 'considering' && fact.text.toLowerCase().indexOf('considering') === -1) {
        fact.text = clip(fact.text + ' (considering)', MAX_TEXT);
      }
      seen[fact.key] = true;
      found.push(fact);
    });
    return found;
  }

  function factsForPrompt(knownFacts, stack) {
    var norm = normalizeFacts(knownFacts);
    var dismissed = {};
    norm.dismissed.forEach(function(key) { dismissed[key] = true; });
    var byKey = {};
    norm.items.forEach(function(item) { byKey[item.key] = item; });
    stackFactItems(stack).forEach(function(item) {
      if (dismissed[item.key] || byKey[item.key]) return;
      byKey[item.key] = item;
    });
    return normalizeFacts({
      version: 1,
      items: Object.keys(byKey).map(function(key) { return byKey[key]; }),
      dismissed: norm.dismissed
    });
  }

  function absorbMessages(stored, messages, extras) {
    var state = { items: {}, removed: {} };
    var list = Array.isArray(messages) ? messages : [];
    list.forEach(function(message) {
      if (!message || message.role !== 'user') return;
      applyExtraction(state, extractFromUserText(plain(message.content)));
    });
    if (extras && extras.profile) {
      applyExtraction(state, extractFromUserText(profileAsText(extras.profile)));
    }
    var facts = mergeStored(stored, state, extractFromUserText(latestUserText(list)));
    if (extras && Array.isArray(extras.labs)) facts = applyLabFacts(facts, extras.labs);
    return normalizeFacts(facts);
  }

  function addUserFact(facts, category, text) {
    var norm = normalizeFacts(facts);
    var chosen = CATEGORIES.indexOf(category) === -1 ? 'medication' : category;
    var canon = matchCanonical(text);
    var item;
    if (canon) item = itemFromCanon(canon, text, 'user');
    else {
      var display = clip(String(text || ''), MAX_TEXT);
      if (!display) return norm;
      item = {
        category: chosen,
        key: chosen + ':' + slug(display),
        text: display,
        source: 'user'
      };
    }
    if (!keyAllowed(item.key)) return norm;
    item.source = 'user';
    var items = norm.items.filter(function(existing) { return existing.key !== item.key; });
    items.push(item);
    return normalizeFacts({
      version: 1,
      items: items,
      dismissed: norm.dismissed.filter(function(key) { return key !== item.key; })
    });
  }

  function editFact(facts, key, text) {
    var norm = normalizeFacts(facts);
    var current = null;
    norm.items.forEach(function(item) {
      if (item.key === key) current = item;
    });
    if (!current) return norm;
    var display = clip(text, MAX_TEXT);
    if (!display) return dismissFact(norm, key);
    var canon = matchCanonical(display);
    var next = {
      category: canon ? canon.category : current.category,
      key: canon ? canon.key : (current.category + ':' + slug(display)),
      text: display,
      source: 'user'
    };
    if (!keyAllowed(next.key)) return norm;
    var dismissed = norm.dismissed.filter(function(itemKey) {
      return itemKey !== next.key && itemKey !== key;
    });
    if (next.key !== key) dismissed.push(key);
    var items = norm.items.filter(function(item) {
      return item.key !== key && item.key !== next.key;
    });
    items.push(next);
    return normalizeFacts({ version: 1, items: items, dismissed: dismissed });
  }

  function dismissFact(facts, key) {
    var norm = normalizeFacts(facts);
    if (!keyAllowed(key)) return norm;
    var dismissed = norm.dismissed.filter(function(itemKey) { return itemKey !== key; });
    dismissed.push(key);
    return normalizeFacts({
      version: 1,
      items: norm.items.filter(function(item) { return item.key !== key; }),
      dismissed: dismissed
    });
  }

  function recentPanels(labs) {
    var list = Array.isArray(labs) ? labs.filter(function(lab) { return lab && typeof lab === 'object'; }) : [];
    list.sort(function(a, b) {
      return String(a.date || '').localeCompare(String(b.date || ''));
    });
    return list.slice(-3);
  }

  function formatRecentLabs(labs) {
    var panels = recentPanels(labs);
    if (!panels.length) return '';
    var lines = ['RECENT LABS (saved panels, not a diagnosis):'];
    var used = 0;
    panels.forEach(function(panel) {
      var picked = [];
      (panel.biomarkers || []).forEach(function(item) {
        var text = labDisplay(item);
        if (!text || !labIsRelevant(item, text)) return;
        picked.push('- ' + text);
      });
      var when = clip(panel.date || 'Undated', 32) || 'Undated';
      if (!picked.length) {
        lines.push(when + ': a panel is on file with no high, low, or hormone markers in the saved set.');
        return;
      }
      lines.push(when + ':');
      picked.slice(0, 12).forEach(function(line) {
        if (used >= 30) return;
        lines.push(line);
        used += 1;
      });
    });
    lines.push('These are the user\'s reported results. Do not invent numbers, ranges, or doses from them.');
    return lines.join('\n');
  }

  function formatProfileBlock(profile) {
    var src = normalizeProfile(profile);
    if (!src) return 'Profile: none saved.';
    var bits = [];
    if (src.name) bits.push(src.name);
    if (src.age) bits.push(src.age);
    if (src.state) bits.push(src.state);
    if (src.goal) bits.push('goal ' + src.goal);
    if (src.conditions) bits.push('conditions/medications: ' + src.conditions);
    if (src.experience) bits.push('peptide experience: ' + src.experience);
    return 'Profile: ' + bits.join('; ') + '.';
  }

  function formatStackBlock(stack) {
    var items = stackFactItems(stack);
    if (!items.length) return 'My Stack: none saved.';
    return 'My Stack: ' + items.map(function(item) { return item.text; }).join('; ') + '.';
  }

  function formatFactsBlock(facts) {
    var norm = normalizeFacts(facts);
    if (!norm.items.length) {
      return 'KNOWN FACTS: None saved yet. Do not invent medications, hormones, conditions, labs, or preferences, and do not claim you remember any from an earlier conversation.';
    }
    var lines = ['KNOWN FACTS (durable profile — check this before every recommendation):'];
    CATEGORIES.forEach(function(category) {
      var group = norm.items.filter(function(item) { return item.category === category; });
      if (!group.length) return;
      lines.push(CATEGORY_LABELS[category] + ':');
      group.forEach(function(item) {
        lines.push('- ' + item.text);
      });
    });
    lines.push('A dose in this list is the user\'s own note, not a dose you are recommending. Do not invent doses. Do not recite this whole profile unless the user asks what you have saved. Do not ask again for a fact already listed. If a fact is not in What we know about this user, KNOWN FACTS, RECENT LABS, the active stack, the earlier-conversation summary, or the messages in this request, you do not have it. Never say you remembered a fact from an earlier conversation unless it is written in one of those places.');
    return lines.join('\n');
  }

  function formatUserKnowledge(input) {
    var facts = input && input.facts;
    var labs = input && input.labs;
    var profile = input && input.profile;
    var stack = input && input.stack;
    var promptFacts = factsForPrompt(facts, stack);
    var lines = ['What we know about this user:'];
    lines.push(formatProfileBlock(profile));
    lines.push(formatStackBlock(stack));
    lines.push(formatFactsBlock(promptFacts));
    var labsBlock = formatRecentLabs(labs);
    lines.push(labsBlock || 'RECENT LABS: none saved.');
    lines.push('This block is present on every request. Check it before answering. Do not invent medications, supplements, conditions, or labs that are not listed here or in the messages.');
    return lines.join('\n');
  }

  function isFactish(text) {
    return /\b(i(?:'m| am)\s+(?:(?:already|also|still|currently)\s+)*(?:on|taking)|i(?:\s+(?:already|also|still))?\s+take|i have|my goal|i prefer|diagnos|prescrib|supplement|trt|testosterone|already on|stack includes)\b/i.test(text);
  }

  function summarizeOmitted(omitted) {
    var list = Array.isArray(omitted) ? omitted : [];
    if (!list.length) return '';
    var high = [];
    var low = [];
    var compounds = {};
    list.forEach(function(message, index) {
      var text = clip(plain(message && message.content), 180);
      if (!text) return;
      if (message.role === 'assistant') {
        CANON.forEach(function(canon) {
          if (matchCanonical(text) && new RegExp(canon.re.source, 'i').test(text)) compounds[canon.text] = true;
        });
        return;
      }
      if (message.role !== 'user') return;
      if (/^my profile\s*:/i.test(text)) return;
      if (/^i have uploaded my file\b/i.test(text)) return;
      if (/^(ok|okay|thanks|thank you|yes|no|hi|hello|hey)\b/i.test(text) && text.length < 40) return;
      var line = { index: index, text: text };
      if (isFactish(text)) high.push(line);
      else low.push(line);
    });
    var picked = [];
    var seen = {};
    function take(line) {
      if (!line || seen[line.text]) return;
      seen[line.text] = true;
      picked.push(line);
    }
    high.slice(0, 8).forEach(take);
    high.slice(-3).forEach(take);
    low.slice(-4).forEach(take);
    picked.sort(function(a, b) { return a.index - b.index; });
    var lines = ['EARLIER CONVERSATION SUMMARY (these turns are not in the message list; use them as background and prefer What we know about this user if they disagree):'];
    var extracted = [];
    var extractedSeen = {};
    list.forEach(function(message) {
      if (!message || message.role !== 'user') return;
      extractFromUserText(plain(message.content)).add.forEach(function(item) {
        if (!item || extractedSeen[item.key] || isInstructionLabel(item.text)) return;
        extractedSeen[item.key] = true;
        extracted.push(item.text);
      });
    });
    if (extracted.length) lines.push('- Facts stated earlier: ' + extracted.slice(0, 16).join('; ') + '.');
    var budget = 3200;
    picked.forEach(function(line) {
      var row = '- User: ' + line.text;
      if (lines.join('\n').length + row.length > budget) return;
      lines.push(row);
    });
    var names = Object.keys(compounds).slice(0, 12);
    if (names.length) lines.push('- Compounds mentioned in earlier replies: ' + names.join(', ') + '.');
    if (lines.length === 1) return '';
    return lines.join('\n');
  }

  function formatReplyReminder(facts, stack) {
    var norm = factsForPrompt(facts, stack);
    var lines = norm.items.filter(function(item) {
      return item.category === 'medication' || item.category === 'peptide' || item.category === 'condition';
    });
    if (!lines.length) {
      return 'APPLY THESE FACTS IN THIS REPLY: none saved. Do not invent a medication, hormone, peptide, or condition, and do not claim you remember one.';
    }
    return 'APPLY THESE FACTS IN THIS REPLY: ' + lines.map(function(item) { return item.text; }).join('; ') + '. When you recommend, compare, or say what to keep in mind, name each of these that would change the advice and account for it. Do not dump unrelated saved facts. Do not claim you remembered anything that is not written in this prompt.';
  }

  function formatMemoryPrompt(input) {
    var facts = input && input.facts;
    var labs = input && input.labs;
    var summary = input && input.summary ? String(input.summary).trim() : '';
    var parts = [formatUserKnowledge({
      facts: facts,
      labs: labs,
      profile: input && input.profile,
      stack: input && input.stack
    })];
    if (summary) parts.push(summary);
    parts.push('Before recommending anything, check What we know about this user, KNOWN FACTS, RECENT LABS, and the user\'s active stack. Tailor the answer to them. Do not claim memory you do not have in this prompt.');
    return parts.join('\n\n');
  }

  return {
    CATEGORIES: CATEGORIES,
    CATEGORY_LABELS: CATEGORY_LABELS,
    emptyFacts: emptyFacts,
    normalizeFacts: normalizeFacts,
    extractFromUserText: extractFromUserText,
    absorbMessages: absorbMessages,
    mergeFacts: mergeFacts,
    factsForPrompt: factsForPrompt,
    addUserFact: addUserFact,
    editFact: editFact,
    dismissFact: dismissFact,
    formatRecentLabs: formatRecentLabs,
    formatMemoryPrompt: formatMemoryPrompt,
    formatUserKnowledge: formatUserKnowledge,
    summarizeOmitted: summarizeOmitted,
    formatReplyReminder: formatReplyReminder,
    normalizeProfile: normalizeProfile,
    LAB_MARKERS: LAB_MARKERS
  };
});
