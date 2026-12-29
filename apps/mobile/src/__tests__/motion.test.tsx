import { act, renderHook } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { useReducedMotion, useStackAnimation } from '../ui/motion';

test('follows the system reduce-motion setting, including changes while the app runs', async () => {
  const listeners: Array<(value: boolean) => void> = [];
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((_: string, handler: (value: boolean) => void) => {
    listeners.push(handler);
    return { remove: () => undefined };
  }) as unknown as typeof AccessibilityInfo.addEventListener);
  const { result } = await renderHook(() => ({ reduced: useReducedMotion(), animation: useStackAnimation() }));
  await act(async () => undefined);
  expect(result.current).toEqual({ reduced: true, animation: 'none' });
  await act(async () => listeners.forEach(notify => notify(false)));
  expect(result.current).toEqual({ reduced: false, animation: 'default' });
});
