// BICC-1D.n / GATE-008 / EVAL-010: tuning corpus for the WARRANTY_UPDATE write family (editing a warranty by typed text). A typed edit names a warranty and sometimes the new value; it opens the Edit warranty form for the right
// warranty with the stated value filled in (and nothing else changed), and is never written directly, so the proposal measured here is that form: which warranty, and which fields differ from the record. Labels were written from what a
// homeowner means BEFORE the router and the parser were run on them. Team-authored and revealed: tuning evidence only, never sealed or independently reviewed certification evidence.
const at = new Date('2026-09-01T00:00:00.000Z');
const updatedAt = new Date('2026-08-01T00:00:00.000Z');
const warranty = (id, providerName, extra = {}) => ({
  id, propertyId: 'p1', providerName, category: 'HOME_WARRANTY_PLAN', policyNumber: `POL-${id}`, coverageDetails: 'HVAC and appliances.', startDate: new Date('2025-02-01T00:00:00.000Z'), expiryDate: new Date('2027-02-01T00:00:00.000Z'),
  cost: '300', updatedAt, homeownerProfile: { id: 'hp1', userId: 'u1' }, ...extra,
});
const WARRANTIES = [warranty('w-sf', 'State Farm'), warranty('w-ahs', 'American Home Shield'), warranty('w-fd', 'Frontdoor'), warranty('w-sears', 'Sears'), warranty('w-cinch', 'Cinch', { homeownerProfile: { id: 'hp2', userId: 'u2' } })];

const clear = (message, warrantyId, values) => ({ kind: 'CLEAR', message, expected: { warrantyId, values } });
const CLEAR = [
  clear('Change the expiry date of the State Farm warranty to 2027-05-01', 'w-sf', { expiryDate: '2027-05-01' }),
  clear('Update the cost of the American Home Shield warranty to $450', 'w-ahs', { cost: '450.00' }),
  clear('Correct the policy number of the Frontdoor warranty to FD-99821', 'w-fd', { policyNumber: 'FD-99821' }),
  clear('Change the start date of the Sears warranty to January 15, 2025', 'w-sears', { startDate: '2025-01-15' }),
  clear('Edit the Sears warranty', 'w-sears', {}),
  clear('Please update my Frontdoor warranty', 'w-fd', {}),
  clear('The State Farm warranty starts on 2025-01-01, not 2025-02-01', 'w-sf', { startDate: '2025-01-01' }),
  clear('Change the expiration date of the Sears warranty to 3/15/2028', 'w-sears', { expiryDate: '2028-03-15' }),
  clear('Update the provider on the Frontdoor warranty to Frontdoor Plus', 'w-fd', { providerName: 'Frontdoor Plus' }),
  clear('Change the premium on the State Farm warranty to $1,250.50', 'w-sf', { cost: '1250.50' }),
  clear('Fix the coverage details of the American Home Shield warranty', 'w-ahs', {}),
  clear('Correct the start date of the State Farm warranty', 'w-sf', {}),
  clear('Can you update the Sears warranty expiry to 2029-01-31', 'w-sears', { expiryDate: '2029-01-31' }),
  clear('The Frontdoor warranty expires on 2028-12-31, not 2027-02-01', 'w-fd', { expiryDate: '2028-12-31' }),
  clear('Edit the American Home Shield warranty, please', 'w-ahs', {}),
  clear('I need to fix the Sears warranty', 'w-sears', {}),
  clear('Update the price of the Sears warranty to 399', 'w-sears', { cost: '399.00' }),
  clear('Change the State Farm warranty provider to Allstate', 'w-sf', { providerName: 'Allstate' }),
  clear('Update my Frontdoor warranty policy number to FD-1000', 'w-fd', { policyNumber: 'FD-1000' }),
  clear('Modify the State Farm warranty', 'w-sf', {}),
];

// The warranty cannot be told from the words: one focused question with the person's own warranties, never a guessed warranty and never a form. "Change my warranty provider to Frontdoor" must not select the Frontdoor warranty
// just because the new provider name is on file.
const ambiguous = (message) => ({ kind: 'AMBIGUOUS', message });
const AMBIGUOUS = [ambiguous('Edit this warranty'), ambiguous('Update the warranty for the water heater'), ambiguous('Change my warranty provider to Frontdoor'), ambiguous('Edit the Allstate warranty')];

// Not "edit a warranty": no edit form.
// "Delete the <provider> warranty" is no longer a negative: since cda35ea0 a typed warranty delete is a WARRANTY_UPDATE command (DET_WARRANTY_UPDATE_02).
const NEGATIVE = [
  'Add a warranty for my dishwasher', 'Show my warranties', 'When does my State Farm warranty expire?', 'File a claim on my warranty', 'Update the warranty claim', 'Rename the warranty',
  'Change the expiry date of my insurance policy', 'Update my homeowner insurance policy', 'Change the cost of my dishwasher', 'Correct the start date of my lease', 'Edit my profile', 'Is my roof covered by a warranty?',
].map((message) => ({ kind: 'NEGATIVE', message }));

module.exports = Object.freeze({ at, updatedAt, WARRANTIES, CLEAR, AMBIGUOUS, NEGATIVE });
