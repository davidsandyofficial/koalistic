// Draws a game on a canvas. Distances are in metres, and y points up.

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} width in canvas pixels
 * @param {number} height in canvas pixels
 */
export function createSurface(ctx, width, height) {
  let cx = 0;
  let cy = 0;
  let scale = width / 20;
  const px = (x) => width / 2 + (x - cx) * scale;
  const py = (y) => height / 2 - (y - cy) * scale;

  return {
    background(color) {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, width, height);
    },
    /** Looks at (x, y) with `across` metres visible from left to right. */
    camera(x, y, across) {
      cx = x;
      cy = y;
      if (across > 0) scale = width / across;
    },
    circle(x, y, radius, color) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(px(x), py(y), Math.max(0, radius * scale), 0, Math.PI * 2);
      ctx.fill();
    },
    box(x, y, w, h, color) {
      ctx.fillStyle = color;
      ctx.fillRect(px(x - w / 2), py(y + h / 2), w * scale, h * scale);
    },
    line(x1, y1, x2, y2, thickness, color) {
      ctx.strokeStyle = color;
      ctx.lineWidth = thickness * scale;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(px(x1), py(y1));
      ctx.lineTo(px(x2), py(y2));
      ctx.stroke();
    },
    label(x, y, ...parts) {
      const text = parts.map((p) => (typeof p === 'number' ? Number(p.toFixed(2)) : Array.isArray(p) ? p.map((v) => v.toFixed(2)).join(', ') : p)).join(' ');
      ctx.font = `600 ${Math.max(12, width / 28)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(3, width / 160);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.strokeText(text, px(x), py(y));
      ctx.fillStyle = '#14241d';
      ctx.fillText(text, px(x), py(y));
    },
  };
}
