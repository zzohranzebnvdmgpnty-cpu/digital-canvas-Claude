// Copy the hand-tracking runtime out of node_modules so the app works offline.
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'node_modules/@mediapipe/tasks-vision');
const target = path.join(root, 'app/vendor/mediapipe');
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
cpSync(path.join(source, 'vision_bundle.mjs'), path.join(target, 'vision_bundle.mjs'));
for (const file of ['vision_wasm_module_internal.js', 'vision_wasm_module_internal.wasm'])
  cpSync(path.join(source, 'wasm', file), path.join(target, 'wasm', file));
