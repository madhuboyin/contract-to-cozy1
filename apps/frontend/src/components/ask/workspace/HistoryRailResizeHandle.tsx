'use client';

import { useEffect, useRef, useState } from 'react';
import { HISTORY_RAIL_MAX_WIDTH, HISTORY_RAIL_MIN_WIDTH, clampHistoryRailWidth } from '@/features/ask/historyRail';

export function HistoryRailResizeHandle({ width, onWidthChange, onReset }: { width: number; onWidthChange: (width: number) => void; onReset: () => void }) {
  const [dragging, setDragging] = useState(false);
  const startRef = useRef({ x: 0, width });
  useEffect(() => {
    if (!dragging) return;
    const move = (event: PointerEvent) => onWidthChange(startRef.current.width + event.clientX - startRef.current.x);
    const finish = () => setDragging(false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish, { once: true });
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', finish); };
  }, [dragging, onWidthChange]);
  const responsiveMax = clampHistoryRailWidth(HISTORY_RAIL_MAX_WIDTH);
  return <div
    role="separator"
    aria-label="Resize conversation history"
    aria-orientation="vertical"
    aria-valuemin={HISTORY_RAIL_MIN_WIDTH}
    aria-valuemax={responsiveMax}
    aria-valuenow={width}
    tabIndex={0}
    title="Drag to resize. Double-click to reset."
    onPointerDown={(event) => { event.preventDefault(); startRef.current = { x: event.clientX, width }; setDragging(true); }}
    onDoubleClick={onReset}
    onKeyDown={(event) => {
      const step = event.shiftKey ? 32 : 16;
      if (event.key === 'ArrowLeft') { event.preventDefault(); onWidthChange(width - step); }
      else if (event.key === 'ArrowRight') { event.preventDefault(); onWidthChange(width + step); }
      else if (event.key === 'Home') { event.preventDefault(); onWidthChange(HISTORY_RAIL_MIN_WIDTH); }
      else if (event.key === 'End') { event.preventDefault(); onWidthChange(responsiveMax); }
    }}
    className="group absolute inset-y-0 -right-1 z-20 hidden w-2 cursor-col-resize touch-none place-items-center outline-none lg:grid"
  ><span className="h-full w-px bg-transparent transition group-hover:bg-teal-400 group-focus:bg-teal-500 group-active:bg-teal-600" /></div>;
}
