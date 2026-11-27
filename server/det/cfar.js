// Ship detection on a Sentinel-1 VV tile with a two-parameter CFAR (constant false alarm rate):
// a pixel is a target when it is brighter than the sea around it by k standard deviations. The
// background is a square window minus a guard square (so the vessel does not hide itself), and both
// are read in O(1) from integral images. Values are UINT8 dB codes: dB = v / 5 - 35, 0 = no data.

export const toDb = (v) => v / 5 - 35;
const fromDb = (db) => (db + 35) * 5;

/**
 * @param {Uint8Array} img  W*H dB codes
 * @returns {Array<{ x, y, pixels, peakDb, meanDb, bgDb, lengthPx, widthPx }>} targets in pixel units
 */
export function detect(img, W, H, cfg) {
  const W1 = W + 1;
  const sum = new Float64Array(W1 * (H + 1));
  const sq = new Float64Array(W1 * (H + 1));
  const cnt = new Float64Array(W1 * (H + 1));
  for (let y = 0; y < H; y++) {
    let rs = 0, rq = 0, rc = 0;
    for (let x = 0; x < W; x++) {
      const v = img[y * W + x];
      if (v) {
        rs += v;
        rq += v * v;
        rc++;
      }
      const i = (y + 1) * W1 + x + 1;
      sum[i] = sum[i - W1] + rs;
      sq[i] = sq[i - W1] + rq;
      cnt[i] = cnt[i - W1] + rc;
    }
  }
  const box = (a, x0, y0, x1, y1) => a[y1 * W1 + x1] - a[y0 * W1 + x1] - a[y1 * W1 + x0] + a[y0 * W1 + x0];

  const { guardPx: g, windowPx: r, k, floorDb, minValidShare } = cfg;
  const floor = fromDb(floorDb);
  const full = (2 * r + 1) ** 2 - (2 * g + 1) ** 2;
  const mask = new Uint8Array(W * H);
  const bg = new Float32Array(W * H);
  let hits = 0;
  for (let y = r; y < H - r; y++) {
    for (let x = r; x < W - r; x++) {
      const v = img[y * W + x];
      if (v < floor) continue; // cheap reject first: almost every sea pixel stops here
      const n = box(cnt, x - r, y - r, x + r + 1, y + r + 1) - box(cnt, x - g, y - g, x + g + 1, y + g + 1);
      if (n < full * minValidShare) continue;
      const s = box(sum, x - r, y - r, x + r + 1, y + r + 1) - box(sum, x - g, y - g, x + g + 1, y + g + 1);
      const q = box(sq, x - r, y - r, x + r + 1, y + r + 1) - box(sq, x - g, y - g, x + g + 1, y + g + 1);
      const mean = s / n;
      const std = Math.sqrt(Math.max(0, q / n - mean * mean));
      if (v > mean + k * std) {
        mask[y * W + x] = 1;
        bg[y * W + x] = mean;
        hits++;
      }
    }
  }
  if (!hits) return [];

  // 8-connected components of target pixels
  const out = [];
  const stack = new Int32Array(hits + 8);
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] !== 1) continue;
    let top = 0;
    stack[top++] = i;
    mask[i] = 2;
    let n = 0, w = 0, wx = 0, wy = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, peak = 0, dbSum = 0, bgSum = 0;
    while (top) {
      const p = stack[--top];
      const px = p % W;
      const py = (p - px) / W;
      const v = img[p];
      const lin = 10 ** (toDb(v) / 10); // power weight: the position follows the bright core
      n++;
      w += lin;
      wx += px * lin;
      wy += py * lin;
      sx += px;
      sy += py;
      sxx += px * px;
      syy += py * py;
      sxy += px * py;
      dbSum += toDb(v);
      bgSum += bg[p];
      if (v > peak) peak = v;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = px + dx;
          const ny = py + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const j = ny * W + nx;
          if (mask[j] === 1) {
            mask[j] = 2;
            stack[top++] = j;
          }
        }
      }
    }
    if (n < cfg.minPixels || toDb(peak) < cfg.peakDb) continue;

    // shape from the unweighted second moments: principal axes of the pixel cloud
    const mx = sx / n;
    const my = sy / n;
    const cxx = sxx / n - mx * mx;
    const cyy = syy / n - my * my;
    const cxy = sxy / n - mx * my;
    const tr = cxx + cyy;
    const det = Math.sqrt(Math.max(0, ((cxx - cyy) / 2) ** 2 + cxy * cxy));
    const l1 = tr / 2 + det;
    const l2 = Math.max(0, tr / 2 - det);
    // a uniform bar of length L has variance L^2 / 12 along it
    const lengthPx = Math.max(1, Math.sqrt(12 * l1));
    const widthPx = Math.max(1, Math.sqrt(12 * l2));
    // orientation of the long axis, degrees clockwise from north (image y grows southward)
    const angle = (0.5 * Math.atan2(2 * cxy, cxx - cyy) * 180) / Math.PI;
    const headingDeg = (90 + angle + 360) % 180;

    out.push({ x: wx / w, y: wy / w, pixels: n, peakDb: toDb(peak), meanDb: dbSum / n, bgDb: toDb(bgSum / n), lengthPx, widthPx, axisDeg: headingDeg });
  }
  return out;
}
