import {
  ASK_INTERACTION_SAMPLE_KEY,
  ASK_OPEN_MEASURE,
  ASK_OPEN_START_MARK,
  beginAskOpenMeasurement,
  completeAskOpenMeasurement,
  readAskInteractionSamples,
} from '../interactionPerformance';

function clock(duration = 123.456) {
  const marks = new Set<string>();
  const measures: Array<{ name: string; duration: number }> = [];
  return {
    mark: jest.fn((name: string) => { marks.add(name); }),
    measure: jest.fn((name: string) => { measures.push({ name, duration }); }),
    getEntriesByName: jest.fn((name: string, type?: string) => type === 'mark'
      ? (marks.has(name) ? [{ name, duration: 0 }] : [])
      : measures.filter((entry) => entry.name === name)),
    clearMarks: jest.fn((name: string) => { marks.delete(name); }),
    clearMeasures: jest.fn((name: string) => { for (let i = measures.length - 1; i >= 0; i -= 1) if (measures[i].name === name) measures.splice(i, 1); }),
  };
}

function storage(seed = '[]') {
  let value = seed;
  return { getItem: jest.fn(() => value), setItem: jest.fn((_key: string, next: string) => { value = next; }) };
}

describe('Ask interaction performance evidence', () => {
  it('measures from launcher intent through the first rendered workspace frame', () => {
    const performanceClock = clock();
    const tabStorage = storage();
    beginAskOpenMeasurement(performanceClock as never);
    const sample = completeAskOpenMeasurement(performanceClock as never, tabStorage, '2026-12-03T12:00:00.000Z');
    expect(sample).toEqual({ name: ASK_OPEN_MEASURE, durationMs: 123.46, measuredAt: '2026-12-03T12:00:00.000Z' });
    expect(performanceClock.measure).toHaveBeenCalledWith(ASK_OPEN_MEASURE, ASK_OPEN_START_MARK, 'ask-cozy:interactive');
    expect(tabStorage.setItem).toHaveBeenCalledWith(ASK_INTERACTION_SAMPLE_KEY, JSON.stringify([sample]));
  });

  it('does not invent a sample when there was no launcher mark', () => {
    expect(completeAskOpenMeasurement(clock() as never, storage(), '2026-12-03T12:00:00.000Z')).toBeNull();
  });

  it('filters corrupt and identity-bearing rows from a report read', () => {
    const tabStorage = storage(JSON.stringify([
      { name: ASK_OPEN_MEASURE, durationMs: 88, measuredAt: '2026-12-03T12:00:00.000Z' },
      { name: ASK_OPEN_MEASURE, durationMs: -1, measuredAt: 'bad', propertyId: 'must-not-survive' },
      { name: 'other', durationMs: 10, measuredAt: 'bad' },
    ]));
    expect(readAskInteractionSamples(tabStorage)).toEqual([{ name: ASK_OPEN_MEASURE, durationMs: 88, measuredAt: '2026-12-03T12:00:00.000Z' }]);
  });
});
