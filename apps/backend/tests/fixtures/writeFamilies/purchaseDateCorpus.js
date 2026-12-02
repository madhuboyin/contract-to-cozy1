// BICC-1D.n / GATE-008 / EVAL-010: tuning corpus for the PROPERTY_PURCHASE_DATE_SET write family (recording the home's purchase date by typed text). A typed request opens the purchase-date form, with the stated date filled in when it
// is a real day that is not in the future, and is never written directly, so the proposal measured here is that form's seed. Labels were written from what a homeowner means BEFORE the router and the parser were run on them.
// Team-authored and revealed: tuning evidence only, never sealed or independently reviewed certification evidence.
const at = new Date('2026-09-01T00:00:00.000Z');

const clear = (message, purchaseDate) => ({ kind: 'CLEAR', message, expected: { purchaseDate } });
const CLEAR = [
  clear('I bought the house on 2021-06-15', '2021-06-15'),
  clear('Set my purchase date to June 15, 2021', '2021-06-15'),
  clear('Change my home purchase date to 2020-03-01', '2020-03-01'),
  clear('I closed on the house on March 1, 2020', '2020-03-01'),
  clear('The purchase date of my home is wrong, it is 2019-08-20', '2019-08-20'),
  clear('Record my purchase date as 8/20/2019', '2019-08-20'),
  clear('We purchased our home on October 3, 2018', '2018-10-03'),
  clear('Update the purchase date to 2022-11-30', '2022-11-30'),
  clear('Add my home purchase date', null),
  clear('Please set the purchase date for this home', null),
  clear('Correct the purchase date to July 4th, 2017', '2017-07-04'),
  clear('Enter my house purchase date: 2016-05-20', '2016-05-20'),
  clear('I purchased the property on 12/1/2015', '2015-12-01'),
  clear('Fix the purchase date of the house to 2013-01-15', '2013-01-15'),
  clear('My purchase date should be 2012-06-30', '2012-06-30'),
  clear('I bought this home on 2011-04-04', '2011-04-04'),
  clear('Set purchase date', null),
  clear('Change the purchase date', null),
  clear('We bought our house on Feb 14, 2010', '2010-02-14'),
  clear('Can you record my home purchase date as 2009-09-09', '2009-09-09'),
];

// A date that cannot be used: the form still opens (an explicit purchase-date request), blank, never with a made-up or future date.
const ambiguous = (message) => ({ kind: 'AMBIGUOUS', message });
const AMBIGUOUS = [ambiguous('Set my purchase date to 2099-01-01'), ambiguous('Set my purchase date to 2027-02-30'), ambiguous('Set my purchase date to someday')];

// Not "record the home's purchase date": no purchase-date form.
const NEGATIVE = [
  'Set the purchase date for the dishwasher', 'Record the purchase date of my dishwasher', 'When did I buy my house?', 'What is my purchase date?', 'Update my closing date to 2022-01-10', 'I bought a dishwasher on 2021-06-15',
  'I bought the house last year', 'Set my purchase price to $400,000', 'Show my financing profile', 'Add a room called Office', 'Update the warranty purchase date', 'How long have I owned my home?',
].map((message) => ({ kind: 'NEGATIVE', message }));

module.exports = Object.freeze({ at, CLEAR, AMBIGUOUS, NEGATIVE });
