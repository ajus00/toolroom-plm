// Design model (flat pattern + bends + holes), design modifications (one-click fixes) and design-rule checks.
import { G } from './geom2d.js';
import { kFactorDIN } from './sheet.js';
import * as Mt from './materials.js';
import { drawChecks } from './drawn.js';

const D2R = Math.PI / 180;
const fmt = (x, d = 1) => (Math.round(x * 10 ** d) / 10 ** d).toFixed(d);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const addm = (a, b, k) => [a[0] + b[0] * k, a[1] + b[1] * k];
export const STD_T = [0.5, 0.6, 0.7, 0.75, 0.8, 0.9, 1.0, 1.2, 1.25, 1.5, 1.6, 2.0, 2.5, 3.0, 4.0, 5.0, 6.0, 8.0, 10, 12, 15, 20];
export const STD_PUNCH = [1, 1.5, 2, 2.5, 3, 3.2, 3.4, 3.5, 4, 4.2, 4.3, 4.5, 5, 5.3, 5.5, 6, 6.4, 6.6, 7, 8, 8.4, 9, 10, 10.5, 11, 12, 13, 14, 15, 16, 17, 18, 20, 22, 25, 28, 30, 32, 35, 38, 40, 45, 50];
export const STD_RADII = [0.2, 0.5, 0.6, 0.8, 1, 1.2, 1.5, 1.6, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30];

// ---------- base design from the analysis ----------
export function buildDesign(an) {
  const node = an.unfold.node;
  const bends = an.bends.filter(b => b.flat).map(b => ({ id: b.id, R: b.Ri, R0: b.Ri, angle: b.angle, K: b.Kf, BA: b.BA, BA0: b.BA, length: b.length, dir: b.flat.dir, u: b.flat.u, entry: b.flat.entry, exit: b.flat.exit, parentFace: b.parentFace, childFace: b.childFace, node: b.node, direction: b.direction, sideAInner: b.sideAInner, faces: b.faces, partnerFaces: b.partnerFaces }));
  const subtree = new Map(bends.map(b => [b.id, new Set()]));
  for (const fi of node.keys()) for (const bid of an.chainOf(fi)) if (subtree.has(bid)) subtree.get(bid).add(fi);
  const outer = an.flat.outer.map(L => ({ pts: L.pts, tags: L.tags, segs: L.segs }));
  const inner = an.flat.inner.map((L, i) => ({ id: 'h' + i, pts: L.pts, tags: L.tags, segs: L.segs }));
  const facePolys = new Map();
  for (const [fi, ff] of an.flat.faces) {
    const L = ff.loops.slice().sort((a, b) => Math.abs(b.A) - Math.abs(a.A))[0]; if (!L) continue;
    facePolys.set(fi, { kind: ff.kind, pts: L.A < 0 ? L.pts.slice().reverse() : L.pts });
  }
  // wall faces (3D) of each inner loop for highlighting
  inner.forEach(h => { h.wallFaces = [...new Set(h.segs.map(i => an.flat.bsegs[i].other).filter(x => x != null))]; });
  return { t: an.t, bends, subtree, outer, inner, facePolys, an };
}

// ---------- modifications ----------
// mods: [{type:'bendRadius', bend, R} | {type:'allRadius', R} | {type:'extendFlange', bend, by} | {type:'moveHole', hole, dx, dy}
//        | {type:'resizeHole', hole, d} | {type:'relief', bend, end, w, d} | {type:'pierceAfterForm', hole} | {type:'material', id} | {type:'thickness', t}]
export function applyMods(base, mods0, ctx) {
  const t = ctx.t; const mods = mods0.flat().filter(Boolean);
  const bendMods = new Map();
  for (const m of mods) {
    if (m.type === 'allRadius') for (const b of base.bends) bendMods.set(b.id, m.R);
    if (m.type === 'bendRadius') bendMods.set(m.bend, m.R);
  }
  const bends = base.bends.map(b => {
    const nb = { ...b };
    const R = bendMods.has(b.id) ? bendMods.get(b.id) : b.R0;
    nb.R = R; nb.K = ctx.kOverride != null ? ctx.kOverride : kFactorDIN(R, t);
    nb.BA = b.angle * D2R * (R + nb.K * t);
    const dR = R - b.R0; nb.delta = dR * (b.angle <= 90.01 ? Math.tan(b.angle * D2R / 2) : 1);
    nb.shift = nb.BA - b.BA0 - 2 * nb.delta; nb.scale = b.BA0 > 0 ? nb.BA / b.BA0 : 1; nb.modified = Math.abs(dR) > 1e-9 || Math.abs(nb.BA - b.BA0) > 1e-9;
    return nb;
  });
  const ext = mods.filter(m => m.type === 'extendFlange');
  const nperp = b => [-b.dir[1], b.dir[0]];
  const onLine = (b, line, p) => { const n = nperp(b); const d = Math.abs(dot(sub(p, line[0]), n)); if (d > 1e-3) return false; const z = dot(sub(p, line[0]), b.dir); return z > -1e-3 && z < b.length + 1e-3; };
  const exitSmax = new Map();
  for (const e of ext) { const b = base.bends.find(x => x.id === e.bend); const fp = base.facePolys.get(b.childFace); if (!fp) continue; let smax = -1e18; for (const p of fp.pts) smax = Math.max(smax, dot(sub(p, b.exit[0]), b.u)); exitSmax.set(e.bend, smax); }
  const moveV = (p, fi, isHole) => {
    let d = [0, 0];
    for (const b of bends) {
      if (!b.modified) continue;
      if (base.subtree.get(b.id).has(fi)) { d = addm(d, b.u, b.shift); if (onLine(b, b.exit, p)) d = addm(d, b.u, b.delta); }
      else if (fi === b.node) { const s = dot(sub(p, b.entry[0]), b.u); d = addm(d, b.u, -b.delta + s * (b.scale - 1)); }
      else if (onLine(b, b.entry, p)) d = addm(d, b.u, -b.delta);
    }
    if (!isHole) for (const e of ext) {
      const b = base.bends.find(x => x.id === e.bend); if (!b || fi !== b.childFace) continue;
      const smax = exitSmax.get(e.bend); const s = dot(sub(p, b.exit[0]), b.u); const tol = Math.min(2 * t, 0.3 * smax);
      if (s >= smax - tol) d = addm(d, b.u, e.by);
    }
    return [p[0] + d[0], p[1] + d[1]];
  };
  const mvLoop = (L, isHole) => L.pts.map((p, k) => moveV(p, L.tags[k], isHole));
  let outer = base.outer.map(L => ({ ...L, pts: mvLoop(L, false) }));
  let inner = base.inner.map(L => ({ ...L, pts: mvLoop(L, true) }));
  const facePolys = new Map(); for (const [fi, fp] of base.facePolys) facePolys.set(fi, { ...fp, pts: fp.pts.map(p => moveV(p, fi, false)) });
  // bend lines
  const shiftOf = (fi) => { let d = [0, 0]; for (const b of bends) if (b.modified && base.subtree.get(b.id).has(fi)) d = addm(d, b.u, b.shift); return d; };
  for (const b of bends) {
    const sh = shiftOf(b.node); // bend zone face lies beyond parent bends
    const e0 = b.entry.map(p => [p[0] + sh[0] - b.u[0] * b.delta, p[1] + sh[1] - b.u[1] * b.delta]);
    b.entry = e0; b.exit = e0.map(p => addm(p, b.u, b.BA));
    b.center = [addm(e0[0], b.u, b.BA / 2), addm(e0[1], b.u, b.BA / 2)];
  }
  // hole edits
  const pafm = new Set();
  for (const m of mods) {
    const h = inner.find(x => x.id === m.hole);
    if (m.type === 'moveHole' && h) h.pts = h.pts.map(p => [p[0] + m.dx, p[1] + m.dy]);
    if (m.type === 'resizeHole' && h) { const c = G.centroid(h.pts); const f = G.fitCircle(h.pts); const r0 = f ? f.r : Math.sqrt(Math.abs(G.area(h.pts)) / Math.PI); const k = (m.d / 2) / r0; h.pts = h.pts.map(p => [c[0] + (p[0] - c[0]) * k, c[1] + (p[1] - c[1]) * k]); }
    if (m.type === 'pierceAfterForm') pafm.add(m.hole);
  }
  // reliefs (boolean difference)
  const rel = mods.filter(m => m.type === 'relief');
  const pc = globalThis.polygonClipping;
  if (rel.length && pc) {
    let poly = [outer[0].pts.map(p => [p[0], p[1]]), ...inner.map(h => h.pts.map(p => [p[0], p[1]]))];
    const cuts = rel.map(m => { const b = bends.find(x => x.id === m.bend); if (!b) return null; const out = m.end === 0 ? [-b.dir[0], -b.dir[1]] : b.dir; const E = m.end === 0 ? b.entry[0] : b.entry[1]; const a = addm(E, b.u, -m.d), c = addm(E, b.u, b.BA + 0.01); const r = [addm(a, out, -0.01), addm(a, out, m.w), addm(c, out, m.w), addm(c, out, -0.01)]; return [r]; }).filter(Boolean);
    try {
      const res = pc.difference([poly], ...cuts);
      if (res.length) {
        const best = res.slice().sort((A, B) => Math.abs(G.area(B[0])) - Math.abs(G.area(A[0])))[0];
        const ring = r => { const q = r.slice(); if (q.length > 1 && q[0][0] === q[q.length - 1][0] && q[0][1] === q[q.length - 1][1]) q.pop(); return q; };
        let o = ring(best[0]); if (G.area(o) < 0) o.reverse();
        outer = [{ pts: o, tags: o.map(() => -1), segs: [] }];
        const holes = best.slice(1).map(ring);
        inner = inner.map(h => { const c = G.centroid(h.pts); const mt = holes.find(r => G.inside(c, r)); return mt ? { ...h, pts: G.area(mt) > 0 ? mt.slice().reverse() : mt } : h; });
      }
    } catch (e) { /* keep geometry */ }
  }
  const matMod = mods.filter(m => m.type === 'material').pop();
  const tMod = mods.filter(m => m.type === 'thickness').pop();
  return { ...base, bends, outer, inner, facePolys, pafm, reliefs: rel, matId: matMod ? matMod.id : null, tNew: tMod ? tMod.t : null };
}

// ---------- metrics ----------
export function holeFeature(h) {
  const P = h.pts; const A = Math.abs(G.area(P)); const c = G.centroid(P); const per = G.perimeter(P);
  const f = G.fitCircle(P); const mr = G.minRect(P);
  let type = 'other', d = null;
  if (f && f.err < Math.max(0.02, f.r * 0.02)) { type = 'round'; d = 2 * f.r; }
  else { const w = Math.min(mr.w, mr.h), l = Math.max(mr.w, mr.h); const slotA = (l - w) * w + Math.PI * w * w / 4; if (Math.abs(A - slotA) < 0.03 * A && l > 1.2 * w) type = 'slot'; else if (Math.abs(A - w * l) < 0.03 * A) type = 'rect'; }
  return { id: h.id, pts: P, c, A, per, type, d, w: Math.min(mr.w, mr.h), l: Math.max(mr.w, mr.h), face: mode(h.tags), wallFaces: h.wallFaces || [] };
}
function mode(arr) { const m = new Map(); for (const x of arr || []) m.set(x, (m.get(x) || 0) + 1); let best = null, bc = 0; for (const [k, v] of m) if (v > bc && k >= 0) { bc = v; best = k; } return best; }
const zoneQuad = b => [b.entry[0], b.entry[1], b.exit[1], b.exit[0]];

export function measure(design, ctx) {
  const t = ctx.t;
  const outer = design.outer[0] ? design.outer[0].pts : [];
  const holes = design.inner.map(holeFeature);
  const shape = { outer, holes: design.inner.map(h => h.pts) };
  // flange lengths
  const flanges = [];
  for (const b of design.bends) {
    const res = { bend: b.id };
    for (const side of ['child', 'parent']) {
      const fi = side === 'child' ? b.childFace : b.parentFace; const fp = design.facePolys.get(fi); if (!fp) continue;
      const line = side === 'child' ? b.exit : b.entry; const u = side === 'child' ? b.u : [-b.u[0], -b.u[1]];
      const ds = []; const N = 15;
      for (let k = 0; k < N; k++) { const f = (k + 0.5) / N; const p = [line[0][0] + (line[1][0] - line[0][0]) * f + u[0] * 1e-4, line[0][1] + (line[1][1] - line[0][1]) * f + u[1] * 1e-4]; const d = G.rayHit(p, u, fp.pts); if (isFinite(d)) ds.push(d); }
      ds.sort((a, b) => a - b);
      res[side] = { face: fi, min: ds.length ? ds[0] : null, med: ds.length ? ds[ds.length >> 1] : null, max: ds.length ? ds[ds.length - 1] : 0 };
    }
    flanges.push(res);
  }
  // hole distances
  for (const h of holes) {
    h.edge = outer.length ? G.polyPolyDist(h.pts, outer) : { d: Infinity };
    h.bends = design.bends.map(b => { const q = zoneQuad(b); const crosses = h.pts.some(p => G.inside(p, q)) || q.some(p => G.inside(p, h.pts)); const r = G.polyPolyDist(h.pts, [b.entry[0], b.entry[1]], true, false); const r2 = G.polyPolyDist(h.pts, [b.exit[0], b.exit[1]], true, false); const best = r.d < r2.d ? r : r2; return { bend: b.id, d: crosses ? 0 : best.d, crosses, a: best.a, b: best.b }; });
  }
  const pairs = [];
  for (let i = 0; i < holes.length; i++) for (let j = i + 1; j < holes.length; j++) {
    const A = holes[i], B = holes[j]; const ba = G.bbox(A.pts), bb = G.bbox(B.pts); const gap = Math.max(ba.x0 - bb.x1, bb.x0 - ba.x1, ba.y0 - bb.y1, bb.y0 - ba.y1); if (gap > 3 * t + 2) continue;
    const r = G.polyPolyDist(A.pts, B.pts); pairs.push({ a: A.id, b: B.id, d: r.d, pa: r.a, pb: r.b });
  }
  // local widths (webs and gaps) by ray casting
  const loops = [outer, ...shape.holes];
  const allSegsHit = (p, d) => { let best = Infinity, bn = null, bl = -1; loops.forEach((L, li) => { const n = L.length; for (let i = 0; i < n; i++) { const a = L[i], b = L[(i + 1) % n]; const ex = b[0] - a[0], ey = b[1] - a[1]; const den = d[0] * ey - d[1] * ex; if (Math.abs(den) < 1e-14) continue; const wx = a[0] - p[0], wy = a[1] - p[1]; const tt = (wx * ey - wy * ex) / den, uu = (wx * d[1] - wy * d[0]) / den; if (tt > 1e-6 && uu >= 0 && uu <= 1 && tt < best) { best = tt; bl = li; const L2 = Math.hypot(ex, ey) || 1; bn = [ey / L2, -ex / L2]; } } }); return { d: best, n: bn, loop: bl }; };
  const webs = [], gaps = [];
  const step = Math.max(0.4, t / 2);
  for (let li = 0; li < loops.length; li++) {
    const L = loops[li]; if (L.length < 3) continue;
    const per = G.perimeter(L); const st = Math.max(step, per / 800);
    for (const s of G.resample(L, st)) {
      const nin = [-s.t[1], s.t[0]]; // left normal: into material for CCW outer and CW holes
      const p0 = addm(s.p, nin, 1e-5);
      const hi = allSegsHit(p0, nin); if (isFinite(hi.d) && hi.n && dot(hi.n, nin) > 0.6) webs.push({ d: hi.d, p: s.p, q: addm(s.p, nin, hi.d), loop: li, to: hi.loop });
      if (li === 0) { const nout = [-nin[0], -nin[1]]; const p1 = addm(s.p, nout, 1e-5);
        const ho = allSegsHit(p1, nout); if (isFinite(ho.d) && ho.n && dot(ho.n, nout) < -0.6 && ho.loop === 0) gaps.push({ d: ho.d, p: s.p, q: addm(s.p, nout, ho.d), loop: li }); }
    }
  }
  // reliefs at bend ends
  const reliefs = [];
  for (const b of design.bends) {
    for (const end of [0, 1]) {
      const E = end === 0 ? b.entry[0] : b.entry[1]; const out = end === 0 ? [-b.dir[0], -b.dir[1]] : b.dir;
      const dlt = Math.min(0.25 * t, 0.15);
      const probe = (z, s) => G.insideShape(addm(addm(E, out, z), b.u, s), shape);
      if (!probe(0.02, -dlt)) {
        // void beside the bend end on the parent side: notch or free edge
        let w = null; for (let z = 0.05; z <= Math.max(10 * t, 6); z += Math.max(0.05, t / 20)) if (probe(z, -dlt)) { w = z; break; }
        if (w == null) { reliefs.push({ bend: b.id, end, kind: 'edge' }); continue; }
        let dep = 0; for (let s = dlt; s <= 10 * t; s += Math.max(0.05, t / 20)) { if (probe(w / 2, -s)) { dep = s; break; } }
        reliefs.push({ bend: b.id, end, kind: 'relief', w, depth: dep, at: addm(E, out, w / 2) });
      } else {
        // check whether flange (child) side also continues: then the bend may be split, no relief needed
        reliefs.push({ bend: b.id, end, kind: 'none', at: E });
      }
    }
  }
  // flat overlap between faces (non-adjacent)
  const overlaps = [];
  const fpl = [...design.facePolys.entries()];
  for (let i = 0; i < fpl.length; i++) for (let j = i + 1; j < fpl.length; j++) {
    const [fa, A] = fpl[i], [fb, B] = fpl[j]; if (A.pts.length < 3 || B.pts.length < 3) continue;
    const ba = G.bbox(A.pts), bb = G.bbox(B.pts); if (ba.x1 < bb.x0 + 1e-3 || bb.x1 < ba.x0 + 1e-3 || ba.y1 < bb.y0 + 1e-3 || bb.y1 < ba.y0 + 1e-3) continue;
    const ca = G.centroid(A.pts), cb = G.centroid(B.pts);
    // sample a few interior points of the smaller polygon
    const [S, O] = Math.abs(G.area(A.pts)) < Math.abs(G.area(B.pts)) ? [A, B] : [B, A];
    const bs = G.bbox(S.pts); let hits = 0, tot = 0;
    for (let ix = 1; ix < 6; ix++) for (let iy = 1; iy < 6; iy++) { const p = [bs.x0 + bs.w * ix / 6, bs.y0 + bs.h * iy / 6]; if (!G.inside(p, S.pts)) continue; tot++; if (G.inside(p, O.pts) && G.distToPoly(p, O.pts) > 0.05 && G.distToPoly(p, S.pts) > 0.05) hits++; }
    if (hits) overlaps.push({ a: fa, b: fb, p: G.inside(ca, B.pts) ? ca : cb });
  }
  const area = Math.abs(G.area(outer)) - design.inner.reduce((s, h) => s + Math.abs(G.area(h.pts)), 0);
  const cut = G.perimeter(outer) + design.inner.reduce((s, h) => s + G.perimeter(h.pts), 0);
  return { holes, pairs, flanges, webs, gaps, reliefs, overlaps, area, cut, bbox: G.bbox(outer), minRect: G.minRect(outer), shape };
}

// ---------- checks ----------
const SRC = {
  holeDia: 'Protolabs sheet metal design guidelines; The Fabricator (minimum hole = thickness); punch stress 4τt/d',
  holeEdge: 'Common DFM practice: hole edge to part edge at least 1 t, preferably 2 t (bulging); Protolabs hole-to-edge spacing',
  holeHole: 'Common DFM practice: web between holes at least 1 t, preferably 2 t',
  holeBend: 'The Fabricator: hole edges at least 2 t from the start of the bend radius; slots 2.5 t + R',
  flange: 'Protolabs: flange at least 4 t; The Fabricator (Benson): minimum flange about 70 % of the V-die opening',
  relief: 'The Fabricator: bend relief at least t + R long; relief width at least t (common CAD default)',
  radius: 'Datsko–Yang: Rmin/t = 50/RA − 1; material bend tables; grain direction factor',
  web: 'Punching/laser DFM: webs and tabs at least 1–1.5 t; notches at least t wide (Protolabs)',
  spring: 'Kalpakjian springback model Ri/Rf = 4x³ − 3x + 1 with x = RiY/(Et)',
  draw: 'Limiting draw ratio LDR = exp(0.74·√((1+r̄)/2)) (Hosford & Caddell); Kalpakjian draw force; Siebel blank holder pressure',
  flc: 'Keeler–Brazier FLC0 = (23.3 + 14.13 t)·n/0.21; constant-thinning left side, slope 0.6 right side',
};
export { SRC };

export function runChecks(design, meas, ctx) {
  const { t, mat } = ctx; const issues = [];
  const push = (o) => { o.id = o.id || (o.code + '-' + issues.length); issues.push(o); };
  const an = design.an;
  if (!an.isSheet) { push({ code: 'not-sheet', sev: 'critical', title: 'Not a sheet metal part', detail: an.reason, src: '' }); return issues; }
  // thickness standard
  const stdT = STD_T.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a));
  if (Math.abs(stdT - t) > 0.02) push({ code: 'thick-std', sev: 'minor', title: `Non-standard thickness ${fmt(t, 2)} mm`, detail: `Stock sheet and coil come in standard gauges. The nearest standard is ${stdT} mm; a custom gauge adds cost and lead time.`, src: 'Supplier standard sizes (EN 10131)', fixes: [{ label: `Use ${stdT} mm`, mod: { type: 'thickness', t: stdT } }] });
  // radii
  const radii = [...new Set(design.bends.map(b => Math.round(b.R * 100) / 100))];
  const rdAng = ctx.rdAngle; // rolling direction in flat (radians) or null
  for (const b of design.bends) {
    const par = rdAng != null ? Math.abs(Math.cos(Math.atan2(b.dir[1], b.dir[0]) - rdAng)) > 0.707 : false;
    const lim = Mt.bendLimits(mat, t, par);
    const where = { bend: b.id, p2: b.center ? b.center[0] : b.entry[0], faces3: b.faces };
    if (b.R < lim.Rmin - 1e-6) {
      const Rn = STD_RADII.find(r => r >= lim.Rmin - 1e-9) || lim.Rmin;
      const eo = Mt.outerStrain(b.R, t, b.K);
      push({ code: 'bend-crack', sev: 'major', title: `Bend ${b.id + 1}: radius ${fmt(b.R, 2)} mm is below the minimum for ${mat.short}`, detail: `Outer-fibre strain ${fmt(eo * 100, 0)} % at R/t = ${fmt(b.R / t, 2)}. Minimum R/t ${fmt(lim.ratio, 2)}${par ? ' (bend line parallel to rolling direction)' : ''}, so the outside of the bend is likely to crack.`, src: SRC.radius, where, fixes: [{ label: `Set R = ${Rn} mm`, mod: { type: 'bendRadius', bend: b.id, R: Rn } }] });
    } else if (b.R < 0.5 * t && b.angle < 150) {
      push({ code: 'bend-sharp', sev: 'minor', title: `Bend ${b.id + 1}: sharp radius ${fmt(b.R, 2)} mm`, detail: `R < 0.5 t needs bottoming or coining (3–5× the air-bend force) and marks the outside. Air bending gives about ${fmt(Mt.pickVDie(mat, t, b.R).RairMin, 1)} mm naturally.`, src: SRC.radius, where, fixes: [{ label: `Set R = ${roundStd(Math.max(t, Mt.pickVDie(mat, t, b.R).RairMin))} mm`, mod: { type: 'bendRadius', bend: b.id, R: roundStd(Math.max(t, Mt.pickVDie(mat, t, b.R).RairMin)) } }] });
    }
    if (b.R > 10 * t && b.R > 6) push({ code: 'bend-large', sev: 'minor', title: `Bend ${b.id + 1}: large radius ${fmt(b.R, 1)} mm`, detail: 'Radii above about 10 t need bump bending or a special radius punch and spring back strongly.', src: SRC.spring, where });
    // springback
    const sp = Mt.springback(mat, t, b.R, b.angle);
    if (sp.dAng > 4) push({ code: 'springback', sev: 'minor', title: `Bend ${b.id + 1}: springback about ${fmt(sp.dAng, 1)}°`, detail: `Overbend to ${fmt(b.angle + sp.over, 1)}° or restrike. Large springback makes the ±1° angle tolerance hard to hold.`, src: SRC.spring, where });
    if (b.angle > 135) push({ code: 'hem', sev: 'info', title: `Bend ${b.id + 1}: ${fmt(b.angle, 0)}° (hem or closed bend)`, detail: 'Needs two operations (pre-bend with an acute die, then flatten) or a hemming station.', src: 'Press brake hemming practice', where });
    if (par && b.R >= lim.Rmin - 1e-6 && b.R < 1.5 * lim.Rmin) push({ code: 'grain', sev: 'minor', title: `Bend ${b.id + 1} runs parallel to the rolling direction`, detail: 'With this nesting the bend line follows the grain, which lowers ductility on the outside of the bend. Rotate the blank or increase the radius.', src: SRC.radius, where });
  }
  if (radii.length > 1) {
    const most = radii.map(r => [r, design.bends.filter(b => Math.abs(b.R - r) < 0.01).length]).sort((a, b) => b[1] - a[1])[0][0];
    const ok = Mt.bendLimits(mat, t, false).Rmin <= most + 1e-9;
    push({ code: 'radii-mixed', sev: 'minor', title: `${radii.length} different bend radii`, detail: `Radii ${radii.join(', ')} mm need ${radii.length} punch/die set-ups. Using one radius saves a tool change on the press brake and a station design in a die.`, src: 'Tooling standardisation', fixes: ok ? [{ label: `Use R = ${most} mm for all`, mod: { type: 'allRadius', R: most } }] : [] });
  }
  // flange length
  for (const f of meas.flanges) {
    const b = design.bends.find(x => x.id === f.bend); const vd = Mt.pickVDie(mat, t, b.R);
    const minFl = Math.max(4 * t, 0.7 * vd.V);
    const sb = (b.R + t) * (b.angle <= 90.01 ? Math.tan(b.angle * D2R / 2) : 1);
    for (const side of ['child', 'parent']) {
      const s = f[side]; if (!s || s.med == null) continue;
      const oml = s.med + sb;
      if (oml < minFl - 1e-6) {
        const by = Math.ceil((minFl - oml) * 10) / 10;
        const leaf = side === 'child' && !design.bends.some(c => c.parentFace === b.childFace);
        push({ code: 'flange-short', sev: oml < 0.5 * minFl ? 'major' : 'major', title: `Bend ${b.id + 1}: flange ${fmt(oml, 1)} mm is too short`, detail: `Measured to the outside of the bend. The ${vd.V} mm V-die that suits R ${fmt(b.R, 1)} mm needs about ${fmt(minFl, 1)} mm (max of 4 t and 0.7 V), or the flange falls into the die.`, src: SRC.flange, where: { bend: b.id, p2: side === 'child' ? b.exit[0] : b.entry[0], faces3: [s.face] }, fixes: leaf ? [{ label: `Lengthen flange by ${fmt(by, 1)} mm`, mod: { type: 'extendFlange', bend: b.id, by } }] : [{ label: 'Form in a die instead (wipe/pad)', mod: null, note: 'Short flanges can be wipe-formed in a stamping die where a press brake cannot hold them.' }] });
      }
    }
  }
  // holes
  const dMinPunch = Mt.minPunchDia(mat, t);
  for (const h of meas.holes) {
    const where = { hole: h.id, p2: h.c, faces3: h.wallFaces };
    const sizeTxt = holeLabel(h);
    const minDim = h.type === 'round' ? h.d : h.w;
    if (minDim < dMinPunch) push({ code: 'hole-small', sev: 'major', title: `${sizeTxt} is too small to punch`, detail: `Punch stress 4τt/d would exceed about 1 800 MPa below Ø${fmt(dMinPunch, 2)} mm in ${fmt(t, 2)} mm ${mat.short}. Laser-cut it or enlarge it.`, src: SRC.holeDia, where, fixes: h.type === 'round' ? [{ label: `Enlarge to Ø${stdPunch(Math.max(t, dMinPunch))}`, mod: { type: 'resizeHole', hole: h.id, d: stdPunch(Math.max(t, dMinPunch)) } }] : [] });
    else if (minDim < t - 1e-6) push({ code: 'hole-lt-t', sev: 'minor', title: `${sizeTxt} is smaller than the thickness`, detail: 'Holes smaller than t wear punches quickly and may not be accepted for punching; laser is fine.', src: SRC.holeDia, where, fixes: h.type === 'round' ? [{ label: `Enlarge to Ø${stdPunch(t)}`, mod: { type: 'resizeHole', hole: h.id, d: stdPunch(t) } }] : [] });
    if (h.type === 'round' && !STD_PUNCH.some(d => Math.abs(d - h.d) < 0.051)) { const sd = stdPunch(h.d); push({ code: 'hole-std', sev: 'info', title: `Hole Ø${fmt(h.d, 2)} is not a common punch size`, detail: `A standard Ø${sd} punch is cheaper and faster to source than a special.`, src: 'Turret and die punch catalogues', where, fixes: [{ label: `Use Ø${sd}`, mod: { type: 'resizeHole', hole: h.id, d: sd } }] }); }
    // edge distance
    if (h.edge.d < 2 * t - 1e-6) {
      const sev = h.edge.d < t ? 'major' : 'minor';
      const { need, dir } = solveMove(h.pts, outer => G.polyPolyDist(outer, meas.shape.outer).d, h.edge.a && h.edge.b && Math.hypot(h.edge.a[0] - h.edge.b[0], h.edge.a[1] - h.edge.b[1]) > 1e-9 ? norm2(sub(h.edge.a, h.edge.b)) : norm2(sub(h.c, h.edge.b || h.c)), 2 * t + 0.02, h.edge.d);
      push({ code: 'hole-edge', sev, title: `${sizeTxt} is ${fmt(h.edge.d, 2)} mm from the edge`, detail: `Web to the part edge is ${fmt(h.edge.d / t, 2)} t; below 1 t the edge bulges and the punch may break, 2 t is recommended.`, src: SRC.holeEdge, where: { ...where, line: [h.edge.a, h.edge.b] }, fixes: [{ label: `Move ${fmt(need, 1)} mm inward`, mod: { type: 'moveHole', hole: h.id, dx: dir[0] * need, dy: dir[1] * need } }] });
    }
    // bend distance
    for (const hb of h.bends) {
      const b = design.bends.find(x => x.id === hb.bend);
      const need = h.type === 'round' ? 2 * t : 2.5 * t + b.R;
      if (hb.crosses) {
        const pafmOk = design.pafm.has(h.id);
        push({ code: 'hole-crosses-bend', sev: pafmOk ? 'info' : 'critical', title: `${sizeTxt} crosses bend ${b.id + 1}`, detail: pafmOk ? 'Accepted: pierced after forming (cam station).' : 'A cut-out inside the bend zone deforms into an oval and the bend line becomes uneven. Move it clear of the bend or extend it into a deliberate relief slot.', src: SRC.holeBend, where: { ...where, bend: b.id }, fixes: pafmOk ? [] : [(() => { const mv = moveAwayMod(h, b, need); return { label: `Move ${fmt(mv.by, 1)} mm clear of the bend`, mod: mv.mod }; })(), { label: 'Pierce after forming', mod: { type: 'pierceAfterForm', hole: h.id } }] });
      } else if (hb.d < need - 1e-6) {
        const pafmOk = design.pafm.has(h.id);
        push({ code: 'hole-bend', sev: pafmOk ? 'info' : hb.d < 1.5 * t ? 'major' : 'minor', title: `${sizeTxt} is ${fmt(hb.d, 2)} mm from bend ${b.id + 1}`, detail: pafmOk ? 'Accepted: pierced after forming, which adds a cam-pierce station.' : `Holes closer than ${fmt(need, 1)} mm (${h.type === 'round' ? '2 t' : '2.5 t + R'}) to the start of the bend radius stretch into ovals during bending.`, src: SRC.holeBend, where: { ...where, bend: b.id, line: [hb.a, hb.b] }, fixes: pafmOk ? [] : [(() => { const mv = moveAwayMod(h, b, need + 0.05); return { label: `Move ${fmt(mv.by, 1)} mm away`, mod: mv.mod }; })(), { label: 'Pierce after forming', mod: { type: 'pierceAfterForm', hole: h.id } }] });
      }
    }
  }
  for (const pr of meas.pairs) if (pr.d < 2 * t - 1e-6) {
    const A = meas.holes.find(h => h.id === pr.a), B = meas.holes.find(h => h.id === pr.b);
    const { need, dir } = solveMove(B.pts, P => G.polyPolyDist(P, A.pts).d, Math.hypot(pr.pb[0] - pr.pa[0], pr.pb[1] - pr.pa[1]) > 1e-9 ? norm2(sub(pr.pb, pr.pa)) : norm2(sub(B.c, A.c)), 2 * t + 0.02, pr.d);
    push({ code: 'hole-hole', sev: pr.d < t ? 'major' : 'minor', title: `Holes ${pr.a.slice(1)} and ${pr.b.slice(1)} are ${fmt(pr.d, 2)} mm apart`, detail: `The web between them is ${fmt(pr.d / t, 2)} t; below 1 t it distorts and tears, 2 t is recommended.`, src: SRC.holeHole, where: { hole: B.id, p2: [(pr.pa[0] + pr.pb[0]) / 2, (pr.pa[1] + pr.pb[1]) / 2], line: [pr.pa, pr.pb], faces3: [...A.wallFaces, ...B.wallFaces] }, fixes: [{ label: `Move hole ${pr.b.slice(1)} by ${fmt(need, 1)} mm`, mod: { type: 'moveHole', hole: B.id, dx: dir[0] * need, dy: dir[1] * need } }] });
  }
  // reliefs
  for (const r of meas.reliefs) {
    const b = design.bends.find(x => x.id === r.bend);
    const w = Math.max(t, 0.5), dep = Math.round((0.5 * t + 0.25) * 10) / 10;
    if (r.kind === 'none') push({ code: 'relief-missing', sev: 'major', title: `Bend ${b.id + 1}: no bend relief at ${r.end ? 'end' : 'start'}`, detail: `The bend stops inside a wider flange, so the material at the bend end tears or bulges. Add a relief at least ${fmt(w, 1)} mm wide (t) that runs past the bend zone.`, src: SRC.relief, where: { bend: b.id, p2: r.at, faces3: b.faces }, fixes: [{ label: `Add ${fmt(w, 1)} × ${fmt(dep, 1)} mm relief`, mod: { type: 'relief', bend: b.id, end: r.end, w, d: dep } }] });
    else if (r.kind === 'relief' && (r.w < 0.5 * t || r.depth < 0.1)) push({ code: 'relief-small', sev: 'minor', title: `Bend ${b.id + 1}: relief is small`, detail: `Relief ${fmt(r.w, 2)} mm wide, reaching ${fmt(r.depth, 2)} mm past the bend line. Recommended: width ≥ t, reaching ≥ 0.5 t past the bend zone.`, src: SRC.relief, where: { bend: b.id, p2: r.at, faces3: b.faces } });
  }
  // webs and gaps
  const minWeb = meas.webs.filter(w => w.loop === 0 && w.to === 0).reduce((a, w) => (w.d < a.d ? w : a), { d: Infinity });
  if (minWeb.d < t - 1e-6) push({ code: 'web-narrow', sev: 'major', title: `Narrow web ${fmt(minWeb.d, 2)} mm`, detail: `Material strips narrower than t (${fmt(t, 2)} mm) twist when punched and overheat when laser cut.`, src: SRC.web, where: { p2: minWeb.p, line: [minWeb.p, minWeb.q] } });
  else if (minWeb.d < 1.5 * t - 1e-6) push({ code: 'web-narrow', sev: 'minor', title: `Narrow web ${fmt(minWeb.d, 2)} mm`, detail: 'Webs under 1.5 t need care: expect slight distortion when punching.', src: SRC.web, where: { p2: minWeb.p, line: [minWeb.p, minWeb.q] } });
  const minGap = meas.gaps.reduce((a, w) => (w.d < a.d ? w : a), { d: Infinity });
  if (minGap.d < t - 1e-6) push({ code: 'gap-narrow', sev: minGap.d < 0.5 * t ? 'major' : 'minor', title: `Narrow slot or notch ${fmt(minGap.d, 2)} mm`, detail: `Openings narrower than t need fragile punches; laser kerf is about 0.2 mm, so laser cutting can make them.`, src: SRC.web, where: { p2: minGap.p, line: [minGap.p, minGap.q] } });
  // overlaps
  if (!ctx.draw) for (const o of meas.overlaps) push({ code: 'flat-overlap', sev: 'critical', title: 'Flat pattern overlaps itself', detail: 'Two flanges occupy the same material in the flat, so the part cannot be cut from one blank. Add a corner relief or gap, or split the part.', src: 'Unfolding check', where: { p2: o.p, faces3: [o.a, o.b] } });
  // U channel
  for (const b of design.bends) for (const c of design.bends) {
    if (c.id <= b.id || b.parentFace !== c.parentFace || b.direction !== c.direction) continue;
    if (Math.abs(b.dir[0] * c.dir[0] + b.dir[1] * c.dir[1]) < 0.99) continue;
    const w = Math.abs(dot(sub(c.entry[0], b.entry[0]), [-b.dir[1], b.dir[0]]));
    const fb = meas.flanges.find(f => f.bend === b.id)?.child?.max || 0, fc = meas.flanges.find(f => f.bend === c.id)?.child?.max || 0;
    if (Math.max(fb, fc) > w && w > 0) push({ code: 'u-narrow', sev: 'minor', title: `Bends ${b.id + 1} and ${c.id + 1} form a deep U (${fmt(w, 1)} mm wide, ${fmt(Math.max(fb, fc), 1)} mm deep)`, detail: 'Flanges taller than the channel width hit a standard punch on the second bend; it needs a gooseneck punch or a die-formed U.', src: 'Press brake tooling clearance', where: { bend: c.id, p2: c.entry[0] } });
  }
  // formed / drawn
  if (an.formedFraction > 0.02 && !ctx.draw) push({ code: 'formed', sev: 'info', title: 'Formed (non-developable) features present', detail: `${fmt(an.formedFraction * 100, 0)} % of the surface is stretched or drawn (emboss, bead or draw). These need forming dies; the flat blank shown is approximate.`, src: SRC.flc });
  if (ctx.draw) drawChecks(ctx.draw, ctx, push, SRC);
  if (!ctx.draw) for (const w of an.warnings || []) push({ code: w.code, sev: w.code === 'unfold-partial' || w.code === 'flat-multi' ? 'major' : 'info', title: w.text.split(';')[0], detail: w.text, src: 'Geometry check' });
  const order = { critical: 0, major: 1, minor: 2, info: 3 };
  const merged = mergeSame(issues);
  merged.sort((a, b) => order[a.sev] - order[b.sev]);
  merged.forEach((x, n) => { x.id = x.code + '-' + n; });
  return merged;
}

// find the shift along dir that brings dist(P moved) up to target (secant iterations)
function solveMove(P, distFn, dir, target, d0) {
  let k = Math.max(0.05, target - d0);
  for (let it = 0; it < 6; it++) { const Q = P.map(p => [p[0] + dir[0] * k, p[1] + dir[1] * k]); const d = distFn(Q); if (d >= target - 1e-3) break; k += Math.max(0.02, (target - d) * 1.1); }
  return { need: Math.ceil(k * 20) / 20, dir };
}
function norm2(v) { const L = Math.hypot(v[0], v[1]) || 1; return [v[0] / L, v[1] / L]; }
function stdPunch(d) { return STD_PUNCH.find(x => x >= d - 1e-9) || Math.ceil(d); }
function roundStd(r) { return STD_RADII.reduce((a, b) => (Math.abs(b - r) < Math.abs(a - r) ? b : a)); }
function moveAwayMod(h, b, need) {
  // move perpendicular to the bend line so the hole ends up `need` clear of the bend zone [0, BA] (s measured from the entry line)
  const ss = h.pts.map(p => dot(sub(p, b.entry[0]), b.u)); const smin = Math.min(...ss), smax = Math.max(...ss), sc = (smin + smax) / 2;
  const by = sc >= b.BA / 2 ? b.BA + need - smin : smax + need; const dir = sc >= b.BA / 2 ? b.u : [-b.u[0], -b.u[1]];
  return { by, mod: { type: 'moveHole', hole: h.id, dx: dir[0] * by, dy: dir[1] * by } };
}
export function holeLabel(h) {
  if (h.type === 'round') return `Hole Ø${fmt(h.d, 2)}`;
  if (h.type === 'slot') return `Slot ${fmt(h.w, 1)} × ${fmt(h.l, 1)}`;
  return `Cut-out ${fmt(h.w, 1)} × ${fmt(h.l, 1)}`;
}
// merge identical findings (same rule, same title), e.g. four identical holes
function mergeSame(issues) {
  const out = [], byKey = new Map();
  for (const i of issues) {
    const k = i.code + '|' + i.title; const g = byKey.get(k);
    if (!g) { const c = { ...i, count: 1, wheres: i.where ? [i.where] : [] }; byKey.set(k, c); out.push(c); continue; }
    g.count++; if (i.where) g.wheres.push(i.where);
    if (g.fixes && i.fixes) g.fixes = g.fixes.map((f, n) => { const o = i.fixes[n]; if (!o || o.label !== f.label || !f.mod || !o.mod) return f; return { ...f, mod: [].concat(f.mod, o.mod) }; });
  }
  for (const g of out) if (g.count > 1) { g.where = { ...g.where, faces3: [...new Set(g.wheres.flatMap(w => w.faces3 || []))] }; const t0 = g.title; g.title = t0.replace(/^(Hole|Slot|Cut-out) /, (m, w) => `${g.count} ${w.toLowerCase()}s `); if (g.title !== t0) g.title = g.title.replace(' is ', ' are ').replace(' crosses ', ' cross '); else g.title = `${t0} (${g.count}×)`; }
  return out;
}

export function verdict(issues) {
  const c = issues.filter(i => i.sev === 'critical').length, M = issues.filter(i => i.sev === 'major').length, m = issues.filter(i => i.sev === 'minor').length;
  const score = Math.max(0, 100 - 25 * c - 10 * M - 3 * m);
  const label = c ? 'Not manufacturable as designed' : M ? 'Manufacturable with changes' : m ? 'Manufacturable, minor improvements' : 'Manufacturable';
  const tone = c ? 'bad' : M ? 'warn' : 'good';
  return { score, label, tone, c, M, m };
}
