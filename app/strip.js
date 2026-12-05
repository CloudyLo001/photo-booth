// Strip formats, paper colours, and turning the raw shots into the printed strip.
import { filtered } from './filters.js';

// frame = [width, height] of one photo on the print, in print pixels.
export const LAYOUTS = [
  { id: 'strip4', name: 'Classic strip', note: '4 poses · 2 × 6 in', poses: 4, cols: 1, frame: [600, 450], view: '19vh' },
  { id: 'strip3', name: 'Three poses', note: '3 poses · 2 × 6 in', poses: 3, cols: 1, frame: [600, 600], view: '25vh' },
  { id: 'grid4', name: 'Four-cut grid', note: '4 poses · 4 × 6 in', poses: 4, cols: 2, frame: [450, 600], view: '34vh' },
];

// Two people, one strip: every frame is split down the middle.
export const HALVES = { id: 'halves', name: 'Two halves', note: '4 poses · 2 people', poses: 4, cols: 1, frame: [600, 400], half: [300, 400], view: '19vh' };

export const PAPERS = [
  { id: 'white', name: 'White', color: '#fbfaf6', ink: '#111111' },
  { id: 'black', name: 'Black', color: '#111111', ink: '#f4f0e8' },
  { id: 'cream', name: 'Cream', color: '#efe5cf', ink: '#2a2218' },
  { id: 'rose', name: 'Rose', color: '#f2c6cf', ink: '#3b1c23' },
];

const MARGIN = 34;
const GAP = 22;
const FOOT = 150;

export function blank(w, h, fill = '#0c0c0c') {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, w, h);
  return c;
}

/** Puts a left and a right half side by side as one frame. A missing half stays dark. */
export function joinHalves(left, right) {
  const [fw, fh] = HALVES.frame;
  const c = blank(fw, fh);
  const ctx = c.getContext('2d');
  if (left) ctx.drawImage(left, 0, 0, fw / 2, fh);
  if (right) ctx.drawImage(right, fw / 2, 0, fw / 2, fh);
  return c;
}

/**
 * The finished print.
 * frames: raw (unfiltered) canvases, one per pose, each the layout's frame size.
 */
export function composeStrip({ layout, paper, filter, frames, caption }) {
  const [fw, fh] = layout.frame;
  const rows = Math.ceil(layout.poses / layout.cols);
  const w = MARGIN * 2 + layout.cols * fw + (layout.cols - 1) * GAP;
  const h = MARGIN + rows * fh + (rows - 1) * GAP + FOOT;
  const c = blank(w, h, paper.color);
  const ctx = c.getContext('2d');

  frames.forEach((raw, i) => {
    const x = MARGIN + (i % layout.cols) * (fw + GAP);
    const y = MARGIN + Math.floor(i / layout.cols) * (fh + GAP);
    ctx.drawImage(filtered(raw ?? blank(fw, fh), filter, 7 + i * 131), x, y, fw, fh);
  });

  // Footer: a small star, the date, and the caption.
  const fy = h - FOOT;
  ctx.fillStyle = paper.ink;
  drawStar(ctx, MARGIN + 22, fy + 62, 22);
  ctx.textBaseline = 'middle';
  ctx.font = '400 46px Anton, "Arial Narrow", Impact, sans-serif';
  ctx.fillText(caption ?? 'PHOTOS', MARGIN + 58, fy + 64);
  ctx.font = '600 20px system-ui, sans-serif';
  ctx.textAlign = 'right';
  const d = new Date();
  const stamp = `${String(d.getDate()).padStart(2, '0')} · ${String(d.getMonth() + 1).padStart(2, '0')} · ${d.getFullYear()}`;
  ctx.fillText(stamp, w - MARGIN, fy + 52);
  ctx.globalAlpha = 0.6;
  ctx.fillText(`${filter.name.toUpperCase()} · ${layout.poses} POSES`, w - MARGIN, fy + 82);
  ctx.globalAlpha = 1;
  ctx.textAlign = 'left';
  return c;
}

export function drawStar(ctx, cx, cy, r) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * 0.42 : r;
    ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fill();
}

// --- Sending a half to a friend -------------------------------------------
// A half travels as one ordinary picture: the four raw half-frames stacked.
// Anything that can send a photo can send it, and it opens as a photo too.

export function exportHalf(halves) {
  const [hw, hh] = HALVES.half;
  const c = blank(hw, hh * HALVES.poses);
  const ctx = c.getContext('2d');
  halves.forEach((half, i) => ctx.drawImage(half, 0, i * hh, hw, hh));
  return c;
}

export async function importHalf(file) {
  const bitmap = await createImageBitmap(file);
  const [hw, hh] = HALVES.half;
  const want = hw / (hh * HALVES.poses);
  const got = bitmap.width / bitmap.height;
  if (Math.abs(got - want) / want > 0.06) {
    throw new Error('That picture is not a booth half. Ask your friend for the file the booth saved for them.');
  }
  const slice = bitmap.height / HALVES.poses;
  return Array.from({ length: HALVES.poses }, (_, i) => {
    const c = blank(hw, hh);
    c.getContext('2d').drawImage(bitmap, 0, i * slice, bitmap.width, slice, 0, 0, hw, hh);
    return c;
  });
}

export function toBlob(canvas, type = 'image/png', quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}
