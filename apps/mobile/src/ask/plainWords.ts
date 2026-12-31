/** Words the server uses for itself, said plainly. Only what is shown changes: what is sent stays the server's. */
export const guideWords = (text: string) => text.replace(/guided journey/g, 'guide').replace(/Guided journey/g, 'Guide');

/** For a guide's own card and reviews, where every "journey" is the guide. */
export const journeyWords = (text: string) => guideWords(text).replace(/\bjourney/g, 'guide').replace(/\bJourney/g, 'Guide');

/** Buttons that send a sentence of the server's: the question shown is what was pressed for. */
const ASKED: Record<string, string> = {
  'Show my coverage review status': 'What should I ask my insurer?',
  'Start a claim': 'Record a claim',
  'Manage this ownership cost item': 'Record or change a home cost',
  'Set up my current plan for this recurring cost': 'Add what I pay for this bill',
  'Set up or update the HOA details for this home': 'Add my HOA details',
  'Show my negotiation shield cases': 'Help me negotiate',
  'Show my upgrade planner options': 'Compare my home upgrades',
  'Show my service price radar': 'Check a contractor’s quote',
  'Show my price finalizations': 'Show my agreed prices',
  'Show my do-nothing simulation': 'What could putting off repairs cost me?',
  'Show my home break-even analysis': 'When will I break even?',
  'Should I sell, hold or rent my home?': 'Should I sell, keep or rent?',
  'Recalculate this upgrade option': 'Estimate this upgrade',
  'Calculate these upgrade options': 'Estimate these upgrades',
};
export const askedText = (question: string) => ASKED[question.trim().replace(/\.$/, '')] ?? guideWords(question);
