const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '../../../..');
const read = (relativePath) => fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');

test('room scan persists a session before resolving its provider', () => {
  const service = read('apps/backend/src/services/roomScan/roomScan.service.ts');
  const createAt = service.indexOf('inventoryRoomScanSession.create');
  const providerAt = service.indexOf('const provider = getRoomScanProvider()', createAt);

  assert.ok(createAt >= 0, 'room scan session creation is missing');
  assert.ok(providerAt > createAt, 'provider resolution must occur after durable session creation');
});

test('room scan provider failures return the stable degraded contract', () => {
  const service = read('apps/backend/src/services/roomScan/roomScan.service.ts');
  const controller = read('apps/backend/src/controllers/inventoryRoomScan.controller.ts');
  const client = read('apps/frontend/src/app/(dashboard)/dashboard/inventory/inventoryApi.ts');
  const modal = read('apps/frontend/src/app/(dashboard)/dashboard/components/inventory/RoomScanModal.tsx');

  assert.match(service, /code: 'ROOM_SCAN_ANALYSIS_UNAVAILABLE'/);
  assert.match(service, /status: 'FAILED' as const,[\s\S]*drafts: \[\],[\s\S]*warning: ROOM_SCAN_ANALYSIS_UNAVAILABLE/);
  assert.match(controller, /status: out\.status/);
  assert.match(controller, /warning: 'warning' in out \? out\.warning : undefined/);
  assert.match(client, /status: payload\?\.status === 'FAILED' \? 'FAILED' : 'COMPLETE'/);
  assert.match(modal, /result as any\)\?\.status === 'FAILED'/);
  assert.match(modal, /setError\(/);
  assert.match(controller, /files\.length < 3 \|\| files\.length > 10/);
  assert.match(modal, /files\.length < 3 \|\| files\.length > 10/);
  assert.match(modal, /Try these photos again/);
  assert.match(modal, /image\/jpeg/);
});
