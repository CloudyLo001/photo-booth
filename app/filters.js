// Photo looks. Each one is a small recipe run over the pixels, so the live
// preview and the saved strip use exactly the same maths in every browser.
//
//   duo        [shadow rgb, highlight rgb]: makes the picture one-colour
//   contrast   1 = unchanged
//   brightness added after contrast, -1..1
//   saturation 1 = unchanged (colour looks only)
//   gain       [r, g, b] white balance (colour looks only)
//   lift       raises the blacks for a faded print
//   grain      film grain strength
//   vignette   darkening toward the corners
export const FILTERS = [
  { id: 'silver', name: 'Silver', note: 'The classic booth black and white',
    duo: [[0.02, 0.02, 0.03], [1.0, 0.99, 0.97]], contrast: 1.35, brightness: 0.03, grain: 0.07, vignette: 0.35 },
  { id: 'soft', name: 'Soft grey', note: 'Gentle, low-contrast black and white',
    duo: [[0.13, 0.13, 0.14], [0.96, 0.95, 0.93]], contrast: 0.95, brightness: 0.04, grain: 0.04, vignette: 0.15 },
  { id: 'noir', name: 'Noir', note: 'Hard shadows, heavy corners',
    duo: [[0, 0, 0], [0.94, 0.94, 0.96]], contrast: 1.85, brightness: -0.05, grain: 0.1, vignette: 0.75 },
  { id: 'colour', name: 'Colour', note: 'True colour with a little flash pop',
    contrast: 1.08, saturation: 1.12, brightness: 0.02, grain: 0.02, vignette: 0.15 },
  { id: 'sepia', name: 'Sepia', note: 'Warm brown antique print',
    duo: [[0.11, 0.05, 0.02], [1.0, 0.93, 0.8]], contrast: 1.15, grain: 0.06, vignette: 0.4 },
  { id: 'faded', name: 'Faded 70s', note: 'Warm colour print left in a drawer',
    contrast: 0.9, saturation: 0.78, lift: 0.1, gain: [1.08, 1.0, 0.85], grain: 0.06, vignette: 0.3 },
  { id: 'cool', name: 'Cool flash', note: 'Bright, clean, slightly blue',
    contrast: 0.96, saturation: 0.92, brightness: 0.07, gain: [0.97, 1.0, 1.08], grain: 0.015, vignette: 0.05 },
  { id: 'cyan', name: 'Cyanotype', note: 'Blueprint blue',
    duo: [[0.02, 0.1, 0.25], [0.9, 0.96, 1.0]], contrast: 1.2, grain: 0.05, vignette: 0.3 },
];

/** Runs a look over an ImageData in place. `seed` fixes the grain pattern. */
export function applyFilter(image, f, seed = 1) {
  const d = image.data;
  const w = image.width;
  const h = image.height;
  const c = f.contrast ?? 1;
  const b = f.brightness ?? 0;
  const s = f.saturation ?? 1;
  const lift = f.lift ?? 0;
  const g = f.gain ?? [1, 1, 1];
  const grain = (f.grain ?? 0) * 255;
  const vig = (f.vignette ?? 0) * 0.5;
  const lo = f.duo?.[0];
  const hi = f.duo?.[1];
  let rnd = (seed | 0) || 1;

  for (let y = 0, i = 0; y < h; y++) {
    const dy = (y / h - 0.5) * 2;
    for (let x = 0; x < w; x++, i += 4) {
      const dx = (x / w - 0.5) * 2;
      let r = (d[i] / 255) * g[0];
      let gr = (d[i + 1] / 255) * g[1];
      let bl = (d[i + 2] / 255) * g[2];
      const l = 0.299 * r + 0.587 * gr + 0.114 * bl;

      if (lo) {
        let v = (l - 0.5) * c + 0.5 + b;
        v = v < 0 ? 0 : v > 1 ? 1 : v;
        r = lo[0] + (hi[0] - lo[0]) * v;
        gr = lo[1] + (hi[1] - lo[1]) * v;
        bl = lo[2] + (hi[2] - lo[2]) * v;
      } else {
        r = ((l + (r - l) * s) - 0.5) * c + 0.5 + b;
        gr = ((l + (gr - l) * s) - 0.5) * c + 0.5 + b;
        bl = ((l + (bl - l) * s) - 0.5) * c + 0.5 + b;
        if (lift) {
          r = lift + r * (1 - lift);
          gr = lift + gr * (1 - lift);
          bl = lift + bl * (1 - lift);
        }
      }

      const m = 1 - vig * (dx * dx + dy * dy);
      rnd = (Math.imul(rnd, 1664525) + 1013904223) | 0;
      const n = (((rnd >>> 8) & 0xffff) / 65535 - 0.5) * grain;
      d[i] = r * m * 255 + n;
      d[i + 1] = gr * m * 255 + n;
      d[i + 2] = bl * m * 255 + n;
    }
  }
  return image;
}

/** A filtered copy of a canvas. */
export function filtered(source, filter, seed = 1) {
  const out = document.createElement('canvas');
  out.width = source.width;
  out.height = source.height;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0);
  const img = ctx.getImageData(0, 0, out.width, out.height);
  ctx.putImageData(applyFilter(img, filter, seed), 0, 0);
  return out;
}
