// Sheet metal recognition and unfolding from a light B-rep (see step.js)
import { V } from './step.js';
import { G, eigSym3 } from './geom2d.js';

const TAU = Math.PI * 2;
const D2R = Math.PI / 180;

// ---------- rigid transforms ----------
export const T = {
  I: () => ({ R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] }),
  ap: (M, X) => [M.R[0][0] * X[0] + M.R[0][1] * X[1] + M.R[0][2] * X[2] + M.t[0], M.R[1][0] * X[0] + M.R[1][1] * X[1] + M.R[1][2] * X[2] + M.t[1], M.R[2][0] * X[0] + M.R[2][1] * X[1] + M.R[2][2] * X[2] + M.t[2]],
  rv: (M, v) => [M.R[0][0] * v[0] + M.R[0][1] * v[1] + M.R[0][2] * v[2], M.R[1][0] * v[0] + M.R[1][1] * v[1] + M.R[1][2] * v[2], M.R[2][0] * v[0] + M.R[2][1] * v[1] + M.R[2][2] * v[2]],
  mm: (A, B) => { const R = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) R[i][j] = A[i][0] * B[0][j] + A[i][1] * B[1][j] + A[i][2] * B[2][j]; return R; },
  compose: (A, B) => ({ R: T.mm(A.R, B.R), t: V.add(T.rv(A, B.t), A.t) }),
  axisAngle(k, a) { const c = Math.cos(a), s = Math.sin(a), C = 1 - c; const [x, y, z] = k; return [[c + x * x * C, x * y * C - z * s, x * z * C + y * s], [y * x * C + z * s, c + y * y * C, y * z * C - x * s], [z * x * C - y * s, z * y * C + x * s, c + z * z * C]]; },
};

const angOf = (ax, p) => { const q = V.sub(p, ax.o); return Math.atan2(V.dot(q, ax.y), V.dot(q, ax.x)); };
const wrap = a => ((a % TAU) + TAU) % TAU;

// DIN 6935 neutral fibre factor: k = 0.65 + 0.5 lg(r/s), K = k/2 (limited to 0.1..0.5)
export function kFactorDIN(R, t) { if (R <= 0) return 0.1; const k = 0.65 + 0.5 * Math.log10(R / t); return Math.min(0.5, Math.max(0.1, k / 2)); }

// ---------- face preparation ----------
function newell(pts) { let n = [0, 0, 0]; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]); } return n; }

function pca(points) {
  const n = points.length; let m = [0, 0, 0]; points.forEach(p => { m = V.add(m, p); }); m = V.mul(m, 1 / n);
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of points) { const d = V.sub(p, m); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += d[i] * d[j] / n; }
  return { mean: m, ...eigSym3(C) };
}

function fitFromSamples(samples) {
  // samples: [{p, n}] with outward normals. Classify plane / cylinder / free.
  if (samples.length < 3) return { kind: 'free' };
  const N = samples.length;
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  let nAvg = [0, 0, 0];
  for (const s of samples) { nAvg = V.add(nAvg, s.n); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[i][j] += s.n[i] * s.n[j] / N; }
  const ev = eigSym3(M);
  if (ev.values[1] < 2e-5) { // all normals parallel -> plane
    let n = ev.vectors[2]; if (V.dot(n, nAvg) < 0) n = V.mul(n, -1);
    const pc = pca(samples.map(s => s.p));
    return { kind: 'plane', n, p0: pc.mean };
  }
  if (ev.values[0] < 2e-4) { // normals perpendicular to one axis -> cylinder-like
    const d = V.norm(ev.vectors[0]);
    const x = V.perp(d), y = V.cross(d, x);
    const P2 = samples.map(s => [V.dot(s.p, x), V.dot(s.p, y)]);
    const c = G.fitCircle(P2);
    if (c && c.err < Math.max(0.01, c.r * 0.004) && c.r < 1e5) {
      const o = V.add(V.mul(x, c.c[0]), V.mul(y, c.c[1]));
      // convex if normals point away from axis
      let sgn = 0; for (const s of samples) { const q = V.sub(s.p, o); const rad = V.sub(q, V.mul(d, V.dot(q, d))); sgn += V.dot(rad, s.n); }
      return { kind: 'cyl', axis: { o, d, x, y }, r: c.r, convex: sgn > 0 };
    }
    return { kind: 'ruled', d };
  }
  return { kind: 'free' };
}

function surfSamples(f) {
  const s = f.surf; const out = [];
  if (s.type === 'bspline') {
    const bs = s.bs; const k = 8;
    for (let i = 0; i <= k; i++) for (let j = 0; j <= k; j++) {
      const u = bs.u0 + (bs.u1 - bs.u0) * (0.02 + 0.96 * i / k), v = bs.v0 + (bs.v1 - bs.v0) * (0.02 + 0.96 * j / k);
      const h = 1e-4; const p = bs.eval(u, v);
      const du = V.sub(bs.eval(Math.min(bs.u1, u + h * (bs.u1 - bs.u0)), v), bs.eval(Math.max(bs.u0, u - h * (bs.u1 - bs.u0)), v));
      const dv = V.sub(bs.eval(u, Math.min(bs.v1, v + h * (bs.v1 - bs.v0))), bs.eval(u, Math.max(bs.v0, v - h * (bs.v1 - bs.v0))));
      let n = V.cross(du, dv); if (V.len(n) < 1e-14) continue; n = V.norm(n); if (!f.sense) n = V.mul(n, -1);
      out.push({ p, n });
    }
  }
  return out;
}

function frameFromNormal(n, hint) {
  let u = hint ? V.sub(hint, V.mul(n, V.dot(hint, n))) : V.perp(n);
  if (V.len(u) < 1e-9) u = V.perp(n);
  u = V.norm(u); const v = V.cross(n, u); return { u, v, n };
}

function prepFace(f, meshFace) {
  const s = f.surf;
  const pts = f.loops.flatMap(l => l.pts);
  f.pts = pts;
  let fit = null;
  if (s.type === 'plane') fit = { kind: 'plane', n: V.mul(s.ax.z, f.sense ? 1 : -1), p0: s.ax.o, hint: s.ax.x };
  else if (s.type === 'cylinder') fit = { kind: 'cyl', axis: { o: s.ax.o, d: s.ax.z, x: s.ax.x, y: s.ax.y }, r: s.r, convex: f.sense };
  else if (s.type === 'cone') fit = { kind: 'cone', axis: { o: s.ax.o, d: s.ax.z, x: s.ax.x, y: s.ax.y }, r: s.r, semi: s.semi, convex: f.sense };
  else if (s.type === 'sphere') fit = { kind: 'sphere', c: s.ax.o, r: s.r, convex: f.sense };
  else if (s.type === 'torus') fit = { kind: 'torus', axis: { o: s.ax.o, d: s.ax.z, x: s.ax.x, y: s.ax.y }, R: s.R, r: s.r, convex: f.sense };
  else if (s.type === 'offset' && s.base && s.base.type === 'plane') fit = { kind: 'plane', n: V.mul(s.base.ax.z, f.sense ? 1 : -1), p0: V.add(s.base.ax.o, V.mul(s.base.ax.z, s.dist)) };
  else if (s.type === 'offset' && s.base && s.base.type === 'cylinder') fit = { kind: 'cyl', axis: { o: s.base.ax.o, d: s.base.ax.z, x: s.base.ax.x, y: s.base.ax.y }, r: s.base.r + s.dist, convex: f.sense };
  else {
    let smp = surfSamples(f);
    if (smp.length < 6 && meshFace) smp = meshFace.samples;
    fit = smp.length >= 6 ? fitFromSamples(smp) : null;
    if (!fit) { // fallback: boundary planarity
      if (pts.length >= 3) { const pc = pca(pts); if (pc.values[0] < 1e-8 * Math.max(1, pc.values[2])) { let n = V.norm(newell(f.loops[0].pts)); fit = { kind: 'plane', n, p0: pc.mean }; } }
      if (!fit) fit = { kind: 'free' };
    }
    if (fit.kind === 'cyl') { const a = fit.axis; fit.axis = { o: a.o, d: a.d, x: a.x, y: a.y }; }
  }
  f.kind = fit.kind; f.fit = fit;
  if (fit.kind === 'plane') {
    // validate orientation with outer loop Newell normal
    const big = f.loops.slice().sort((a, b) => V.len(newell(b.pts)) - V.len(newell(a.pts)))[0];
    if (big && big.pts.length >= 3) { const nn = newell(big.pts); if (V.len(nn) > 1e-12 && s.type !== 'plane' && V.dot(nn, fit.n) < 0) fit.n = V.mul(fit.n, -1); }
    f.n = V.norm(fit.n); f.p0 = fit.p0;
    f.frame = frameFromNormal(f.n, fit.hint);
    const to2 = p => { const d = V.sub(p, f.p0); return [V.dot(d, f.frame.u), V.dot(d, f.frame.v)]; };
    const L2 = f.loops.filter(l => l.pts.length >= 3).map(l => ({ l, P: l.pts.map(to2) }));
    L2.forEach(x => (x.A = G.area(x.P)));
    L2.sort((a, b) => Math.abs(b.A) - Math.abs(a.A));
    f.poly2 = L2.length ? { outer: L2[0].P, holes: L2.slice(1).map(x => x.P) } : { outer: [], holes: [] };
    if (L2.length && L2[0].A < 0) { f.poly2.outer = f.poly2.outer.slice().reverse(); }
    f.area2 = L2.length ? Math.abs(L2[0].A) - L2.slice(1).reduce((s, x) => s + Math.abs(x.A), 0) : 0;
    f.to2 = to2;
    f.planeD = V.dot(f.n, f.p0);
  } else if (fit.kind === 'cyl' || fit.kind === 'cone') {
    const ax = fit.axis; f.axis = ax; f.r = fit.r; f.convex = fit.convex;
    const bins = new Uint8Array(360); let zmin = 1e18, zmax = -1e18;
    const mark = a => { bins[Math.floor(wrap(a) / D2R) % 360] = 1; };
    for (const L of f.loops) for (const oe of L.edges) {
      let prev = null;
      for (const p of oe.e.pts) {
        const q = V.sub(p, ax.o); const z = V.dot(q, ax.d); zmin = Math.min(zmin, z); zmax = Math.max(zmax, z);
        const a = Math.atan2(V.dot(q, ax.y), V.dot(q, ax.x));
        if (prev !== null) { let d = a - prev; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; if (Math.abs(d) < 0.6) { const st = Math.max(1, Math.ceil(Math.abs(d) / (0.5 * D2R))); for (let k = 0; k <= st; k++) mark(prev + d * k / st); } }
        else mark(a);
        prev = a;
      }
    }
    f.bins = bins; f.coverage = bins.reduce((s, b) => s + b, 0); f.zmin = zmin; f.zmax = zmax; f.axLen = zmax - zmin;
    f.full = f.coverage >= 356;
  } else if (fit.kind === 'torus' || fit.kind === 'sphere') { f.convex = fit.convex; }
  // area estimate (mesh preferred)
  if (meshFace && meshFace.area) f.area = meshFace.area;
  else if (f.kind === 'plane') f.area = f.area2;
  else if (f.kind === 'cyl') {
    const ax = f.axis; let A = 0, deg = false;
    for (const L of f.loops) { let prev = null, acc = 0; const P = []; for (const p of L.pts) { const q = V.sub(p, ax.o); let a = Math.atan2(V.dot(q, ax.y), V.dot(q, ax.x)); if (prev !== null) { while (a - prev > Math.PI) a -= TAU; while (a - prev < -Math.PI) a += TAU; } prev = a; P.push([a * f.r, V.dot(q, ax.d)]); } const a2 = G.area(P); if (Math.abs(a2) < 1e-9) deg = true; A += a2; }
    f.area = deg && f.full ? TAU * f.r * f.axLen : Math.abs(A);
    if (!f.area) f.area = (f.coverage * D2R) * f.r * f.axLen;
  } else { f.area = f.loops.reduce((s, l) => s + V.len(newell(l.pts)) / 2 * (l === f.loops[0] ? 1 : -1), 0); f.area = Math.abs(f.area); }
  return f;
}

export function normalAt(f, p) {
  if (f.kind === 'plane') return f.n;
  if (f.kind === 'cyl' || f.kind === 'cone') { const ax = f.axis; const q = V.sub(p, ax.o); let rad = V.norm(V.sub(q, V.mul(ax.d, V.dot(q, ax.d)))); if (f.kind === 'cone') { const s = Math.sin(f.fit.semi), c = Math.cos(f.fit.semi); rad = V.norm(V.sub(V.mul(rad, c), V.mul(ax.d, s))); } return V.mul(rad, f.convex ? 1 : -1); }
  if (f.kind === 'sphere') return V.mul(V.norm(V.sub(p, f.fit.c)), f.convex ? 1 : -1);
  if (f.kind === 'torus') { const ax = f.fit.axis; const q = V.sub(p, ax.o); const z = V.dot(q, ax.d); const rad = V.norm(V.sub(q, V.mul(ax.d, z))); const c = V.add(ax.o, V.mul(rad, f.fit.R)); return V.mul(V.norm(V.sub(p, c)), f.convex ? 1 : -1); }
  if (f.meshFace && f.meshFace.samples.length) { let best = null, bd = 1e18; for (const s of f.meshFace.samples) { const d = V.dist(s.p, p); if (d < bd) { bd = d; best = s.n; } } return best; }
  const nn = newell(f.loops[0] ? f.loops[0].pts : []); return V.len(nn) > 0 ? V.norm(nn) : [0, 0, 1];
}

function interiorSamples(f, n = 6) {
  // points inside a planar face (2D) for overlap tests
  const sh = f.poly2; if (!sh || sh.outer.length < 3) return [];
  const bb = G.bbox(sh.outer); const out = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const p = [bb.x0 + bb.w * (i + 0.5) / n, bb.y0 + bb.h * (j + 0.5) / n]; if (G.insideShape(p, sh)) out.push(p); }
  if (!out.length) { // thin faces: use edge midpoints nudged inward
    const P = sh.outer; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; const q = [m[0] - (b[1] - a[1]) / L * 1e-3, m[1] + (b[0] - a[0]) / L * 1e-3]; if (G.insideShape(q, sh)) out.push(q); if (out.length > 8) break; }
  }
  return out;
}

// ---------- main analysis ----------
export function analyzeBody(brep, opts = {}) {
  const meshFaces = opts.meshFaces || null; // array aligned with faces: {area, samples:[{p,n}]}
  const faces = brep.faces;
  faces.forEach((f, i) => { f.meshFace = meshFaces ? meshFaces[i] : null; prepFace(f, f.meshFace); });
  const edges = [...brep.edges.values()];
  const totalArea = faces.reduce((s, f) => s + (f.area || 0), 0);
  // bounding box
  let bb = { min: [1e18, 1e18, 1e18], max: [-1e18, -1e18, -1e18] };
  for (const f of faces) for (const p of f.pts) for (let k = 0; k < 3; k++) { bb.min[k] = Math.min(bb.min[k], p[k]); bb.max[k] = Math.max(bb.max[k], p[k]); }
  const diag = V.dist(bb.min, bb.max);
  const res = { faces, edges, bbox: bb, diag, totalArea, warnings: [] };

  // ---- thickness candidates ----
  const planes = faces.filter(f => f.kind === 'plane' && f.poly2 && f.poly2.outer.length >= 3);
  planes.forEach(f => { f.samples2 = interiorSamples(f); f.samples3 = f.samples2.map(q => V.add(f.p0, V.add(V.mul(f.frame.u, q[0]), V.mul(f.frame.v, q[1])))); });
  const cands = [];
  const pairs = [];
  for (let i = 0; i < planes.length; i++) for (let j = i + 1; j < planes.length; j++) {
    const a = planes[i], b = planes[j];
    if (V.dot(a.n, b.n) > -0.9995) continue;
    const d = V.dot(V.sub(a.p0, b.p0), a.n); if (d <= 1e-4 || d > Math.max(30, diag * 0.5)) continue;
    // overlap: samples of smaller face projected into the other
    const [s, o] = a.area2 < b.area2 ? [a, b] : [b, a];
    let hit = 0; for (const p3 of s.samples3) { if (G.insideShape(o.to2(p3), o.poly2)) hit++; }
    if (!hit || !s.samples3.length) continue;
    const frac = hit / s.samples3.length;
    const w = frac * Math.min(a.area2, b.area2);
    pairs.push({ a: a.idx, b: b.idx, d, w, kind: 'plane' });
    cands.push({ d, w });
  }
  const cyls = faces.filter(f => f.kind === 'cyl');
  for (let i = 0; i < cyls.length; i++) for (let j = i + 1; j < cyls.length; j++) {
    const a = cyls[i], b = cyls[j];
    if (Math.abs(V.dot(a.axis.d, b.axis.d)) < 0.9999) continue;
    const q = V.sub(b.axis.o, a.axis.o); const off = V.len(V.sub(q, V.mul(a.axis.d, V.dot(q, a.axis.d)))); if (off > 1e-3 * Math.max(1, a.r)) continue;
    if (a.convex === b.convex) continue;
    const [cv, cc] = a.convex ? [a, b] : [b, a];
    const d = cv.r - cc.r; if (d <= 1e-4) continue;
    let ov = 0; for (let k = 0; k < 360; k++) if (a.bins[k] && b.bins[k]) ov++; if (ov < 2) continue;
    const w = Math.min(a.area, b.area) * 0.8;
    pairs.push({ a: a.idx, b: b.idx, d, w, kind: 'cyl', inner: cc.idx, outer: cv.idx });
    cands.push({ d, w });
  }
  // torus / sphere concentric pairs
  const rounds = faces.filter(f => f.kind === 'torus' || f.kind === 'sphere');
  for (let i = 0; i < rounds.length; i++) for (let j = i + 1; j < rounds.length; j++) {
    const a = rounds[i], b = rounds[j]; if (a.kind !== b.kind || a.convex === b.convex) continue;
    if (a.kind === 'sphere') { if (V.dist(a.fit.c, b.fit.c) > 1e-3) continue; }
    else { if (V.dist(a.fit.axis.o, b.fit.axis.o) > 1e-3 || Math.abs(Math.abs(V.dot(a.fit.axis.d, b.fit.axis.d)) - 1) > 1e-4 || Math.abs(a.fit.R - b.fit.R) > 1e-3) continue; }
    const d = Math.abs(a.fit.r - b.fit.r); if (d < 1e-4) continue;
    pairs.push({ a: a.idx, b: b.idx, d, w: Math.min(a.area, b.area) * 0.5, kind: a.kind });
    cands.push({ d, w: Math.min(a.area, b.area) * 0.5 });
  }
  // cluster
  cands.sort((x, y) => x.d - y.d);
  let best = null;
  for (let i = 0; i < cands.length; i++) {
    const c = cands[i]; const tol = Math.max(0.003, c.d * 0.006);
    let w = 0, wd = 0; for (const o of cands) if (Math.abs(o.d - c.d) <= tol) { w += o.w; wd += o.w * o.d; }
    if (!best || w > best.w) best = { w, d: wd / w };
  }
  if (!best) { res.isSheet = false; res.reason = 'No parallel faces at a constant distance were found, so the part has no sheet thickness.'; return res; }
  const t = Math.round(best.d * 1e4) / 1e4; res.t = t;
  const tolT = Math.max(0.005, t * 0.01);
  const partner = new Map();
  for (const p of pairs) if (Math.abs(p.d - t) <= tolT) { for (const [x, y] of [[p.a, p.b], [p.b, p.a]]) { if (!partner.has(x)) partner.set(x, []); partner.get(x).push(y); } }
  res.pairs = pairs.filter(p => Math.abs(p.d - t) <= tolT);
  const otherT = pairs.filter(p => Math.abs(p.d - t) > tolT && p.d < t * 0.95 && p.w > totalArea * 0.01);

  // ---- smooth patches (union-find over smooth shared edges) ----
  const parent = faces.map((_, i) => i); const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i]))); const uni = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
  for (const e of edges) {
    if (e.faces.length !== 2) continue; const [fa, fb] = e.faces.map(x => faces[x.f]); if (fa === fb) continue;
    const pm = e.pts[Math.floor(e.pts.length / 2)];
    const na = normalAt(fa, pm), nb = normalAt(fb, pm);
    e.dihedralCos = V.dot(na, nb);
    e.smooth = e.dihedralCos > 0.966; // < 15 deg
    if (e.smooth) uni(fa.idx, fb.idx);
  }
  const patches = new Map(); faces.forEach(f => { const r = find(f.idx); if (!patches.has(r)) patches.set(r, []); patches.get(r).push(f.idx); });
  const skinPatch = new Set(); for (const [r, fl] of patches) if (fl.some(i => partner.has(i))) skinPatch.add(r);
  // 2-colour skin patches using partner relation
  const color = new Map(); const pList = [...skinPatch];
  for (const r0 of pList) {
    if (color.has(r0)) continue; color.set(r0, 0); const q = [r0];
    while (q.length) { const r = q.shift(); for (const fi of patches.get(r)) for (const pj of partner.get(fi) || []) { const rj = find(pj); if (!skinPatch.has(rj)) continue; if (!color.has(rj)) { color.set(rj, 1 - color.get(r)); q.push(rj); } } }
  }
  let skinArea = 0; faces.forEach(f => { f.skin = skinPatch.has(find(f.idx)); f.side = f.skin ? color.get(find(f.idx)) : -1; if (f.skin) skinArea += f.area || 0; });
  res.skinFraction = totalArea ? skinArea / totalArea : 0;
  const sizes = [bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]].sort((a, b) => b - a);
  res.isSheet = res.skinFraction > 0.6 && t <= 25 && t < sizes[1] * 0.35;
  if (!res.isSheet) { res.reason = res.skinFraction <= 0.6 ? `Only ${(res.skinFraction * 100).toFixed(0)} % of the surface is constant-thickness sheet; this looks like a machined, cast or solid part.` : `Wall thickness ${t.toFixed(2)} mm is too large relative to the part size for sheet metal.`; }
  if (otherT.length) res.warnings.push({ code: 'var-thickness', text: `Some areas have a different wall thickness (${[...new Set(otherT.map(p => p.d.toFixed(2)))].slice(0, 3).join(', ')} mm), which suggests coining, machining or a countersink.` });

  // ---- side choice ----
  const sideArea = [0, 0]; faces.forEach(f => { if (f.skin && f.kind === 'plane') sideArea[f.side] += f.area2 || 0; });
  const A = sideArea[0] >= sideArea[1] ? 0 : 1; res.sideA = A;
  const sideA = faces.filter(f => f.skin && f.side === A);

  // ---- bends ----
  const bends = [];
  const bendOfFace = new Map();
  const cylSkin = faces.filter(f => f.skin && f.kind === 'cyl' && !f.full);
  // group side-A cylinder faces by axis line + radius (merge split bends)
  const groups = [];
  for (const f of cylSkin.filter(f => f.side === A)) {
    let g = groups.find(g => { const h = g[0]; if (Math.abs(h.r - f.r) > 1e-3 || Math.abs(Math.abs(V.dot(h.axis.d, f.axis.d)) - 1) > 1e-5) return false; const q = V.sub(f.axis.o, h.axis.o); return V.len(V.sub(q, V.mul(h.axis.d, V.dot(q, h.axis.d)))) < 1e-3; });
    if (g) g.push(f); else groups.push([f]);
  }
  for (const g of groups) {
    const f = g[0]; const inner = !f.convex; const Ri = inner ? f.r : f.r - t;
    const bins = new Uint8Array(360); g.forEach(x => x.bins.forEach((b, k) => { if (b) bins[k] = 1; }));
    const cov = bins.reduce((s, b) => s + b, 0);
    const zmin = Math.min(...g.map(x => x.zmin)), zmax = Math.max(...g.map(x => x.zmax));
    const b = { id: bends.length, faces: g.map(x => x.idx), axis: f.axis, Ri, sideAInner: inner, angleCov: cov, length: zmax - zmin, zmin, zmax, partnerFaces: [] };
    g.forEach(x => { for (const pj of partner.get(x.idx) || []) if (!b.partnerFaces.includes(pj)) b.partnerFaces.push(pj); bendOfFace.set(x.idx, b.id); });
    b.partnerFaces.forEach(pj => bendOfFace.set(pj, b.id));
    bends.push(b);
  }
  res.bends = bends;

  // ---- formed / non-developable skin regions ----
  const formedFaces = faces.filter(f => f.skin && !(f.kind === 'plane') && !(f.kind === 'cyl' && !f.full && bendOfFace.has(f.idx)));
  res.formedFaces = formedFaces.map(f => f.idx);
  const formedAreaA = formedFaces.filter(f => f.side === A).reduce((s, f) => s + (f.area || 0), 0);
  const sideAArea = sideA.reduce((s, f) => s + (f.area || 0), 0);
  res.formedFraction = sideAArea ? formedAreaA / sideAArea : 0;
  // axisymmetric drawn walls
  const walls = faces.filter(f => f.skin && f.side === A && f.kind === 'cyl' && f.full && f.axLen > 1.5 * t);
  res.drawnWalls = walls.map(f => ({ face: f.idx, d: 2 * (f.convex ? f.r - t / 2 : f.r + t / 2), h: f.axLen, axis: f.axis }));

  // ---- unfolding (BFS over side-A faces) ----
  const adj = new Map(); // face -> [{to, edge}]
  for (const e of edges) {
    if (e.faces.length < 2) continue;
    const fs = [...new Set(e.faces.map(x => x.f))]; if (fs.length !== 2) continue;
    const [a, b] = fs; if (!(faces[a].skin && faces[b].skin && faces[a].side === A && faces[b].side === A)) continue;
    for (const [x, y] of [[a, b], [b, a]]) { if (!adj.has(x)) adj.set(x, []); adj.get(x).push({ to: y, e }); }
  }
  const planarA = sideA.filter(f => f.kind === 'plane');
  if (!planarA.length) { res.unfold = { ok: false, reason: 'No flat areas found to start the flat pattern.' }; return res; }
  const base = planarA.slice().sort((a, b) => (b.area2 || 0) - (a.area2 || 0))[0];
  // base 2D frame: align u with the longest straight edge of base outer loop
  let longest = null, lL = 0;
  for (const L of base.loops) for (const oe of L.edges) if (oe.e.curve.type === 'line') { const l = V.dist(oe.e.pts[0], oe.e.pts[oe.e.pts.length - 1]); if (l > lL) { lL = l; longest = V.norm(V.sub(oe.e.pts[oe.e.pts.length - 1], oe.e.pts[0])); } }
  const bFrame = frameFromNormal(base.n, longest || base.frame.u);
  const o3 = base.p0;
  const flat2 = Y => { const d = V.sub(Y, o3); return [V.dot(d, bFrame.u), V.dot(d, bFrame.v)]; };
  res.baseFace = base.idx; res.baseFrame = { o: o3, ...bFrame };
  const K = opts.kFactor; // optional override
  const node = new Map(); // faceIdx -> {T (planar) | bend data}
  node.set(base.idx, { kind: 'plane', T: T.I(), parentBend: null, depth: 0 });
  const queue = [base.idx];
  const bendUse = [];
  const visitedBend = new Set();
  while (queue.length) {
    const fi = queue.shift(); const nd = node.get(fi); const f = faces[fi];
    for (const { to, e } of adj.get(fi) || []) {
      if (node.has(to)) continue;
      const g = faces[to];
      if (g.kind === 'plane') {
        if (f.kind === 'plane' && Math.abs(V.dot(f.n, g.n) - 1) < 1e-6) { node.set(to, { kind: 'plane', T: nd.T, parentBend: nd.parentBend, depth: nd.depth, via: fi }); queue.push(to); }
        else if (nd.kind === 'bend' && nd.Texit) { node.set(to, { kind: 'plane', T: nd.Texit, parentBend: nd.bend, depth: nd.depth + 1, via: fi }); queue.push(to); }
        else if (nd.kind === 'formed') { node.set(to, { kind: 'plane', T: nd.T, parentBend: nd.parentBend, depth: nd.depth, via: fi, approx: true }); queue.push(to); }
        continue;
      }
      if (g.kind === 'cyl' && bendOfFace.has(to) && !g.full) {
        // enter bend face g from f across edge e
        const Tin = nd.kind === 'plane' || nd.kind === 'formed' ? nd.T : nd.Texit;
        if (!Tin) continue;
        const bend = bends[bendOfFace.get(to)];
        const ax = g.axis; const rA = g.r;
        const pmid = e.pts[Math.floor(e.pts.length / 2)];
        const thIn = angOf(ax, pmid);
        // find exit line edges of g
        const lineEdges = [];
        for (const L of g.loops) for (const oe of L.edges) { if (oe.e === e) continue; const c = oe.e.curve; const p0 = oe.e.pts[0], p1 = oe.e.pts[oe.e.pts.length - 1]; const dir = V.sub(p1, p0); const isAxial = c.type === 'line' || (V.len(dir) > 1e-6 && Math.abs(V.dot(V.norm(dir), ax.d)) > 0.999); if (isAxial) { const th = angOf(ax, oe.e.pts[Math.floor(oe.e.pts.length / 2)]); lineEdges.push({ oe, th }); } }
        // sweep direction from coverage
        const covered = a => g.bins[Math.floor(wrap(a) / D2R) % 360] === 1;
        let s = 1; { const tp = covered(thIn + 3 * D2R), tn = covered(thIn - 3 * D2R); s = tp && !tn ? 1 : tn && !tp ? -1 : 1; }
        let thB = 0;
        for (const le of lineEdges) { const sw = wrap(s * (le.th - thIn)); if (sw > 1e-4 && sw < TAU - 1e-4 && sw > thB) thB = sw; }
        if (!thB) thB = g.coverage * D2R;
        const Ri = bend.Ri; const Kf = K != null ? K : kFactorDIN(Ri, t);
        const BA = thB * (Ri + Kf * t);
        const rho = th => [Math.cos(th), Math.sin(th)];
        const pOn = (th, z) => { const c = rho(th); return V.add(ax.o, V.add(V.add(V.mul(ax.x, rA * c[0]), V.mul(ax.y, rA * c[1])), V.mul(ax.d, z))); };
        const tang = th => { const c = rho(th); return V.mul(V.add(V.mul(ax.x, -c[1]), V.mul(ax.y, c[0])), s); };
        const uIn = tang(thIn);
        const thOut = thIn + s * thB;
        const Rz = T.axisAngle(ax.d, -s * thB);
        const Xin0 = pOn(thIn, 0), Xout0 = pOn(thOut, 0);
        const Mt = V.sub(V.add(Xin0, V.mul(uIn, BA)), T.rv({ R: Rz }, Xout0));
        const M = { R: Rz, t: Mt };
        const Texit = T.compose(Tin, M);
        const bd = { kind: 'bend', bend: bend.id, Tin, Texit, thIn, thOut, s, thB, BA, Kf, rA, uIn, depth: nd.depth, parentFace: fi, ax };
        bd.unroll = (X, hOut) => { // 3D point on/near bend -> flat 3D
          const q = V.sub(X, ax.o); const z = V.dot(q, ax.d); const th = Math.atan2(V.dot(q, ax.y), V.dot(q, ax.x));
          let ph = wrap(s * (th - thIn)); if (ph > thB) ph = ph > (thB + TAU) / 2 ? 0 : thB;
          const r = Math.hypot(V.dot(q, ax.x), V.dot(q, ax.y));
          const h = bend.sideAInner ? Ri - r : r - (Ri + t);
          const base3 = T.ap(Tin, pOn(thIn, z));
          const u3 = T.rv(Tin, uIn);
          let Y = V.add(base3, V.mul(u3, ph * (Ri + Kf * t)));
          if (hOut) Y = V.add(Y, V.mul(base.n, h));
          return Y;
        };
        node.set(to, bd); queue.push(to);
        if (!visitedBend.has(bend.id)) { visitedBend.add(bend.id); Object.assign(bend, { angle: thB / D2R, Kf, BA, s, node: to, parentFace: fi }); }
        continue;
      }
      // formed / other skin faces: carry transform (approximate)
      const Tc = nd.kind === 'bend' ? nd.Texit : nd.T;
      if (Tc) { node.set(to, { kind: 'formed', T: Tc, parentBend: nd.parentBend ?? (nd.kind === 'bend' ? nd.bend : null), depth: nd.depth, via: fi, approx: true }); queue.push(to); }
    }
  }
  // child faces of bends
  for (const [fi, nd] of node) if (nd.kind === 'plane' && nd.parentBend != null) { const b = bends[nd.parentBend]; if (b.childFace == null) b.childFace = fi; }
  const unvisited = sideA.filter(f => !node.has(f.idx));
  res.unfold = { ok: true, node, unvisited: unvisited.map(f => f.idx) };
  if (unvisited.length) res.warnings.push({ code: 'unfold-partial', text: `${unvisited.length} face(s) could not be reached when unfolding; the flat pattern may be incomplete.` });
  bends.forEach(b => { if (b.angle == null) { b.angle = b.angleCov; b.Kf = kFactorDIN(b.Ri, t); b.BA = b.angle * D2R * (b.Ri + b.Kf * t); b.unvisited = true; } });

  // ---- map side-A faces to 2D ----
  const mapPt = (fi, X) => { const nd = node.get(fi); if (!nd) return null; if (nd.kind === 'bend') return flat2(nd.unroll(X, false)); const Y = T.ap(nd.T, X); return flat2(Y); };
  res.mapPt = mapPt; res.flat2 = flat2;
  const flatFaces = new Map();
  for (const [fi, nd] of node) {
    const f = faces[fi];
    const loops = f.loops.map(L => ({ outer: L.outer, segs: L.edges.map(oe => { const P = oe.fwd ? oe.e.pts : oe.e.pts.slice().reverse(); return { e: oe.e, fwd: oe.fwd, pts: P.map(X => mapPt(fi, X)) }; }) }));
    loops.forEach(L => { L.pts = []; L.segs.forEach(sg => { for (let k = L.pts.length ? 1 : 0; k < sg.pts.length; k++) L.pts.push(sg.pts[k]); }); if (L.pts.length > 2) { const a = L.pts[0], b = L.pts[L.pts.length - 1]; if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-7) L.pts.pop(); } L.A = G.area(L.pts); });
    flatFaces.set(fi, { fi, kind: nd.kind, loops });
  }
  // boundary edges -> chain into loops by vertex ids
  const isA = fi => node.has(fi);
  const bsegs = [];
  for (const [fi, ff] of flatFaces) for (const L of ff.loops) for (const sg of L.segs) {
    const others = sg.e.faces.map(x => x.f).filter(x => x !== fi);
    const internal = sg.e.faces.length >= 2 && others.length && others.every(isA);
    const seam = sg.e.faces.length >= 2 && sg.e.faces.every(x => x.f === fi);
    if (internal || seam) { sg.internal = true; continue; }
    const v0 = sg.fwd ? sg.e.v0 : sg.e.v1, v1 = sg.fwd ? sg.e.v1 : sg.e.v0;
    bsegs.push({ fi, v0, v1, pts: sg.pts, e: sg.e, other: others[0] });
  }
  const byStart = new Map(); bsegs.forEach((b, i) => { if (!byStart.has(b.v0)) byStart.set(b.v0, []); byStart.get(b.v0).push(i); });
  const used = new Uint8Array(bsegs.length); const loops = [];
  for (let i = 0; i < bsegs.length; i++) {
    if (used[i]) continue; let cur = i; const pts = []; const tags = []; const segIdx = []; const startV = bsegs[i].v0; let guard = 0;
    while (cur != null && !used[cur] && guard++ < 100000) {
      used[cur] = 1; const b = bsegs[cur]; segIdx.push(cur);
      for (let k = pts.length ? 1 : 0; k < b.pts.length; k++) { pts.push(b.pts[k]); tags.push(b.fi); }
      if (b.v1 === startV) break;
      let nx = (byStart.get(b.v1) || []).filter(j => !used[j]);
      if (!nx.length) { // geometric fallback
        const end = b.pts[b.pts.length - 1]; let bj = null, bd = 0.02;
        bsegs.forEach((c, j) => { if (used[j]) return; const d = Math.hypot(c.pts[0][0] - end[0], c.pts[0][1] - end[1]); if (d < bd) { bd = d; bj = j; } });
        cur = bj; continue;
      }
      cur = nx[0];
    }
    const P = [], TG = [];
    for (let k = 0; k < pts.length; k++) { const q = P[P.length - 1]; if (q && Math.hypot(pts[k][0] - q[0], pts[k][1] - q[1]) <= 1e-6) continue; P.push(pts[k]); TG.push(tags[k]); }
    if (P.length > 1 && Math.hypot(P[0][0] - P[P.length - 1][0], P[0][1] - P[P.length - 1][1]) <= 1e-6) { P.pop(); TG.pop(); }
    if (P.length >= 3) loops.push({ pts: P, tags: TG, segs: segIdx, A: G.area(P) });
  }
  loops.sort((a, b) => Math.abs(b.A) - Math.abs(a.A));
  const outerLoops = [], innerLoops = [];
  // classify: a loop is inner if inside the largest loop
  if (loops.length) {
    const rev = L => { L.pts.reverse(); L.tags.reverse(); L.A = -L.A; };
    const outer = loops[0]; if (outer.A < 0) rev(outer); outerLoops.push(outer);
    for (const L of loops.slice(1)) {
      const c = L.pts[0]; const inO = outerLoops.some(o => G.inside(c, o.pts));
      if (inO) { if (L.A > 0) rev(L); innerLoops.push(L); }
      else { if (L.A < 0) rev(L); outerLoops.push(L); }
    }
  }
  res.flat = { faces: flatFaces, outer: outerLoops, inner: innerLoops, bsegs };
  if (outerLoops.length > 1) res.warnings.push({ code: 'flat-multi', text: 'The flat pattern splits into several pieces; the part may be an assembly or have closed or welded corners.' });
  // bend zone geometry in 2D
  for (const b of bends) {
    if (b.node == null) continue; const nd = node.get(b.node);
    const zs = []; for (const fi of b.faces) { const g = faces[fi]; zs.push(g.zmin, g.zmax); }
    const z0 = Math.min(...zs), z1 = Math.max(...zs);
    const ax = nd.ax; const rho = th => V.add(V.mul(ax.x, Math.cos(th) * nd.rA), V.mul(ax.y, Math.sin(th) * nd.rA));
    const P = (th, z) => V.add(ax.o, V.add(rho(th), V.mul(ax.d, z)));
    const e0a = flat2(nd.unroll(P(nd.thIn, z0))), e0b = flat2(nd.unroll(P(nd.thIn, z1)));
    const e1a = flat2(nd.unroll(P(nd.thOut, z0))), e1b = flat2(nd.unroll(P(nd.thOut, z1)));
    b.flat = { entry: [e0a, e0b], exit: [e1a, e1b], center: [[(e0a[0] + e1a[0]) / 2, (e0a[1] + e1a[1]) / 2], [(e0b[0] + e1b[0]) / 2, (e0b[1] + e1b[1]) / 2]] };
    const dx = e0b[0] - e0a[0], dy = e0b[1] - e0a[1], L = Math.hypot(dx, dy) || 1;
    b.flat.dir = [dx / L, dy / L];
    const ux = e1a[0] - e0a[0], uy = e1a[1] - e0a[1], Lu = Math.hypot(ux, uy) || 1; b.flat.u = [ux / Lu, uy / Lu];
    b.flat.len = L; b.length = z1 - z0;
    b.direction = b.sideAInner ? 'up' : 'down';
  }
  // flat area and size
  if (outerLoops.length) {
    const o = outerLoops[0];
    const area = outerLoops.reduce((s, l) => s + Math.abs(l.A), 0) - innerLoops.reduce((s, l) => s + Math.abs(l.A), 0);
    const mr = G.minRect(o.pts); const bbx = G.bbox(o.pts);
    res.flat.area = area; res.flat.minRect = mr; res.flat.bbox = bbx;
    res.flat.cutLength = outerLoops.reduce((s, l) => s + G.perimeter(l.pts), 0) + innerLoops.reduce((s, l) => s + G.perimeter(l.pts), 0);
  }
  // inverse mapping for planar faces: flat 2D -> 3D
  const inv = M => { const Rt = [[M.R[0][0], M.R[1][0], M.R[2][0]], [M.R[0][1], M.R[1][1], M.R[2][1]], [M.R[0][2], M.R[1][2], M.R[2][2]]]; return { R: Rt, t: V.mul(T.rv({ R: Rt }, M.t), -1) }; };
  res.unflat = (fi, p2, h = 0) => {
    let nd = node.get(fi); if (!nd) return null;
    if (nd.kind === 'bend') nd = node.get(nd.parentFace) || nd;
    const Tm = nd.T || nd.Tin; if (!Tm) return null;
    const Y = V.add(o3, V.add(V.add(V.mul(bFrame.u, p2[0]), V.mul(bFrame.v, p2[1])), V.mul(bFrame.n, h)));
    return T.ap(inv(Tm), Y);
  };
  // bends a face lies beyond (root first ... deepest last)
  res.chainOf = fi => { const out = []; let cur = node.get(fi); let first = true; let guard = 0; while (cur && guard++ < 400) { let pb; if (cur.kind === 'bend') { pb = cur.bend; if (first) { first = false; cur = node.get(bends[pb].parentFace); continue; } } else pb = cur.parentBend; first = false; if (pb == null) break; out.push(pb); cur = node.get(bends[pb].parentFace); } return out.reverse(); };
  res.mass = null;
  return res;
}

// ---------- fold / unfold mapping for animation ----------
export function makeFolder(an) {
  const { faces, bends, t } = an; const node = an.unfold.node; const n = an.baseFrame.n;
  const regions = [];
  for (const [fi, nd] of node) {
    const f = faces[fi];
    if (nd.kind === 'plane') regions.push({ kind: 'plane', fi, f, nd });
    else if (nd.kind === 'bend') regions.push({ kind: 'bend', fi, f, nd, b: bends[nd.bend] });
  }
  // bend chain for each node
  const chain = fi => { const out = []; let cur = node.get(fi); let guard = 0; while (cur && guard++ < 200) { const pb = cur.kind === 'bend' ? cur.bend : cur.parentBend; if (pb == null) break; const b = bends[pb]; out.push(b); cur = node.get(b.parentFace); } return out; };
  const bendFrames = new Map();
  for (const b of bends) {
    if (b.node == null) continue; const nd = node.get(b.node);
    const ax = nd.ax; const z0 = b.zmin;
    const Pin = V.add(ax.o, V.add(V.add(V.mul(ax.x, Math.cos(nd.thIn) * nd.rA), V.mul(ax.y, Math.sin(nd.thIn) * nd.rA)), V.mul(ax.d, 0)));
    const O = T.ap(nd.Tin, Pin);
    const ez = V.norm(T.rv(nd.Tin, ax.d)); const es = V.norm(T.rv(nd.Tin, nd.uIn));
    const sig = b.sideAInner ? 1 : -1;
    const hn = b.sideAInner ? -b.Kf * t : -(1 - b.Kf) * t;
    bendFrames.set(b.id, { O, ez, es, eh: n, sig, hn, BA: nd.BA, th: nd.thB });
  }
  function foldPoint(Y, regionFace, lam) {
    // Y: flat 3D point; apply bends from deepest to root
    const ch = chain(regionFace);
    const own = node.get(regionFace);
    let P = Y;
    for (let k = 0; k < ch.length; k++) {
      const b = ch[k]; const F = bendFrames.get(b.id); if (!F) continue;
      const a = lam * F.th; if (a < 1e-9) continue;
      const rhoN = F.BA / a;
      const d = V.sub(P, F.O); const s = V.dot(d, F.es), z = V.dot(d, F.ez), h = V.dot(d, F.eh);
      const zone = k === 0 && own.kind === 'bend' && own.bend === b.id;
      const r = rhoN - F.sig * (h - F.hn);
      const Cs = 0, Ch = F.hn + F.sig * rhoN;
      let ps, ph;
      if (zone) { const sc = Math.max(0, Math.min(F.BA, s)); const phi = sc / F.BA * a; ps = Cs + r * Math.sin(phi) + (s - sc); ph = Ch - F.sig * r * Math.cos(phi); }
      else { ps = Cs + r * Math.sin(a) + (s - F.BA) * Math.cos(a); ph = Ch - F.sig * r * Math.cos(a) + F.sig * (s - F.BA) * Math.sin(a); }
      P = V.add(F.O, V.add(V.add(V.mul(F.es, ps), V.mul(F.ez, z)), V.mul(F.eh, ph)));
    }
    return P;
  }
  // classify an arbitrary 3D point into a region
  function regionOf(X) {
    for (const R of regions) if (R.kind === 'bend') {
      const nd = R.nd, ax = nd.ax, b = R.b; const q = V.sub(X, ax.o); const z = V.dot(q, ax.d);
      if (z < b.zmin - 0.02 || z > b.zmax + 0.02) continue;
      const r = Math.hypot(V.dot(q, ax.x), V.dot(q, ax.y)); if (r < b.Ri - 0.02 || r > b.Ri + t + 0.02) continue;
      const th = Math.atan2(V.dot(q, ax.y), V.dot(q, ax.x)); const ph = wrap(nd.s * (th - nd.thIn)); if (ph > nd.thB + 0.01 && ph < TAU - 0.01) continue;
      return R;
    }
    let best = null, bd = 1e18;
    for (const R of regions) if (R.kind === 'plane') {
      const f = R.f; const h = V.dot(V.sub(X, f.p0), f.n); if (h > 0.02 || h < -t - 0.02) continue;
      const p2 = f.to2(X);
      if (G.insideShape(p2, f.poly2)) return R;
      const d = G.distToPoly(p2, f.poly2.outer); if (d < bd) { bd = d; best = R; }
    }
    if (best && bd < Math.max(0.5, t)) return best;
    // fallback: nearest plane region overall
    for (const R of regions) if (R.kind === 'plane') { const f = R.f; const d = Math.abs(V.dot(V.sub(X, f.p0), f.n)) + G.distToPoly(f.to2(X), f.poly2.outer) * 0.5; if (d < bd) { bd = d; best = R; } }
    return best;
  }
  function unfoldPoint(X, R) {
    if (!R) return X;
    if (R.kind === 'plane') return T.ap(R.nd.T, X);
    return R.nd.unroll(X, true);
  }
  return { regionOf, unfoldPoint, foldPoint, regions };
}
