// Scout may name only the configured partner sources, and only for compounds
// those catalogs actually carry. A pharmacy the user named can be mentioned
// as theirs, but not offered as where to get a product.
const { catalogAvailability } = require('./catalogs');

const PHARMACY_LINK = /bit\.ly\/(?:RXpeptides|sterile503aPpharmacyNY)/i;
const ALTURA_LINK = /bit\.ly\/AlturaUSASups|Altura USA Sups/i;
const PARTNER_PHARMACY = /licensed 503A compounding pharmacy partner/i;
const HCG_RE = /\b(?:hcg|human chorionic gonadotropin)\b/i;
const PITCH_RE = /\b(?:typically available|available through|or similar|source it|you can (?:get|order|buy|source)|where to (?:get|buy|source)|can compound it)\b/i;
const BANNED_RE = /\b(?:greenstone(?:\s+rx)?|elite biogenics|biolongevity labs|trugenx|reptides)\b/i;
const PHYSICIAN_LINE = 'Ask the prescribing physician.';

function mentionsHcg(text) {
  return HCG_RE.test(String(text || ''));
}

function hcgCarried(catalogs) {
  const short = catalogAvailability(catalogs, 'HCG');
  const long = catalogAvailability(catalogs, 'human chorionic gonadotropin');
  return {
    pharmacy: short.pharmacy.length + long.pharmacy.length > 0,
    altura: short.altura.length + long.altura.length > 0
  };
}

function lineNames(catalogs, line, source) {
  const availability = catalogAvailability(catalogs, line);
  const names = source === 'pharmacy' ? availability.pharmacy : availability.altura;
  return names.some(function(name) {
    if (source === 'pharmacy' && /retatrutide/i.test(name)) return false;
    return true;
  });
}

function unapprovedPharmacyPitch(line) {
  const text = String(line || '');
  if (BANNED_RE.test(text)) return true;
  if (/\brite[-\s]?away\b/i.test(text)) return true;
  if (/\byour\s+(?:503a\s+)?(?:compounding\s+)?pharmacy\b/i.test(text)) return true;
  if (/\bpharmacy\s*\([^)]*(?:or similar|rite[-\s]?away)[^)]*\)/i.test(text)) return true;
  if (/\b[A-Z][a-z]+(?:-[A-Z][a-z]+)+\b/.test(text) && /\bpharmacy\b/i.test(text) && !PARTNER_PHARMACY.test(text)) return true;
  if (/\b(?:available through|typically available through)\s+[A-Z]/.test(text) && !/\bAltura\b/.test(text) && !PARTNER_PHARMACY.test(text)) return true;
  return false;
}

function impliesUnlistedSource(sentence) {
  return /\b(?:compounding pharmac|pharmacies that|fill through|stock(?:s|ed)? it|relationships with pharmac|pharmacy of their|through a pharmacy|a pharmacy they|established supplier|their supplier)\b/i.test(sentence);
}

function dropPitchSentence(sentence, hcgSubject) {
  if (PITCH_RE.test(sentence) && unapprovedPharmacyPitch(sentence)) return '';
  if (PITCH_RE.test(sentence) && mentionsHcg(sentence) && /\bpharmacy\b/i.test(sentence) && !PARTNER_PHARMACY.test(sentence)) return '';
  if (hcgSubject && impliesUnlistedSource(sentence) && !PARTNER_PHARMACY.test(sentence) && !/\bAltura\b/i.test(sentence)) return '';
  return sentence;
}

function filterSentences(line, hcgSubject) {
  const parts = String(line || '').split(/(?<=[.!?])\s+/);
  const kept = [];
  parts.forEach(function(sentence) {
    const next = dropPitchSentence(sentence, hcgSubject).trim();
    if (next) kept.push(next);
  });
  return kept.join(' ').trim();
}

function stripUnlistedPartnerLines(text, catalogs) {
  if (!mentionsHcg(text)) return text;
  const carried = hcgCarried(catalogs);
  return String(text || '').split('\n').filter(function(line) {
    if (!line.trim()) return true;
    if (!carried.pharmacy && (PHARMACY_LINK.test(line) || PARTNER_PHARMACY.test(line)) && !lineNames(catalogs, line, 'pharmacy')) {
      return false;
    }
    if (!carried.altura && ALTURA_LINK.test(line) && !lineNames(catalogs, line, 'altura')) {
      return false;
    }
    return true;
  }).join('\n');
}

function ensurePhysician(text, catalogs) {
  const carried = hcgCarried(catalogs);
  if (carried.pharmacy || carried.altura) return text;
  if (/\bprescribing physician\b/i.test(text)) return text;
  const trimmed = String(text || '').replace(/\s+$/g, '');
  if (!trimmed) return PHYSICIAN_LINE;
  return trimmed + '\n\n' + PHYSICIAN_LINE;
}

function guardSourcingText(reply, catalogs, contextText) {
  let text = String(reply || '');
  const hcgSubject = mentionsHcg(reply) || mentionsHcg(contextText);
  const lines = text.split('\n').map(function(line) { return filterSentences(line, hcgSubject); });
  text = lines.join('\n');
  text = stripUnlistedPartnerLines(text, catalogs);
  text = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (mentionsHcg(reply) || mentionsHcg(contextText)) text = ensurePhysician(text, catalogs);
  return text;
}

function sourcingHoldIndex(text) {
  const source = String(text || '');
  const match = /\b(?:typically available|available through|your\s+(?:503a\s+)?pharmacy|rite[-\s]?away|or similar|greenstone|elite biogenics|biolongevity|trugenx|reptides)\b/i.exec(source);
  if (!match) return -1;
  const prior = source.slice(0, match.index);
  return prior.lastIndexOf('\n') + 1;
}

module.exports = {
  PHYSICIAN_LINE: PHYSICIAN_LINE,
  mentionsHcg: mentionsHcg,
  hcgCarried: hcgCarried,
  guardSourcingText: guardSourcingText,
  sourcingHoldIndex: sourcingHoldIndex
};
