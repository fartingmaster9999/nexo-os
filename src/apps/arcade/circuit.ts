/** Circuit: route a current through a board, collecting nodes, never crossing your own trace. */
export const COLS = 21;
export const ROWS = 17;
export type Dir = 'up' | 'down' | 'left' | 'right';
export interface Cell { x: number; y: number }
export interface Game { trace: Cell[]; dir: Dir; turns: Dir[]; node: Cell; score: number; over: boolean }

const STEP: Record<Dir, Cell> = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
const OPPOSITE: Record<Dir, Dir> = { up: 'down', down: 'up', left: 'right', right: 'left' };
const same = (a: Cell, b: Cell) => a.x === b.x && a.y === b.y;

function freeCell(trace: Cell[], random: () => number): Cell {
  const free: Cell[] = [];
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) if (!trace.some((c) => c.x === x && c.y === y)) free.push({ x, y });
  return free[Math.floor(random() * free.length)] ?? { x: -1, y: -1 };
}

export function newGame(random: () => number = Math.random): Game {
  const y = Math.floor(ROWS / 2);
  const trace = [5, 4, 3].map((x) => ({ x, y }));
  return { trace, dir: 'right', turns: [], node: freeCell(trace, random), score: 0, over: false };
}

/** Queue up to two turns, so quick corners register even between ticks. */
export function turn(game: Game, dir: Dir): Game {
  const last = game.turns.at(-1) ?? game.dir;
  if (dir === last || dir === OPPOSITE[last] || game.turns.length >= 2) return game;
  return { ...game, turns: [...game.turns, dir] };
}

export function tick(game: Game, random: () => number = Math.random): Game {
  if (game.over) return game;
  const [dir = game.dir, ...turns] = game.turns;
  const head = { x: game.trace[0]!.x + STEP[dir].x, y: game.trace[0]!.y + STEP[dir].y };
  const ate = same(head, game.node);
  // The tail moves out of the way this tick, unless the trace is growing.
  const body = ate ? game.trace : game.trace.slice(0, -1);
  if (head.x < 0 || head.y < 0 || head.x >= COLS || head.y >= ROWS || body.some((c) => same(c, head))) return { ...game, dir, turns, over: true };
  const trace = [head, ...body];
  const full = trace.length === COLS * ROWS;
  return { trace, dir, turns, node: ate ? freeCell(trace, random) : game.node, score: game.score + (ate ? 1 : 0), over: full };
}

export const interval = (score: number): number => Math.max(62, 132 - score * 2.5);
