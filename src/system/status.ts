import { useEffect, useState, useSyncExternalStore } from 'react';

const subscribeOnline = (fn: () => void) => {
  addEventListener('online', fn);
  addEventListener('offline', fn);
  return () => { removeEventListener('online', fn); removeEventListener('offline', fn); };
};
export const useOnline = (): boolean => useSyncExternalStore(subscribeOnline, () => navigator.onLine);

const subscribeFullscreen = (fn: () => void) => {
  document.addEventListener('fullscreenchange', fn);
  return () => document.removeEventListener('fullscreenchange', fn);
};
export const useFullscreen = (): boolean => useSyncExternalStore(subscribeFullscreen, () => document.fullscreenElement !== null);

/** Current time, re-rendering exactly on minute (or second) boundaries. */
export function useClock(unit: 'minute' | 'second' = 'minute'): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const period = unit === 'minute' ? 60_000 : 1000;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(new Date());
      timer = setTimeout(tick, period - (Date.now() % period) + 5);
    };
    timer = setTimeout(tick, period - (Date.now() % period) + 5);
    // Timers sleep with the tab, so catch up as soon as it is visible again.
    const wake = () => { if (!document.hidden) setNow(new Date()); };
    document.addEventListener('visibilitychange', wake);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', wake); };
  }, [unit]);
  return now;
}

interface BatteryLike extends EventTarget { level: number; charging: boolean }

/** Real battery state where the browser exposes it, otherwise null (and the UI shows nothing). */
export function useBattery(): { level: number; charging: boolean } | null {
  const [state, setState] = useState<{ level: number; charging: boolean } | null>(null);
  useEffect(() => {
    let battery: BatteryLike | undefined;
    const update = () => { if (battery) setState({ level: battery.level, charging: battery.charging }); };
    const get = (navigator as Navigator & { getBattery?: () => Promise<BatteryLike> }).getBattery;
    get?.call(navigator).then((b) => {
      battery = b;
      update();
      b.addEventListener('levelchange', update);
      b.addEventListener('chargingchange', update);
    }, () => undefined);
    return () => {
      battery?.removeEventListener('levelchange', update);
      battery?.removeEventListener('chargingchange', update);
    };
  }, []);
  return state;
}
