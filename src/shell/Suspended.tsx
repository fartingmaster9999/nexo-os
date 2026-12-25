import { useEffect } from 'react';
import { formatTime } from '@/lib/format';
import { useSettings } from '@/system/settings';
import { useClock } from '@/system/status';
import { shell } from './state';

export function Suspended() {
  const now = useClock();
  const h24 = useSettings((s) => s.clock24h);
  useEffect(() => {
    const wake = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      shell.set({ suspended: false });
    };
    // Ignore the very click that suspended.
    const timer = setTimeout(() => {
      addEventListener('pointerdown', wake, true);
      addEventListener('keydown', wake, true);
    }, 250);
    return () => {
      clearTimeout(timer);
      removeEventListener('pointerdown', wake, true);
      removeEventListener('keydown', wake, true);
    };
  }, []);
  return (
    <div role="dialog" aria-label="Suspended" className="fixed inset-0 z-[100] grid animate-fade cursor-none place-content-center bg-black/88 text-center backdrop-blur-2xl">
      <p className="text-[clamp(4rem,14vw,9rem)] leading-none font-medium tracking-tight tabular-nums">{formatTime(now, h24).replace(/\s?[AP]M/i, '')}</p>
      <p className="mt-4 text-xl text-dim">{new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(now)}</p>
      <p className="mt-16 text-faint">Click or press any key to resume</p>
    </div>
  );
}
