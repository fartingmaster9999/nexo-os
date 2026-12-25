import { create } from 'zustand';
import { FsError } from '@/fs/errors';
import { basename } from '@/fs/path';
import { vfs } from './filesystem';
import { updateSettings, useSettings, type Settings } from './settings';

/**
 * One reversible piece of work. Running it does the work and resolves to the step that reverses it,
 * so undo and redo are the same thing in opposite directions.
 */
export type Step = () => Promise<Step>;

interface Entry { label: string; kind: 'file' | 'system'; step: Step }
/** `past` can be undone and `future` redone, both newest last. Lasts until the page closes. */
export const useUndo = create<{ past: Entry[]; future: Entry[] }>(() => ({ past: [], future: [] }));
const LIMIT = 50;

/** Remember how to reverse something that has just been done. */
export function record(label: string, step: Step, kind: Entry['kind'] = 'file'): void {
  useUndo.setState((s) => ({ past: [...s.past, { label, kind, step }].slice(-LIMIT), future: [] }));
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * Take back the last thing done, or do it again. With `kind`, the last thing of that kind. Resolves
 * to what it was, or null if there is nothing. A step that fails is dropped: it can never work.
 */
function reverse(from: 'past' | 'future', to: 'past' | 'future', kind?: Entry['kind']): Promise<string | null> {
  // One at a time: a held-down Ctrl+Z must not start a step before the one it depends on is done.
  const work = queue.then(async () => {
    const entry = useUndo.getState()[from].findLast((e) => !kind || e.kind === kind);
    if (!entry) return null;
    useUndo.setState((s) => ({ ...s, [from]: s[from].filter((e) => e !== entry) }));
    const step = await entry.step();
    useUndo.setState((s) => ({ ...s, [to]: [...s[to], { ...entry, step }] }));
    return entry.label;
  });
  queue = work.catch(() => undefined);
  return work;
}
export const undo = (kind?: Entry['kind']): Promise<string | null> => reverse('past', 'future', kind);
export const redo = (kind?: Entry['kind']): Promise<string | null> => reverse('future', 'past', kind);

/** The item may have been moved, replaced or deleted since. Never touch a different one by mistake. */
async function expect(path: string, id: string): Promise<void> {
  const now = await vfs().stat(path).catch(() => null);
  if (now?.id !== id) throw new FsError('ENOENT', '', `“${basename(path)}” is no longer where it was`);
}

export const moveStep = (id: string, from: string, to: string): Step => async () => {
  await expect(from, id);
  await vfs().move(from, to);
  return moveStep(id, to, from);
};
/** Undoing something that made a file goes through the trash, so that no undo ever deletes anything. */
export const trashStep = (id: string, path: string): Step => async () => {
  await expect(path, id);
  return restoreStep(id, await vfs().trash(path));
};
export const restoreStep = (id: string, path: string): Step => async () => {
  await expect(path, id);
  return trashStep(id, await vfs().restore(path));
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
  for (const step of [...steps].reverse()) {
    try { back.push(await step()); } catch (error) { failure = error; }
  }
  if (!back.length && failure) throw failure;
  return together(back);
};
