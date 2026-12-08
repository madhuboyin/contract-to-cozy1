const test = require('node:test');
const assert = require('node:assert/strict');

require('ts-node/register');

const { isNotificationsOverviewRequest } = require('../../src/services/ask/support/notificationConversation.ts');

// The bell asks "What's new?". Straight and curly apostrophes, and the spaced or missing apostrophe left by routing normalisation, all mean the notification inbox.
test('"What\'s new?" reads the notifications however the apostrophe arrives', () => {
  for (const message of ["What's new?", 'What’s new?', 'what s new', 'whats new?', 'What is new?']) assert.equal(isNotificationsOverviewRequest(message), true, message);
  assert.equal(isNotificationsOverviewRequest('What is new about my roof warranty?'), false);
});
