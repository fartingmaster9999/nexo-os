import type { ComponentType } from 'react';
import type { Source } from './activity';
import type { Step } from './undo';

/** The most that one plan or routine may hold. */
export const MAX_STEPS = 20;

export type Value = string | number | boolean;
export type Values = Record<string, Value | undefined>;

interface Common { about: string; optional?: boolean }
export type Param = Common & (
  | { type: 'text'; max?: number }
  | { type: 'number'; min: number; max: number; whole?: boolean }
  | { type: 'boolean' }
  /** An absolute path on the virtual disk. */
  | { type: 'path' }
  | { type: 'choice'; choices: () => { value: string; label: string }[] }
);

/**
 * `view` only shows or arranges things, `change` can be undone, and `danger` cannot. Dangerous
 * actions always ask the person at the screen, no matter what started them.
 */
export type Risk = 'view' | 'change' | 'danger';

export interface Outcome {
  /** What happened, in words. */
  text?: string;
  /** How to take it back. File operations keep track of this themselves. */
  undo?: Step;
}

/** One thing NexoOS can do. Search, routines, the terminal and Nexo AI can do these and nothing else. */
export interface Action {
  id: string;
  title: string;
  icon: ComponentType<{ size?: number | string; strokeWidth?: number | string; className?: string }>;
  keywords?: string;
  risk: Risk;
  params?: Record<string, Param>;
  /** Ready-made forms for search. Without this, an action that needs nothing appears under its title. */
  offers?: () => { title: string; args: Values; keywords?: string }[];
  /** Whether it makes sense right now. Search leaves it out otherwise. */
  available?: () => boolean;
  /** What it will do with these values, in the imperative: "Move “a.txt” to the trash". */
  say?: (args: Values) => string;
  run: (args: Values, source: Source) => Outcome | void | Promise<Outcome | void>;
}
