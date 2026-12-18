// Tessellation of STEP B-rep faces without a CAD kernel. Each face is mapped to its
// surface parameters (u, v), cut into small cells so curved faces stay true to the
// surface, triangulated with earcut and mapped back to 3D with analytic normals.
// Output has the same shape as a kernel mesh: positions, normals, indices and the
// triangle range of every B-rep face (brep_faces), in face order.
import { V } from './step.js';

const TAU = Math.PI * 2;
const near = (x, ref) => x + TAU * Math.round((ref - x) / TAU);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// ---------- surface models: inverse map, map, normal ----------
function surfModel(f) {
  let s = f.surf;
  if (s && s.type === 'offset' && s.base) {
    const b = s.base;
    if (b.type === 'plane') s = { type: 'plane', ax: { ...b.ax, o: V.add(b.ax.o, V.mul(b.ax.z, s.dist)) } };
    else if (b.type === 'cylinder') s = { type: 'cylinder', ax: b.ax, r: b.r + s.dist };
    else if (b.type === 'sphere') s = { type: 'sphere', ax: b.ax, r: b.r + s.dist };
    else if (b.type === 'torus') s = { type: 'torus', ax: b.ax, R: b.R, r: b.r + s.dist };
  }
  if (!s) return null;
  const sg = f.sense ? 1 : -1;
  const ax = s.ax;
  const rad = u => V.add(V.mul(ax.x, Math.cos(u)), V.mul(ax.y, Math.sin(u)));
  const loc = p => { const q = V.sub(p, ax.o); return [V.dot(q, ax.x), V.dot(q, ax.y), V.dot(q, ax.z)]; };
  if (s.type === 'plane') return {
    kind: 'plane', pu: false, pv: false, su: 1, sv: 1,
    inv: p => { const [x, y] = loc(p); return [x, y]; },
    map: (u, v) => V.add(ax.o, V.add(V.mul(ax.x, u), V.mul(ax.y, v))),
    nrm: () => V.mul(ax.z, sg)
  };
  if (s.type === 'cylinder') return {
    kind: 'cyl', pu: true, pv: false, su: s.r, sv: 1, ru: s.r,
    inv: p => { const [x, y, z] = loc(p); return [Math.hypot(x, y) < 1e-9 ? NaN : Math.atan2(y, x), z]; },
    map: (u, v) => V.add(ax.o, V.add(V.mul(rad(u), s.r), V.mul(ax.z, v))),
    nrm: u => V.mul(rad(u), sg)
  };
  if (s.type === 'cone') {
    const ta = Math.tan(s.semi), ca = Math.cos(s.semi), sa = Math.sin(s.semi);
    return {
      kind: 'cone', pu: true, pv: false, su: Math.max(s.r, 1), sv: 1, ru: Math.max(s.r, 0.5), apexV: Math.abs(ta) > 1e-9 ? -s.r / ta : null,
      inv: p => { const [x, y, z] = loc(p); return [Math.hypot(x, y) < 1e-9 ? NaN : Math.atan2(y, x), z]; },
      map: (u, v) => V.add(ax.o, V.add(V.mul(rad(u), s.r + v * ta), V.mul(ax.z, v))),
      nrm: u => V.mul(V.sub(V.mul(rad(u), ca), V.mul(ax.z, sa)), sg)
    };
  }
  if (s.type === 'sphere') return {
    kind: 'sphere', pu: true, pv: false, su: s.r, sv: s.r, ru: s.r, rv: s.r, poles: [-Math.PI / 2, Math.PI / 2],
    inv: p => { const [x, y, z] = loc(p); return [Math.hypot(x, y) < 1e-9 * s.r ? NaN : Math.atan2(y, x), Math.asin(clamp(z / s.r, -1, 1))]; },
    map: (u, v) => V.add(ax.o, V.mul(V.add(V.mul(rad(u), Math.cos(v)), V.mul(ax.z, Math.sin(v))), s.r)),
    nrm: (u, v) => V.mul(V.add(V.mul(rad(u), Math.cos(v)), V.mul(ax.z, Math.sin(v))), sg)
  };
  if (s.type === 'torus') return {
    kind: 'torus', pu: true, pv: true, su: s.R + s.r, sv: s.r, ru: s.R + s.r, rv: s.r,
    inv: p => { const [x, y, z] = loc(p); const rho = Math.hypot(x, y); return [rho < 1e-9 ? NaN : Math.atan2(y, x), Math.atan2(z, rho - s.R)]; },
    map: (u, v) => V.add(ax.o, V.add(V.mul(rad(u), s.R + s.r * Math.cos(v)), V.mul(ax.z, s.r * Math.sin(v)))),
    nrm: (u, v) => V.mul(V.add(V.mul(rad(u), Math.cos(v)), V.mul(ax.z, Math.sin(v))), sg)
  };
  if (s.type === 'bspline') return bsplineModel(s.bs, sg);
  return null;
}

function bsplineModel(bs, sg) {
  const { u0, u1, v0, v1 } = bs; const du = u1 - u0, dv = v1 - v0;
  const ev = (u, v) => bs.eval(clamp(u, u0, u1), clamp(v, v0, v1));
  const deriv = (u, v) => {
    const hu = 1e-5 * du, hv = 1e-5 * dv;
    const ua = Math.max(u0, u - hu), ub = Math.min(u1, u + hu), va = Math.max(v0, v - hv), vb = Math.min(v1, v + hv);
    return [V.mul(V.sub(ev(ub, v), ev(ua, v)), 1 / (ub - ua)), V.mul(V.sub(ev(u, vb), ev(u, va)), 1 / (vb - va))];
  };
  const K = 16, grid = [];
  for (let i = 0; i <= K; i++) for (let j = 0; j <= K; j++) { const u = u0 + du * i / K, v = v0 + dv * j / K; grid.push([u, v, ev(u, v)]); }
  // typical lengths per unit parameter, so cells and earcut work in near-isotropic units
  let lu = 0, lv = 0; for (let i = 0; i < K; i++) { lu += V.dist(ev(u0 + du * i / K, v0 + dv / 2), ev(u0 + du * (i + 1) / K, v0 + dv / 2)); lv += V.dist(ev(u0 + du / 2, v0 + dv * i / K), ev(u0 + du / 2, v0 + dv * (i + 1) / K)); }
  const su = lu / du || 1, sv = lv / dv || 1;
  const newton = (p, u, v) => {
    for (let it = 0; it < 16; it++) {
      const S = ev(u, v); const r = V.sub(S, p); const [Su, Sv] = deriv(u, v);
      const a = V.dot(Su, Su), b = V.dot(Su, Sv), c = V.dot(Sv, Sv), g1 = V.dot(Su, r), g2 = V.dot(Sv, r);
      const det = a * c - b * b; if (Math.abs(det) < 1e-18) break;
      const xu = (-g1 * c + g2 * b) / det, xv = (-g2 * a + g1 * b) / det;
      u = clamp(u + xu, u0, u1); v = clamp(v + xv, v0, v1);
      if (Math.abs(xu) < 1e-10 * du && Math.abs(xv) < 1e-10 * dv) break;
    }
    return [u, v, V.dist(ev(u, v), p)];
  };
  return {
    kind: 'bspline', pu: false, pv: false, su, sv, cellsU: 10, cellsV: 10,
    inv: (p, guess) => {
      let best = guess ? newton(p, guess[0], guess[1]) : null;
      if (!best || best[2] > 1e-3 * (lu + lv)) {
        let g = grid[0], gd = Infinity; for (const q of grid) { const d = V.dist(q[2], p); if (d < gd) { gd = d; g = q; } }
        const b2 = newton(p, g[0], g[1]); if (!best || b2[2] < best[2]) best = b2;
      }
      return [best[0], best[1]];
    },
    map: (u, v) => ev(u, v),
    nrm: (u, v) => { const [Su, Sv] = deriv(u, v); const n = V.cross(Su, Sv); const L = V.len(n); return L > 1e-14 ? V.mul(n, sg / L) : [0, 0, sg]; }
  };
}

// ---------- loops in parameter space ----------
function unwrapLoop(M, pts) {
  const P = []; let prev = null;
  for (const p of pts) {
    let [u, v] = M.inv(p, prev);
    if (prev) { if (M.pu) u = isNaN(u) ? prev[0] : near(u, prev[0]); if (M.pv) v = near(v, prev[1]); }
    P.push([u, v]); if (!isNaN(u)) prev = [u, v];
  }
  // points on the axis (apex, pole) take the angle of a neighbour
  const firstOk = P.find(q => !isNaN(q[0])); if (!firstOk) return null;
  for (let i = 0; i < P.length; i++) if (isNaN(P[i][0])) P[i][0] = (P[i - 1] && !isNaN(P[i - 1][0])) ? P[i - 1][0] : firstOk[0];
  const a = P[P.length - 1], b = P[0];
  const wu = M.pu ? Math.round(((near(b[0], a[0]) - a[0]) + (a[0] - b[0])) / TAU) : 0;
  const wv = M.pv ? Math.round(((near(b[1], a[1]) - a[1]) + (a[1] - b[1])) / TAU) : 0;
  return { P, wu, wv };
}
const areaOf = P => { let A = 0; for (let i = 0, n = P.length; i < n; i++) { const p = P[i], q = P[(i + 1) % n]; A += p[0] * q[1] - q[0] * p[1]; } return A / 2; };
const swap = P => P.map(q => [q[1], q[0]]);

// open a loop that winds once around the periodic direction (index 0) at the cut uc;
// returns a path from uc to uc + 2π (increasing)
function cutOpen(P, w, uc) {
  const n = P.length; const ext = P.concat([[P[0][0] + w * TAU, P[0][1]]]);
  for (let i = 0; i < n; i++) {
    const a = ext[i], b = ext[i + 1];
    const ka = Math.floor((a[0] - uc) / TAU), kb = Math.floor((b[0] - uc) / TAU);
    if (ka === kb) continue;
    const target = uc + Math.max(ka, kb) * TAU; const t = (target - a[0]) / (b[0] - a[0]);
    const c = [target, a[1] + t * (b[1] - a[1])];
    const path = [c];
    for (let j = i + 1; j <= n; j++) path.push(ext[j]);
    for (let j = 1; j <= i; j++) path.push([P[j][0] + w * TAU, P[j][1]]);
    path.push([c[0] + w * TAU, c[1]]);
    const k = Math.round((path[0][0] - uc) / TAU); for (const q of path) q[0] -= k * TAU;
    if (w < 0) path.reverse();
    // remove the shift so the path runs uc → uc + 2π
    const k2 = Math.round((path[0][0] - uc) / TAU); if (k2) for (const q of path) q[0] -= k2 * TAU;
    return path;
  }
  return null;
}

// choose a cut angle away from the holes
function cutAngle(holes, fallback) {
  if (!holes.length) return fallback;
  const iv = holes.map(H => { let lo = Infinity, hi = -Infinity; for (const q of H) { lo = Math.min(lo, q[0]); hi = Math.max(hi, q[0]); } return [lo, hi]; });
  const base = iv[0][0]; const norm = iv.map(([lo, hi]) => { const s = ((lo - base) % TAU + TAU) % TAU; return [s, s + (hi - lo)]; }).sort((a, b) => a[0] - b[0]);
  let best = null, bestGap = -1, end = norm[0][1];
  for (let i = 1; i <= norm.length; i++) {
    const nextStart = i < norm.length ? norm[i][0] : norm[0][0] + TAU;
    if (nextStart - end > bestGap) { bestGap = nextStart - end; best = (end + nextStart) / 2; }
    if (i < norm.length) end = Math.max(end, norm[i][1]);
  }
  return base + best;
}

// region of a face in parameter space: { outer, holes } (u periodic handled; v periodic by swapping)
function regionOf(f, M) {
  const loops = []; let vertexPt = null;
  for (const L of f.loops) {
    if (L.vertexOnly) { vertexPt = M.inv(L.pts[0], null); continue; }
    if (L.pts.length < 3) continue;
    const U = unwrapLoop(M, L.pts); if (U) loops.push(U);
  }
  if (!loops.length) return null;
  let swapped = false;
  if (M.pv && loops.some(l => l.wv) && !loops.some(l => l.wu)) { swapped = true; for (const l of loops) { l.P = swap(l.P); [l.wu, l.wv] = [l.wv, l.wu]; } }
  const W = loops.filter(l => l.wu), N = loops.filter(l => !l.wu);
  if (loops.some(l => l.wu) && loops.some(l => l.wv)) return null; // full torus: not handled
  let outer, holes;
  if (!W.length) {
    const byA = N.slice().sort((a, b) => Math.abs(areaOf(b.P)) - Math.abs(areaOf(a.P)));
    outer = byA[0].P; holes = byA.slice(1).map(l => l.P);
    const periodic = swapped ? M.pv : M.pu;
    if (periodic) {
      let lo = Infinity, hi = -Infinity; for (const q of outer) { lo = Math.min(lo, q[0]); hi = Math.max(hi, q[0]); }
      const mid = (lo + hi) / 2;
      holes = holes.map(H => { const m = H.reduce((s, q) => s + q[0], 0) / H.length; const k = Math.round((mid - m) / TAU); return k ? H.map(q => [q[0] + k * TAU, q[1]]) : H; });
    }
  } else {
    const uc = cutAngle(N.map(l => l.P), W[0].P[0][0]);
    const hs = N.map(l => { const m = l.P.reduce((s, q) => s + q[0], 0) / l.P.length; const k = Math.floor((m - uc) / TAU); return k ? l.P.map(q => [q[0] - k * TAU, q[1]]) : l.P; });
    const vMean = l => l.P.reduce((s, q) => s + q[1], 0) / l.P.length;
    if (W.length >= 2) {
      const sorted = W.slice().sort((a, b) => vMean(a) - vMean(b));
      const A = cutOpen(sorted[0].P, sorted[0].wu, uc), B = cutOpen(sorted[sorted.length - 1].P, sorted[sorted.length - 1].wu, uc);
      if (!A || !B) return null;
      outer = A.concat(B.slice().reverse()); holes = hs;
    } else {
      const l = W[0]; const A = cutOpen(l.P, l.wu, uc); if (!A) return null;
      // the face closes at a pole or apex on the side the loop keeps on its left (material side)
      let vp = null;
      if (vertexPt && !swapped) vp = vertexPt[1];
      else if (M.kind === 'cone' && M.apexV != null) vp = M.apexV;
      else if (M.kind === 'sphere') { const sg = f.sense ? 1 : -1; vp = (l.wu > 0) === (sg > 0) ? Math.PI / 2 : -Math.PI / 2; }
      if (vp == null) return null;
      outer = A.concat([[uc + TAU, vp], [uc, vp]]); holes = hs;
    }
  }
  return { outer, holes, swapped };
}

// ---------- triangulation ----------
function stepFor(r, lo, hi) { // angle step for a radius: chord error about 0.01 mm
  if (!r || r <= 0) return hi;
  const a = 2 * Math.acos(clamp(1 - 0.01 / r, -1, 1));
  return clamp(a, lo, hi);
}

function triangulatePiece(rings, M, swapped, push) {
  const E = globalThis.earcut; const flat = [], holes = [], uv = [];
  rings.forEach((R, i) => {
    let pts = R; if (pts.length > 3 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts = pts.slice(0, -1);
    if (pts.length < 3) return;
    if (i) holes.push(flat.length / 2);
    for (const q of pts) { flat.push(q[0] * (swapped ? M.sv : M.su), q[1] * (swapped ? M.su : M.sv)); uv.push(swapped ? [q[1], q[0]] : q); }
  });
  if (uv.length < 3) return;
  const tri = E(flat, holes);
  push(uv, tri);
}

function faceMesh(f, M, out) {
  const reg = regionOf(f, M); if (!reg) return false;
  const { outer, holes, swapped } = reg;
  const pc = globalThis.polygonClipping;
  const verts = []; const tris = [];
  const push = (uv, tri) => {
    const base = verts.length;
    for (const [u, v] of uv) verts.push({ p: M.map(u, v), n: M.nrm(u, v) });
    for (let i = 0; i < tri.length; i += 3) tris.push([base + tri[i], base + tri[i + 1], base + tri[i + 2]]);
  };
  if (M.kind === 'plane' && !holes.length && outer.length <= 16) { triangulatePiece([outer], M, false, push); }
  else if (M.kind === 'plane') {
    // larger planar faces are cut into cells so the triangles stay compact (long slivers render with speckles)
    let lo0 = Infinity, hi0 = -Infinity, lo1 = Infinity, hi1 = -Infinity;
    for (const q of outer) { lo0 = Math.min(lo0, q[0]); hi0 = Math.max(hi0, q[0]); lo1 = Math.min(lo1, q[1]); hi1 = Math.max(hi1, q[1]); }
    const size = Math.max(hi0 - lo0, hi1 - lo1); const cs = Math.max(size / 10, 4);
    const n0 = Math.max(1, Math.min(12, Math.round((hi0 - lo0) / cs))), n1 = Math.max(1, Math.min(12, Math.round((hi1 - lo1) / cs)));
    const shape = [[outer, ...holes].map(R => R.map(q => [q[0], q[1]]))];
    const d0 = (hi0 - lo0) / n0, d1 = (hi1 - lo1) / n1;
    if (n0 * n1 === 1 || !pc) triangulatePiece([outer, ...holes], M, false, push);
    else for (let i = 0; i < n0; i++) for (let j = 0; j < n1; j++) {
      const a0 = i === 0 ? lo0 - 1e-7 : lo0 + d0 * i, a1 = i === n0 - 1 ? hi0 + 1e-7 : lo0 + d0 * (i + 1);
      const b0 = j === 0 ? lo1 - 1e-7 : lo1 + d1 * j, b1 = j === n1 - 1 ? hi1 + 1e-7 : lo1 + d1 * (j + 1);
      let res; try { res = pc.intersection(shape, [[[a0, b0], [a1, b0], [a1, b1], [a0, b1]]]); } catch (e) { res = null; }
      if (!res) { triangulatePiece([outer, ...holes], M, false, push); i = n0; break; }
      for (const poly of res) triangulatePiece(poly, M, false, push);
    }
  }
  else {
    // cells: angle steps on periodic directions, fixed counts on B-splines; ruled surfaces need no cuts along v
    let lo0 = Infinity, hi0 = -Infinity, lo1 = Infinity, hi1 = -Infinity;
    for (const q of outer) { lo0 = Math.min(lo0, q[0]); hi0 = Math.max(hi0, q[0]); lo1 = Math.min(lo1, q[1]); hi1 = Math.max(hi1, q[1]); }
    const r0 = swapped ? M.rv : M.ru, r1 = swapped ? M.ru : M.rv;
    let n0, n1;
    if (M.kind === 'bspline') { n0 = M.cellsU; n1 = M.cellsV; }
    else {
      n0 = Math.max(1, Math.ceil((hi0 - lo0) / stepFor(r0, 5 * Math.PI / 180, 15 * Math.PI / 180) - 1e-9));
      const curved1 = (M.kind === 'torus' || M.kind === 'sphere');
      n1 = curved1 ? Math.max(1, Math.ceil((hi1 - lo1) / stepFor(r1, 7.5 * Math.PI / 180, 20 * Math.PI / 180) - 1e-9)) : 1;
    }
    const shape = [[outer, ...holes].map(R => R.map(q => [q[0], q[1]]))];
    const d0 = (hi0 - lo0) / n0, d1 = (hi1 - lo1) / n1;
    // a face that is a rectangle in parameter space (bend, wall, corner band) gets a structured grid
    const e0 = 1e-6 * Math.max(1, Math.abs(hi0 - lo0)), e1 = 1e-6 * Math.max(1, Math.abs(hi1 - lo1));
    const rect = !holes.length && outer.every(q => Math.abs(q[0] - lo0) < e0 || Math.abs(q[0] - hi0) < e0 || Math.abs(q[1] - lo1) < e1 || Math.abs(q[1] - hi1) < e1)
      && outer.some(q => Math.abs(q[0] - lo0) < e0) && outer.some(q => Math.abs(q[0] - hi0) < e0) && outer.some(q => Math.abs(q[1] - lo1) < e1) && outer.some(q => Math.abs(q[1] - hi1) < e1)
      && Math.abs(Math.abs(areaOf(outer)) - (hi0 - lo0) * (hi1 - lo1)) < 1e-6 * Math.max(1e-9, (hi0 - lo0) * (hi1 - lo1));
    if (rect) {
      const m0 = Math.max(n0, 1), m1 = Math.max(n1, 1); const uv = [], tri = [];
      for (let j = 0; j <= m1; j++) for (let i = 0; i <= m0; i++) { const a = lo0 + (hi0 - lo0) * i / m0, b = lo1 + (hi1 - lo1) * j / m1; uv.push(swapped ? [b, a] : [a, b]); }
      for (let j = 0; j < m1; j++) for (let i = 0; i < m0; i++) { const k = j * (m0 + 1) + i; tri.push(k, k + 1, k + m0 + 2, k, k + m0 + 2, k + m0 + 1); }
      push(uv, tri);
    }
    else if (n0 * n1 === 1 || !pc) triangulatePiece([outer, ...holes], M, swapped, push);
    else for (let i = 0; i < n0; i++) for (let j = 0; j < n1; j++) {
      const a0 = i === 0 ? lo0 - 1e-7 : lo0 + d0 * i, a1 = i === n0 - 1 ? hi0 + 1e-7 : lo0 + d0 * (i + 1);
      const b0 = n1 === 1 ? lo1 - 1 : (j === 0 ? lo1 - 1e-7 : lo1 + d1 * j), b1 = n1 === 1 ? hi1 + 1 : (j === n1 - 1 ? hi1 + 1e-7 : lo1 + d1 * (j + 1));
      const cell = [[[a0, b0], [a1, b0], [a1, b1], [a0, b1]]];
      let res; try { res = pc.intersection(shape, cell); } catch (e) { res = null; }
      if (!res) { triangulatePiece([outer, ...holes], M, swapped, push); i = n0; break; }
      for (const poly of res) triangulatePiece(poly, M, swapped, push);
    }
  }
  if (!tris.length) return false;
  emit(verts, tris, out);
  return true;
}

function emit(verts, tris, out) {
  const base = out.pos.length / 3;
  for (const v of verts) { out.pos.push(v.p[0], v.p[1], v.p[2]); out.nor.push(v.n[0], v.n[1], v.n[2]); }
  for (const [a, b, c] of tris) {
    const A = verts[a].p, B = verts[b].p, C = verts[c].p; const n = V.cross(V.sub(B, A), V.sub(C, A));
    const avg = V.add(V.add(verts[a].n, verts[b].n), verts[c].n);
    if (V.dot(n, avg) < 0) out.idx.push(base + a, base + c, base + b); else out.idx.push(base + a, base + b, base + c);
  }
}

// last resort: project the loops on their best plane (Newell) and triangulate the raw points
function fallbackFace(f, out) {
  const E = globalThis.earcut; const loops = f.loops.filter(L => L.pts.length >= 3); if (!loops.length) return;
  const L0 = loops.slice().sort((a, b) => b.pts.length - a.pts.length)[0];
  let nx = 0, ny = 0, nz = 0; const P = L0.pts;
  for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nz += (a[0] - b[0]) * (a[1] + b[1]); }
  const n = V.len([nx, ny, nz]) > 1e-12 ? V.norm([nx, ny, nz]) : [0, 0, 1];
  const u = V.norm(V.perp(n)), v = V.cross(n, u);
  const rings = [L0, ...loops.filter(L => L !== L0)];
  const flat = [], holes = [], verts = [];
  rings.forEach((L, i) => { if (i) holes.push(flat.length / 2); for (const p of L.pts) { flat.push(V.dot(p, u), V.dot(p, v)); verts.push({ p, n }); } });
  const tri = E(flat, holes); const tris = []; for (let i = 0; i < tri.length; i += 3) tris.push([tri[i], tri[i + 1], tri[i + 2]]);
  if (tris.length) emit(verts, tris, out);
}

export function tessellate(brep) {
  const out = { pos: [], nor: [], idx: [] }; const brep_faces = [];
  for (const f of brep.faces) {
    const first = out.idx.length / 3; let ok = false;
    try { const M = surfModel(f); if (M) ok = faceMesh(f, M, out); } catch (e) { ok = false; }
    if (!ok) { try { fallbackFace(f, out); } catch (e) { /* leave the face empty */ } }
    brep_faces.push({ first, last: out.idx.length / 3 - 1 });
  }
  return { attributes: { position: { array: new Float32Array(out.pos) }, normal: { array: new Float32Array(out.nor) } }, index: { array: new Uint32Array(out.idx) }, brep_faces };
}
