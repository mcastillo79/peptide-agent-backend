// Visible disclaimer, the short reply reminder, and the check for when a
// reply is substantive enough to need that reminder.
(function(root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EducationalDisclaimer = api;
})(typeof window !== 'undefined' ? window : globalThis, function() {
  var CHAT_DISCLAIMER = 'Not medical advice. All information is hypothetical and for educational purposes only. Always consult a licensed physician.';
  var FOOTER_TEXT = 'Not medical advice. Independent educational AI tool. Hypothetical and educational only. No products sold. Always consult a physician.';
  var EDUCATIONAL_REMINDER = 'Educational and hypothetical only, not medical advice. Review with your physician.';

  var REMINDER_RE = /educational and hypothetical only, not medical advice\.\s*review with your physician\.?/i;
  var USER_SUBSTANTIVE_RE = /\b(?:protocols?|stacks?|regimens?|doses?|dosing|dosages?|reconstitut\w*|sourc(?:e|es|ing)|where to (?:buy|get|source)|pharmac(?:y|ies)|altura|bloodwork|lab results?|my labs|these labs|biomarkers?)\b/i;
  var RETA_RE = /\b(?:retatrutide|\breta)\b/i;
  var RETA_SOURCING_RE = /\b(?:sourc(?:e|es|ing)|buy|buying|order|purchase|where (?:can|do|should) i)\b/i;
  var PROTOCOL_RE = /\b(?:your|a|the|this|sample|example|hypothetical|suggested|beginner|current|updated|wolverine|peptide)\s+(?:protocol|stack|regimen)\b/i;
  var DOSE_RE = /\b\d+(?:\.\d+)?\s*(?:mg|mcg|µg|ug|iu)\b/i;
  var PREP_RE = /\b(?:reconstitut\w*|bacteriostatic water)\b/i;
  var SOURCING_RE = /\b(?:bit\.ly\/|503a|compounding pharmacy|altura usa|fgp15|rxpeptides|pharmacy partner|sourcing option)\b/i;
  var LAB_PHRASE_RE = /\b(?:your (?:labs|lab results|bloodwork|results)|lab interpretation|reference range|biomarkers?)\b/i;
  var LAB_MARKER_RE = /\b(?:ferritin|igf-?1|hba1c|a1c|tsh|estradiol|testosterone|hematocrit|hemoglobin)\b/i;
  var LAB_SIGNAL_RE = /\b(?:ng\/ml|ng\/dl|pg\/ml|nmol\/l|mmol\/l|mg\/dl|g\/dl|high|low|elevated|deficient|reference)\b/i;

  function hasEducationalReminder(text) {
    return REMINDER_RE.test(String(text || ''));
  }

  function userAskedRetaSourcing(text) {
    var t = String(text || '');
    if (!RETA_RE.test(t)) return false;
    return RETA_SOURCING_RE.test(t);
  }

  function userTurnIsSubstantive(text) {
    if (userAskedRetaSourcing(text)) return false;
    return USER_SUBSTANTIVE_RE.test(String(text || ''));
  }

  function isRetaSourcingReply(text) {
    var t = String(text || '');
    if (!RETA_RE.test(t)) return false;
    if (/typeform\.com\/to\/A1ojtRP6/i.test(t)) return true;
    return /\b(?:special request|available by special)\b/i.test(t);
  }

  function replyLooksSubstantive(text) {
    var t = String(text || '');
    if (PROTOCOL_RE.test(t) || DOSE_RE.test(t) || PREP_RE.test(t) || SOURCING_RE.test(t)) return true;
    if (LAB_PHRASE_RE.test(t)) return true;
    return LAB_MARKER_RE.test(t) && LAB_SIGNAL_RE.test(t);
  }

  function replyNeedsEducationalReminder(text, policy) {
    var t = String(text || '').trim();
    if (!t || hasEducationalReminder(t)) return false;
    if (policy && policy.retaSourcing) return false;
    if (isRetaSourcingReply(t)) return false;
    if (replyLooksSubstantive(t)) return true;
    return !!(policy && policy.substantiveTurn && t.length >= 160);
  }

  function ensureEducationalReminder(text, policy) {
    var source = String(text || '');
    if (!replyNeedsEducationalReminder(source, policy)) return source;
    return source.replace(/\s+$/g, '') + '\n\n' + EDUCATIONAL_REMINDER;
  }

  function unreleasedReminder(cleaned, released) {
    if (String(cleaned || '').indexOf(EDUCATIONAL_REMINDER) === -1) return '';
    if (String(released || '').indexOf(EDUCATIONAL_REMINDER) !== -1) return '';
    if (/\n\n$/.test(String(released || ''))) return EDUCATIONAL_REMINDER;
    return '\n\n' + EDUCATIONAL_REMINDER;
  }

  function withExportDisclaimer(text) {
    var value = String(text || '').replace(/\s+$/g, '');
    if (!value || value.indexOf(CHAT_DISCLAIMER) !== -1) return value;
    return value + '\n\n' + CHAT_DISCLAIMER;
  }

  function educationalTurnLine(policy) {
    if (policy && policy.retaSourcing) {
      return 'EDUCATIONAL NOTE: This is a retatrutide sourcing question. Follow rule 2. Do not add an educational reminder line, and do not mention the user\'s physician.';
    }
    if (policy && policy.substantiveTurn) {
      return 'EDUCATIONAL NOTE: Frame this reply as hypothetical and for education, not as medical advice or a prescription. End with this exact line and nothing longer: "' + EDUCATIONAL_REMINDER + '"';
    }
    return 'EDUCATIONAL NOTE: Do not append an educational reminder or a disclaimer block on this reply.';
  }

  return {
    CHAT_DISCLAIMER: CHAT_DISCLAIMER,
    FOOTER_TEXT: FOOTER_TEXT,
    EDUCATIONAL_REMINDER: EDUCATIONAL_REMINDER,
    hasEducationalReminder: hasEducationalReminder,
    userAskedRetaSourcing: userAskedRetaSourcing,
    userTurnIsSubstantive: userTurnIsSubstantive,
    isRetaSourcingReply: isRetaSourcingReply,
    replyNeedsEducationalReminder: replyNeedsEducationalReminder,
    ensureEducationalReminder: ensureEducationalReminder,
    unreleasedReminder: unreleasedReminder,
    withExportDisclaimer: withExportDisclaimer,
    educationalTurnLine: educationalTurnLine
  };
});
