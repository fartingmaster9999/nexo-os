import type { Values } from '@/system/action-types';
import { ACTIONS } from './actions';
import { rank } from './search';

interface Offer { id: string; title: string; args: Values; score: number; icon: (typeof ACTIONS)[number]['icon'] }
/** Actions that answer a search, the best first. */
export function findActions(query: string, limit = 6): Offer[] {
  return ACTIONS.filter((a) => a.available?.() ?? true)
    .flatMap((a) => (a.offers?.() ?? [{ title: a.title, args: {} }]).map((o) => ({ id: a.id, icon: a.icon, ...o, score: rank(query, o.title, `${a.title} ${a.keywords ?? ''} ${'keywords' in o ? o.keywords ?? '' : ''}`) })))
    .filter((o) => o.score).sort((a, b) => b.score - a.score).slice(0, limit);
}
