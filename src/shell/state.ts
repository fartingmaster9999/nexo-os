import { create } from 'zustand';
import type { Rect } from '@/wm/geometry';

export type OverviewMode = 'closed' | 'windows' | 'apps';

interface ShellState {
  overview: OverviewMode;
  query: string;
  panelMenu: 'clock' | 'system' | null;
  snapPreview: Rect | null;
  /** Offset of the window being dragged between workspaces in the overview. */
  overviewDrag: { id: string; dx: number; dy: number } | null;
  switcher: { ids: string[]; index: number } | null;
  suspended: boolean;
}

export const useShell = create<ShellState>(() => ({
  overview: 'closed', query: '', panelMenu: null, snapPreview: null, overviewDrag: null, switcher: null, suspended: false,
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
