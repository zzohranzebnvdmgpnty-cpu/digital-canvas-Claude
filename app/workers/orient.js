/** Draws a camera bitmap into `canvas`, rotated in 90° steps and optionally mirrored, `width` pixels wide at most. */
export function drawOriented(canvas, ctx, bitmap, { rotation = 0, mirror = false }, width = Infinity) {
  const turned = rotation % 180 !== 0;
  const w = turned ? bitmap.height : bitmap.width, h = turned ? bitmap.width : bitmap.height;
  const k = Math.min(1, width / w), cw = Math.round(w * k), ch = Math.round(h * k);
  if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  ctx.setTransform(1, 0, 0, 1, cw / 2, ch / 2);
  if (mirror) ctx.scale(-1, 1);
  ctx.rotate(rotation * Math.PI / 180);
  ctx.scale(k, k);
  ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}
