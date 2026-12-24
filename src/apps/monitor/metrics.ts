import { useEffect, useState } from 'react';

export const HISTORY = 60;
export interface Sample { fps: number; busy: number; heap: number | null; heapLimit: number | null }

type Memory = { usedJSHeapSize: number; jsHeapSizeLimit: number };

/**
 * Real measurements of this tab, once per second. Browsers do not reveal CPU or RAM for the
 * machine, so "busy" is the share of time the main thread was blocked, from how late frames were.
 */
export function useSamples(active: boolean): Sample[] {
  const [samples, setSamples] = useState<Sample[]>([]);
  useEffect(() => {
    if (!active) return;
    let frames = 0, late = 0, last = performance.now(), start = last, handle = 0;
    const loop = (now: number) => {
      frames++;
      late += Math.max(0, now - last - 1000 / 50); // anything past ~20 ms means the thread was held up
      last = now;
      if (now - start >= 1000) {
        const seconds = (now - start) / 1000;
        const memory = (performance as Performance & { memory?: Memory }).memory;
        const sample: Sample = { fps: Math.round(frames / seconds), busy: Math.min(100, (late / (now - start)) * 100), heap: memory?.usedJSHeapSize ?? null, heapLimit: memory?.jsHeapSizeLimit ?? null };
        // A hidden tab gets no frames; one giant gap on return is not a measurement.
        if (seconds < 3) setSamples((s) => [...s, sample].slice(-HISTORY));
        frames = 0; late = 0; start = now;
      }
      handle = requestAnimationFrame(loop);
    };
    handle = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(handle);
  }, [active]);
  return samples;
}
