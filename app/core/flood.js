// Pixel flood fill used by the Fill tool.
const TOLERANCE = 40;

/**
 * Finds the area of similar colour connected to (x, y). Returns null or
 * { mask, x0, y0, x1, y1, touchesEdge }. The mask grows by one pixel so that no
 * pale fringe is left next to antialiased outlines.
 */
export function floodFill(data, width, height, x, y) {
  if (x < 0 || y < 0 || x >= width || y >= height) return null;
  const pixels = new Uint32Array(data.buffer, data.byteOffset, width * height);
  const seed = y * width + x, exact = pixels[seed];
  const r = data[seed * 4], g = data[seed * 4 + 1], b = data[seed * 4 + 2];
  const same = i => pixels[i] === exact ||
    Math.abs(data[i * 4] - r) + Math.abs(data[i * 4 + 1] - g) + Math.abs(data[i * 4 + 2] - b) <= TOLERANCE;
  const core = new Uint8Array(width * height), stack = [seed];
  let x0 = x, x1 = x, y0 = y, y1 = y;
  while (stack.length) {
    const start = stack.pop();
    if (core[start]) continue;
    const row = Math.floor(start / width), rowStart = row * width;
    let left = start, right = start;
    while (left > rowStart && !core[left - 1] && same(left - 1)) left--;
    while (right < rowStart + width - 1 && !core[right + 1] && same(right + 1)) right++;
    core.fill(1, left, right + 1);
    x0 = Math.min(x0, left - rowStart); x1 = Math.max(x1, right - rowStart);
    y0 = Math.min(y0, row); y1 = Math.max(y1, row);
    for (const next of [row > 0 ? -width : 0, row < height - 1 ? width : 0]) {
      if (!next) continue;
      let open = false;
      for (let i = left + next; i <= right + next; i++) {
        const ok = !core[i] && same(i);
        if (ok && !open) stack.push(i);
        open = ok;
      }
    }
  }
  const touchesEdge = x0 === 0 || y0 === 0 || x1 === width - 1 || y1 === height - 1;
  const mask = core.slice();
  for (let row = y0; row <= y1; row++) for (let col = x0; col <= x1; col++) {
    const i = row * width + col;
    if (!core[i]) continue;
    if (col > 0) mask[i - 1] = 1;
    if (col < width - 1) mask[i + 1] = 1;
    if (row > 0) mask[i - width] = 1;
    if (row < height - 1) mask[i + width] = 1;
  }
  return {
    mask, touchesEdge,
    x0: Math.max(0, x0 - 1), y0: Math.max(0, y0 - 1), x1: Math.min(width - 1, x1 + 1), y1: Math.min(height - 1, y1 + 1),
  };
}
