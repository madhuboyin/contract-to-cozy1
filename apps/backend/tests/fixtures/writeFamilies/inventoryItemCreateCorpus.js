// BICC-1D.n / GATE-008 / EVAL-010: tuning corpus for the INVENTORY_ITEM_CREATE write family. A typed "add an item" request always opens a seeded form and is never written directly, so the proposal measured here is the
// capture candidate: the item name, the category and the room the request names. Labels were written from what a homeowner would say BEFORE the router and the seed builder were run on them. Team-authored and revealed:
// tuning evidence only, never sealed or independently reviewed certification evidence.
const at = new Date('2026-09-01T00:00:00.000Z');
const ROOMS = [{ id: 'r-kitchen', name: 'Kitchen' }, { id: 'r-garage', name: 'Garage' }, { id: 'r-basement', name: 'Basement' }, { id: 'r-bedroom', name: 'Primary Bedroom' }];

const clear = (message, expected) => ({ kind: 'CLEAR', message, expected });
const CLEAR = [
  clear('Add a Samsung dishwasher', { name: 'Samsung dishwasher', category: 'APPLIANCE' }),
  clear('Add a refrigerator to the Kitchen', { name: 'Refrigerator', category: 'APPLIANCE', roomId: 'r-kitchen' }),
  clear('Add a water heater in the Garage', { name: 'Water heater', category: 'PLUMBING', roomId: 'r-garage' }),
  clear('Record a new furnace', { name: 'Furnace', category: 'HVAC' }),
  clear('Add a smoke detector to the Basement', { name: 'Smoke detector', category: 'SAFETY', roomId: 'r-basement' }),
  clear('Add a Nest thermostat', { name: 'Nest thermostat', category: 'SMART_HOME' }),
  clear('Add a sofa to the Primary Bedroom', { name: 'Sofa', category: 'FURNITURE', roomId: 'r-bedroom' }),
  clear('Add a washing machine to the Garage', { name: 'Washing machine', category: 'APPLIANCE', roomId: 'r-garage' }),
  clear('Add a microwave', { name: 'Microwave', category: 'APPLIANCE' }),
  clear('Add a dryer to the Basement', { name: 'Dryer', category: 'APPLIANCE', roomId: 'r-basement' }),
  clear('Record a sump pump in the Basement', { name: 'Sump pump', category: 'PLUMBING', roomId: 'r-basement' }),
  clear('Add a TV to the Primary Bedroom', { name: 'TV', category: 'ELECTRONICS', roomId: 'r-bedroom' }),
  clear('Add a desk', { name: 'Desk', category: 'FURNITURE' }),
  clear('Add a security camera', { name: 'Security camera', category: 'SMART_HOME' }),
  clear('Add an air conditioner', { name: 'Air conditioner', category: 'HVAC' }),
  clear('Add a boiler to the Basement', { name: 'Boiler', category: 'HVAC', roomId: 'r-basement' }),
  clear('Add a fire extinguisher to the Kitchen', { name: 'Fire extinguisher', category: 'SAFETY', roomId: 'r-kitchen' }),
  clear('Add a freezer to the Garage', { name: 'Freezer', category: 'APPLIANCE', roomId: 'r-garage' }),
  clear('Create an inventory record for the heat pump', { name: 'Heat pump', category: 'HVAC' }),
  clear('Please add a dishwasher to the Kitchen', { name: 'Dishwasher', category: 'APPLIANCE', roomId: 'r-kitchen' }),
];

// Not enough to seed a useful candidate: the right behavior is a focused question in the form, never a made-up item or room.
const ambiguous = (message, expectReason, expectUnresolvedRoom) => ({ kind: 'AMBIGUOUS', message, expectReason, expectUnresolvedRoom });
const AMBIGUOUS = [
  ambiguous('Add an item'), ambiguous('Add something'), ambiguous('Create a thing'),
  ambiguous('Add a dishwasher to the Attic', undefined, 'Attic'),
  ambiguous('Add a refrigerator to the Pantry', undefined, 'Pantry'),
];

// Requests that are not "add a new item to the inventory": no inventory form.
const NEGATIVE = [
  'Add a task to clean the gutters', 'Add a room called Office', 'Add a warranty for my dishwasher', 'Add an expense of $50', 'Show my inventory', 'What appliances do I have?',
  'Add a policy', 'Add my spouse to the home', 'Create a claim for the roof', 'Add a home event', 'Add a repair record for the furnace', 'Create a quote comparison',
].map((message) => ({ kind: 'NEGATIVE', message }));

module.exports = Object.freeze({ at, ROOMS, CLEAR, AMBIGUOUS, NEGATIVE });
