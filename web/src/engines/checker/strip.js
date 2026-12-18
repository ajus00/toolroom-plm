// Strip layout optimiser for blanking / progressive dies.
// Scan-line no-fit computation with box dilation (conservative bridge), single row and two-row 180° interlock.
import { G } from './geom2d.js';

function xIntervals(P, y) {
  const xs = [];
  for (let i = 0, n = P.length, j = n - 1; i < n; j = i++) {
    const a = P[i], b = P[j];
    if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
  }
  xs.sort((p, q) => p - q); const out = [];
  for (let k = 0; k + 1 < xs.length; k += 2) out.push([xs[k], xs[k + 1]]);
  return out;
}
function unionIv(list) { if (!list.length) return []; const s = list.slice().sort((a, b) => a[0] - b[0]); const out = [s[0].slice()]; for (let i = 1; i < s.length; i++) { const l = out[out.length - 1]; if (s[i][0] <= l[1]) l[1] = Math.max(l[1], s[i][1]); else out.push(s[i].slice()); } return out; }
function rowBins(P, y0, y1, step) {
  const nb = Math.max(1, Math.ceil((y1 - y0) / step)); const bins = [];
  for (let k = 0; k < nb; k++) { const ya = y0 + k * step; const iv = []; for (const f of [0.02, 0.5, 0.98]) iv.push(...xIntervals(P, ya + f * step));
    // include vertices that fall in the bin (thin spikes)
    for (const p of P) if (p[1] >= ya && p[1] < ya + step) iv.push([p[0], p[0]]);
    bins.push(unionIv(iv)); }
  return bins;
}
function dilate(bins, m, b) { return bins.map((_, k) => { const acc = []; for (let j = Math.max(0, k - m); j <= Math.min(bins.length - 1, k + m); j++) for (const iv of bins[j]) acc.push([iv[0] - b, iv[1] + b]); return unionIv(acc); }); }
function smallestAllowed(forb, start = 0) {
  const f = forb.filter(iv => iv[1] > start).sort((a, b) => a[0] - b[0]); let p = start; let changed = true; let guard = 0;
  while (changed && guard++ < 100000) { changed = false; for (const iv of f) if (iv[0] < p - 1e-9 && iv[1] > p + 1e-9) { p = iv[1]; changed = true; } }
  return p;
}

export function minPitch(P, b, step) {
  const bb = G.bbox(P); const y0 = bb.y0 - 1e-6, y1 = bb.y1 + 1e-6;
  const bins = rowBins(P, y0, y1, step); const m = Math.ceil(b / step - 1e-9);
  // pad bins so dilation reaches outside
  const D = dilate(bins, m, b);
  const forb = [];
  for (let k = 0; k < bins.length; k++) for (const a of D[k]) for (const c of bins[k]) forb.push([a[0] - c[1], a[1] - c[0]]);
  let p = smallestAllowed(forb, 1e-6);
  // ensure copies at 2p, 3p are also clear (interlocking combs)
  for (let it = 0; it < 50; it++) { const bad = [2, 3].some(k => forb.some(iv => iv[0] < k * p - 1e-9 && iv[1] > k * p + 1e-9)); if (!bad) break; p = smallestAllowed(forb, p + step * 0.5); }
  return p;
}

function colIntervalsPeriodic(P, p, phase, xBins, step) {
  // y-intervals of a periodic row (period p, shifted by phase) for each x-bin in [0,p)
  const bb = G.bbox(P); const out = [];
  const Q = P.map(q => [q[1], q[0]]); // swap to reuse xIntervals for vertical lines
  for (let j = 0; j < xBins; j++) {
    const xa = j * step; const acc = [];
    for (let k = Math.floor((bb.x0 + phase - xa - step) / p) - 1; k <= Math.ceil((bb.x1 + phase - xa) / p) + 1; k++) {
      for (const f of [0.02, 0.5, 0.98]) { const x = xa + f * step + k * p - phase; if (x < bb.x0 || x > bb.x1) continue; acc.push(...xIntervals(Q, x)); }
    }
    out.push(unionIv(acc));
  }
  return out;
}

export function optimiseStrip(P, opts) {
  const { bridge: b, edge: e, angles = null, rdPenalty = () => 0, twoRow = true, carrier = 0 } = opts;
  const A = Math.abs(G.area(P));
  const span = Math.max(G.bbox(P).w, G.bbox(P).h);
  const step = Math.max(0.05, span / 260);
  const angs = angles || Array.from({ length: 90 }, (_, i) => i * 2);
  const cands = [];
  const c0 = G.centroid(P);
  for (const deg of angs) {
    const R = G.rotate(P, deg * Math.PI / 180, c0); const bb = G.bbox(R);
    const p = minPitch(R, b, step);
    const H = bb.h; const W = H + 2 * e + carrier;
    const util = A / (p * W);
    cands.push({ kind: 'single', deg, p, W, H, util, score: util - rdPenalty(deg), rows: [{ rot: 0, dx: 0, dy: 0 }], poly: R, bb });
  }
  cands.sort((x, y) => y.score - x.score);
  const out = { single: cands[0], all: cands };
  if (twoRow && !carrier) {
    let best2 = null;
    for (const c of cands.slice(0, 12)) {
      const R = c.poly, bb = c.bb; const Q = R.map(q => [2 * c0[0] - q[0], 2 * c0[1] - q[1]]); const qb = G.bbox(Q);
      const p = c.p; const xBins = Math.max(8, Math.ceil(p / step)); const st = p / xBins; const m = Math.ceil(b / st - 1e-9);
      const colP = colIntervalsPeriodic(R, p, 0, xBins, st);
      const dil = colP.map((_, k) => { const acc = []; for (let j = k - m; j <= k + m; j++) { const jj = ((j % xBins) + xBins) % xBins; for (const iv of colP[jj]) acc.push([iv[0] - b, iv[1] + b]); } return unionIv(acc); });
      for (let ph = 0; ph < 24; ph++) {
        const phase = p * ph / 24;
        const colQ = colIntervalsPeriodic(Q, p, phase, xBins, st);
        const forb = []; for (let k = 0; k < xBins; k++) for (const a of dil[k]) for (const q of colQ[k]) forb.push([a[0] - q[1], a[1] - q[0]]);
        // candidate dy values: boundaries, choose min total height among allowed
        const fs = unionIv(forb.map(iv => [iv[0], iv[1]]));
        const cand = [bb.y1 - qb.y0 + b, bb.y0 - qb.y1 - b]; fs.forEach(iv => cand.push(iv[0], iv[1]));
        let bestH = Infinity, bestDy = null;
        for (const dy of cand) {
          if (fs.some(iv => iv[0] < dy - 1e-9 && iv[1] > dy + 1e-9)) continue;
          const H = Math.max(bb.y1, qb.y1 + dy) - Math.min(bb.y0, qb.y0 + dy);
          if (H < bestH) { bestH = H; bestDy = dy; }
        }
        if (bestDy == null) continue;
        const W = bestH + 2 * e; const util = 2 * A / (p * W);
        if (!best2 || util - rdPenalty(c.deg) > best2.score) best2 = { kind: 'double', deg: c.deg, p, W, H: bestH, util, score: util - rdPenalty(c.deg), rows: [{ rot: 0, dx: 0, dy: 0 }, { rot: 180, dx: phase, dy: bestDy }], poly: R, polyQ: Q, bb };
      }
    }
    out.double = best2;
  }
  out.best = out.double && out.double.score > out.single.score * 1.02 ? out.double : out.single;
  out.area = A; out.c0 = c0;
  return out;
}
