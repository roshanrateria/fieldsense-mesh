#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(__dirname, '..', 'sites', 'hub', 'assets', 'samples');

fs.mkdirSync(dir, { recursive: true });

const samples = [
  ['tomato_healthy.jpg', 'Tomato___healthy'],
  ['tomato_early_blight.jpg', 'Tomato___Early_blight'],
  ['potato_late_blight.jpg', 'Potato___Late_blight'],
  ['apple_cedar_rust.jpg', 'Apple___Cedar_apple_rust'],
  ['tomato_mosaic_virus.jpg', 'Tomato___Tomato_mosaic_virus']
];

async function fetchSamples() {
  for (const [out, cls] of samples) {
    const res = await fetch(`https://api.github.com/repos/spMohanty/PlantVillage-Dataset/contents/raw/color/${cls}`, {
      headers: { 'User-Agent': 'fieldsense-mesh' }
    });
    const files = await res.json();
    const img = files.find(f => /\.jpe?g$/i.test(f.name));
    if (!img) {
      console.error('Missing:', cls);
      continue;
    }
    const buf = Buffer.from(await (await fetch(img.download_url)).arrayBuffer());
    fs.writeFileSync(path.join(dir, out), buf);
    console.log(`${out} <- ${img.download_url} (${buf.length} bytes)`);
  }
}

fetchSamples().catch(console.error);
