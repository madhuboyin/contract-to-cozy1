import { filterStaleTasks, isSafetyTask, overdueDays, rowOverdueDays, type CleanupTask } from '../ask/OverdueCleanupSheet';

const NOW = Date.parse('2027-01-02T12:00:00.000Z');

describe('OverdueCleanupSheet helpers', () => {
  test('isSafetyTask flags smoke, CO, gas, recall and fire items while leaving routine seasonal items routine', () => {
    expect(isSafetyTask('Check carbon monoxide detectors')).toBe(true);
    expect(isSafetyTask('Test smoke alarms')).toBe(true);
    expect(isSafetyTask('Check electrical panel hazard')).toBe(true);
    expect(isSafetyTask('Hurricane preparedness checklist')).toBe(false);
    expect(isSafetyTask('Replace AC filters monthly')).toBe(false);
    expect(isSafetyTask('Clean gutters')).toBe(false);
  });

  test('rowOverdueDays parses Ask timing labels accurately', () => {
    expect(rowOverdueDays('Was due Aug 2, 2026', NOW)).toBeGreaterThanOrEqual(150);
    expect(rowOverdueDays('Was due Dec 20, 2026', NOW)).toBeLessThan(30);
    expect(rowOverdueDays('Due in 5 days', NOW)).toBeNull();
    expect(rowOverdueDays(null, NOW)).toBeNull();
  });

  test('filterStaleTasks filters by threshold, excludes completed/cancelled, and tags safety items', () => {
    const tasks: CleanupTask[] = [
      { id: '1', title: 'Hurricane preparedness checklist', status: 'PENDING', source: 'SEASONAL', nextDueDate: '2026-08-02T12:00:00.000Z' },
      { id: '2', title: 'Check carbon monoxide detectors', status: 'PENDING', source: 'SEASONAL', nextDueDate: '2026-09-23T12:00:00.000Z' },
      { id: '3', title: 'Recent winter check', status: 'PENDING', source: 'SEASONAL', nextDueDate: '2026-12-20T12:00:00.000Z' },
      { id: '4', title: 'Already done old task', status: 'COMPLETED', source: 'SEASONAL', nextDueDate: '2026-05-01T12:00:00.000Z' },
      { id: '5', title: 'Already archived old task', status: 'CANCELLED', source: 'SEASONAL', nextDueDate: '2026-05-01T12:00:00.000Z' },
    ];
    const stale90 = filterStaleTasks(tasks, 90, NOW);
    expect(stale90.map(t => t.id)).toEqual(['1', '2']);
    expect(stale90[0].safety).toBe(false);
    expect(stale90[1].safety).toBe(true);
    expect(overdueDays(tasks[0].nextDueDate, NOW)).toBeGreaterThan(150);

    const stale180 = filterStaleTasks(tasks, 180, NOW);
    expect(stale180).toEqual([]);
  });
});
