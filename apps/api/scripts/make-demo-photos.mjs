// Draws the demo's four site pictures (our own drawings, so no licence question) and writes each
// as original.jpg, view.webp and thumb.webp. Run from apps/api: node scripts/make-demo-photos.mjs
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const W = 1600;
const H = 1200;
const FLOOR = 820;

const svg = (body) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${body}</svg>`,
  );
const rect = (x, y, w, h, fill, extra = '') =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" ${extra}/>`;

/** A repeatable "random" number in 0..1, so every run draws the same picture. */
const noise = (n) => {
  const x = Math.sin(n * 127.1) * 43758.5453;
  return x - Math.floor(x);
};

const room = (wall, floor) =>
  rect(0, 0, W, FLOOR, wall) +
  `<polygon points="0,${FLOOR} ${W},${FLOOR} ${W},${H} 0,${H}" fill="${floor}"/>` +
  rect(0, FLOOR - 6, W, 12, '#00000033');

/** Wall tiles from the left edge up to `columns`, with grout lines. */
const tiles = (columns, colors) => {
  let out = '';
  for (let c = 0; c < columns; c++)
    for (let r = 0; r < 5; r++)
      out += rect(
        c * 200 + 4,
        r * 164 + 4,
        192,
        156,
        colors[Math.floor(noise(c * 7 + r) * colors.length)],
      );
  return out;
};

function demolition() {
  let out = room('#b9b2a6', '#8d867b');
  // Bare block wall where the old finish came off.
  for (let r = 0; r < 8; r++)
    for (let c = 0; c < 11; c++)
      out += rect(
        c * 150 + (r % 2 ? -75 : 0),
        r * 100 + 20,
        142,
        92,
        ['#a39b8d', '#9b9384', '#aca496'][Math.floor(noise(r * 13 + c) * 3)],
      );
  out += `<path d="M0 0 H560 L500 130 L590 260 L470 420 L540 560 L380 ${FLOOR} H0 Z" fill="#dcd6ca"/>`;
  for (let i = 0; i < 60; i++) {
    const x = 520 + noise(i) * 900;
    const s = 24 + noise(i + 90) * 80;
    const y =
      1080 - noise(i + 40) * 230 * (1 - Math.abs(x - 970) / 520) - s / 2;
    out += `<polygon points="${x},${y} ${x + s},${y + s * 0.2} ${x + s * 0.8},${y + s} ${x - s * 0.2},${y + s * 0.7}" fill="${['#c9c2b5', '#777065', '#e3ddd2', '#93897b'][i % 4]}"/>`;
  }
  return out;
}

function waterproof() {
  let out = room('#cfcac0', '#3f7f74');
  // The membrane turns up the wall, brushed in strokes.
  out += rect(0, FLOOR - 190, W, 190, '#478a7e');
  for (let i = 0; i < 90; i++)
    out += rect(
      noise(i) * W - 100,
      FLOOR - 180 + noise(i + 33) * 540,
      160 + noise(i + 70) * 260,
      10,
      i % 2 ? '#56998c' : '#37736a',
      'opacity="0.55" rx="5"',
    );
  out += `<circle cx="1120" cy="1020" r="62" fill="#d5d8d8"/><circle cx="1120" cy="1020" r="44" fill="#8d9494"/>`;
  for (let i = -3; i <= 3; i++)
    out += rect(1120 + i * 12 - 2, 985, 4, 70, '#4c5454');
  return out;
}

function halfTiled() {
  return (
    room('#a8a196', '#b7b0a5') +
    rect(800, 0, 220, FLOOR, '#8f887c') +
    tiles(4, ['#e9e5dc', '#e3ded3', '#eeeae2']) +
    rect(798, 0, 6, FLOOR, '#c2410c') +
    rect(1140, 960, 260, 30, '#d8d2c6') +
    rect(1130, 930, 260, 30, '#e9e5dc') +
    rect(1150, 900, 260, 30, '#e3ded3') +
    `<path d="M420 1060 h230 l40 60 h-300 z" fill="#8a94a0"/><rect x="690" y="1064" width="150" height="34" rx="16" fill="#7c4a24"/>`
  );
}

function finishedTiles() {
  let out =
    room('#d8d4cb', '#8f9a9c') + tiles(8, ['#e9e5dc', '#e3ded3', '#eeeae2']);
  for (let c = -4; c < 14; c++)
    out += `<line x1="${c * 160 + 320}" y1="${FLOOR}" x2="${c * 260 - 200}" y2="${H}" stroke="#7a8587" stroke-width="5"/>`;
  for (const y of [890, 980, 1100]) out += rect(0, y, W, 5, '#7a8587');
  out += rect(900, 150, 420, 420, '#7c8a90', 'rx="10"');
  out += rect(914, 164, 392, 392, '#bcd0d6', 'rx="6"');
  out += `<polygon points="960,164 1090,164 990,556 914,556 914,350" fill="#ffffff" opacity="0.35"/>`;
  return out;
}

const pictures = {
  demolition: demolition(),
  waterproof: waterproof(),
  'tile-1': halfTiled(),
  'tile-2': finishedTiles(),
};
for (const [name, body] of Object.entries(pictures)) {
  const dir = new URL(`../assets/demo/${name}/`, import.meta.url);
  await mkdir(dir, { recursive: true });
  const original = await sharp(svg(body)).jpeg({ quality: 85 }).toBuffer();
  const out = (file) => fileURLToPath(new URL(file, dir));
  await sharp(original).toFile(out('original.jpg'));
  // The sizes of src/progress/image.ts (renderSizes).
  for (const [file, px] of [
    ['view.webp', 1600],
    ['thumb.webp', 400],
  ])
    await sharp(original)
      .resize(px, px, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toFile(out(file));
}
