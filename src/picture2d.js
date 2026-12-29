// Draws 2D games without a browser, so that tests and AI agents can see them. It has the same
// functions as the canvas surface. Words are collected instead of drawn.

const hex = (c) => {
  const m = /^#([0-9a-f]{6})$/i.exec(c) ?? /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(c);
  if (!m) return [128, 128, 128];
  const full = m[1].length === 6 ? m[1] : m.slice(1).map((v) => v + v).join('');
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
};

export function createPicture(width, height) {
  const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
  const labels = [];
  let [cx, cy, scale] = [0, 0, width / 20];
  const px = (x) => width / 2 + (x - cx) * scale;
  const py = (y) => height / 2 - (y - cy) * scale;
  /** Fills every pixel whose distance to the edge is negative, with soft edges. */
  const fill = (x0, y0, x1, y1, color, away) => {
    const c = hex(color);
    for (let y = Math.max(0, Math.floor(y0 - 1)); y < Math.min(height, y1 + 1); y++) {
      for (let x = Math.max(0, Math.floor(x0 - 1)); x < Math.min(width, x1 + 1); x++) {
        const a = Math.min(1, Math.max(0, 0.5 - away(x + 0.5, y + 0.5)));
        if (a <= 0) continue;
        const i = (y * width + x) * 4;
        for (let k = 0; k < 3; k++) rgba[i + k] += (c[k] - rgba[i + k]) * a;
      }
    }
  };
  return {
    width,
    height,
    rgba,
    labels,
    background: (color) => fill(0, 0, width, height, color, () => -1),
    camera(x, y, across) {
      [cx, cy] = [x, y];
      if (across > 0) scale = width / across;
    },
    circle(x, y, r, color) {
      const [a, b, q] = [px(x), py(y), Math.max(0, r * scale)];
      fill(a - q, b - q, a + q, b + q, color, (u, v) => Math.hypot(u - a, v - b) - q);
    },
    box(x, y, w, h, color) {
      const [a, b, p, q] = [px(x), py(y), (w * scale) / 2, (h * scale) / 2];
      fill(a - p, b - q, a + p, b + q, color, (u, v) => Math.max(Math.abs(u - a) - p, Math.abs(v - b) - q));
    },
    line(x1, y1, x2, y2, thick, color) {
      const [a, b, c, d, r] = [px(x1), py(y1), px(x2), py(y2), (thick * scale) / 2];
      const l = (c - a) ** 2 + (d - b) ** 2;
      fill(Math.min(a, c) - r, Math.min(b, d) - r, Math.max(a, c) + r, Math.max(b, d) + r, color, (u, v) => {
        const t = l ? Math.min(1, Math.max(0, ((u - a) * (c - a) + (v - b) * (d - b)) / l)) : 0;
        return Math.hypot(u - a - t * (c - a), v - b - t * (d - b)) - r;
      });
    },
    label: (x, y, ...parts) => labels.push(parts.map((p) => (typeof p === 'number' ? Number(p.toFixed(2)) : p)).join(' ')),
  };
}
