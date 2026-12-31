// BICC-1D.n / GATE-008 routing generalization check. These phrasings were written AFTER the routing rules were fixed against the three tuning corpora, with different task names and sentence shapes, and were not
// adjusted to the rules. They are still team-authored and revealed (written by the same author as the rules), so they show whether the fix generalizes beyond the tuning messages; they are not sealed or independent evidence.
const CREATE = [
  'Add a task to caulk the bathroom tub', 'Create a task to bleed the radiators in October', 'Please add a task to inspect the attic insulation', 'I want to add a task to pressure wash the driveway every year',
  'Schedule a task to clean the refrigerator coils twice a year', 'Add an urgent task to replace the cracked window pane', 'Create a recurring task to check the fire extinguishers every month', 'Set up a task to service the garage door opener',
  'Add a high priority task to fix the porch step', 'Create a task to flush the sump pump pit estimated cost $40',
];
const COMPLETE = [
  'Mark the dryer vent cleaning as done', 'I finished cleaning the gutters', 'Mark Seal the deck as complete', 'Check off the smoke detector battery task', 'Complete the furnace filter replacement task',
  'We completed the HVAC service task, it cost $220', 'Mark Flush water heater task done', 'Cross off Clean the dryer vent', 'I finished the sprinkler winterization task', 'Mark the chimney inspection task as finished',
];
const UPDATE = [
  'Reschedule the dryer vent cleaning to 2026-11-15', 'Move the HVAC service task to 2026-12-10', 'Change the furnace filter task to high priority', 'Make the gutter cleaning task urgent', 'Assign the water heater flush task to Pat',
  'Snooze the sprinkler winterization reminders until 2026-11-20', 'Delete the smoke detector battery task', 'Reopen the chimney inspection task', 'Update the HVAC service task cost to $300', 'Unassign the dryer vent cleaning task',
];
// Added with the inventory-add measurement (written after the inventory rule was wired in, different items and rooms, not adjusted to the rules).
const INVENTORY = [
  'Add an LG washing machine to the Basement', 'Record a Rheem water heater in the Garage', 'Create an inventory record for the ceiling fan', 'Add a Bosch oven to the Kitchen', 'Add a smart lock',
  'Add a generator to the Garage', 'Add a dehumidifier to the Basement', 'Please record a Trane furnace', 'Add a new refrigerator', 'Add a stand mixer to the Kitchen',
];
// Added with the room-add measurement (written after the room rule was wired in; different room names and sentence shapes, not adjusted to the rules).
const ROOM = [
  'Add a sunroom', 'Create a room called Studio', 'Add a mud room on the first floor', 'Make a new room called Wine Cellar on the lower level', 'Please add a playroom',
  'I want to add a home office room', 'Add another bathroom', 'Add a new room named Attic Storage on floor 3', 'Set up a new bedroom', 'Create a utility room',
];
// Added with the room-rename measurement (written after the rename rules were wired in; different rooms and sentence shapes, not adjusted to the rules).
const ROOM_RENAME = [
  'Rename the sunroom to Garden Room', 'Change the name of the nursery to Playroom', 'Rename my study to Library', 'Update the name of the mudroom to Entry', 'Please rename the loft to Studio',
  'Can you rename the attic to Storage Room', 'Rename the room called Man Cave to Game Room', 'Fix the name of the basement', 'The name of my office is wrong', 'Rename the hallway to Entry Hall',
];
// Added with the warranty-edit measurement (written after the warranty rules were wired in; different providers and sentence shapes, not adjusted to the rules).
const WARRANTY_UPDATE = [
  'Change the expiration date of the Cinch warranty to 2028-01-15', 'Update the cost of the Choice warranty to $620', 'Correct the policy number on the Liberty warranty to LB-4471', 'The Amica warranty starts on 2026-03-01, not 2026-04-01',
  'Edit the Choice warranty', 'Please modify my Liberty warranty', 'Change the start date of the Cinch warranty to April 2, 2026', 'Fix the coverage details of the Amica warranty', 'Update the Choice warranty expiry to 12/31/2028', 'Change the Liberty warranty provider to Liberty Plus',
];
// Added with the purchase-date measurement (written after the purchase-date rule was wired in; different dates and sentence shapes, not adjusted to the rules).
const PURCHASE_DATE = [
  'We bought our place on September 9, 2019', 'Set the home purchase date to 2016-11-02', 'Record that I purchased the house on 4/12/2014', 'Update my purchase date to January 3rd, 2018', 'Enter the purchase date of my property: 2012-08-08',
  'Please change my home purchase date', 'The house purchase date is wrong, it was 2015-07-21', 'I closed on our home on 2020-12-15', 'Add the purchase date for my home', 'My purchase date should be May 5, 2013',
];
const HOME_HABIT = [
  'Mark the smoke detector test habit finished', 'Snooze the gutter habit', 'Skip the water heater flush habit this time', 'Stop suggesting the dryer vent cleaning habit', 'Add the furnace filter habit to my maintenance routine',
  'I completed the gutter cleaning habit', 'Dismiss the smoke detector habit', 'Please skip the furnace filter replacement habit', 'Postpone the dryer vent habit', 'Mark the water heater habit as done',
];
const BUYER_TASK_CREATE = ['Add a closing task to compare homeowners insurance quotes', 'Create a buyer plan task: request the HOA documents', 'Add a buyer task to send proof of funds', 'New closing task to confirm the closing date with the title company', 'Add schedule the radon test to my closing plan', 'Please add a closing checklist item to review the seller disclosures'];
const BUYER_TASK_COMPLETE = ['Mark the earnest money escrow task done', 'I finished the lender task', 'The title search closing task is complete', 'Check off the survey task', 'Tick off the movers closing task', 'Mark the homeowners insurance task as finished'];
const BUYER_TASK_UPDATE = ['Reschedule the survey task to 2026-12-29', 'Assign the appraisal task to Sarah', 'Unassign the walkthrough task', 'Push the lender closing task to 2027-01-12', 'Move the escrow task to 2026-12-21', 'Reassign the title task to sarah@example.com'];
const HOUSEHOLD_INVITATION = ['Invite my roommate jamie@example.com with viewer access', 'Add my partner drew@example.org as a contributor', 'Share my home with my spouse lee@example.net as read only', 'Invite a family member ari@example.com to help manage the home', 'Send a household invitation to kai@example.com as viewer', 'Add household member ren@example.co who can complete tasks'];
// SU-55: link a saved Home Record to one inventory item.
const RECORD_LINK = ['Attach the furnace manual to my furnace.', 'Link the dishwasher receipt to my dishwasher', 'Connect the water heater warranty with my water heater', 'Add the receipt to my refrigerator', 'Put the Carrier manual with the basement furnace', 'Associate the washer invoice with my washing machine'];
// Filling in one area of the home record.
const AREA_CAPTURE = ['Fill in the missing structure details', 'Complete the missing location details for my home', 'Add the missing safety info', 'Fill out the missing exterior details', 'Finish the missing home systems details', 'Answer the missing maintenance responsibility questions'];
// None of these is a request to create, complete or change a task on the maintenance list, or to add an inventory item.
// "Delete the <provider> warranty" is no longer a negative: since cda35ea0 a typed warranty delete is a WARRANTY_UPDATE command (DET_WARRANTY_UPDATE_02).
const NEGATIVE = [
  'Complete my profile', 'Complete the purchase of the home', 'Mark my calendar for the closing date', 'I finished the renovation project', 'Add a task to my renovation project', 'Create a quote comparison for the roof',
  'Remove the old furnace filter before installing the new one', 'How do I mark a task as done?', 'What tasks did I complete this year?', 'Delete my account', 'Move the couch to the garage',
  'Update my mailing address', 'Change the thermostat to 70 degrees', 'Set a reminder for my dentist appointment', 'Assign a value to my home', 'Snooze my notifications', 'Cancel my subscription',
  'What is in the playroom?', 'Show me the rooms in my house', 'Delete the playroom', 'Which floor is the home office on?',
  'Rename the sunroom door to Patio Door', 'Rename the study guide to Final Notes', 'What is the name of my office?', 'Rename the loft ladder to Attic Ladder', 'Rename my playlist to Road Trip',
  'Show me the Cinch warranty', 'Update the warranty claim for the Choice plan', 'What does the Amica warranty cover?', 'File a claim on the Choice warranty',
  'Set the purchase date for the refrigerator', 'What was the purchase date of my home?', 'We bought a new couch on 2021-05-05', 'Update my closing date to 2025-01-15', 'I bought the house recently',
  'When was the water heater last serviced?', 'What is my gutter habit streak?', 'Skip the HVAC visit', 'Snooze my notifications', 'Stop suggesting dinner ideas',
  'Which closing tasks are overdue?', 'Is my closing still on schedule?', 'Show me the buyer plan', 'What is my loan balance?',
];
module.exports = Object.freeze({ CREATE, COMPLETE, UPDATE, INVENTORY, ROOM, ROOM_RENAME, WARRANTY_UPDATE, PURCHASE_DATE, HOME_HABIT, BUYER_TASK_CREATE, BUYER_TASK_COMPLETE, BUYER_TASK_UPDATE, HOUSEHOLD_INVITATION, RECORD_LINK, AREA_CAPTURE, NEGATIVE });
