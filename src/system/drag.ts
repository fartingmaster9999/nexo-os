import type { DragEvent } from 'react';
import { HOME, normalize } from '@/fs/path';

/** Dragging files between Files windows, the desktop, the dock and the terminal. */
const TYPE = 'application/x-nexo-paths';

export function startPathDrag(e: DragEvent, paths: string[]): void {
  e.dataTransfer.setData(TYPE, JSON.stringify(paths));
  e.dataTransfer.effectAllowed = 'copyMove';
}
export const hasDraggedPaths = (e: DragEvent): boolean => e.dataTransfer.types.includes(TYPE);
export const hasHostFiles = (e: DragEvent): boolean => e.dataTransfer.types.includes('Files');

export function readDraggedPaths(e: DragEvent): string[] {
  try {
    const value: unknown = JSON.parse(e.dataTransfer.getData(TYPE) || '[]');
    // Drag data can come from another page, so treat it as input: only well-formed home paths pass.
    return Array.isArray(value) ? value.filter((p): p is string => typeof p === 'string' && normalize(p) === p && p.startsWith(`${HOME}/`)) : [];
  } catch {
    return [];
  }
}
