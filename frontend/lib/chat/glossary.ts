/** One-line explanations for the abbreviations the confidence panel uses. */
export const GLOSSARY = {
  TC: "Token confidence: how probable the model found each word it wrote. Low means it was guessing.",
  SCS: "Self-consistency: whether several independently sampled answers agree with each other.",
  RSG: "Retrieval gap: how clearly the best passage beat the runner-up. A wide gap means one clear match.",
  GRD: "Grounding: the share of the answer's content words that appear in the retrieved passages.",
  C: "Composite confidence: the signals combined into one score from 0 to 1. The gate acts on this number.",
  "θ_high": "At or above this score the answer is accepted as it is.",
  "θ_mid": "From θ_mid up to θ_high, more passages are fetched and the answer is drafted again.",
  "θ_low":
    "From θ_low up to θ_mid, individual claims are checked against the sources. Below θ_low the question is rewritten and generation restarts.",
  Class: "How the question was classified: simple, factoid, multi-hop or open-ended. Each class has its own thresholds.",
  Tier: "The model that wrote this answer.",
} as const;

export type GlossaryTerm = keyof typeof GLOSSARY;
