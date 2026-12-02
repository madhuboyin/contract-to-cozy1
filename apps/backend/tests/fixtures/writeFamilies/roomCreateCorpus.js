// BICC-1D.n / GATE-008 / EVAL-010: tuning corpus for the ROOM_CREATE write family. A typed "add a room" request opens the "Add a room" form with what was said filled in (name, type, floor level) and is never
// written directly, so the proposal measured here is the capture candidate. Labels were written from what a homeowner means BEFORE the router and the seed builder were run on them: a name only when the request
// gives one, a type only when it is named, a floor only when it is stated. Team-authored and revealed: tuning evidence only, never sealed or independently reviewed certification evidence.
const at = new Date('2026-09-01T00:00:00.000Z');
const EXISTING_ROOMS = [{ id: 'r-kitchen', name: 'Kitchen', createdAt: new Date('2026-01-01T00:00:00.000Z') }, { id: 'r-garage', name: 'Garage', createdAt: new Date('2026-01-01T00:00:00.000Z') }];

const clear = (message, expected) => ({ kind: 'CLEAR', message, expected });
const CLEAR = [
  clear('Add a room called Office', { name: 'Office', type: 'OFFICE' }),
  clear('Create a new room called Home Theater', { name: 'Home Theater' }),
  clear('Add a room named Sunroom', { name: 'Sunroom' }),
  clear('Add a basement room', { type: 'BASEMENT', floorLevel: -1 }),
  clear('Add a new bedroom', { type: 'BEDROOM' }),
  clear('Add a bathroom', { type: 'BATHROOM' }),
  clear('Add a living room called The Den', { name: 'Den', type: 'LIVING_ROOM' }),
  clear('Please add a guest room', { type: 'BEDROOM' }),
  clear('Create a room called Gym on the lower level', { name: 'Gym', floorLevel: -1 }),
  clear('Add a room called Library on the second floor', { name: 'Library', floorLevel: 1 }),
  clear('Add a room called Craft Room on floor 2', { name: 'Craft Room', floorLevel: 2 }),
  clear('I need to add a laundry room', { type: 'LAUNDRY' }),
  clear('Add a dining room', { type: 'DINING' }),
  clear('Set up a new room called Mudroom', { name: 'Mudroom' }),
  clear('Make a new room named Pantry on the ground floor', { name: 'Pantry', floorLevel: 0 }),
  clear('Add a nursery', { type: 'BEDROOM' }),
  clear('Can you add a room called Workshop', { name: 'Workshop' }),
  clear('Add a new room', {}),
  clear('Add a room', {}),
  clear('Create a family room on the first floor', { type: 'LIVING_ROOM', floorLevel: 0 }),
];

// Not enough to seed anything: the form still opens (an explicit "add a room"), with nothing invented.
const ambiguous = (message) => ({ kind: 'AMBIGUOUS', message });
const AMBIGUOUS = [ambiguous('Add a room'), ambiguous('Add a new room'), ambiguous('Create a spare room')];

// Requests that are not "add a new room to the home record": no room form.
const NEGATIVE = [
  'Add a dishwasher to the bedroom', 'Add a thermostat in the bathroom', 'Add a task to clean the bathroom', 'Add a warranty for my dishwasher', 'Show my rooms', 'Rename the guest room',
  'What is in the living room?', 'Add a smoke detector to the basement', 'Add an expense of $50', 'Add a repair record for the furnace', 'Add my spouse to the home', 'How many rooms are in my house?',
  'Add a sofa to the living room', 'Delete the guest room', 'Add a note about the bedroom',
].map((message) => ({ kind: 'NEGATIVE', message }));

module.exports = Object.freeze({ at, EXISTING_ROOMS, CLEAR, AMBIGUOUS, NEGATIVE });
