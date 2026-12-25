import { create } from 'zustand';
import type { FsEntry } from '@/fs/types';

/** Looking at files without opening an app. The windows themselves are drawn by src/shell/QuickLook.tsx. */
interface State {
  look: { entries: FsEntry[]; at: number } | null;
  /** The file whose earlier versions are on screen. */
  history: string | null;
}
export const useQuickLook = create<State>(() => ({ look: null, history: null }));

/** Look at `chosen`. The arrow keys then step through `among`, or through `chosen` if it is several. */
export function showQuickLook(chosen: FsEntry[], among: FsEntry[] = chosen): void {
  const entries = chosen.length > 1 ? chosen : among;
  if (chosen[0]) useQuickLook.setState({ look: { entries, at: Math.max(0, entries.findIndex((e) => e.id === chosen[0]!.id)) } });
}
export const showHistory = (path: string): void => useQuickLook.setState({ history: path });
