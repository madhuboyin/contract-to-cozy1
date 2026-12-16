// "How do I file a claim on my home warranty?" (browser run 2026-12-16) opened an insurance claim draft. Asking HOW a warranty claim works is answered by the
// warranty lookup with the recorded provider and the steps; "File a warranty claim for my dishwasher" still drafts the claim (CLAIM_FILE). Leaf module: the router and the handler both read it.
const CLAIM_WORDS = /\b(?:file|make|start|open|submit|raise|put in)\b.{0,25}\bclaims?\b.{0,30}\bwarrant(?:y|ies)\b|\bwarranty (?:claims?|service requests?)\b|\b(?:claim|service call)\b.{0,20}\b(?:on|with|under|through)\s+(?:my|the|our)\s+(?:home\s+)?warranty\b/i;
const HOW_TO = /^\s*(?:so\s+)?(?:how (?:do|can|should|would) (?:i|we)|how does|what(?:['’]s| is) the (?:process|way)|what (?:are the steps|do i do|should i do)|where do (?:i|we)|who do (?:i|we) (?:call|contact))\b/i;

export const WARRANTY_CLAIM_QUESTION = {
  test: (message: string): boolean => HOW_TO.test(message) && CLAIM_WORDS.test(message),
};
