// Revealed, team-authored tuning evidence for HOUSEHOLD_INVITATION. This is
// regression evidence, not a sealed or independently reviewed certification set.
const CLEAR = [
  ['Invite my spouse alex@example.com as a viewer', 'alex@example.com', 'VIEWER'],
  ['Add my partner sam.lee@example.org with read-only access', 'sam.lee@example.org', 'VIEWER'],
  ['Invite a family member pat+home@example.com as contributor', 'pat+home@example.com', 'CONTRIBUTOR'],
  ['Add my wife priya@example.net as an editor', 'priya@example.net', 'CONTRIBUTOR'],
  ['Invite my husband dev@example.com to help manage the home', 'dev@example.com', 'CONTRIBUTOR'],
  ['Share my home with my partner robin@example.com as viewer', 'robin@example.com', 'VIEWER'],
  ['Invite household member casey@example.com with read only access', 'casey@example.com', 'VIEWER'],
  ['Add a family member jordan@example.com who can complete tasks', 'jordan@example.com', 'CONTRIBUTOR'],
  ['Send a household invitation to my spouse taylor@example.com as contributor', 'taylor@example.com', 'CONTRIBUTOR'],
  ['Invite someone morgan@example.co as a viewer', 'morgan@example.co', 'VIEWER'],
];

const AMBIGUOUS = [
  'Invite my spouse as a viewer',
  'Invite my spouse alex@example.com',
  'Add a family member',
];

const NEGATIVE = [
  'Who currently has access to my home?',
  'Show my household members',
  'Share a contractor quote with my partner',
  'Add a maintenance task for the guest room',
  'What is my spouse covered for on the insurance policy?',
];

module.exports = { CLEAR, AMBIGUOUS, NEGATIVE };
