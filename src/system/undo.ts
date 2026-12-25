import { create } from 'zustand';
import { FsError } from '@/fs/errors';
import { plural } from '@/lib/format';
import { vfs } from './filesystem';
import { updateSettings, useSettings, type Settings } from './settings';

/**
 * One reversible piece of work. Running it does the work and resolves to the step that reverses it,
 * so undo and redo are the same thing in opposite directions.
 */
export type Step = (() => Promise<Step>) & {
  /** Items that had changed since, and were left alone. */
  missed?: number;
};

interface Entry { label: string; kind: 'file' | 'system'; step: Step }
/** `past` can be undone and `future` redone, both newest last. Lasts until the page closes. */
export const useUndo = create<{ past: Entry[]; future: Entry[] }>(() => ({ past: [], future: [] }));
const LIMIT = 50;

/** Remember how to reverse something that has just been done. */
export function record(label: string, step: Step, kind: Entry['kind'] = 'file'): void {
  recorded++;
  useUndo.setState((s) => ({ past: [...s.past, { label, kind, step }].slice(-LIMIT), future: [] }));
}
let recorded = 0;

let queue: Promise<unknown> = Promise.resolve();

/**
 * Take back the last thing done, or do it again. With `kind`, the last thing of that kind. Resolves
 * to what it was, or null if there is nothing. A step that fails is dropped, because the file it is
 * about has gone. If only the disk failed, it stays, to be tried again.
 */
function reverse(from: 'past' | 'future', to: 'past' | 'future', kind?: Entry['kind']): Promise<string | null> {
  // One at a time: a held-down Ctrl+Z must not start a step before the one it depends on is done.
  const work = queue.then(async () => {
    const list = useUndo.getState()[from];
    const at = list.findLastIndex((e) => !kind || e.kind === kind);
    const entry = list[at];
    if (!entry) return null;
    const before = recorded;
    useUndo.setState((s) => ({ ...s, [from]: s[from].filter((e) => e !== entry) }));
    let step: Step;
    try {
      step = await entry.step();
    } catch (error) {
      if (error instanceof FsError && (error.code === 'EIO' || error.code === 'ENOSPC')) useUndo.setState((s) => ({ ...s, [from]: s[from].toSpliced(at, 0, entry) }));
      throw error;
    }
    // Something new was done meanwhile, so there is nothing to redo any more.
    if (to === 'past' || recorded === before) useUndo.setState((s) => ({ ...s, [to]: [...s[to], { ...entry, step }] }));
    return step.missed ? `${entry.label}. ${plural(step.missed, 'item')} had changed and ${step.missed === 1 ? 'was' : 'were'} left alone` : entry.label;
  });
  queue = work.catch(() => undefined);
  return work;
}
export const undo = (kind?: Entry['kind']): Promise<string | null> => reverse('past', 'future', kind);
export const redo = (kind?: Entry['kind']): Promise<string | null> => reverse('future', 'past', kind);

// Items may have been moved, replaced or deleted since. Each step names the one it means by id, and the
// disk checks that as part of the change itself, so a different one is never touched by mistake.

export const moveStep = (id: string, from: string, to: string): Step => async () => {
  await vfs().move(from, to, { id });
  return moveStep(id, to, from);
};
/** Undoing something that made a file goes through the trash, so that no undo ever deletes anything. */
export const trashStep = (id: string, path: string): Step => async () => {
  return restoreStep(id, await vfs().trash(path, id));
};
export const restoreStep = (id: string, path: string): Step => async () => {
  return trashStep(id, await vfs().restore(path, id));
};
export const settingsStep = (change: Partial<Settings>): Step => async () => {
  const now = useSettings.getState();
  const back = Object.fromEntries(Object.keys(change).map((key) => [key, now[key as keyof Settings]]));
  updateSettings(change);
  return settingsStep(back);
};

/** Several steps as one, last first. Items that cannot be reversed are left out, unless none can. */
export const together = (steps: Step[]): Step => async () => {
  const back: Step[] = [];
  let failure: unknown;
  let missed = 0;
  for (const step of [...steps].reverse()) {
    try { back.push(await step()); } catch (error) { failure = error; missed++; }
  }
  if (!back.length && failure) throw failure;
  return Object.assign(together(back), { missed });
};
