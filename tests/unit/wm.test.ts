import { describe, expect, it } from 'vitest';
import * as wm from '@/wm/core';
import { keepReachable, overviewLayout, placeWindow, resizeRect, sharedEdges, snapRect, snapZoneAt } from '@/wm/geometry';

const area = { x: 64, y: 32, width: 1200, height: 700 };
const base = { ...wm.initialWm, area };
const open = (s: wm.WmState, id: string, extra: Partial<wm.OpenSpec> = {}) =>
  wm.openWindow(s, { id, appId: 'test', title: id, size: { width: 600, height: 400 }, minSize: { width: 300, height: 200 }, now: 0, ...extra });

describe('geometry', () => {
  it('halves tile the work area exactly, even at odd widths', () => {
    const odd = { x: 5, y: 7, width: 1001, height: 701 };
    const l = snapRect('left', odd), r = snapRect('right', odd);
    expect(l.x + l.width).toBe(r.x);
    expect(r.x + r.width).toBe(odd.x + odd.width);
    const tl = snapRect('top-left', odd), bl = snapRect('bottom-left', odd);
    expect(tl.y + tl.height).toBe(bl.y);
    expect(bl.y + bl.height).toBe(odd.y + odd.height);
    expect(snapRect('maximized', odd)).toEqual(odd);
  });
  it('detects edges, corners and the open middle', () => {
    expect(snapZoneAt({ x: 64, y: 400 }, area)).toBe('left');
    expect(snapZoneAt({ x: 1264, y: 400 }, area)).toBe('right');
    expect(snapZoneAt({ x: 600, y: 32 }, area)).toBe('maximized');
    expect(snapZoneAt({ x: 64, y: 40 }, area)).toBe('top-left');
    expect(snapZoneAt({ x: 1264, y: 730 }, area)).toBe('bottom-right');
    expect(snapZoneAt({ x: 600, y: 400 }, area)).toBeNull();
  });
  it('keeps the opposite edge fixed when resizing past the minimum', () => {
    const start = { x: 200, y: 200, width: 500, height: 400 };
    const min = { width: 300, height: 200 };
    const r = resizeRect(start, 'nw', { x: 900, y: 900 }, min, area);
    expect(r).toEqual({ x: 400, y: 400, width: 300, height: 200 });
    expect(resizeRect(start, 'n', { x: 0, y: -999 }, min, area).y).toBe(area.y);
  });
  it('never lets the title bar leave the work area', () => {
    const r = keepReachable({ x: -5000, y: -5000, width: 600, height: 400 }, area);
    expect(r.y).toBe(area.y);
    expect(r.x + r.width).toBeGreaterThan(area.x);
  });
  it('cascades new windows', () => {
    const a = placeWindow({ width: 600, height: 400 }, area, []);
    const b = placeWindow({ width: 600, height: 400 }, area, [a]);
    expect(b.x).toBeGreaterThan(a.x);
  });
  it('lays out the overview without overlap and inside the area', () => {
    const rects = [600, 800, 500, 900, 640].map((width) => ({ x: 0, y: 0, width, height: 480 }));
    const out = overviewLayout(rects, area);
    out.forEach((r, i) => {
      expect(r.x).toBeGreaterThanOrEqual(area.x - 0.01);
      expect(r.x + r.width).toBeLessThanOrEqual(area.x + area.width + 0.01);
      expect(r.y + r.height).toBeLessThanOrEqual(area.y + area.height + 0.01);
      expect(r.width / r.height).toBeCloseTo(rects[i]!.width / 480);
      out.slice(i + 1).forEach((o) => {
        const apart = r.x + r.width <= o.x || o.x + o.width <= r.x || r.y + r.height <= o.y || o.y + o.height <= r.y;
        expect(apart).toBe(true);
      });
    });
  });
});

describe('window manager', () => {
  it('focuses new windows and falls back to the previous one on close', () => {
    let s = open(open(base, 'a'), 'b');
    expect(s.focusedId).toBe('b');
    s = wm.beginClose(s, 'b');
    expect(s.focusedId).toBe('a');
    s = wm.removeWindow(s, 'b');
    expect(s.order).toEqual(['a']);
  });
  it('restores exact geometry after maximize', () => {
    let s = open(base, 'a');
    const before = s.windows.a!.rect;
    s = wm.toggleMaximize(s, 'a');
    expect(wm.effectiveRect(s, s.windows.a!)).toEqual(area);
    s = wm.toggleMaximize(s, 'a');
    expect(wm.effectiveRect(s, s.windows.a!)).toEqual(before);
  });
  it('minimize hands focus on; focusing brings the window back', () => {
    let s = wm.minimizeWindow(open(open(base, 'a'), 'b'), 'b');
    expect(s.focusedId).toBe('a');
    s = wm.focusWindow(s, 'b');
    expect(s.windows.b!.minimized).toBe(false);
    expect(s.focusedId).toBe('b');
  });
  it('grows and shrinks workspaces around their contents', () => {
    let s = open(open(base, 'a'), 'b');
    expect(s.workspaceCount).toBe(2);
    s = wm.sendToWorkspace(s, 'b', 1);
    expect(s.workspaceCount).toBe(3);
    expect(s.workspace).toBe(0);
    expect(s.focusedId).toBe('a');
    s = wm.focusWindow(s, 'b');
    expect(s.workspace).toBe(1);
    s = wm.switchWorkspace(wm.removeWindow(s, 'b'), 0);
    expect(s.workspaceCount).toBe(2);
  });
  it('sending without following never leaves focus on a hidden window', () => {
    const s = wm.sendToWorkspace(open(base, 'a'), 'a', 1);
    expect(s.focusedId).toBeNull();
  });
  it('stacks on-top windows above focused ones', () => {
    let s = wm.toggleOnTop(open(open(base, 'a'), 'b'), 'a');
    s = wm.focusWindow(s, 'b');
    expect(wm.windowsOn(s, 0).map((w) => w.id)).toEqual(['b', 'a']);
  });
  it('pulls windows back when the viewport shrinks, and preserves them through compact mode', () => {
    let s = wm.moveWindow(open(base, 'a'), 'a', { x: 1100, y: 600, width: 600, height: 400 });
    const floating = s.windows.a!.rect;
    s = wm.setArea(s, { x: 0, y: 32, width: 390, height: 700 }, true);
    expect(wm.effectiveRect(s, s.windows.a!).width).toBe(390);
    s = wm.setArea(s, area, false);
    expect(s.windows.a!.rect).toEqual(floating);
    s = wm.setArea(s, { x: 64, y: 32, width: 700, height: 500 }, false);
    expect(s.windows.a!.rect.x).toBeLessThan(764);
  });
});

describe('tiling together', () => {
  const pair = () => wm.setSnap(wm.setSnap(open(open(base, 'a'), 'b'), 'a', 'left'), 'b', 'right');
  const rect = (s: wm.WmState, id: string) => wm.effectiveRect(s, s.windows[id]!);

  it('moves the line between two windows without a gap or an overlap', () => {
    const s = wm.setSplit(pair(), 0, { x: 0.7 });
    expect(rect(s, 'a').width).toBe(840);
    expect(rect(s, 'a').x + rect(s, 'a').width).toBe(rect(s, 'b').x);
    expect(rect(s, 'b').x + rect(s, 'b').width).toBe(area.x + area.width);
  });
  it('stops where a window would become too small', () => {
    expect(rect(wm.setSplit(pair(), 0, { x: 0.01 }), 'a').width).toBe(300);
    expect(rect(wm.setSplit(pair(), 0, { x: 0.99 }), 'b').width).toBe(300);
    const wide = { minSize: { width: 900, height: 200 } };
    const tight = wm.setSnap(wm.setSnap(open(open(base, 'a', wide), 'b', wide), 'a', 'left'), 'b', 'right');
    expect(wm.setSplit(tight, 0, { x: 0.8 }).splits).toEqual({}); // neither fits, so they stay even
  });
  it('keeps each workspace apart, and starts even again once nothing is tiled', () => {
    const s = wm.setSplit(pair(), 0, { x: 0.7 });
    expect(s.splits[1]).toBeUndefined();
    const one = wm.removeWindow(s, 'a');
    expect(one.splits[0]).toMatchObject({ x: 0.7 });
    expect(wm.moveWindow(one, 'b', { x: 100, y: 100, width: 400, height: 300 }).splits).toEqual({});
  });
  it('knows which edges lie on the line', () => {
    expect(sharedEdges('left', 'e')).toEqual({ x: true, y: false });
    expect(sharedEdges('left', 'w')).toEqual({ x: false, y: false });
    expect(sharedEdges('top-right', 'sw')).toEqual({ x: true, y: true });
    expect(sharedEdges('maximized', 'e')).toEqual({ x: false, y: false });
  });
  it('tiles one to four windows over the whole area, the front one first', () => {
    let s = base as wm.WmState;
    for (const [n, front] of [[1, 'maximized'], [2, 'left'], [3, 'left'], [4, 'top-left'], [5, 'top-left']] as const) {
      s = wm.tileAll(open(s, `w${n}`));
      expect(s.windows[`w${n}`]!.snap, String(n)).toBe(front);
      const covered = wm.windowsOn(s, 0).slice(-4).map((w) => rect(s, w.id)).reduce((sum, r) => sum + r.width * r.height, 0);
      expect(covered, String(n)).toBe(area.width * area.height);
    }
  });
  it('shows the desktop and brings the same windows back', () => {
    const s = wm.minimizeWindow(open(open(open(base, 'a'), 'b'), 'c'), 'b');
    const bare = wm.toggleDesktop(s, []);
    expect(Object.values(bare.windows).every((w) => w.minimized)).toBe(true);
    expect(bare.focusedId).toBeNull();
    const back = wm.toggleDesktop(bare, ['a', 'c', 'gone']);
    expect(Object.values(back.windows).map((w) => w.minimized)).toEqual([false, true, false]);
    expect(back.focusedId).toBe('c');
  });
});
