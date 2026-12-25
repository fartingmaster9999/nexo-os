export function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  const units = ['kB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = -1;
  while (value >= 999.95 && unit < units.length - 1) { value /= 1000; unit++; }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

export const formatTime = (date: Date, h24: boolean, seconds = false): string =>
  new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', second: seconds ? '2-digit' : undefined, hourCycle: h24 ? 'h23' : 'h12' }).format(date);

/** "14:05" for today, "24 Dec" this year, "24 Dec 2025" before that. */
export function formatModified(ms: number, h24: boolean, now = new Date()): string {
  const date = new Date(ms);
  if (date.toDateString() === now.toDateString()) return formatTime(date, h24);
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric' }).format(date);
}

export function formatDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

/** A length of time in words, to the two largest units: "1 hour 30 minutes". */
export function formatSpan(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  const parts = [plural(Math.floor(s / 3600), 'hour'), plural(Math.floor((s % 3600) / 60), 'minute'), plural(s % 60, 'second')];
  return parts.filter((p) => !p.startsWith('0 ')).slice(0, 2).join(' ');
}

/** Time left as a clock would show it: 4:05, or 1:04:05. Rounds up, so it reaches 0:00 only at the end. */
export function formatCountdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  return s < 3600 ? `${Math.floor(s / 60)}:${two(s % 60)}` : `${Math.floor(s / 3600)}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
}

export const plural = (n: number, word: string, many = `${word}s`): string => `${n.toLocaleString()} ${n === 1 ? word : many}`;
