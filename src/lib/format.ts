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

export const plural = (n: number, word: string): string => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
