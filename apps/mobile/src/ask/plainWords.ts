/** Words the server uses for itself, said plainly. Only what is shown changes: what is sent stays the server's. */
export const guideWords = (text: string) => text.replace(/guided journey/g, 'guide').replace(/Guided journey/g, 'Guide');

/** For a guide's own card and reviews, where every "journey" is the guide. */
export const journeyWords = (text: string) => guideWords(text).replace(/\bjourney/g, 'guide').replace(/\bJourney/g, 'Guide');

/** Buttons that send a sentence of the server's: the question shown is what was pressed for. */
const ASKED: Record<string, string> = {
  'Show my coverage review status': 'What should I ask my insurer?',
  'Start a claim': 'Record a claim',
};
export const askedText = (question: string) => ASKED[question.trim().replace(/\.$/, '')] ?? guideWords(question);
