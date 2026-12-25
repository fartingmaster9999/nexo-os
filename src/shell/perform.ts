import { loadPart } from '@/lib/parts';
import { notify } from '@/system/notifications';
import type * as Actions from './actions';

/**
 * The way to the desktop's actions for anything in the core. Their code arrives with the first one
 * used. Every check and question is in there: see src/shell/actions.ts.
 */
const actions = () => loadPart('actions').catch((error: unknown) => {
  console.error(error);
  notify({ title: 'That could not be done', body: 'A part of NexoOS could not be downloaded. Check your connection, then try again.', tone: 'error' });
});
export const performAloud = async (...args: Parameters<typeof Actions.performAloud>): Promise<void> => { await (await actions())?.performAloud(...args); };
export const performRef = async (...args: Parameters<typeof Actions.performRef>): Promise<void> => { await (await actions())?.performRef(...args); };
