// Finds hands with MediaPipe, entirely on this computer.
import { FilesetResolver, HandLandmarker } from '../vendor/mediapipe/vision_bundle.mjs';
import { recognizePose, touchesDesk } from '../core/hands.js';
import { drawOriented } from './orient.js';

const canvas = new OffscreenCanvas(1, 1), ctx = canvas.getContext('2d', { willReadFrequently: true });
const small = new OffscreenCanvas(1, 1), smallCtx = small.getContext('2d', { willReadFrequently: true });
let landmarker = null;

async function load() {
  const base = new URL('..', import.meta.url).href;
  const files = await FilesetResolver.forVisionTasks(base + 'vendor/mediapipe/wasm', true);
  landmarker = await HandLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: base + 'models/hand_landmarker.task', delegate: 'CPU' },
    runningMode: 'VIDEO', numHands: 2,
  });
  postMessage({ type: 'ready' });
}
load().catch(error => postMessage({ type: 'failed', message: String(error?.message ?? error) }));

onmessage = ({ data: { bitmap, view, time } }) => {
  let poses = [], hands = 0;
  try {
    drawOriented(canvas, ctx, bitmap, view, 640);
    bitmap.close();
    const size = { x: canvas.width, y: canvas.height };
    const { landmarks } = landmarker.detectForVideo(canvas, time * 1000);
    hands = landmarks.length;
    poses = landmarks.map(l => recognizePose(l.map(p => ({ x: p.x * size.x, y: p.y * size.y })), size)).filter(Boolean);
    if (poses.length) {
      small.width = 320;
      small.height = Math.round(320 * size.y / size.x);
      smallCtx.drawImage(canvas, 0, 0, small.width, small.height);
      const { data } = smallCtx.getImageData(0, 0, small.width, small.height);
      for (const pose of poses) pose.touching = touchesDesk(data, small.width, small.height, pose.index);
    }
  } catch (error) { console.error(error); }
  postMessage({ type: 'hands', poses, hands, time });
};
