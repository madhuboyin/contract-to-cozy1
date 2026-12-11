import { fireEvent, render, screen } from '@testing-library/react';
import { HistoryRailResizeHandle } from '../workspace/HistoryRailResizeHandle';

beforeAll(() => { window.PointerEvent = MouseEvent as typeof PointerEvent; });

test('the resize separator supports keyboard steps, bounds and reset', () => {
  const change = jest.fn();
  const reset = jest.fn();
  render(<HistoryRailResizeHandle width={320} onWidthChange={change} onReset={reset} />);
  const handle = screen.getByRole('separator', { name: 'Resize conversation history' });
  expect(handle).toHaveAttribute('aria-valuemin', '272');
  expect(handle).toHaveAttribute('aria-valuenow', '320');
  fireEvent.keyDown(handle, { key: 'ArrowRight' });
  expect(change).toHaveBeenLastCalledWith(336);
  fireEvent.keyDown(handle, { key: 'ArrowLeft', shiftKey: true });
  expect(change).toHaveBeenLastCalledWith(288);
  fireEvent.keyDown(handle, { key: 'Home' });
  expect(change).toHaveBeenLastCalledWith(272);
  fireEvent.doubleClick(handle);
  expect(reset).toHaveBeenCalledTimes(1);
});

test('dragging reports width from the initial pointer position', () => {
  const change = jest.fn();
  render(<HistoryRailResizeHandle width={320} onWidthChange={change} onReset={() => {}} />);
  const handle = screen.getByRole('separator');
  fireEvent.pointerDown(handle, { clientX: 320 });
  fireEvent.pointerMove(window, { clientX: 380 });
  expect(change).toHaveBeenCalledWith(380);
  fireEvent.pointerUp(window);
});
