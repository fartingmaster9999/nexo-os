export type Tool = 'pen' | 'marker' | 'eraser' | 'line' | 'arrow' | 'box' | 'oval';
export interface Stroke { tool: Tool; color: string; size: number; points: [x: number, y: number][] }

/** Shapes only have a start and an end. Shift keeps lines at 45° steps, and boxes and ovals even. */
export function endPoint(tool: Tool, [x0, y0]: [number, number], [x, y]: [number, number], even: boolean): [number, number] {
  if (!even) return [x, y];
  const [dx, dy] = [x - x0, y - y0];
  if (tool === 'box' || tool === 'oval') {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    return [x0 + side * (Math.sign(dx) || 1), y0 + side * (Math.sign(dy) || 1)];
  }
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  const length = Math.hypot(dx, dy);
  return [x0 + Math.cos(angle) * length, y0 + Math.sin(angle) * length];
}

export function drawStroke(ctx: CanvasRenderingContext2D, { tool, color, size, points }: Stroke, paper: string): void {
  const [first] = points;
  const last = points.at(-1);
  if (!first || !last) return;
  ctx.save();
  ctx.lineCap = ctx.lineJoin = 'round';
  // The eraser paints with the paper, or cuts through to the picture underneath.
  if (tool === 'eraser' && paper === '') ctx.globalCompositeOperation = 'destination-out';
  ctx.strokeStyle = ctx.fillStyle = tool === 'eraser' ? paper || '#000' : color;
  ctx.lineWidth = tool === 'marker' || tool === 'eraser' ? size * 3 : size;
  // One path, so that a marker does not darken where it crosses itself.
  if (tool === 'marker') ctx.globalAlpha = 0.4;
  ctx.beginPath();
  if (tool === 'box') ctx.rect(first[0], first[1], last[0] - first[0], last[1] - first[1]);
  else if (tool === 'oval') ctx.ellipse((first[0] + last[0]) / 2, (first[1] + last[1]) / 2, Math.abs(last[0] - first[0]) / 2, Math.abs(last[1] - first[1]) / 2, 0, 0, 7);
  else if (tool === 'line' || tool === 'arrow') {
    ctx.moveTo(...first);
    ctx.lineTo(...last);
    const length = Math.hypot(last[0] - first[0], last[1] - first[1]);
    if (tool === 'arrow' && length) {
      const angle = Math.atan2(last[1] - first[1], last[0] - first[0]);
      const head = Math.min(length, 10 + size * 3);
      for (const side of [-0.5, 0.5]) {
        ctx.moveTo(...last);
        ctx.lineTo(last[0] - head * Math.cos(angle + side), last[1] - head * Math.sin(angle + side));
      }
    }
  } else {
    ctx.moveTo(...first);
    // Curves through the midpoints turn a handful of samples into a smooth line.
    for (let i = 1; i < points.length - 1; i++) {
      const [a, b] = [points[i]!, points[i + 1]!];
      ctx.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    }
    ctx.lineTo(...last);
  }
  ctx.stroke();
  ctx.restore();
}
