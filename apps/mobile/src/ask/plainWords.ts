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
};
export const askedText = (question: string) => ASKED[question.trim().replace(/\.$/, '')] ?? guideWords(question);
