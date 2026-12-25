import { useEffect, useState } from 'react';
import { getApp } from '@/apps/registry';
import { HOME } from '@/fs/path';
import { formatBytes, formatDuration, plural } from '@/lib/format';
import { loadTimes } from '@/shell/AppHost';
import { vfs } from '@/system/filesystem';
import { useClock } from '@/system/status';
import { HeaderBar } from '@/system/window-api';
import { Button, Segmented } from '@/ui/controls';
import { cx } from '@/ui/cx';
import { useWm, wmActions } from '@/wm/store';
import { HISTORY, useSamples, type Sample } from './metrics';

type Tab = 'apps' | 'performance' | 'storage';

export default function MonitorApp() {
  const [tab, setTab] = useState<Tab>('apps');
  const samples = useSamples(true);
  return (
    <div role="region" aria-label="Measurements" tabIndex={0} data-quiet-focus className="h-full overflow-auto">
      <HeaderBar>
        <div className="flex flex-1 justify-center"><Segmented label="View" value={tab} onChange={setTab} options={[{ value: 'apps', label: 'Apps' }, { value: 'performance', label: 'Performance' }, { value: 'storage', label: 'Storage' }]} /></div>
      </HeaderBar>
      {tab === 'apps' ? <Apps /> : tab === 'performance' ? <Performance samples={samples} /> : <Storage />}
    </div>
  );
}

function Apps() {
  const now = useClock('second').getTime();
  const windows = Object.values(useWm((s) => s.windows)).filter((w) => !w.closing).sort((a, b) => a.openedAt - b.openedAt);
  const [selected, setSelected] = useState<string | null>(null);
  const current = windows.find((w) => w.id === selected);
  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-left">
          <thead className="sticky top-0 bg-surface text-xs text-dim"><tr className="border-b border-line [&>th]:px-4 [&>th]:py-2 [&>th]:font-normal"><th>App</th><th>Window</th><th className="text-right max-sm:hidden" title="Elements on the page that belong to this window">Elements</th><th className="text-right max-sm:hidden">Load time</th><th className="text-right">Open for</th></tr></thead>
          <tbody>
            {windows.map((w) => {
              const app = getApp(w.appId)!;
              const load = loadTimes.get(w.appId);
              return (
                <tr key={w.id} aria-selected={w.id === selected} onClick={() => setSelected(w.id)} onDoubleClick={() => wmActions.focus(w.id)} className={cx('h-9 [&>td]:px-4', w.id === selected ? 'bg-accent-soft' : 'hover:bg-white/4')}>
                  <td><button type="button" className="flex items-center gap-2.5" onClick={() => setSelected(w.id)}><app.icon size={20} />{app.name}</button></td>
                  <td className="max-w-40 truncate text-dim">{w.title}</td>
                  <td className="text-right tabular-nums max-sm:hidden">{(document.querySelector(`[data-window="${w.id}"]`)?.getElementsByTagName('*').length ?? 0).toLocaleString()}</td>
                  <td className="text-right tabular-nums max-sm:hidden">{load === undefined ? '–' : `${Math.round(load)} ms`}</td>
                  <td className="text-right tabular-nums">{formatDuration(Math.max(0, now - w.openedAt))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <footer className="flex items-center gap-2 border-t border-line px-4 py-2.5 text-dim">
        <span className="mr-auto">{plural(windows.length, 'window')}. All apps share one browser tab.</span>
        <Button disabled={!current} onClick={() => current && wmActions.focus(current.id)}>Switch to</Button>
        <Button tone="danger" disabled={!current} onClick={() => current && void wmActions.close(current.id)}>Close</Button>
      </footer>
    </div>
  );
}

function Performance({ samples }: { samples: Sample[] }) {
  const last = samples.at(-1);
  return (
    <div className="grid gap-6 p-5">
      <Graph title="Frame rate" value={last ? `${last.fps} fps` : 'Measuring'} note="Frames this tab drew in the last second" data={samples.map((s) => s.fps)} max={Math.max(60, ...samples.map((s) => s.fps))} top="fps" />
      <Graph title="Main thread held up" value={last ? `${last.busy.toFixed(0)}%` : 'Measuring'} note="Time lost to work that delayed frames" data={samples.map((s) => s.busy)} max={100} top="%" />
      <Graph title="Virtual disk" value={last ? `${last.disk} /s` : 'Measuring'} note={`${vfs().stats.reads.toLocaleString()} reads and ${vfs().stats.writes.toLocaleString()} writes since startup`} data={samples.map((s) => s.disk)} max={Math.max(10, ...samples.map((s) => s.disk))} top="/s" />
      {last && (last.heap === null
        ? <p className="text-dim">This browser does not report memory use.</p>
        : <Graph title="JavaScript memory" value={formatBytes(last.heap)} note={`Limit ${formatBytes(last.heapLimit ?? 0)}. Browsers round this figure.`} data={samples.map((s) => (s.heap ?? 0) / 1e6)} max={Math.max(32, ...samples.map((s) => ((s.heap ?? 0) / 1e6) * 1.25))} top="MB" />)}
      <p className="text-xs text-faint">These are measurements of NexoOS itself. A web page cannot see your computer’s processor or memory.</p>
    </div>
  );
}

function Graph({ title, value, note, data, max, top }: { title: string; value: string; note: string; data: number[]; max: number; top: string }) {
  const W = 600, H = 96;
  const x = (i: number) => ((HISTORY - data.length + i) / (HISTORY - 1)) * W;
  const y = (v: number) => H - (Math.min(v, max) / max) * (H - 4) - 2;
  const line = data.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  return (
    <figure>
      <figcaption className="mb-2 flex items-baseline gap-3"><span className="font-semibold">{title}</span><span className="truncate text-xs text-dim">{note}</span><span className="ml-auto shrink-0 font-mono text-base font-medium">{value}</span></figcaption>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-24 w-full rounded-control bg-black/25" role="img" aria-label={`${title}: ${value}`}>
          {[0.25, 0.5, 0.75].map((f) => <path key={f} d={`M0 ${H * f}H${W}`} stroke="#ffffff10" vectorEffect="non-scaling-stroke" />)}
          {data.length > 1 && <><path d={`${line}L${W} ${H}L${x(0)} ${H}Z`} fill="var(--accent)" opacity=".16" /><path d={line} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" /></>}
        </svg>
        <span className="absolute top-1 left-1.5 text-2xs text-faint">{Math.round(max)} {top}</span><span className="absolute bottom-1 left-1.5 text-2xs text-faint">60 s ago</span><span className="absolute right-1.5 bottom-1 text-2xs text-faint">Now</span>
      </div>
    </figure>
  );
}

function Storage() {
  const [data, setData] = useState<{ used: number; capacity: number; browser?: StorageEstimate; folders: { name: string; bytes: number; files: number }[] } | null>(null);
  useEffect(() => {
    const load = async () => {
      const fs = vfs();
      const top = (await fs.list(HOME)).filter((e) => e.kind === 'directory');
      const folders = await Promise.all(top.map(async (e) => ({ name: e.name === '.trash' ? 'Trash' : e.name, ...(await fs.measure(e.path)) })));
      setData({ ...(await fs.usage()), browser: await navigator.storage?.estimate?.().catch(() => undefined), folders: folders.sort((a, b) => b.bytes - a.bytes) });
    };
    void load();
    return vfs().watch(() => void load());
  }, []);
  if (!data) return null;
  const largest = Math.max(1, ...data.folders.map((f) => f.bytes));
  return (
    <div className="grid gap-6 p-5">
      <section>
        <p className="mb-2 flex items-baseline"><span className="font-semibold">Virtual disk</span><span className="ml-auto font-mono text-base">{formatBytes(data.used)} <span className="text-dim">of {formatBytes(data.capacity)}</span></span></p>
        <div className="h-2.5 overflow-hidden rounded-full bg-white/10"><div className="h-full min-w-1 rounded-full bg-accent" style={{ width: `${(data.used / data.capacity) * 100}%` }} /></div>
        {data.browser?.quota && <p className="mt-2 text-xs text-dim">Your browser reports {formatBytes(data.browser.usage ?? 0)} used by this site, including the offline copy of NexoOS, out of {formatBytes(data.browser.quota)} it may use.</p>}
      </section>
      <section><h2 className="mb-2 font-semibold">Home folders</h2>
        <ul className="grid gap-2.5">{data.folders.map((f) => (
          <li key={f.name} className="grid grid-cols-[7rem_1fr_9rem] items-center gap-3"><span className="truncate">{f.name}</span><span className="h-1.5 rounded-full bg-white/8"><span className="block h-full rounded-full bg-accent/70" style={{ width: `${(f.bytes / largest) * 100}%` }} /></span><span className="text-right text-dim tabular-nums">{formatBytes(f.bytes)}, {plural(f.files, 'file')}</span></li>
        ))}</ul>
      </section>
    </div>
  );
}
