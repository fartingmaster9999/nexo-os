import { ArrowLeft, ArrowRight, CircleAlert, ExternalLink, Globe, House, RotateCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AppProps } from '@/apps/types';
import { errorText } from '@/fs/errors';
import { basename } from '@/fs/path';
import { vfs } from '@/system/filesystem';
import { HeaderBar, useWindow } from '@/system/window-api';
import { BrowserIcon } from '@/ui/app-icons';
import { EmptyState, IconButton } from '@/ui/controls';
import { parseAddress, type Address } from './address';

// Each of these was checked and allows itself to be embedded.
const SITES = [
  { name: 'Wikipedia', detail: 'Encyclopedia', url: 'https://en.m.wikipedia.org/wiki/Main_Page' },
  { name: 'Internet Archive', detail: 'Books, film, old web', url: 'https://archive.org/' },
  { name: 'Project Gutenberg', detail: 'Free ebooks', url: 'https://www.gutenberg.org/' },
];

export default function BrowserApp({ args }: AppProps) {
  const win = useWindow();
  const first = typeof args.path === 'string' ? args.path : typeof args.url === 'string' ? args.url : 'nexo://start';
  const [trail, setTrail] = useState({ stops: [first], at: 0 });
  const [typed, setTyped] = useState(first);
  const [reload, setReload] = useState(0);
  const current = trail.stops[trail.at]!;
  const address = parseAddress(current, location.origin);
  const input = useRef<HTMLInputElement>(null);

  const go = (to: string) => {
    const target = parseAddress(to, location.origin);
    const stop = target.kind === 'web' ? target.url : to;
    setTrail((t) => ({ stops: [...t.stops.slice(0, t.at + 1), stop], at: t.at + 1 }));
  };
  const step = (delta: number) => setTrail((t) => ({ ...t, at: t.at + delta }));

  useEffect(() => {
    setTyped(current === 'nexo://start' ? '' : current);
    win.setArgs({ url: current });
    win.setTitle(address.kind === 'web' ? new URL(address.url).host : address.kind === 'file' ? basename(address.path) : 'Browser');
  }, [current]); // oxlint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (typeof args.path === 'string' && args.path !== current) go(args.path); }, [args.path]); // oxlint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex h-full flex-col">
      <HeaderBar>
        <div className="flex">
          <IconButton label="Back" icon={ArrowLeft} disabled={trail.at === 0} onClick={() => step(-1)} />
          <IconButton label="Forward" icon={ArrowRight} disabled={trail.at === trail.stops.length - 1} onClick={() => step(1)} />
          <IconButton label="Reload" icon={RotateCw} disabled={address.kind === 'start'} onClick={() => setReload((n) => n + 1)} />
          {!win.compact && <IconButton label="Start page" icon={House} onClick={() => go('nexo://start')} />}
        </div>
        <form className="min-w-0 flex-1" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) go(typed); input.current?.blur(); }}>
          <input ref={input} className="field w-full text-center focus:text-left" value={typed} onChange={(e) => setTyped(e.target.value)} onFocus={(e) => e.target.select()} placeholder="Search Wikipedia or enter address" aria-label="Address" spellCheck={false} />
        </form>
        <IconButton label="Open in a real browser tab" icon={ExternalLink} disabled={address.kind !== 'web'} onClick={() => { if (address.kind === 'web') window.open(address.url, '_blank', 'noopener,noreferrer'); }} />
      </HeaderBar>
      <Page key={`${trail.at}-${reload}`} address={address} blocked={!win.focused} onGo={go} />
    </div>
  );
}

function Page({ address, blocked, onGo }: { address: Address; blocked: boolean; onGo: (to: string) => void }) {
  if (address.kind === 'start') return <StartPage onGo={onGo} />;
  if (address.kind === 'error') return <EmptyState icon={CircleAlert} title="This page cannot be opened"><p>{address.message}</p></EmptyState>;
  if (address.kind === 'file') return <LocalPage path={address.path} />;
  return (
    <>
      <div className="relative min-h-0 flex-1 bg-white">
        {/* No allow-same-origin: whatever a page redirects to, it can never reach NexoOS or its storage. */}
        <iframe src={address.url} title={address.url} sandbox="allow-scripts allow-forms allow-popups" referrerPolicy="no-referrer" className="size-full border-0" />
        {/* An unfocused page would swallow the click that should raise its window. */}
        {blocked && <div className="absolute inset-0" />}
      </div>
      <p className="flex min-h-7 shrink-0 items-center gap-2 border-t border-line px-3 py-1 text-xs text-dim">
        <Globe size={13} className="shrink-0" /><span>Blank or broken? Many sites refuse to be embedded, and sign-in does not work here. </span>
        <button type="button" className="ml-auto shrink-0 font-medium text-accent-text hover:underline" onClick={() => window.open(address.url, '_blank', 'noopener,noreferrer')}>Open in a real tab</button>
      </p>
    </>
  );
}

/** A local HTML file, fully sandboxed: it is displayed, but its scripts do not run. */
function LocalPage({ path }: { path: string }) {
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const load = () => void vfs().readText(path).then(setHtml, (e: unknown) => setError(errorText(e)));
    load();
    return vfs().watch(({ paths }) => { if (paths.includes(path)) load(); });
  }, [path]);
  if (error) return <EmptyState icon={CircleAlert} title="File not found"><p>{error}</p></EmptyState>;
  return html === null ? null : (
    <>
      <iframe srcDoc={html} title={basename(path)} sandbox="" className="min-h-0 flex-1 border-0 bg-white" />
      <p className="shrink-0 border-t border-line px-3 py-1 text-xs text-dim">Local file. Scripts are turned off, and the page refreshes when you save it.</p>
    </>
  );
}

function StartPage({ onGo }: { onGo: (to: string) => void }) {
  return (
    <div className="grid h-full content-center justify-items-center gap-7 overflow-auto p-6">
      <BrowserIcon size={72} />
      <ul className="grid w-full max-w-xl grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-px overflow-hidden rounded-lg border border-line bg-line">
        {SITES.map((s) => (
          <li key={s.url} className="contents"><button type="button" onClick={() => onGo(s.url)} className="bg-raised px-4 py-3.5 text-left hover:bg-hover"><span className="block font-semibold">{s.name}</span><span className="text-xs text-dim">{s.detail}</span></button></li>
        ))}
      </ul>
      <p className="max-w-[46ch] text-center text-dim">Browser shows pages inside your real browser, so it follows the same rules as any embedded page. Most large sites, including search engines and video, decline to load here.</p>
    </div>
  );
}
