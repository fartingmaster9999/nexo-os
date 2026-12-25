import { ArrowUp, Check, CircleAlert, History, Play, Save, Trash2, Undo2, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { APPS, getApp } from '@/apps/registry';
import type { AppProps } from '@/apps/types';
import { HOME, displayPath } from '@/fs/path';
import { formatBytes, formatModified, plural } from '@/lib/format';
import { part } from '@/lib/parts';
import { performAloud } from '@/shell/perform';
import type { Source } from '@/system/activity';
import { vfs } from '@/system/filesystem';
import { openPath } from '@/system/launch';
import { flash, type ActionRef } from '@/system/notifications';
import type { Routine } from '@/system/routines';
import { useSettings } from '@/system/settings';
import { record, useUndo } from '@/system/undo';
import { HeaderBar, useWindow } from '@/system/window-api';
import { NexoAiIcon } from '@/ui/app-icons';
import { Button, EmptyState, IconButton, Segmented } from '@/ui/controls';
import { cx } from '@/ui/cx';
import { FileIcon } from '@/ui/FileIcon';
import type { FsEntry } from '@/fs/types';
import { localPlanner, type Item, type Planner, type Reply, type World } from './planner';

type Tab = 'ask' | 'routines' | 'activity';
type State = 'ready' | 'running' | 'done' | 'stopped';
interface Turn {
  id: number;
  request: string;
  reply: Reply | null;
  /** For a plan: how far it got, and what happened. */
  state: State;
  results: { ok: boolean; text: string }[];
}

const planner: Planner = localPlanner;

const world = (): World => ({
  now: new Date(),
  apps: APPS.filter((a) => !a.hidden),
  routines: actions().useRoutines.getState().routines,
  find: (name) => vfs().search(name, HOME, 40),
  usage: async () => {
    const [{ used, capacity }, home] = await Promise.all([vfs().usage(), vfs().measure(HOME)]);
    return `${formatBytes(used)} of ${formatBytes(capacity)} is in use. Your home folder has ${plural(home.files, 'file')}.`;
  },
});

/** A plan is input like any other. A step no action accepts is reported, never attempted. */
function checkPlan(steps: ActionRef[]): string | null {
  for (const [id, args] of steps) {
    const action = actions().getAction(id);
    if (!action) return `NexoOS has no action called “${id}”.`;
    try { actions().checkArgs(action, args); } catch (error) { return `${action.title}: ${(error as Error).message}.`; }
  }
  return null;
}
/** Loaded along with this app, which lists it under `needs`. */
const actions = () => part('actions');
const undoLast = { label: 'Undo', run: () => void performAloud('undo', {}, 'desktop') };
/** Where exactly, when a step names a file: two can have the same name. */
const places = (args: ActionRef[1]) => ['path', 'folder'].flatMap((key) => (typeof args?.[key] === 'string' ? [displayPath(args[key])] : [])).join(' → ');
/** Only looking and arranging: nothing that would need undoing. */
const harmless = (steps: ActionRef[]) => steps.every(([id]) => actions().getAction(id)?.risk === 'view');

const IDEAS = ['Put Files and Notes side by side', 'Remind me in 20 minutes to stretch', 'Make a folder called Ideas in Documents', 'Turn on night light and focus for 25 minutes'];

export default function NexoAiApp({ args }: AppProps) {
  const win = useWindow();
  const [tab, setTab] = useState<Tab>('ask');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const next = useRef(1);

  const update = (id: number, change: (t: Turn) => Partial<Turn>) => setTurns((all) => all.map((t) => (t.id === id ? { ...t, ...change(t) } : t)));

  const run = async (id: number, steps: ActionRef[]) => {
    update(id, () => ({ state: 'running', results: [] }));
    for (const [action, values] of steps) {
      const result = await actions().perform(action, values, 'assistant');
      update(id, (t) => ({ results: [...t.results, result] }));
      if (!result.ok) return update(id, () => ({ state: 'stopped' }));
    }
    update(id, () => ({ state: 'done' }));
  };

  const ask = async (request: string) => {
    const wish = request.trim();
    if (!wish) return;
    const id = next.current++;
    setTab('ask');
    setText('');
    setTurns((all) => [...all.slice(-29), { id, request: wish, reply: null, state: 'ready', results: [] }]);
    let reply = await planner.plan(wish, world()).catch((): Reply => ({ kind: 'unclear', text: 'Something went wrong while working that out.' }));
    const problem = reply.kind === 'plan' ? checkPlan(reply.steps) : null;
    if (problem) reply = { kind: 'unclear', text: problem };
    update(id, () => ({ reply }));
    if (reply.kind === 'plan' && harmless(reply.steps)) await run(id, reply.steps);
  };

  // Search, or anything else, can hand over a request by opening this app with it.
  const asked = typeof args.ask === 'string' ? args.ask : '';
  useEffect(() => {
    if (!asked) return;
    win.setArgs({});
    void ask(asked);
  }, [asked]); // oxlint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex h-full flex-col bg-[radial-gradient(ellipse_at_50%_-10%,var(--accent-soft),transparent_58%)]">
      <HeaderBar>
        <h1 className="sr-only">Nexo AI</h1>
        <div className="flex flex-1 justify-center"><Segmented label="View" value={tab} onChange={setTab} options={[{ value: 'ask', label: 'Ask' }, { value: 'routines', label: 'Routines' }, { value: 'activity', label: 'Activity' }]} /></div>
      </HeaderBar>
      {tab === 'routines' ? <Routines /> : tab === 'activity' ? <Activity /> : (
        <>
          {turns.length ? <Conversation turns={turns} onRun={run} onAsk={ask} /> : (
            <div className="grid min-h-0 flex-1 content-center justify-items-center gap-5 overflow-auto p-6 text-center">
              <NexoAiIcon size={76} />
              <div><h2 className="text-xl font-semibold">What should NexoOS do?</h2><p className="mt-1 text-dim">Say it in a sentence. You see the steps before anything changes.</p></div>
              <div className="grid w-full max-w-sm gap-2">
                {IDEAS.map((idea) => <button key={idea} type="button" onClick={() => void ask(idea)} className="rounded-lg bg-white/6 px-4 py-2.5 text-left transition-colors hover:bg-white/11">{idea}</button>)}
              </div>
            </div>
          )}
          <form className="grid shrink-0 gap-2 px-4 pt-2 pb-3" onSubmit={(e) => { e.preventDefault(); void ask(text); }}>
            <span className="relative flex items-center">
              <input ref={field} autoFocus={win.focused} value={text} onChange={(e) => setText(e.target.value)} aria-label="Ask Nexo AI" placeholder="Open Terminal, rename a file, start a timer…" className="field h-11 w-full !rounded-xl !pr-12 !pl-4 text-base" />
              <button type="submit" aria-label="Send" disabled={!text.trim()} className="absolute right-1.5 grid size-8 place-items-center rounded-lg bg-accent-fill text-accent-on transition-opacity disabled:opacity-35"><ArrowUp size={17} strokeWidth={2.4} /></button>
            </span>
            <p className="text-center text-2xs text-dim">{planner.name}, by rules rather than a language model. Nothing you type is sent anywhere.</p>
          </form>
        </>
      )}
    </div>
  );
}

function Conversation({ turns, onRun, onAsk }: { turns: Turn[]; onRun: (id: number, steps: ActionRef[]) => Promise<void>; onAsk: (request: string) => Promise<void> }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [turns]);
  return (
    <div className="min-h-0 flex-1 overflow-auto px-4 pt-4" role="log" aria-label="Requests" tabIndex={0} data-quiet-focus>
      <div className="mx-auto grid max-w-xl grid-cols-[minmax(0,1fr)] gap-3">
        {turns.map((turn) => (
          <div key={turn.id} className="grid grid-cols-[minmax(0,1fr)] gap-3">
            <p className="selectable max-w-[85%] justify-self-end rounded-2xl rounded-br-md bg-accent-fill px-3.5 py-2 break-words text-accent-on">{turn.request}</p>
            {turn.reply && <Answer turn={turn} reply={turn.reply} onRun={onRun} onAsk={onAsk} />}
          </div>
        ))}
        <div ref={end} className="h-1" />
      </div>
    </div>
  );
}

const Card = ({ children }: { children: ReactNode }) => <div className="animate-rise justify-self-start rounded-2xl rounded-bl-md bg-raised px-3.5 py-2.5 ring-1 ring-line">{children}</div>;

function Answer({ turn, reply, onRun, onAsk }: { turn: Turn; reply: Reply; onRun: (id: number, steps: ActionRef[]) => Promise<void>; onAsk: (request: string) => Promise<void> }) {
  const win = useWindow();
  if (reply.kind === 'answer') return <Card><p className="selectable text-base">{reply.text}</p></Card>;
  if (reply.kind === 'unclear') {
    return <Card><p>{reply.text}</p><details className="mt-1.5 text-dim"><summary className="w-fit hover:text-ink">What I can do</summary><ul className="mt-1.5 grid gap-x-6 gap-y-0.5 sm:grid-cols-2">{actions().ACTIONS.map((a) => <li key={a.id}>{a.title}</li>)}</ul></details></Card>;
  }
  if (reply.kind === 'files') {
    return <Card>{reply.items.length ? <><p className="mb-1.5">{plural(reply.items.length, 'match', 'matches')} for “{reply.query}”</p><ul className="grid gap-0.5">{reply.items.map((i) => <li key={i.path}><FileButton item={i} onClick={() => void openPath(i.path)} /></li>)}</ul></> : <p>There is nothing called “{reply.query}” in your home folder.</p>}</Card>;
  }
  if (reply.kind === 'choose') {
    return <Card><p className="mb-1.5">{reply.text}</p><ul className="grid gap-1">{reply.options.map((o) => <li key={o.label}><button type="button" className="w-full rounded-control bg-white/6 px-3 py-1.5 text-left hover:bg-white/11" onClick={() => void onAsk(o.request)}>{o.label}</button></li>)}</ul></Card>;
  }
  const { steps } = reply;
  const ready = turn.state === 'ready' && !harmless(steps);
  const save = () => win.ask({
    title: 'Save as a routine', body: 'It will be in search under this name, and in the Routines view.', confirm: 'Save', input: { label: 'Name', value: turn.request.slice(0, 60) },
    submit: (name) => {
      const made = actions().addRoutine({ name, windows: [], steps });
      record(`Save the routine “${made.name}”`, made.undo, 'system');
      flash(`Saved “${made.name}”`, undoLast);
    },
  });
  return (
    <Card>
      <ol className="grid gap-1.5" aria-label="Steps">
        {steps.map(([id, args], i) => {
          const result = turn.results[i];
          const Icon = actions().getAction(id)!.icon;
          return (
            <li key={i} className="flex items-start gap-2.5">
              <span className={cx('mt-0.5 grid size-5 shrink-0 place-items-center rounded-full', result ? (result.ok ? 'bg-ok/20 text-ok' : 'bg-danger/20 text-danger') : 'text-dim')}>
                {result ? (result.ok ? <Check size={13} strokeWidth={3} /> : <X size={13} strokeWidth={3} />) : <Icon size={15} strokeWidth={1.9} />}
              </span>
              <span className="min-w-0 break-words">{actions().describe(id, args)}{places(args) && <span className="block text-2xs break-all text-dim">{places(args)}</span>}{result && !result.ok && <span className="block text-danger">{result.text}</span>}</span>
            </li>
          );
        })}
      </ol>
      {turn.state === 'stopped' && turn.results.length < steps.length && <p className="mt-2 text-dim">Stopped there. The other steps were not run.</p>}
      {(ready || turn.state === 'done') && (
        <div className="mt-3 flex gap-2">
          {ready && <Button autoFocus tone="accent" icon={Play} onClick={() => void onRun(turn.id, steps)}>{steps.length > 1 ? `Run ${steps.length} steps` : 'Do it'}</Button>}
          <Button tone="ghost" icon={Save} onClick={() => void save()}>Save as routine</Button>
        </div>
      )}
    </Card>
  );
}

const FileButton = ({ item, onClick }: { item: Item; onClick: () => void }) => (
  <button type="button" onClick={onClick} className="flex w-full items-center gap-2.5 rounded-control px-2 py-1 text-left hover:bg-white/8">
    <FileIcon entry={item as FsEntry} size={22} /><span className="min-w-0"><span className="block truncate">{item.name}</span><span className="block truncate text-2xs text-dim">{item.path.replace(HOME, '~')}</span></span>
  </button>
);

// ── Routines ─────────────────────────────────────────────────────────────────

function Routines() {
  const win = useWindow();
  const { useRoutines } = actions();
  const routines = useRoutines((s) => s.routines);
  const capture = <Button tone="accent" icon={Save} onClick={() => void performAloud('routine.save', {}, 'assistant')}>Save this desktop</Button>;
  if (!routines.length) {
    return <EmptyState icon={Play} title="No routines yet"><p>A routine opens a set of windows where you want them, or repeats steps you asked for here. Arrange some windows, then save them.</p>{capture}</EmptyState>;
  }
  const rename = (r: Routine) => win.ask({
    title: 'Rename routine', confirm: 'Rename', input: { label: 'Name', value: r.name },
    submit: (name) => {
      actions().updateRoutines((all) => {
        if (all.some((x) => x.id !== r.id && x.name.toLowerCase() === name.toLowerCase())) throw new Error('Another routine has this name.');
        return all.map((x) => (x.id === r.id ? { ...x, name: name.slice(0, 60) } : x));
      });
    },
  });
  const remove = (r: Routine) => {
    record(`Delete the routine “${r.name}”`, actions().removeRoutine(r.id), 'system');
    flash(`Deleted “${r.name}”`, undoLast);
  };
  return (
    <div className="min-h-0 flex-1 overflow-auto p-4">
      <div className="mx-auto grid max-w-xl gap-2.5">
        <div className="flex items-center"><p className="mr-auto text-dim">Run these by name from search, too.</p>{capture}</div>
        <ul className="grid gap-2.5">
          {routines.map((r) => (
            <li key={r.id} className="rounded-xl bg-raised p-3 ring-1 ring-line">
              <div className="flex items-center gap-2">
                <h2 className="min-w-0 flex-1 truncate text-base font-semibold">{r.name}</h2>
                <Button tone="ghost" onClick={() => void rename(r)}>Rename</Button>
                <IconButton label={`Delete ${r.name}`} icon={Trash2} onClick={() => remove(r)} />
                <Button tone="accent" icon={Play} onClick={() => void performAloud('routine.run', { routine: r.id }, 'assistant')}>Run</Button>
              </div>
              {r.windows.length > 0 && <p className="mt-1.5 flex items-center gap-1.5 text-dim">{r.windows.slice(0, 8).map((w, i) => { const app = getApp(w.appId); return app && <app.icon key={i} size={20} />; })}<span className="ml-1">{plural(r.windows.length, 'window')}</span></p>}
              {r.steps.length > 0 && <ol className="mt-1.5 grid gap-0.5 text-dim">{r.steps.map(([id, args], i) => <li key={i}>{actions().describe(id, args)}</li>)}</ol>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

// ── Activity ─────────────────────────────────────────────────────────────────

const SOURCES: Record<Source, string> = { search: 'Search', assistant: 'Nexo AI', routine: 'Routine', terminal: 'Terminal', desktop: 'Desktop' };

function Activity() {
  const { clearActivity, useActivity } = actions();
  const log = useActivity((s) => s.log);
  const last = useUndo((s) => s.past.at(-1)?.label);
  const h24 = useSettings((s) => s.clock24h);
  if (!log.length) return <EmptyState icon={History} title="Nothing yet"><p>Changes made by Nexo AI, routines, search and the terminal’s “nexo” command are listed here.</p></EmptyState>;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-line px-4 py-2">
        <Button icon={Undo2} disabled={!last} onClick={() => void performAloud('undo', {}, 'desktop')}>Undo</Button>
        <span className="min-w-0 flex-1 truncate text-dim">{last ?? 'Nothing to undo since this page was opened'}</span>
        <Button tone="ghost" onClick={clearActivity}>Clear list</Button>
      </div>
      <ul className="min-h-0 flex-1 overflow-auto px-4 py-2" tabIndex={0} aria-label="Activity" data-quiet-focus>
        {log.map((a, i) => (
          <li key={`${a.at}-${i}`} className="flex items-start gap-2.5 border-b border-line py-2 last:border-0">
            {a.ok ? <Check size={15} className="mt-0.5 shrink-0 text-ok" /> : <CircleAlert size={15} className="mt-0.5 shrink-0 text-danger" />}
            <span className="min-w-0 flex-1 break-words">{a.text}</span>
            <span className="shrink-0 text-xs text-dim">{SOURCES[a.source] ?? a.source}, {formatModified(a.at, h24)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
