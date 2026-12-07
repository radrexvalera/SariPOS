// Copies the face-api neural network models into public/models so the browser can load them.
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', '@vladmandic', 'face-api', 'model');
const dest = join(root, 'public', 'models');
const wanted = ['tiny_face_detector_model', 'face_landmark_68_model', 'face_recognition_model'];

if (!existsSync(src)) {
  console.warn('[copy-models] face-api models not found, skipping');
  process.exit(0);
}
mkdirSync(dest, { recursive: true });
for (const name of wanted) {
  for (const ext of ['-weights_manifest.json', '.bin']) {
    cpSync(join(src, name + ext), join(dest, name + ext));
  }
}
console.log('[copy-models] face recognition models copied to public/models');
