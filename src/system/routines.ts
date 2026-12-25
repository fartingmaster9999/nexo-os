import { create } from 'zustand';
import type { ActionRef } from './notifications';
import { isSaved, type SavedWindow } from './session';
import { storage } from './settings';

/** Something NexoOS does in one go: a set of windows to open, and actions to run after that. */
export interface Routine {
  id: string;
  name: string;
  windows: SavedWindow[];
  split?: { x: number; y: number };
  steps: ActionRef[];
}

const KEY = 'nexo.routines';
export const MAX_STEPS = 20;

const isStep = (step: unknown): step is ActionRef =>
  Array.isArray(step) && typeof step[0] === 'string'
  && (step[1] === undefined || (typeof step[1] === 'object' && step[1] !== null && Object.values(step[1]).every((v) => ['string', 'number', 'boolean'].includes(typeof v))));

/** Only the shape is checked here. Every step is checked again by the action it names, each time it runs. */
export function parseRoutines(raw: string | null): Routine[] {
  try {
    const list = JSON.parse(raw ?? '[]') as Partial<Routine>[];
    return list.filter((r) => typeof r?.id === 'string' && typeof r.name === 'string' && r.name.trim()).slice(0, 50).map((r) => ({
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

export function saveRoutines(routines: Routine[]): void {
  useRoutines.setState({ routines });
  storage.set(KEY, JSON.stringify(routines));
}
/** Add a routine, or replace the one with the same name. */
export function addRoutine(routine: Omit<Routine, 'id'>): Routine {
  const name = routine.name.trim().slice(0, 60);
  if (!name) throw new Error('A routine needs a name');
  const { routines } = useRoutines.getState();
  const old = routines.find((r) => r.name.toLowerCase() === name.toLowerCase());
  const made = { ...routine, name, id: old?.id ?? crypto.randomUUID() };
  saveRoutines(old ? routines.map((r) => (r === old ? made : r)) : [...routines, made]);
  return made;
}
