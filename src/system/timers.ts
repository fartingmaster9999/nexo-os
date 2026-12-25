import { create } from 'zustand';
import { formatSpan } from '@/lib/format';
import { notify } from './notifications';
import { storage, updateSettings, useSettings } from './settings';

/** Timers, reminders and focus sessions. They are saved, so closing the page does not lose them. */
export interface Timer {
  id: string;
  label: string;
  /** When it goes off, in milliseconds since 1970. */
  at: number;
  /** How long it was set for. */
  length: number;
  /** A focus session keeps notifications quiet, and puts this setting back when it ends. */
  focus?: { quietBefore: boolean };
}

const KEY = 'nexo.timers';
export const MAX_TIMER = 24 * 3600_000;
/** Browsers fire a longer timeout at once. */
const MAX_TIMEOUT = 2 ** 31 - 1;

export function parseTimers(raw: string | null): Timer[] {
  try {
    const list = JSON.parse(raw ?? '[]') as Partial<Timer>[];
    return list.filter((t): t is Timer => typeof t?.id === 'string' && typeof t.label === 'string' && Number.isFinite(t.at) && Number.isFinite(t.length))
      .map((t) => ({ id: t.id, label: t.label, at: t.at, length: t.length, ...(typeof t.focus?.quietBefore === 'boolean' && { focus: { quietBefore: t.focus.quietBefore } }) }))
      .sort((a, b) => a.at - b.at).slice(0, 50);
  } catch {
    return [];
  }
}

/** Soonest first. */
export const useTimers = create<{ timers: Timer[] }>(() => ({ timers: parseTimers(storage.get(KEY)) }));
const save = (timers: Timer[]) => {
  timers.sort((a, b) => a.at - b.at);
  useTimers.setState({ timers });
  storage.set(KEY, JSON.stringify(timers));
};

export function startTimer(length: number, label: string, focus = false): Timer {
  if (!(length >= 1000 && length <= MAX_TIMER)) throw new Error('Choose a time between one second and 24 hours');
  const timer: Timer = { id: crypto.randomUUID(), label, at: Date.now() + length, length };
  let timers = [...useTimers.getState().timers];
  if (focus) {
    const running = timers.find((t) => t.focus);
    timer.focus = running?.focus ?? { quietBefore: useSettings.getState().doNotDisturb };
    timers = timers.filter((t) => !t.focus);
    updateSettings({ doNotDisturb: true });
  }
  save([...timers, timer]);
  return timer;
}

export function cancelTimer(id: string): void {
  const { timers } = useTimers.getState();
  const gone = timers.find((t) => t.id === id);
  if (gone?.focus) updateSettings({ doNotDisturb: gone.focus.quietBefore });
  save(timers.filter((t) => t.id !== id));
}

/** Two soft notes. Browsers allow sound only after the page has been used, so silence is not an error. */
function chime(): void {
  try {
    const audio = new AudioContext();
    if (audio.state !== 'running') return void audio.close();
    [659, 880].forEach((pitch, i) => {
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      const at = audio.currentTime + i * 0.18;
      tone.frequency.value = pitch;
      volume.gain.setValueAtTime(0, at);
      volume.gain.linearRampToValueAtTime(0.12, at + 0.02);
      volume.gain.exponentialRampToValueAtTime(0.001, at + 0.9);
      tone.connect(volume).connect(audio.destination);
      tone.start(at);
      tone.stop(at + 1);
      if (i) tone.onended = () => void audio.close();
    });
  } catch { /* no sound here */ }
}

/** Wait for the soonest timer, whatever happens to the list. Returns a cleanup function. */
export function startTimers(): () => void {
  let wait: ReturnType<typeof setTimeout> | undefined;
  const check = () => {
    clearTimeout(wait);
    const now = Date.now();
    const { timers } = useTimers.getState();
    const due = timers.filter((t) => t.at <= now);
    if (due.length) {
      save(timers.filter((t) => t.at > now)); // comes back here through the subscription
      for (const t of due) {
        if (t.focus) updateSettings({ doNotDisturb: t.focus.quietBefore });
        const late = now - t.at > 60_000 ? `It ended ${formatSpan(now - t.at)} ago, while NexoOS was closed or asleep.` : undefined;
        notify({ title: t.focus ? 'Focus session finished' : t.label, body: late ?? (t.focus ? 'Time for a break.' : `Set for ${formatSpan(t.length)}.`), appId: 'clock' });
      }
      chime();
    } else if (timers[0]) wait = setTimeout(check, Math.min(timers[0].at - now, MAX_TIMEOUT));
  };
  const unsubscribe = useTimers.subscribe(check);
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) useTimers.setState({ timers: parseTimers(e.newValue) }); };
  const wake = () => { if (!document.hidden) check(); };
  addEventListener('storage', onStorage);
  document.addEventListener('visibilitychange', wake);
  check();
  return () => {
    clearTimeout(wait);
    unsubscribe();
    removeEventListener('storage', onStorage);
    document.removeEventListener('visibilitychange', wake);
  };
}
