import { create } from 'zustand';
import { MAX_STEPS } from './action-types';
import type { ActionRef } from './notifications';
import { isSaved, type SavedWindow } from './session';
import { storage } from './settings';
import { sharedValue } from './tabs';
import type { Step } from './undo';

/** Something NexoOS does in one go: a set of windows to open, and actions to run after that. */
export interface Routine {
  id: string;
  name: string;
  windows: SavedWindow[];
  split?: { x: number; y: number };
  steps: ActionRef[];
}

const KEY = 'nexo.routines';
const MAX_ROUTINES = 50;

const isStep = (step: unknown): step is ActionRef =>
  Array.isArray(step) && typeof step[0] === 'string'
  && (step[1] === undefined || (typeof step[1] === 'object' && step[1] !== null && Object.values(step[1]).every((v) => ['string', 'number', 'boolean'].includes(typeof v))));

/** Only the shape is checked here. Every step is checked again by the action it names, each time it runs. */
export function parseRoutines(raw: string | null): Routine[] {
  try {
    const list = JSON.parse(raw ?? '[]') as Partial<Routine>[];
    return list.filter((r) => typeof r?.id === 'string' && typeof r.name === 'string' && r.name.trim()).slice(0, MAX_ROUTINES).map((r) => ({
      id: r.id!, name: r.name!.slice(0, 60),
      windows: (Array.isArray(r.windows) ? r.windows : []).filter(isSaved).slice(0, 12),
      steps: (Array.isArray(r.steps) ? r.steps : []).filter(isStep).slice(0, MAX_STEPS),
      ...(Number.isFinite(r.split?.x) && Number.isFinite(r.split?.y) && { split: r.split }),
    }));
  } catch {
    return [];
  }
}

export const useRoutines = create<{ routines: Routine[] }>(() => ({ routines: parseRoutines(storage.get(KEY)) }));

export const updateRoutines = sharedValue(KEY, { parse: parseRoutines, read: () => useRoutines.getState().routines, adopt: (routines) => useRoutines.setState({ routines }) });
export const saveRoutines = (routines: Routine[]): void => updateRoutines(() => routines);

/** Put a routine back as it was, or take it away if there was none. */
export const routineStep = (id: string, was: Routine | undefined): Step => async () => {
  const now = useRoutines.getState().routines.find((r) => r.id === id);
  updateRoutines((list) => (!was ? list.filter((r) => r.id !== id) : list.some((r) => r.id === id) ? list.map((r) => (r.id === id ? was : r)) : [...list, was]));
  return routineStep(id, now);
};
export function removeRoutine(id: string): Step {
  const was = useRoutines.getState().routines.find((r) => r.id === id);
  updateRoutines((list) => list.filter((r) => r.id !== id));
  return routineStep(id, was);
}
/** Add a routine, or replace the one with the same name. `undo` brings that one back. */
export function addRoutine(routine: Omit<Routine, 'id'>): Routine & { undo: Step } {
  const name = routine.name.trim().slice(0, 60);
  if (!name) throw new Error('A routine needs a name');
  let old: Routine | undefined;
  let made!: Routine;
  updateRoutines((routines) => {
    old = routines.find((r) => r.name.toLowerCase() === name.toLowerCase());
    if (!old && routines.length >= MAX_ROUTINES) throw new Error(`There can be ${MAX_ROUTINES} routines. Delete one first`);
    made = { ...routine, name, id: old?.id ?? crypto.randomUUID() };
    return old ? routines.map((r) => (r === old ? made : r)) : [...routines, made];
  });
  return { ...made, undo: routineStep(made.id, old) };
}
