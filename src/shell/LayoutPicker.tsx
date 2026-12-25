import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '@/ui/cx';
import type { SnapZone } from '@/wm/geometry';

/** Rows of the picker. Each cell is a zone, drawn where it would put the window. */
const LAYOUTS: { label: string; zone: SnapZone; at: string }[][] = [
  [{ label: 'Whole screen', zone: 'maximized', at: 'inset-0' }],
  [{ label: 'Left half', zone: 'left', at: 'inset-y-0 left-0 w-1/2' }, { label: 'Right half', zone: 'right', at: 'inset-y-0 right-0 w-1/2' }],
  [
    { label: 'Top left', zone: 'top-left', at: 'top-0 left-0 size-1/2' }, { label: 'Top right', zone: 'top-right', at: 'top-0 right-0 size-1/2' },
    { label: 'Bottom left', zone: 'bottom-left', at: 'bottom-0 left-0 size-1/2' }, { label: 'Bottom right', zone: 'bottom-right', at: 'bottom-0 right-0 size-1/2' },
  ],
];
const OPEN_AFTER = 380;

/** Resting the mouse on the maximize button offers every place a window can be tiled to. */
export function LayoutPicker({ current, onPick, children }: { current: SnapZone | null; onPick: (zone: SnapZone) => void; children: ReactNode }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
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
      {at && createPortal(
        <div role="group" aria-label="Tile this window" className="popover fixed z-[70] flex gap-2 p-2" style={{ left: at.x, top: at.y }}>
          {LAYOUTS.map((cells) => (
            <span key={cells[0]!.zone} className="relative h-11 w-[4.1rem]">
              {cells.map(({ label, zone, at: place }) => (
                <button key={zone} type="button" aria-label={label} title={label} aria-pressed={zone === current} onClick={() => { close(); onPick(zone); }} className={cx('group absolute p-px', place)}>
                  <span className={cx('block size-full rounded-[4px] transition-colors group-hover:bg-accent', zone === current ? 'bg-accent-soft ring-1 ring-accent' : 'bg-white/14')} />
                </button>
              ))}
            </span>
          ))}
        </div>, document.body)}
    </span>
  );
}
