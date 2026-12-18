// Background worker: reads a STEP file with the engine of the Sheet Metal Feasibility Checker
// and paints a small shaded preview, so the page stays responsive during a scan.

import { analyseStep, stepHeader, type MeshData } from '../engines/checker';

const W = 320, H = 240;

/** Flat-shaded painter's-algorithm picture of the mesh, seen obliquely onto its broad side. */
async function paint(mesh: MeshData): Promise<string | undefined> {
  if (typeof OffscreenCanvas === 'undefined') return undefined;
  const P = mesh.position, I = mesh.index;
  const nT = Math.floor(I.length / 3), nV = Math.floor(P.length / 3);
  if (!nT || nT > 300000) return undefined;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < nV; i++) for (let k = 0; k < 3; k++) { const v = P[3 * i + k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
  const ext = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
  // the thinnest direction becomes "up", so a flat part is seen from above at an angle
  const up = ext[0] <= ext[1] && ext[0] <= ext[2] ? 0 : ext[1] <= ext[2] ? 1 : 2;
  const ax = (up + 1) % 3, ay = (up + 2) % 3;
  const X = new Float32Array(nV), Y = new Float32Array(nV), Z = new Float32Array(nV);
  for (let i = 0; i < nV; i++) { X[i] = P[3 * i + ax] - (lo[ax] + hi[ax]) / 2; Y[i] = P[3 * i + ay] - (lo[ay] + hi[ay]) / 2; Z[i] = P[3 * i + up] - (lo[up] + hi[up]) / 2; }
  const r = [0.7071, 0.7071, 0], u = [-0.3797, 0.3797, 0.8439], v = [0.5967, -0.5967, 0.537], L = [0.25, -0.45, 0.86];
  const sx = new Float32Array(nV), sy = new Float32Array(nV), sd = new Float32Array(nV);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < nV; i++) {
    sx[i] = X[i] * r[0] + Y[i] * r[1]; sy[i] = X[i] * u[0] + Y[i] * u[1] + Z[i] * u[2]; sd[i] = X[i] * v[0] + Y[i] * v[1] + Z[i] * v[2];
    if (sx[i] < minX) minX = sx[i]; if (sx[i] > maxX) maxX = sx[i]; if (sy[i] < minY) minY = sy[i]; if (sy[i] > maxY) maxY = sy[i];
  }
  const scale = Math.min((W - 28) / Math.max(1e-6, maxX - minX), (H - 28) / Math.max(1e-6, maxY - minY));
  const ox = W / 2 - (minX + maxX) / 2 * scale, oy = H / 2 + (minY + maxY) / 2 * scale;
  const order = new Uint32Array(nT), depth = new Float32Array(nT);
  for (let t = 0; t < nT; t++) { order[t] = t; depth[t] = sd[I[3 * t]] + sd[I[3 * t + 1]] + sd[I[3 * t + 2]]; }
  order.sort((a, b) => depth[a] - depth[b]);
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d')!;
  ctx.lineJoin = 'round'; ctx.lineWidth = 0.7;
  for (let k = 0; k < nT; k++) {
    const t = order[k], a = I[3 * t], b = I[3 * t + 1], c = I[3 * t + 2];
    const e1 = [X[b] - X[a], Y[b] - Y[a], Z[b] - Z[a]], e2 = [X[c] - X[a], Y[c] - Y[a], Z[c] - Z[a]];
    let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const len = Math.hypot(n[0], n[1], n[2]);
    if (len < 1e-12) continue;
    n = [n[0] / len, n[1] / len, n[2] / len];
    if (n[0] * v[0] + n[1] * v[1] + n[2] * v[2] < 0) n = [-n[0], -n[1], -n[2]];
    const s = 0.34 + 0.66 * Math.max(0, n[0] * L[0] + n[1] * L[1] + n[2] * L[2]);
    const col = `rgb(${Math.round(176 * s + 30)},${Math.round(190 * s + 32)},${Math.round(180 * s + 30)})`;
    ctx.fillStyle = col; ctx.strokeStyle = col;
    ctx.beginPath();
    ctx.moveTo(ox + sx[a] * scale, oy - sy[a] * scale); ctx.lineTo(ox + sx[b] * scale, oy - sy[b] * scale); ctx.lineTo(ox + sx[c] * scale, oy - sy[c] * scale);
    ctx.closePath(); ctx.fill(); ctx.stroke();
  }
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return 'data:image/png;base64,' + btoa(bin);
}

self.onmessage = async (ev: MessageEvent) => {
  const { text, full, materialId, mesh, thumb } = ev.data as { text: string; full: boolean; materialId?: string; mesh?: boolean; thumb?: boolean };
  try {
    if (!full) { (self as any).postMessage({ ok: true, cad: stepHeader(text) }); return; }
    const an = analyseStep(text, { materialId, mesh: !!(mesh || thumb) });
    let pic: string | undefined;
    if (thumb && an.mesh) { try { pic = await paint(an.mesh); } catch { pic = undefined; } }
    const out = { ok: true, cad: an.cad, sheet: an.sheet, flat: an.flat, mesh: mesh ? an.mesh : undefined, thumb: pic };
    const transfer = mesh && an.mesh ? [an.mesh.position.buffer, an.mesh.normal.buffer, an.mesh.index.buffer] : [];
    (self as any).postMessage(out, transfer);
  } catch (e) {
    (self as any).postMessage({ ok: false, error: String((e as Error)?.message || e) });
  }
};
