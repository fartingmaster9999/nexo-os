export interface Point { x: number; y: number }
export interface Size { width: number; height: number }
export interface Rect extends Point, Size {}

const SNAP_ZONES = ['maximized', 'left', 'right', 'top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;
export type SnapZone = (typeof SNAP_ZONES)[number];
export const isSnapZone = (value: unknown): value is SnapZone => SNAP_ZONES.includes(value as SnapZone);
export type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export const TITLEBAR = 42;
const SNAP_EDGE = 10;
const SNAP_CORNER = 110;
/** How much of a window must stay reachable when it is pushed off-screen. */
const KEEP_VISIBLE = 96;

export const clamp = (n: number, min: number, max: number): number => Math.min(Math.max(n, min), Math.max(min, max));

/** Where the lines between tiled windows run, as fractions of the work area. */
export interface Split { x: number; y: number }
export const EVEN: Split = { x: 0.5, y: 0.5 };

/** Pixel rect for a snap zone. Derived on demand, so snapped windows follow viewport resizes. */
export function snapRect(zone: SnapZone, area: Rect, split: Split = EVEN): Rect {
  const halfW = Math.round(area.width * split.x);
  const halfH = Math.round(area.height * split.y);
  const right = zone.endsWith('right');
  const left = zone.endsWith('left');
  const bottom = zone.startsWith('bottom');
  const quarter = zone.includes('-');
  return {
    x: area.x + (right ? halfW : 0),
    y: area.y + (bottom ? halfH : 0),
    width: right ? area.width - halfW : left ? halfW : area.width,
    height: !quarter ? area.height : bottom ? area.height - halfH : halfH,
  };
}

/** The dividing lines an edge of a tiled window lies on. Dragging it moves those instead of the window. */
export function sharedEdges(zone: SnapZone, edge: ResizeEdge): { x: boolean; y: boolean } {
  return {
    x: (zone.endsWith('left') && edge.includes('e')) || (zone.endsWith('right') && edge.includes('w')),
    y: (zone.startsWith('top') && edge.includes('s')) || (zone.startsWith('bottom') && edge.includes('n')),
  };
}

/** The free half beside a window that fills the other one. */
export const oppositeHalf = (zone: SnapZone | null): 'left' | 'right' | null =>
  zone === 'left' ? 'right' : zone === 'right' ? 'left' : null;

/** Zones for tiling this many windows at once: whole, halves, one half and two quarters, or quarters. */
export const tileZones = (count: number): SnapZone[] =>
  count <= 1 ? ['maximized'] : count === 2 ? ['left', 'right'] : count === 3 ? ['left', 'top-right', 'bottom-right'] : ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

/** Which zone, if any, a title-bar drag at `point` should offer. */
export function snapZoneAt(point: Point, area: Rect): SnapZone | null {
  const nearLeft = point.x <= area.x + SNAP_EDGE;
  const nearRight = point.x >= area.x + area.width - SNAP_EDGE;
  const nearTop = point.y <= area.y + SNAP_EDGE;
  if (nearLeft || nearRight) {
    const side = nearLeft ? 'left' : 'right';
    if (point.y <= area.y + SNAP_CORNER) return `top-${side}`;
    if (point.y >= area.y + area.height - SNAP_CORNER) return `bottom-${side}`;
    return side;
  }
  return nearTop ? 'maximized' : null;
}

/** Keep the title bar grabbable: never above the work area, never fully off any side. */
export function keepReachable(rect: Rect, area: Rect): Rect {
  return {
    ...rect,
    x: clamp(rect.x, area.x + KEEP_VISIBLE - rect.width, area.x + area.width - KEEP_VISIBLE),
    y: clamp(rect.y, area.y, area.y + area.height - TITLEBAR),
  };
}

/** Shrink and shift so the whole window fits the work area. */
export function fitInside(rect: Rect, area: Rect): Rect {
  const width = Math.min(rect.width, area.width);
  const height = Math.min(rect.height, area.height);
  return {
    width,
    height,
    x: clamp(rect.x, area.x, area.x + area.width - width),
    y: clamp(rect.y, area.y, area.y + area.height - height),
  };
}

export function resizeRect(start: Rect, edge: ResizeEdge, delta: Point, min: Size, area: Rect): Rect {
  let { x, y, width, height } = start;
  if (edge.includes('e')) width = Math.max(min.width, start.width + delta.x);
  if (edge.includes('s')) height = Math.max(min.height, start.height + delta.y);
  if (edge.includes('w')) {
    width = Math.max(min.width, start.width - delta.x);
    x = start.x + start.width - width;
  }
  if (edge.includes('n')) {
    const bottom = start.y + start.height;
    height = clamp(start.height - delta.y, min.height, bottom - area.y);
    y = bottom - height;
  }
  return { x, y, width, height };
}

/** Center a new window, stepping diagonally so it never exactly covers its siblings. */
export function placeWindow(size: Size, area: Rect, existing: readonly Rect[]): Rect {
  const width = Math.min(size.width, area.width - 24);
  const height = Math.min(size.height, area.height - 24);
  const base = { x: area.x + Math.round((area.width - width) / 2), y: area.y + Math.round((area.height - height) / 2.4) };
  for (let step = 0; step < 12; step++) {
    const candidate = fitInside({ x: base.x + step * 28, y: base.y + step * 28, width, height }, area);
    if (!existing.some((r) => Math.abs(r.x - candidate.x) < 14 && Math.abs(r.y - candidate.y) < 14)) return candidate;
  }
  return { ...base, width, height };
}

/**
 * Overview layout: pack windows into rows, keeping aspect ratios and one shared scale.
 * Tries each row count and keeps whichever shows windows largest.
 */
export function overviewLayout(rects: readonly Rect[], area: Rect, gap = 32): Rect[] {
  if (!rects.length) return [];
  let best: { scale: number; rows: number[][] } = { scale: 0, rows: [] };
  for (let count = 1; count <= rects.length; count++) {
    const perRow = Math.ceil(rects.length / count);
    const rows: number[][] = [];
    for (let i = 0; i < rects.length; i += perRow) {
      rows.push(rects.slice(i, i + perRow).map((_, j) => i + j));
    }
    const widest = Math.max(...rows.map((row) => row.reduce((sum, i) => sum + rects[i]!.width, 0)));
    const total = rows.reduce((sum, row) => sum + Math.max(...row.map((i) => rects[i]!.height)), 0);
    const scale = Math.min(
      (area.width - gap * (perRow - 1)) / widest,
      (area.height - gap * (rows.length - 1)) / total,
      0.86,
    );
    if (scale > best.scale) best = { scale, rows };
  }
  const out: Rect[] = [];
  const heights = best.rows.map((row) => Math.max(...row.map((i) => rects[i]!.height)) * best.scale);
  let y = area.y + (area.height - heights.reduce((a, b) => a + b, 0) - gap * (best.rows.length - 1)) / 2;
  best.rows.forEach((row, r) => {
    const rowWidth = row.reduce((sum, i) => sum + rects[i]!.width * best.scale, 0) + gap * (row.length - 1);
    let x = area.x + (area.width - rowWidth) / 2;
    for (const i of row) {
      const width = rects[i]!.width * best.scale;
      const height = rects[i]!.height * best.scale;
      out[i] = { x, y: y + (heights[r]! - height) / 2, width, height };
      x += width + gap;
    }
    y += heights[r]! + gap;
  });
  return out;
}
