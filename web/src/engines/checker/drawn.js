// Axisymmetric drawn parts (cups, flanged cups): blank size, draw radii, holes and the draw plan.
import { V } from './step.js';
import { G } from './geom2d.js';
import * as Mt from './materials.js';

const TAU = Math.PI * 2;
const newellLen = P => { let x = 0, y = 0, z = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; x += (a[1] - b[1]) * (a[2] + b[2]); y += (a[2] - b[2]) * (a[0] + b[0]); z += (a[0] - b[0]) * (a[1] + b[1]); } return Math.hypot(x, y, z) / 2; };

export function drawSetup(an, mat, over = {}) {
  const walls = an.drawnWalls || []; if (!walls.length) return null;
  const t = over.t || an.t;
  const wall = walls.slice().sort((a, b) => b.d * b.h - a.d * a.h)[0];
  const ax = wall.axis; const d = wall.d;
  const radial = p => { const q = V.sub(p, ax.o); const z = V.dot(q, ax.d); return { rho: V.len(V.sub(q, V.mul(ax.d, z))), z }; };
  const faces = an.faces;
  // mid-surface area: mean of the two skins (hole areas added back below)
  const skinA = faces.filter(f => f.skin && f.side === an.sideA), skinB = faces.filter(f => f.skin && f.side !== an.sideA);
  const area = fs => fs.reduce((s, f) => s + (f.area || 0), 0);
  let Amid = (area(skinA) + area(skinB)) / 2;
  // corner radii from tori (punch side: torus inside the wall radius; die side: outside)
  let punchR = null, dieR = null;
  for (const f of faces) if (f.skin && f.kind === 'torus') {
    const tr = f.fit; const inner = tr.r - t / 2 > 0 ? tr.r : tr.r; // minor radius of this skin
    const mid = tr.R < d / 2 ? 'punch' : 'die';
    if (mid === 'punch') punchR = punchR == null ? inner : Math.min(punchR, inner); else dieR = dieR == null ? inner : Math.min(dieR, inner);
  }
  // cut boundaries on side A: loops whose neighbours are all thickness walls
  const isCut = (f, L) => L.edges.length && L.edges.every(oe => oe.e.faces.every(x => x.f === f.idx || !faces[x.f].skin));
  const loops = [];
  for (const f of skinA) for (const L of f.loops) {
    if (!isCut(f, L) || L.pts.length < 3) continue;
    const c = L.pts.reduce((s, p) => V.add(s, p), [0, 0, 0]).map(x => x / L.pts.length);
    const rc = radial(c); const rr = L.pts.map(p => radial(p).rho); const per = L.pts.reduce((s, p, i) => s + V.dist(p, L.pts[(i + 1) % L.pts.length]), 0);
    loops.push({ face: f, L, c, rho: rc.rho, z: rc.z, rMean: rr.reduce((s, x) => s + x, 0) / rr.length, rMax: Math.max(...rr), per, A: f.kind === 'plane' ? newellLen(L.pts) : (per / Math.PI) ** 2 * Math.PI / 4 });
  }
  const centred = loops.filter(l => l.rho < 0.1 * d);
  const trim = centred.sort((a, b) => b.rMean - a.rMean)[0] || null;
  const holes = loops.filter(l => l !== trim).map((l, i) => {
    const dh = l.per / Math.PI; // equivalent diameter
    const loc = l.face.kind === 'plane' ? (l.rho > d / 2 ? 'flange' : 'bottom') : 'wall';
    Amid += l.A; // pierced after drawing: the blank is solid there
    return { id: 'd' + i, loc, d: dh, rho: l.rho, z: l.z, face: l.face.idx, wallFaces: [...new Set(l.L.edges.flatMap(oe => oe.e.faces.map(x => x.f)).filter(x => !faces[x].skin))] };
  });
  // flange: planar side-A face outside the wall
  const flangeFace = skinA.filter(f => f.kind === 'plane' && Math.abs(Math.abs(V.dot(f.n, ax.d)) - 1) < 1e-3).map(f => ({ f, r: f.loops.flatMap(L => L.pts).map(p => radial(p).rho) })).filter(x => Math.min(...x.r) > d / 2 - 1e-6).sort((a, b) => Math.max(...b.r) - Math.max(...a.r))[0] || null;
  const bottomFace = skinA.filter(f => f.kind === 'plane' && Math.abs(Math.abs(V.dot(f.n, ax.d)) - 1) < 1e-3).map(f => ({ f, r: f.loops.flatMap(L => L.pts).map(p => radial(p).rho) })).filter(x => Math.max(...x.r) < d / 2 + 1e-6).sort((a, b) => Math.max(...b.r) - Math.max(...a.r))[0] || null;
  const flangeD = flangeFace ? 2 * Math.max(...flangeFace.r) : null;
  const flangeIn = flangeFace ? Math.min(...flangeFace.r) : null; // start of the die radius on the flange
  const bottomOut = bottomFace ? Math.max(...bottomFace.r) : null; // start of the punch radius on the bottom
  for (const h of holes) {
    if (h.loc === 'flange' && flangeIn != null) { h.toRadius = h.rho - h.d / 2 - flangeIn; h.toEdge = flangeD / 2 - (h.rho + h.d / 2); }
    if (h.loc === 'bottom' && bottomOut != null) { h.toRadius = bottomOut - (h.rho + h.d / 2); h.toEdge = null; }
  }
  // radii changed in the app (one-click fixes) override the model's radii
  const punchR0 = punchR, dieR0 = dieR;
  if (over.punchR != null) { if (punchR0 != null) for (const h of holes) if (h.loc === 'bottom' && h.toRadius != null) h.toRadius -= over.punchR - punchR0; punchR = over.punchR; }
  if (over.dieR != null) { if (dieR0 != null) for (const h of holes) if (h.loc === 'flange' && h.toRadius != null) h.toRadius -= over.dieR - dieR0; dieR = over.dieR; }
  const D0 = Math.sqrt(4 * Amid / Math.PI);
  // earing (planar anisotropy): ear height grows with the radial draw-in of the blank edge
  const { rbar, dr } = Mt.anisotropy(mat);
  const Dout = (flangeD || d + 2 * t);
  const earH = Db => Math.abs(dr) < 0.1 ? 0 : 0.25 * Math.abs(dr) * Math.max(0, (Db - Dout) / 2);
  let trimAllow = Math.max(2 * t, 0.025 * D0); // per side, for ears and an uneven rim
  let Dblank = Math.ceil((D0 + 2 * trimAllow) * 2) / 2;
  if (earH(Dblank) + 0.5 > trimAllow) { trimAllow = earH(Dblank) + 0.5; Dblank = Math.ceil((D0 + 2 * trimAllow) * 2) / 2; }
  const plan = Mt.drawPlan(mat, t, Dblank, d);
  // height of the shell (axial extent of side-A skin)
  let zmin = Infinity, zmax = -Infinity; for (const f of skinA) for (const L of f.loops) for (const p of L.pts) { const z = radial(p).z; zmin = Math.min(zmin, z); zmax = Math.max(zmax, z); }
  const H = zmax - zmin;
  // thinning estimate at the punch radius and earing (planar anisotropy)
  const b1 = plan.stages.length ? plan.stages[0].beta : 1;
  const thin = (0.06 + 0.14 * Math.pow(Math.min(1.2, b1 / plan.b1), 3)) * (1 + 0.3 * Math.max(0, (4 * t - (punchR ?? 4 * t)) / (4 * t)));
  const earing = Math.abs(dr) < 0.1 ? null : { pos: dr > 0 ? '0° and 90° to rolling' : '45° to rolling', h: earH(Dblank) };
  return { t, axis: ax, d, h: wall.h, H, punchR, dieR, punchR0, dieR0, flangeD, D0, Dblank, trimAllow, holes, trimLoop: trim, thin, rbar, dr, earing, wallStrain: Math.log(d / Dblank), ...plan };
}

// design object for a drawn part: the flat blank is a disc
export function drawnDesign(an, dr) {
  const n = 120, r = dr.Dblank / 2; const pts = []; for (let i = 0; i < n; i++) { const a = TAU * i / n; pts.push([r * Math.cos(a), r * Math.sin(a)]); }
  return { t: dr.t || an.t, bends: [], subtree: new Map(), outer: [{ pts, tags: pts.map(() => -1), segs: [] }], inner: [], facePolys: new Map(), an, pafm: new Set(dr.holes.map(h => h.id)), reliefs: [], matId: null, tNew: null, drawn: true };
}

export function drawChecks(dr, ctx, push, SRC) {
  const t = ctx.t, mat = ctx.mat;
  const dMin = Mt.minPunchDia(mat, t);
  const fmt = (x, k = 1) => (Math.round(x * 10 ** k) / 10 ** k).toFixed(k);
  for (const h of dr.holes) {
    const lab = `Hole Ø${fmt(h.d, 2)} in the ${h.loc}`;
    const where = { faces3: h.wallFaces };
    if (h.d < Math.max(dMin, t)) push({ code: 'hole-small', sev: h.d < dMin ? 'major' : 'minor', title: `${lab} is smaller than ${h.d < dMin ? 'the minimum punch' : 'the thickness'}`, detail: `Minimum punchable diameter in ${fmt(t, 2)} mm ${mat.short} is about Ø${fmt(Math.max(dMin, t), 2)}.`, src: SRC.holeDia, where });
    if (h.toRadius != null && h.toRadius < 2 * t) push({ code: 'hole-bend', sev: h.toRadius < t ? 'major' : 'minor', title: `${lab} is ${fmt(h.toRadius, 2)} mm from the ${h.loc === 'flange' ? 'die' : 'punch'} radius`, detail: 'Holes closer than 2 t to the start of a drawn radius distort when the radius is restruck. Keep 2 t or more, or pierce after the restrike.', src: SRC.holeBend, where });
    if (h.toEdge != null && h.toEdge < 2 * t) push({ code: 'hole-edge', sev: h.toEdge < t ? 'major' : 'minor', title: `${lab} is ${fmt(h.toEdge, 2)} mm from the flange edge`, detail: 'Below 2 t the flange edge bulges when the hole is pierced.', src: SRC.holeEdge, where });
    if (h.loc === 'wall') push({ code: 'hole-wall', sev: 'minor', title: `${lab} needs a cam-pierce station`, detail: 'Side holes in a drawn wall are pierced horizontally with a cam after drawing.', src: 'Stamping die practice', where });
  }
  if (dr.stages.length > 1) push({ code: 'draw-stages', sev: dr.stages.length > 2 ? 'major' : 'minor', title: `Draw ratio ${fmt(dr.beta, 2)} needs ${dr.stages.length} draws`, detail: `Blank Ø${fmt(dr.Dblank, 1)} mm onto a Ø${fmt(dr.d, 1)} mm punch. One draw manages about ${fmt(dr.b1, 2)} in ${mat.short} (LDR ${fmt(dr.ldr, 2)} from r̄ = ${fmt(dr.rbar, 2)}); each redraw about ${fmt(dr.bn, 2)}. Each extra draw adds a station and about 10 % to the die cost; a shallower shell or a larger diameter removes draws.`, src: SRC.draw });
  if (dr.relT < 1.5) push({ code: 'draw-wrinkle', sev: dr.relT < 0.5 ? 'major' : 'minor', title: `Thin blank for drawing (100·t/D0 = ${fmt(dr.relT, 2)})`, detail: 'Below about 1.5 the flange wrinkles without a blank holder; below 0.5 even a blank holder needs draw beads and careful pressure control.', src: 'Relative blank thickness 100·t/D0 (wrinkling limit); Siebel blank-holder pressure', fixes: [{ label: 'Plan a blank holder', note: `about ${fmt(dr.pBH, 1)} MPa, ${fmt(dr.BHF / 1000, 0)} kN (Siebel)` }] });
  if (dr.punchR != null && dr.punchR < 4 * t) push({ code: 'draw-radius', sev: dr.punchR < 2 * t ? 'major' : 'minor', title: `Punch radius ${fmt(dr.punchR, 1)} mm is tight (< 4 t)`, detail: 'The bottom corner is where drawn cups tear. Use 4–10 t, or add a restrike to size a small radius after drawing.', src: 'Deep drawing design rules (punch radius 4–10 t)', fixes: [{ label: `Set punch radius ${fmt(Math.ceil(8 * t) / 2, 1)} mm`, mod: { type: 'drawR', which: 'punch', R: Math.ceil(8 * t) / 2 } }] });
  if (dr.dieR != null && dr.dieR < 5 * t) push({ code: 'draw-radius-die', sev: dr.dieR < 3 * t ? 'major' : 'minor', title: `Die radius ${fmt(dr.dieR, 1)} mm is tight (< 5 t)`, detail: 'A small die radius raises the drawing force and can tear the wall. Use 5–10 t; size the final radius with a restrike.', src: 'Deep drawing design rules (die radius 5–10 t)', fixes: [{ label: `Set die radius ${fmt(Math.ceil(10 * t) / 2, 1)} mm`, mod: { type: 'drawR', which: 'die', R: Math.ceil(10 * t) / 2 } }] });
  if (dr.earing) push({ code: 'earing', sev: 'info', title: `Earing expected (Δr = ${fmt(dr.dr, 2)})`, detail: `Planar anisotropy makes ${dr.dr > 0 ? 'four ears at 0° and 90°' : 'four ears at 45°'} to the rolling direction, about ${fmt(dr.earing.h, 1)} mm high. The blank carries ${fmt(dr.trimAllow, 1)} mm a side to trim them off.`, src: 'Earing and planar anisotropy Δr = (r0 + r90 − 2r45)/2' });
  const z = Mt.flcZone(mat, t, -Math.log(1 - dr.thin), 0);
  if (z.zone !== 'safe') push({ code: 'draw-thin', sev: z.zone === 'fail' ? 'critical' : 'major', title: `Thinning at the punch radius about ${fmt(dr.thin * 100, 0)} %`, detail: `Plane-strain point close to FLC0 = ${fmt(Mt.flc0(mat, t) * 100, 0)} %. Reduce the first-draw ratio or increase the punch radius.`, src: SRC.flc });
}
