import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ask, type DialogResult, type DialogSpec } from '@/ui/dialog';
import type { AppArgs } from '@/wm/core';
import { useWm, wmActions } from '@/wm/store';

interface WindowSlots {
  id: string;
  header: HTMLElement | null;
  claimHeader: (claimed: boolean) => void;
}
export const WindowContext = createContext<WindowSlots | null>(null);

function useSlots(): WindowSlots {
  const slots = useContext(WindowContext);
  if (!slots) throw new Error('This hook only works inside an app window');
  return slots;
}

/** What an app may do to its own window. Apps never touch the window manager directly. */
export function useWindow() {
  const { id } = useSlots();
  const focused = useWm((s) => s.focusedId === id);
  const compact = useWm((s) => s.compact);
  const api = useMemo(() => ({
    id,
    setTitle: (title: string) => wmActions.setTitle(id, title),
    /** Arguments persist with the session, so store whatever is needed to reopen here. */
    setArgs: (args: AppArgs) => wmActions.setArgs(id, args),
    close: () => wmActions.close(id),
    ask: (spec: DialogSpec): Promise<DialogResult> => ask(id, spec),
  }), [id]);
  return { ...api, focused, compact };
}

/** Ask before closing while `active`. Return false from `guard` to keep the window open. */
export function useCloseGuard(active: boolean, guard: () => Promise<boolean>): void {
  const { id } = useSlots();
  const latest = useRef(guard);
  latest.current = guard;
  useEffect(() => {
    wmActions.setGuard(id, active ? () => latest.current() : null);
    return () => wmActions.setGuard(id, null);
  }, [id, active]);
}

/** Render into the window's title bar, replacing the plain title. */
export function HeaderBar({ children }: { children: ReactNode }) {
  const { header, claimHeader } = useSlots();
  useEffect(() => {
    claimHeader(true);
    return () => claimHeader(false);
  }, [claimHeader]);
  return header && createPortal(children, header);
}
