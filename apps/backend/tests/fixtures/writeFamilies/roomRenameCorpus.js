// BICC-1D.n / GATE-008 / EVAL-010: tuning corpus for the ROOM_RENAME write family (renaming a room by typed text). A typed rename names a room and, usually, the new name; it opens a review card that pre-fills the
// stated new name (or the current name when none was stated) and is never written directly, so the proposal measured here is that card: which room, which field, which value. Labels were written from what a
// homeowner means BEFORE the router and the parser were run on them. Team-authored and revealed: tuning evidence only, never sealed or independently reviewed certification evidence.
const at = new Date('2026-09-01T00:00:00.000Z');
const updatedAt = new Date('2026-08-01T00:00:00.000Z');
const ROOMS = [
  { id: 'r-kitchen', name: 'Kitchen', type: 'KITCHEN', floorLevel: 0 }, { id: 'r-garage', name: 'Garage', type: 'GARAGE', floorLevel: 0 }, { id: 'r-guest', name: 'Guest Room', type: 'BEDROOM', floorLevel: 1 },
  { id: 'r-primary', name: 'Primary Bedroom', type: 'BEDROOM', floorLevel: 1 }, { id: 'r-basement', name: 'Basement', type: 'BASEMENT', floorLevel: -1 }, { id: 'r-office', name: 'Home Office', type: 'OFFICE', floorLevel: 0 },
  { id: 'r-living', name: 'Living Room', type: 'LIVING_ROOM', floorLevel: 0 }, { id: 'r-laundry', name: 'Laundry Room', type: 'LAUNDRY', floorLevel: 0 },
].map((room) => ({ ...room, updatedAt }));

const clear = (message, roomId, value) => ({ kind: 'CLEAR', message, expected: { roomId, field: 'name', value } });
const CLEAR = [
  clear('Rename the guest room to Den', 'r-guest', 'Den'),
  clear('Rename the Kitchen to Galley', 'r-kitchen', 'Galley'),
  clear('Rename Garage to Workshop', 'r-garage', 'Workshop'),
  clear('Can you rename the basement to Rec Room', 'r-basement', 'Rec Room'),
  clear('Rename my primary bedroom to Main Suite', 'r-primary', 'Main Suite'),
  clear('Change the name of the guest room to Study', 'r-guest', 'Study'),
  clear('Change the name of the Garage to Workshop', 'r-garage', 'Workshop'),
  clear('Update the name of the living room to Family Room', 'r-living', 'Family Room'),
  clear('Please rename the laundry room to Utility Room', 'r-laundry', 'Utility Room'),
  clear('Rename the home office to Studio', 'r-office', 'Studio'),
  clear('Rename the room called Garage to Workshop', 'r-garage', 'Workshop'),
  // The new name contains another room's name (or its own): the room is the one before "to".
  clear('Rename the Primary Bedroom to Primary Bedroom Suite', 'r-primary', 'Primary Bedroom Suite'),
  clear('Rename the Kitchen to "Chef Kitchen"', 'r-kitchen', 'Chef Kitchen'),
  clear('rename the guest room to den', 'r-guest', 'Den'),
  clear('Rename the guest room to Den please', 'r-guest', 'Den'),
  clear('Edit the name of the basement to Man Cave', 'r-basement', 'Man Cave'),
  clear('Rename the Kitchen room to Galley.', 'r-kitchen', 'Galley'),
  // No new name stated: the card opens with the current name for the person to edit.
  clear('The name of the Garage room is wrong, fix it', 'r-garage', 'Garage'),
  clear('Rename the guest room', 'r-guest', 'Guest Room'),
  clear('Fix the name of the kitchen', 'r-kitchen', 'Kitchen'),
];

// The room cannot be told from the words: one focused question with the recorded rooms, never a guessed room and never a card.
const ambiguous = (message) => ({ kind: 'AMBIGUOUS', message });
const AMBIGUOUS = [ambiguous('Rename this room'), ambiguous('Rename the room'), ambiguous('Rename the spare room to Den'), ambiguous('Rename the Attic to Storage'), ambiguous('Rename the bedroom to Nursery')];

// Not "rename a room": no room card.
const NEGATIVE = [
  'Rename the dishwasher to Bosch', 'Rename the kitchen faucet to Moen', 'Show my rooms', 'Add a room called Office', 'Delete the guest room', 'What is the name of the Garage?', 'Rename my task to clean gutters',
  'Rename the warranty for my dishwasher', 'Rename my account', 'Change the name on my account', 'Update the name of my insurance policy', 'Rename the project to Kitchen remodel', 'Change the name of the contractor to Bob',
  'Rename the garage door opener to Chamberlain', 'What is in the basement?',
].map((message) => ({ kind: 'NEGATIVE', message }));

module.exports = Object.freeze({ at, ROOMS, CLEAR, AMBIGUOUS, NEGATIVE });
