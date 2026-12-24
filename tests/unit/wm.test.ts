import { describe, expect, it } from 'vitest';
import * as wm from '@/wm/core';
import { keepReachable, overviewLayout, placeWindow, resizeRect, snapRect, snapZoneAt } from '@/wm/geometry';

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
