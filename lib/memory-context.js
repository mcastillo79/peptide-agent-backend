const { partitionMessagesForModel } = require('./history-window');
const facts = require('./known-facts');

function buildMemoryContext(input) {
  const raw = Array.isArray(input && input.rawMessages) ? input.rawMessages : [];
  const partitioned = partitionMessagesForModel(raw);
  const labsProvided = !!(input && Array.isArray(input.labs));
  const labs = labsProvided ? input.labs : null;
  const knownFacts = facts.absorbMessages(input && input.knownFacts, raw, labsProvided ? { labs: labs } : {});
  const summary = facts.summarizeOmitted(partitioned.omitted);
  const prompt = facts.formatMemoryPrompt({
    facts: knownFacts,
    labs: labs || [],
    summary: summary
  });
  return {
    messages: partitioned.messages,
    knownFacts: knownFacts,
    summary: summary,
    omittedCount: partitioned.omitted.length,
    prompt: prompt,
    reminder: facts.formatReplyReminder(knownFacts)
  };
}

module.exports = {
  buildMemoryContext: buildMemoryContext
};
