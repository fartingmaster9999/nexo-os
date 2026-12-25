/** "1:02.35", with hours once there are any. */
export function formatLap(ms: number): string {
  const c = Math.floor(ms / 10);
  const two = (n: number) => String(n).padStart(2, '0');
  const [h, m, s] = [Math.floor(c / 360_000), Math.floor(c / 6000) % 60, Math.floor(c / 100) % 60];
  return `${h ? `${h}:${two(m)}` : m}:${two(s)}.${two(c % 100)}`;
}

const usable = (zone: unknown): zone is string => {
  try { return typeof zone === 'string' && Boolean(new Intl.DateTimeFormat('en', { timeZone: zone })); } catch { return false; }
};
export function parseZones(raw: string | null): string[] {
  try {
    if (raw) return [...new Set((JSON.parse(raw) as unknown[]).filter(usable))].slice(0, 20);
  } catch { /* start over */ }
  return ['America/New_York', 'Europe/London', 'Asia/Tokyo'];
}

export const zoneCity = (zone: string): string => zone.split('/').at(-1)!.replaceAll('_', ' ');

let all: string[] | undefined;
export function searchZones(query: string): string[] {
  const q = query.trim().toLowerCase().replaceAll(' ', '_');
  if (!q) return [];
  all ??= Intl.supportedValuesOf('timeZone').filter((z) => z.includes('/') && !z.startsWith('Etc/'));
  return all.filter((z) => z.toLowerCase().includes(q)).sort((a, b) => Number(zoneCity(b).toLowerCase().startsWith(q.replaceAll('_', ' '))) - Number(zoneCity(a).toLowerCase().startsWith(q.replaceAll('_', ' '))));
}

/** Minutes a zone is ahead of UTC at a moment. */
export function zoneOffset(zone: string, at: Date): number {
  const part = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(at).map((p) => [p.type, Number(p.value)]));
  return Math.round((Date.UTC(part.year!, part.month! - 1, part.day, part.hour, part.minute, part.second) - at.getTime()) / 60_000);
}
/** How a zone compares with here: "Tomorrow, 8 hours ahead". */
export function offsetLabel(zone: string, at: Date, here = -at.getTimezoneOffset()): string {
  const there = zoneOffset(zone, at);
  const day = (offset: number) => Math.floor((at.getTime() / 60_000 + offset) / 1440);
  const days = day(there) - day(here);
  const apart = Math.abs(there - here);
  const hours = `${Math.floor(apart / 60)}${apart % 60 ? `:${String(apart % 60).padStart(2, '0')}` : ''}`;
  return `${days > 0 ? 'Tomorrow' : days < 0 ? 'Yesterday' : 'Today'}, ${apart ? `${hours} ${apart === 60 ? 'hour' : 'hours'} ${there > here ? 'ahead' : 'behind'}` : 'same time as here'}`;
}
