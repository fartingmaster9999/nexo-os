import { ArrowUpRight, Circle, Eraser, Highlighter, ImageOff, Menu, PenLine, Redo2, Save, Slash, Square, Undo2 } from 'lucide-react';
import { useEffect, useReducer, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { AppProps } from '@/apps/types';
import { errorText } from '@/fs/errors';
import { HOME, basename, dirname, join } from '@/fs/path';
import { downloadBytes } from '@/system/file-actions';
import { vfs } from '@/system/filesystem';
import { launch, openPath } from '@/system/launch';
import { flash, notify } from '@/system/notifications';
import { HeaderBar, useCloseGuard, useWindow } from '@/system/window-api';
import { Button, EmptyState, IconButton, Slider } from '@/ui/controls';
import { cx } from '@/ui/cx';
import { menuButton } from '@/ui/menu';
import { drawStroke, endPoint, type Stroke, type Tool } from './strokes';

const TOOLS: [Tool, string, typeof PenLine, string][] = [
  ['pen', 'Pen', PenLine, 'p'], ['marker', 'Highlighter', Highlighter, 'h'], ['eraser', 'Eraser', Eraser, 'e'], ['line', 'Line', Slash, 'l'], ['arrow', 'Arrow', ArrowUpRight, 'a'], ['box', 'Box', Square, 'b'], ['oval', 'Oval', Circle, 'o'],
];
const COLORS: [string, string][] = [['#10151d', 'Black'], ['#e9edf4', 'White'], ['#2589ff', 'Blue'], ['#3fcf8e', 'Green'], ['#ffb84d', 'Amber'], ['#ff5d5d', 'Red'], ['#9b7bff', 'Violet']];
const PAPERS: Record<string, string> = { White: '#ffffff', Slate: '#10141c', Cream: '#fbf3df' };
const [WIDTH, HEIGHT] = [1600, 1000];
/** Larger pictures are scaled down, which also keeps memory use reasonable. */
const MAX_SIDE = 4096;

export default function SketchApp({ args }: AppProps) {
  const win = useWindow();
  const path = typeof args.path === 'string' ? args.path : '';
  const [paper, setPaper] = useState('White');
  const [picture, setPicture] = useState<ImageBitmap | null>(null);
  const [failed, setFailed] = useState('');
  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState('#2589ff');
  const [width, setWidth] = useState(5);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const [, draw] = useReducer((n: number) => n + 1, 0);
  // Drawing never waits for React: strokes live here and go straight onto the canvases.
  const work = useRef({ done: [] as Stroke[], undone: [] as Stroke[], current: null as Stroke | null, saved: 0 });
  const sheet = useRef<HTMLCanvasElement>(null);
  const live = useRef<HTMLCanvasElement>(null);
  const size = picture ? { width: picture.width, height: picture.height } : { width: WIDTH, height: HEIGHT };
  const ground = path ? '' : PAPERS[paper]!;
  const { done, undone, saved } = work.current;
  const dirty = done.length !== saved;

  useEffect(() => {
    if (!path) return;
    let stale = false;
    let bitmap: ImageBitmap | undefined;
    const open = async () => {
      const [bytes, { mime }] = await Promise.all([vfs().readBytes(path), vfs().stat(path)]);
      bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }));
      const scale = MAX_SIDE / Math.max(bitmap.width, bitmap.height);
      if (scale < 1) {
        const full = bitmap;
        bitmap = await createImageBitmap(full, { resizeWidth: Math.round(full.width * scale), resizeHeight: Math.round(full.height * scale), resizeQuality: 'high' });
        full.close();
      }
      if (stale) bitmap.close();
      else setPicture(bitmap);
    };
    open().catch((error: unknown) => { if (!stale) setFailed(errorText(error)); });
    return () => { stale = true; bitmap?.close(); };
  }, [path]);
  useEffect(() => win.setTitle(`${dirty ? '• ' : ''}${path ? basename(path) : 'Sketch'}`), [dirty, path, win.setTitle]); // oxlint-disable-line react-hooks/exhaustive-deps

  const repaint = () => {
    const ctx = sheet.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, size.width, size.height);
    for (const stroke of work.current.done) drawStroke(ctx, stroke, ground);
  };
  useEffect(repaint, [ground, picture]); // oxlint-disable-line react-hooks/exhaustive-deps

  const step = (from: 'done' | 'undone') => {
    const stroke = work.current[from].pop();
    if (!stroke) return;
    work.current[from === 'done' ? 'undone' : 'done'].push(stroke);
    repaint();
    draw();
  };
  const clear = () => win.ask({ title: 'Start over?', body: 'This removes everything you drew here.', confirm: 'Clear', tone: 'danger', submit: () => { Object.assign(work.current, { done: [], undone: [], saved: 0 }); repaint(); draw(); } });

  const at = (e: { clientX: number; clientY: number }): [number, number] => {
    const box = sheet.current!.getBoundingClientRect();
    return [((e.clientX - box.x) / box.width) * size.width, ((e.clientY - box.y) / box.height) * size.height];
  };
  const preview = () => {
    const ctx = live.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, size.width, size.height);
    const { current } = work.current;
    // Erasing has to happen on the drawing itself to look like erasing.
    if (current && current.tool !== 'eraser') drawStroke(ctx, current, ground);
    else if (current) drawStroke(sheet.current!.getContext('2d')!, { ...current, points: current.points.slice(-3) }, ground);
  };
  const down = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || work.current.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    work.current.current = { tool, color, size: width, points: [at(e)] };
    preview();
  };
  const move = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (e.pointerType === 'mouse') setCursor({ x: e.clientX - box.x, y: e.clientY - box.y });
    const { current } = work.current;
    if (!current) return;
    if (current.tool === 'pen' || current.tool === 'marker' || current.tool === 'eraser') {
      const all = e.nativeEvent.getCoalescedEvents?.() ?? [];
      for (const point of all.length ? all : [e]) current.points.push(at(point));
    } else current.points = [current.points[0]!, endPoint(current.tool, current.points[0]!, at(e), e.shiftKey)];
    preview();
  };
  const up = () => {
    const { current } = work.current;
    if (!current) return;
    work.current.current = null;
    const shape = !['pen', 'marker', 'eraser'].includes(current.tool);
    // A click with a shape tool draws nothing, so it should not be something to undo either.
    if (!shape || current.points.length > 1) {
      // Undone work and then drawn something else: what was saved can no longer be reached.
      if (work.current.done.length < work.current.saved) work.current.saved = -1;
      work.current.done.push(current);
      work.current.undone = [];
    }
    repaint();
    preview();
    draw();
  };

  const flatten = async (): Promise<Uint8Array> => {
    const out = Object.assign(document.createElement('canvas'), size);
    const ctx = out.getContext('2d')!;
    if (picture) ctx.drawImage(picture, 0, 0);
    else { ctx.fillStyle = ground; ctx.fillRect(0, 0, size.width, size.height); }
    ctx.drawImage(sheet.current!, 0, 0);
    const blob = await new Promise<Blob | null>((made) => out.toBlob(made, 'image/png'));
    if (!blob) throw new Error('The picture could not be made.');
    return new Uint8Array(await blob.arrayBuffer());
  };
  const save = async (): Promise<boolean> => {
    try {
      const bytes = await flatten();
      const { length } = work.current.done;
      // Always a new file: the picture that was drawn on stays as it was.
      const dir = path ? dirname(path) : `${HOME}/Pictures`;
      if (!path) await vfs().mkdir(dir, { recursive: true });
      const name = await vfs().freeName(dir, path ? `${basename(path).replace(/\.[^.]+$/, '')} sketch.png` : `Sketch ${new Date().toLocaleDateString('en-CA')}.png`);
      const to = join(dir, name);
      await vfs().writeBytes(to, bytes, { exclusive: true });
      work.current.saved = length;
      draw();
      flash(`Saved “${name}” in ${basename(dir)}`, { label: 'Show', run: () => void openPath(to) });
      return true;
    } catch (error) {
      notify({ title: 'Could not save the drawing', body: errorText(error), tone: 'error', appId: 'sketch' });
      return false;
    }
  };
  useCloseGuard(dirty, async () => {
    const answer = await win.ask({ title: 'Save this drawing?', body: 'It will be lost if you don’t save it.', confirm: 'Save', alternative: 'Discard' });
    return answer === 'confirm' ? save() : answer === 'alternative';
  });

  const onKeyDown = (e: KeyboardEvent) => {
    const key = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (key === 'z') step(e.shiftKey ? 'undone' : 'done');
      else if (key === 'y') step('undone');
      else if (key === 's') void save();
      else return;
    } else {
      const found = TOOLS.find(([, , , k]) => k === key);
      if (found && !e.altKey) setTool(found[0]);
      else if (key === '[') setWidth((w) => Math.max(1, w - 1));
      else if (key === ']') setWidth((w) => Math.min(40, w + 1));
      else return;
    }
    e.preventDefault();
  };

  if (failed) return <EmptyState icon={ImageOff} title={`Could not open “${basename(path)}”`}><p>{failed}</p><Button onClick={() => win.setArgs({ path: undefined })}>Start a blank drawing</Button></EmptyState>;
  const scale = sheet.current ? sheet.current.getBoundingClientRect().width / size.width : 0.5;
  const dot = Math.max(3, width * scale * (tool === 'marker' || tool === 'eraser' ? 3 : 1));
  return (
    <div className="flex h-full flex-col" onKeyDown={onKeyDown}>
      <HeaderBar>
        <IconButton label="Undo" icon={Undo2} disabled={!done.length} onClick={() => step('done')} />
        <IconButton label="Redo" icon={Redo2} disabled={!undone.length} onClick={() => step('undone')} />
        <h1 className="min-w-0 flex-1 truncate text-center font-semibold">{path ? basename(path) : 'Sketch'}</h1>
        <Button icon={Save} tone={dirty ? 'accent' : 'default'} disabled={!dirty} onClick={() => void save()}>Save</Button>
        <IconButton label="Sketch menu" icon={Menu} {...menuButton(() => [
          { label: 'New drawing', run: () => void launch('sketch') },
          { label: 'Open Pictures', run: () => void openPath(`${HOME}/Pictures`) },
          { label: 'Download to computer', run: () => void flatten().then((bytes) => downloadBytes('Sketch.png', bytes, 'image/png'), () => undefined) },
          'separator',
          ...(path ? [] : Object.keys(PAPERS).map((name) => ({ label: `${name} paper`, checked: name === paper, run: () => setPaper(name) }))),
          ...(path ? [] : ['separator' as const]),
          { label: 'Clear…', danger: true, disabled: !done.length, run: () => void clear() },
        ], 'Sketch menu')} />
      </HeaderBar>
      <div className="relative grid min-h-0 flex-1 place-items-center overflow-hidden bg-black/30 p-3 [container-type:size]">
        <div tabIndex={0} role="application" aria-label={`Drawing area. ${done.length} strokes`} data-quiet-focus onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={() => setCursor(null)}
          className="relative cursor-none touch-none overflow-hidden rounded-md shadow-[0_0_0_1px_#ffffff22,0_14px_40px_-10px_#000]" style={{ aspectRatio: `${size.width} / ${size.height}`, width: `min(100cqw - 1.5rem, (100cqh - 1.5rem) * ${size.width / size.height})`, background: ground || '#fff' }}>
          {picture && <Picture bitmap={picture} />}
          <canvas ref={sheet} {...size} className="absolute inset-0 size-full" /><canvas ref={live} {...size} className="absolute inset-0 size-full" />
          {cursor && <span aria-hidden className="pointer-events-none absolute rounded-full border border-white mix-blend-difference" style={{ width: dot, height: dot, left: cursor.x - dot / 2, top: cursor.y - dot / 2 }} />}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-5 gap-y-2 border-t border-line bg-raised px-3 py-2">
        <div role="radiogroup" aria-label="Tool" className="flex gap-0.5">
          {TOOLS.map(([id, name, Icon, key]) => (
            <button key={id} type="button" role="radio" aria-checked={tool === id} aria-label={name} title={`${name} (${key.toUpperCase()})`} onClick={() => setTool(id)}
              className={cx('grid size-9 place-items-center rounded-control', tool === id ? 'bg-accent-fill text-accent-on' : 'text-dim hover:bg-white/8 hover:text-ink')}><Icon size={18} strokeWidth={1.9} /></button>
          ))}
        </div>
        <div role="radiogroup" aria-label="Color" className="flex gap-2">
          {COLORS.map(([value, name]) => <button key={value} type="button" role="radio" aria-checked={color === value} aria-label={name} title={name} onClick={() => setColor(value)} className={cx('size-6 rounded-full ring-1 ring-white/25', color === value && 'outline-2 outline-offset-2 outline-white/80')} style={{ background: value }} />)}
        </div>
        <Slider label="Thickness" min={1} max={40} step={1} value={width} onChange={setWidth} format={(n) => `${n} px`} />
      </div>
    </div>
  );
}

function Picture({ bitmap }: { bitmap: ImageBitmap }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => { canvas.current!.getContext('2d')!.drawImage(bitmap, 0, 0); }, [bitmap]);
  return <canvas ref={canvas} width={bitmap.width} height={bitmap.height} className="absolute inset-0 size-full" />;
}
