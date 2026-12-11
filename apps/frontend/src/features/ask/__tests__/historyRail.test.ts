import { act, renderHook } from '@testing-library/react';
import { HISTORY_RAIL_DEFAULT_WIDTH, HISTORY_RAIL_MAX_WIDTH, HISTORY_RAIL_MIN_WIDTH, HISTORY_RAIL_WIDTH_STORAGE_KEY, clampHistoryRailWidth, resolveHistoryRailExpanded, useHistoryRailWidth } from '../historyRail';

// ACUI-006 (FRD v1.116).
describe('resolveHistoryRailExpanded', () => {
  const base = { calm: true, landingVisible: true, preference: null, searching: false } as const;
  it('stays collapsed by default in calm mode across landing and active conversation so the layout does not jump', () => {
    expect(resolveHistoryRailExpanded(base)).toBe(false);
    expect(resolveHistoryRailExpanded({ ...base, landingVisible: false })).toBe(false);
  });
  it('an explicit choice wins over the default, in both directions', () => {
    expect(resolveHistoryRailExpanded({ ...base, preference: 'expanded' })).toBe(true);
    expect(resolveHistoryRailExpanded({ ...base, landingVisible: false, preference: 'collapsed' })).toBe(false);
  });
  it('a search in progress keeps it open even when collapsed', () => {
    expect(resolveHistoryRailExpanded({ ...base, preference: 'collapsed', searching: true })).toBe(true);
  });
  it('is always open outside the calm shell', () => {
    expect(resolveHistoryRailExpanded({ ...base, calm: false, preference: 'collapsed' })).toBe(true);
  });
});

describe('clampHistoryRailWidth', () => {
  it('uses the 17rem minimum, 20rem default and 28rem maximum on a wide screen', () => {
    expect(clampHistoryRailWidth(100, 1600)).toBe(HISTORY_RAIL_MIN_WIDTH);
    expect(clampHistoryRailWidth(HISTORY_RAIL_DEFAULT_WIDTH, 1600)).toBe(320);
    expect(clampHistoryRailWidth(900, 1600)).toBe(HISTORY_RAIL_MAX_WIDTH);
  });
  it('caps the rail at 35 percent of a narrower desktop viewport', () => {
    expect(clampHistoryRailWidth(448, 1024)).toBe(358);
  });
});

test('the chosen expanded width is persisted independently', () => {
  window.localStorage.clear();
  const first = renderHook(() => useHistoryRailWidth());
  act(() => first.result.current[1](340));
  expect(first.result.current[0]).toBe(340);
  expect(window.localStorage.getItem(HISTORY_RAIL_WIDTH_STORAGE_KEY)).toBe('340');
  first.unmount();
  const restored = renderHook(() => useHistoryRailWidth());
  expect(restored.result.current[0]).toBe(340);
});
