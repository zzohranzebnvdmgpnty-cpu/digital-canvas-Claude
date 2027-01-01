// Tracks the pen off the main thread. One frame in flight; nothing is stored.
import { Frame } from '../core/eraser-end.js';
import { LivePen } from '../core/live-pen.js';
import { drawOriented } from './orient.js';

const canvas = new OffscreenCanvas(1, 1), ctx = canvas.getContext('2d', { willReadFrequently: true });
const small = new OffscreenCanvas(1, 1), smallCtx = small.getContext('2d');
const pen = new LivePen();
let view = {};

onmessage = ({ data }) => {
  if (data.type === 'config') {
    view = data.view;
    pen.sensitivity = data.sensitivity;
    return;
  }
  const { bitmap, time, preview } = data, start = performance.now();
  drawOriented(canvas, ctx, bitmap, view);
  bitmap.close();
  const { width, height } = canvas;
  const reading = pen.track(new Frame(width, height, ctx.getImageData(0, 0, width, height).data), time);
  const elapsed = performance.now() - start;
  let image = null;
  if (preview) {
    small.width = 640;
    small.height = Math.round(640 * height / width);
    smallCtx.drawImage(canvas, 0, 0, small.width, small.height);
    image = small.transferToImageBitmap();
  }
  postMessage({ reading, time, elapsed, image, width, height }, image ? [image] : []);
};
