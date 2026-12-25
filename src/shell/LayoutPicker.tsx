import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { usePart } from '@/lib/parts';
import type { SnapZone } from '@/wm/geometry';

const OPEN_AFTER = 380;

/** Resting the mouse on the maximize button offers every place a window can be tiled to. */
export function LayoutPicker({ current, onPick, children }: { current: SnapZone | null; onPick: (zone: SnapZone) => void; children: ReactNode }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const { part } = usePart('popups', at !== null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const wait = (then: () => void, ms: number) => { clearTimeout(timer.current); timer.current = setTimeout(then, ms); };
  const close = () => { clearTimeout(timer.current); setAt(null); };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!at) return;
    addEventListener('keydown', close, true);
    return () => removeEventListener('keydown', close, true);
  }, [at]);

  return (
    <span className="contents"
      onPointerOver={(e) => {
        if (e.pointerType !== 'mouse' || e.buttons) return;
        const box = e.currentTarget.querySelector('button')!.getBoundingClientRect();
        if (at) clearTimeout(timer.current);
        else wait(() => setAt({ x: Math.min(innerWidth - 232, Math.max(6, box.x + box.width / 2 - 113)), y: box.bottom + 8 }), OPEN_AFTER);
      }}
      onPointerOut={() => { if (at) wait(close, 220); else clearTimeout(timer.current); }}
      onPointerDown={() => clearTimeout(timer.current)}>
      <span className="contents" onClick={close}>{children}</span>
      {at && part && createPortal(<part.LayoutMenu at={at} current={current} onPick={(zone) => { close(); onPick(zone); }} />, document.body)}
    </span>
  );
}
