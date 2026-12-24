import { Pause, Play } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { storage, useSettings } from '@/system/settings';
import { HeaderBar, useWindow } from '@/system/window-api';
import { ACCENTS } from '@/theme/accents';
import { Button, IconButton } from '@/ui/controls';
import { COLS, ROWS, interval, newGame, tick, turn, type Dir, type Game } from './circuit';

const BEST = 'nexo.arcade.circuit';
const KEYS: Record<string, Dir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', w: 'up', s: 'down', a: 'left', d: 'right' };

export default function ArcadeApp() {
  const win = useWindow();
  const [game, setGame] = useState(newGame);
  const [phase, setPhase] = useState<'ready' | 'playing' | 'paused'>('ready');
  const [best, setBest] = useState(() => Number(storage.get(BEST)) || 0);
  const accent = useSettings((s) => ACCENTS[s.accent].base);
  const canvas = useRef<HTMLCanvasElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const running = phase === 'playing' && !game.over;

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setGame((g) => tick(g)), interval(game.score));
    return () => clearInterval(timer);
  }, [running, game.score]);
  useEffect(() => { if (!win.focused) setPhase((p) => (p === 'playing' ? 'paused' : p)); }, [win.focused]);
  useEffect(() => {
    if (!game.over || game.score <= best) return;
    setBest(game.score);
    storage.set(BEST, String(game.score));
  }, [game.over, game.score, best]);
  useEffect(() => { draw(canvas.current, game, accent); }, [game, accent]);

  const play = () => {
    if (game.over) setGame(newGame());
    setPhase('playing');
    root.current?.focus();
  };
  const steer = (dir: Dir) => { if (running) setGame((g) => turn(g, dir)); };
  const onKeyDown = (e: KeyboardEvent) => {
    const dir = KEYS[e.key];
    if (dir) steer(dir);
    else if (e.key === ' ' || e.key === 'Enter') {
      if (running && e.key === ' ') setPhase('paused');
      else if (!running && e.target === root.current) play();
      else return;
    } else return;
    e.preventDefault();
  };
  const onSwipe = (e: PointerEvent) => {
    if (!swipe.current) return;
    const dx = e.clientX - swipe.current.x, dy = e.clientY - swipe.current.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 22) return;
    steer(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up');
    swipe.current = { x: e.clientX, y: e.clientY };
  };

  return (
    <div ref={root} tabIndex={0} data-quiet-focus className="flex h-full touch-none flex-col items-center justify-center gap-3 bg-[#080b11] p-4 outline-none" onKeyDown={onKeyDown}
      onPointerDown={(e) => { swipe.current = { x: e.clientX, y: e.clientY }; }} onPointerMove={onSwipe} onPointerUp={() => { swipe.current = null; }}>
      <HeaderBar>
        <h1 className="flex-1 pl-1 font-medium">Arcade <span className="text-dim">/ Circuit</span></h1>
        <p className="flex gap-4 pr-2 font-mono text-xs text-dim" aria-live="off"><span>Score <b className="text-ink">{game.score}</b></span><span>Best <b className="text-ink">{best}</b></span></p>
        <IconButton label={running ? 'Pause' : 'Play'} icon={running ? Pause : Play} onClick={() => (running ? setPhase('paused') : play())} />
      </HeaderBar>
      <div className="relative min-h-0 w-full flex-1" style={{ containerType: 'size' }}>
        <div className="absolute inset-0 m-auto" style={{ aspectRatio: `${COLS}/${ROWS}`, width: `min(100cqw, 100cqh * ${COLS / ROWS})` }}>
          <canvas ref={canvas} width={COLS * 40} height={ROWS * 40} className="size-full rounded-md ring-1 ring-line" role="img" aria-label={`Circuit board. Score ${game.score}.`} />
          {!running && (
            <div className="absolute inset-0 grid animate-fade place-content-center justify-items-center gap-3 rounded-md bg-black/62 text-center">
              <h2 className="text-xl font-semibold">{game.over ? 'Short circuit' : phase === 'paused' ? 'Paused' : 'Circuit'}</h2>
              <p className="max-w-[30ch] text-dim">{game.over ? `You connected ${game.score} node${game.score === 1 ? '' : 's'}${game.score > 0 && game.score >= best ? ', a new best' : ''}.` : 'Collect nodes to extend your trace. Don’t cross it or leave the board.'}</p>
              <Button tone="accent" icon={Play} onClick={play}>{game.over ? 'Play again' : phase === 'paused' ? 'Resume' : 'Play'}</Button>
              <p className="text-xs text-faint">Arrow keys, WASD or swipe. Space pauses.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function draw(canvas: HTMLCanvasElement | null, game: Game, accent: string): void {
  const c = canvas?.getContext('2d');
  if (!c || !canvas) return;
  const S = 40;
  const mid = (n: number) => n * S + S / 2;
  c.fillStyle = '#0b0f17';
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.fillStyle = '#ffffff12';
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) { c.beginPath(); c.arc(mid(x), mid(y), 2, 0, 7); c.fill(); }
  const path = () => {
    c.beginPath();
    game.trace.forEach((p, i) => (i ? c.lineTo(mid(p.x), mid(p.y)) : c.moveTo(mid(p.x), mid(p.y))));
  };
  const color = game.over ? '#ff6b6b' : accent;
  c.lineCap = c.lineJoin = 'round';
  c.strokeStyle = `${color}40`; c.lineWidth = 28; path(); c.stroke();
  c.strokeStyle = color; c.lineWidth = 13; path(); c.stroke();
  c.strokeStyle = '#ffffff80'; c.lineWidth = 3; path(); c.stroke();
  const head = game.trace[0]!;
  c.fillStyle = '#fff'; c.beginPath(); c.arc(mid(head.x), mid(head.y), 9, 0, 7); c.fill();
  c.strokeStyle = '#ffd875'; c.lineWidth = 5; c.beginPath(); c.arc(mid(game.node.x), mid(game.node.y), 11, 0, 7); c.stroke();
  c.fillStyle = '#ffd875'; c.beginPath(); c.arc(mid(game.node.x), mid(game.node.y), 4, 0, 7); c.fill();
}
