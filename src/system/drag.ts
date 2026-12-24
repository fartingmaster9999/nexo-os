import type { DragEvent } from 'react';
import { normalize } from '@/fs/path';

/** Dragging files between Files windows, the desktop, the dock and the terminal. */
const TYPE = 'application/x-nexo-paths';

/**
 * What is being dragged stays in this page. The browser's drag data carries only a random ticket,
 * so another page can neither read the paths nor make some up: a drop counts only when it returns
 * the ticket of the drag in progress, once.
 */
let current: { ticket: string; paths: string[] } | null = null;

export function startPathDrag(e: DragEvent, paths: string[]): void {
  const drag = { ticket: crypto.randomUUID(), paths: paths.filter((path) => path !== '/' && normalize(path) === path) };
  current = drag;
  e.dataTransfer.setData(TYPE, drag.ticket);
  e.dataTransfer.effectAllowed = 'copyMove';
  // Fires after any drop, and when a drag is abandoned or ends outside this page.
  addEventListener('dragend', () => { if (current === drag) current = null; }, { once: true, capture: true });
}
/** Drag data cannot be read until the drop, so this only decides whether to offer a drop target. */
export const hasDraggedPaths = (e: DragEvent): boolean => current !== null && e.dataTransfer.types.includes(TYPE);
export const hasHostFiles = (e: DragEvent): boolean => e.dataTransfer.types.includes('Files');

/** The dropped paths, or none if this is not the drag that began here. Ends the drag. */
export function readDraggedPaths(e: DragEvent): string[] {
  const drag = current;
  if (!drag || e.dataTransfer.getData(TYPE) !== drag.ticket) return [];
  current = null;
  return drag.paths;
}
