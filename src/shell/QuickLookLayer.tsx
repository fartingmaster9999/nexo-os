import { useEffect } from 'react';
import { usePart } from '@/lib/parts';
import { notify } from '@/system/notifications';
import { useQuickLook } from '@/system/quick-look';

/** Quick Look and version history, drawn by src/shell/QuickLook.tsx once one of them is asked for. */
export function QuickLookLayer() {
  const wanted = useQuickLook((s) => s.look !== null || s.history !== null);
  const { part, error } = usePart('look', wanted);
  useEffect(() => {
    if (!wanted || !error) return;
    useQuickLook.setState({ look: null, history: null });
    notify({ title: 'This file could not be shown', body: 'A part of NexoOS could not be downloaded. Check your connection, then try again.', tone: 'error' });
  }, [wanted, error]);
  return wanted && part ? <part.QuickLookWindows /> : null;
}
