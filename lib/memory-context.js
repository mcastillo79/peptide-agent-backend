const { partitionMessagesForModel } = require('./history-window');
const facts = require('./known-facts');

function buildMemoryContext(input) {
  const raw = Array.isArray(input && input.rawMessages) ? input.rawMessages : [];
  const partitioned = partitionMessagesForModel(raw);
  const labsProvided = !!(input && Array.isArray(input.labs));
  const labs = labsProvided ? input.labs : null;
  const profile = facts.normalizeProfile(input && input.profile);
  const stack = input && Array.isArray(input.activeStack) ? input.activeStack : [];
  const extras = {};
  if (labsProvided) extras.labs = labs;
  if (profile) extras.profile = profile;
  const knownFacts = facts.absorbMessages(input && input.knownFacts, raw, extras);
  const summary = facts.summarizeOmitted(partitioned.omitted);
  const prompt = facts.formatMemoryPrompt({
    facts: knownFacts,
    labs: labs || [],
    summary: summary,
    profile: profile,
    stack: stack
  });
  return {
    messages: partitioned.messages,
    knownFacts: knownFacts,
    summary: summary,
    omittedCount: partitioned.omitted.length,
    prompt: prompt,
    reminder: facts.formatReplyReminder(knownFacts, stack)
  };
}

module.exports = {
  buildMemoryContext: buildMemoryContext
};
