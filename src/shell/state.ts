import { create } from 'zustand';
import type { Rect } from '@/wm/geometry';

export type OverviewMode = 'closed' | 'windows' | 'apps';

interface ShellState {
  overview: OverviewMode;
  query: string;
  panelMenu: 'clock' | 'system' | null;
  snapPreview: Rect | null;
  /** After a window is tiled: the free half beside it, and what could go there. */
  assist: { zone: 'left' | 'right'; ids: string[] } | null;
  /** Offset of the window being dragged between workspaces in the overview. */
  overviewDrag: { id: string; dx: number; dy: number } | null;
  switcher: { ids: string[]; index: number } | null;
  suspended: boolean;
  /** The line between tiled windows is being dragged, so none of them should lag behind it. */
  resizing: boolean;
}

export const useShell = create<ShellState>(() => ({
  overview: 'closed', query: '', panelMenu: null, snapPreview: null, assist: null, overviewDrag: null, switcher: null, suspended: false, resizing: false,
}));

export const shell = {
  set: (change: Partial<ShellState>) => useShell.setState(change),
  openOverview: (mode: Exclude<OverviewMode, 'closed'> = 'windows') =>
    useShell.setState({ overview: mode, query: '', panelMenu: null }),
  closeOverview: () => useShell.setState({ overview: 'closed', query: '', overviewDrag: null }),
  toggleOverview: (mode: Exclude<OverviewMode, 'closed'> = 'windows') => {
    if (useShell.getState().overview === mode) shell.closeOverview();
    else shell.openOverview(mode);
  },
};
