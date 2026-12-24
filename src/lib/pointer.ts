import type { MouseEvent } from 'react';

let last = 'mouse';
if (typeof window !== 'undefined') addEventListener('pointerdown', (e) => { last = e.pointerType; }, { capture: true, passive: true });

/** Whether a click came from a finger. The click itself cannot be trusted to say: Safari reports "mouse". */
export const isTap = (e: MouseEvent): boolean => e.detail > 0 && last === 'touch';
