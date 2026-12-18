// Process selection, progressive-die station plan, forces and cost-vs-volume model.
import * as Mt from './materials.js';
import { G } from './geom2d.js';

export const DEFAULT_RATES = {
  currency: 'USD', laser: 110, turret: 85, brake: 75, press: 120, smallPress: 75, transfer: 180, deburr: 45, roll: 150, fine: 160, hydro: 95,
  years: 5, batchMonths: 1, scrapCredit: null,
};
const MATF = { steel: 1, ahss: 1.4, stainless: 1.3, aluminium: 1, copper: 1, titanium: 1.6 };
const SCRAP = { steel: 0.12, ahss: 0.12, stainless: 0.35, aluminium: 0.35, copper: 0.6, titanium: 0.2 };
const PRESS_STD = [10, 16, 25, 40, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000];

export function summarise(an, design, meas, ctx) {
  const t = ctx.t, mat = ctx.mat;
  const holes = ctx.draw ? ctx.draw.holes.map(h => ({ id: h.id, type: 'round', d: h.d, w: h.d, l: h.d, per: Math.PI * h.d, loc: h.loc })) : meas.holes;
  const bends = design.bends;
  const flat = !bends.length;
  const fb = meas.minRect; const L = Math.max(fb.w, fb.h), W = Math.min(fb.w, fb.h);
  const size3 = an.bbox ? [an.bbox.max[0] - an.bbox.min[0], an.bbox.max[1] - an.bbox.min[1], an.bbox.max[2] - an.bbox.min[2]] : [L, W, t];
  const drawn = ctx.draw || null;
  // bend groups: direction + orientation (parallel / perpendicular)
  const groups = [];
  for (const b of bends) { const ang = Math.atan2(b.dir[1], b.dir[0]); let g = groups.find(g => g.dirn === b.direction && Math.abs(Math.sin(g.ang - ang)) < 0.2); if (g) g.bends.push(b); else groups.push({ dirn: b.direction, ang, bends: [b] }); }
  const sizes = [...new Set(holes.filter(h => h.type === 'round').map(h => Math.round(h.d * 10) / 10))];
  const nonStd = holes.filter(h => h.type !== 'round').length;
  // roll-formable: all bends parallel and running full length
  let rollable = bends.length >= 1 && groups.every(g => Math.abs(Math.sin(g.ang - groups[0].ang)) < 0.05);
  if (rollable) { const lenAlong = Math.max(...bends.map(b => b.length)); rollable = bends.every(b => b.length > 0.95 * lenAlong) && lenAlong > 250; }
  return { t, mat, flat, L, W, area: meas.area, cut: meas.cut, holes, nHoles: holes.length, sizes, nonStd, bends, groups, size3, drawn, rollable, formed: an.formedFraction > 0.02, hemCount: bends.filter(b => b.angle > 135).length };
}

export function stationPlan(S, design, meas, ctx) {
  const st = [];
  const t = S.t; const holes = S.holes;
  if (S.drawn) {
    const dr = S.drawn;
    st.push({ op: 'pierce', name: 'Pilot holes', holes: [] });
    st.push({ op: 'lance', name: 'Lance carrier (hourglass relief)' });
    dr.stages.forEach((s, i) => st.push({ op: 'draw', stage: i, name: i ? `Redraw ${i} (β ${s.beta.toFixed(2)})` : `First draw (β ${s.beta.toFixed(2)})` }));
    st.push({ op: 'restrike', name: 'Restrike radii and flange' });
    const ph = holes.filter(h => h.loc !== 'wall'), wh = holes.filter(h => h.loc === 'wall');
    if (ph.length) st.push({ op: 'pierce', name: 'Pierce holes after drawing', holes: ph.map(h => h.id) });
    if (wh.length) st.push({ op: 'cam', name: 'Cam-pierce side holes', holes: wh.map(h => h.id) });
    st.push({ op: 'cut', name: dr.flangeD ? 'Trim flange and cut off' : 'Trim rim and cut off' });
    return st;
  }
  const pafm = holes.filter(h => design.pafm && design.pafm.has(h.id));
  const normal = holes.filter(h => !pafm.includes(h));
  // split piercing if holes are crowded (web < 3t + 2 mm between punches in one station)
  const crowded = meas.pairs.some(p => p.d < 3 * t + 2);
  st.push({ op: 'pierce', name: 'Pilots and pierce', holes: crowded ? normal.filter((_, i) => i % 2 === 0).map(h => h.id) : normal.map(h => h.id) });
  if (crowded && normal.length > 1) st.push({ op: 'pierce', name: 'Pierce (second set)', holes: normal.filter((_, i) => i % 2 === 1).map(h => h.id) });
  const conc = concaveCorners(meas.shape.outer);
  st.push({ op: 'trim', name: 'Notch and trim outline', part: 1 });
  if (conc > 8) st.push({ op: 'trim', name: 'Trim outline (second step)', part: 2 });
  if (S.drawn) { S.drawn.stages.forEach((s, i) => st.push({ op: 'draw', name: i ? `Redraw ${i} (β ${s.beta.toFixed(2)})` : `First draw (β ${s.beta.toFixed(2)})` })); st.push({ op: 'form', name: 'Restrike / size' }); }
  if (S.groups.length) st.push({ op: 'idle', name: 'Idle' });
  const order = S.groups.slice().sort((a, b) => Math.min(...b.bends.map(x => depthOf(design, x))) - Math.min(...a.bends.map(x => depthOf(design, x))));
  for (const g of order) {
    const big = g.bends.some(b => b.angle > 95);
    if (big) st.push({ op: 'form', name: `Pre-form ${g.dirn} (${g.bends.map(b => b.id + 1).join(', ')})`, bends: g.bends.map(b => b.id), frac: 0.5 });
    st.push({ op: 'form', name: `Form ${g.dirn} bend${g.bends.length > 1 ? 's' : ''} ${g.bends.map(b => b.id + 1).join(', ')}`, bends: g.bends.map(b => b.id), frac: 1 });
    if (g.bends.some(b => b.angle > 135)) st.push({ op: 'form', name: 'Flatten hem', bends: g.bends.map(b => b.id), frac: 1 });
  }
  if (pafm.length) st.push({ op: 'cam', name: 'Cam-pierce after forming', holes: pafm.map(h => h.id) });
  const needRestrike = S.bends.some(b => Mt.springback(S.mat, t, b.R, b.angle).dAng > 3 || b.R < 0.5 * t);
  if (needRestrike) st.push({ op: 'form', name: 'Restrike (angle control)' });
  st.push({ op: 'cut', name: 'Cut-off and eject' });
  return st;
}
function depthOf(design, b) { return design.an.chainOf(b.node).length; }
function concaveCorners(P) { let c = 0; const n = P.length; for (let i = 0; i < n; i++) { const a = P[(i - 1 + n) % n], b = P[i], d = P[(i + 1) % n]; const cr = (b[0] - a[0]) * (d[1] - b[1]) - (b[1] - a[1]) * (d[0] - b[0]); const l1 = Math.hypot(b[0] - a[0], b[1] - a[1]), l2 = Math.hypot(d[0] - b[0], d[1] - b[1]); if (l1 > 0.5 && l2 > 0.5 && cr < -0.3 * l1 * l2) c++; } return c; }

export function forces(S, design, meas, stations) {
  const m = S.mat, t = S.t; const kN = x => x / 1000;
  const holeCut = h => h.per;
  const st = stations.map(s => {
    let F = 0, note = '';
    if (s.op === 'pierce' || s.op === 'cam') { const L = (s.holes || []).reduce((a, id) => a + holeCut(S.holes.find(h => h.id === id)), 0) + (s.name.startsWith('Pilot') ? 2 * Math.PI * Math.max(3, 2 * t) : 0); F = Mt.cutForce(m, t, L) * 1.1; note = `${L.toFixed(0)} mm cut`; }
    else if (s.op === 'trim') { const L = G.perimeter(meas.shape.outer) * (s.part === 2 ? 0.4 : 0.6); F = Mt.cutForce(m, t, L) * 1.1; note = `${L.toFixed(0)} mm cut`; }
    else if (s.op === 'cut' && !S.drawn) { const L = Math.min(S.W, 60) + 2 * t; F = Mt.cutForce(m, t, L) * 1.1; note = 'carrier tabs'; }
    else if (s.op === 'form' && s.bends) { F = s.bends.reduce((a, id) => { const b = S.bends.find(x => x.id === id); const Wd = b.R + 2 * t + 2 * t; return a + Mt.bendForce(m, t, b.length, Wd, 'wipe') * 1.3; }, 0) * (s.frac || 1); note = 'wipe form + pad'; }
    else if (s.op === 'draw' && S.drawn) { const g = S.drawn.stages[s.stage || 0]; F = Math.PI * g.to * t * m.Rm * Math.max(0.3, g.beta - 0.7) + S.drawn.BHF * (s.stage ? 0.5 : 1); note = s.stage ? 'redraw + holder' : 'draw + blank holder'; }
    else if (s.op === 'lance') { const L = Math.PI * S.drawn.Dblank * 0.6; F = Mt.cutForce(m, t, L); note = `${L.toFixed(0)} mm lance`; }
    else if (s.op === 'restrike') { F = 0.6 * Math.PI * S.drawn.d * t * m.Rm; note = 'sizing'; }
    else if (s.op === 'cut' && S.drawn) { const L = Math.PI * (S.drawn.flangeD || S.drawn.d); F = Mt.cutForce(m, t, L) * 1.1; note = `${L.toFixed(0)} mm trim`; }
    else if (s.op === 'form') { F = (S.bends.reduce((a, b) => a + Mt.bendForce(m, t, b.length, b.R + 4 * t, 'wipe'), 0) || 0) * 1.5; note = 'restrike'; }
    return { ...s, F: kN(F), note };
  });
  const total = st.reduce((a, s) => a + s.F, 0) * 1.15; // +15 % strippers / springs
  const tonnes = total / 9.81;
  const press = PRESS_STD.find(p => p >= tonnes * 1.25) || Math.ceil(tonnes * 1.25);
  const brake = S.bends.map(b => { const vd = Mt.pickVDie(m, t, b.R); const F = Mt.bendForce(m, t, b.length, vd.V, 'v'); return { bend: b.id, V: vd.V, F: kN(F), tonnes: F / 9810, perMeter: F / 9810 / (b.length / 1000) }; });
  return { stations: st, totalKN: total, tonnes, press, brake };
}

// ---------- cost model ----------
export function processOptions(S, design, meas, strips, stations, frc, ctx) {
  const R = { ...DEFAULT_RATES, ...(ctx.rates || {}) }; const m = S.mat, t = S.t;
  const S100 = Math.max(0.3, Math.sqrt(S.L * S.W) / 100);
  const fm = MATF[m.group] || 1, ft = 1 + 0.12 * Math.max(0, t - 2);
  const scrapCredit = R.scrapCredit != null ? R.scrapCredit : (SCRAP[m.group] || 0.15);
  const massOf = A => A * t * m.rho * 1e-9; // kg
  const netMass = massOf(S.area);
  const matCost = util => { const gross = netMass / Math.max(0.05, util); return gross * m.price - (gross - netMass) * m.price * scrapCredit; };
  const blankUtil = strips.blank ? strips.blank.best.util : 0.7;
  const progUtil = strips.prog ? strips.prog.best.util : 0.6;
  const sheetUtil = Math.min(0.88, blankUtil + 0.06);
  const v = Mt.laserSpeed(m.cutSpeed, t);
  const nPierce = S.nHoles + 1;
  const laserT = S.cut / v + nPierce * (0.3 + 0.35 * t) + 4;
  const brakeT = S.bends.length ? S.bends.length * 10 + 8 + 0.004 * Math.hypot(S.L, S.W) : 0;
  const deburrT = Math.max(8, 0.02 * S.cut);
  const hits = S.holes.reduce((a, h) => a + (h.type === 'round' ? 1 : Math.ceil(h.per / 6)), 0) + Math.ceil(G.perimeter(meas.shape.outer) / 30);
  const turretT = hits * 0.6 + 6;
  const nGroups = S.groups.length;
  const nSt = stations.length; const nOps = stations.filter(s => s.op !== 'idle').length;
  const pitch = strips.prog ? strips.prog.best.p : S.L;
  const spm = Math.min(120, Math.max(15, 9000 / (pitch + 50))) * (nGroups || S.drawn ? 0.8 : 1);
  const issues = ctx.issues || [];
  const shortFl = issues.some(i => i.code === 'flange-short');
  const specials = S.sizes.filter(d => !STDP.includes(Math.round(d * 10) / 10)).length;
  const out = [];
  const add = (o) => { o.piece = (Vol) => { const batch = Math.max(25, Math.min(20000, Vol / 12)); return o.mat + o.cycle + o.setup / batch; }; o.unit = (Vol) => o.piece(Vol) + o.tool / Math.max(1, Vol * R.years); out.push(o); };
  const drawn = S.drawn;
  const maxLaser = Mt.laserMaxT(m.cutSpeed);
  // 1 laser + brake
  {
    const ok = !drawn && t <= maxLaser && S.L <= 3000 && S.W <= 1500;
    const why = []; if (drawn) why.push('drawn shape cannot be made by cutting and bending'); if (t > maxLaser) why.push(`over ${maxLaser} mm for this material`);
    if (shortFl) why.push('short flanges need special brake tooling');
    add({ id: 'laser', name: S.bends.length ? 'Laser cut + press brake' : 'Laser cutting', ok, why, tool: (S.formed ? 3000 : 0) + (shortFl ? 2500 : 0), mat: matCost(sheetUtil), util: sheetUtil, cycle: laserT * R.laser / 3600 + brakeT * R.brake / 3600 + deburrT * R.deburr / 3600 + (S.formed ? 12 * R.brake / 3600 : 0), setup: 0.2 * R.laser + (S.bends.length ? (0.25 + 0.08 * S.bends.length) * R.brake : 0), times: { laser: laserT, brake: brakeT, deburr: deburrT }, lead: '1–2 weeks', note: 'No hard tooling; best for prototypes and low volumes.' });
  }
  // 2 turret + brake
  {
    const tMax = m.group === 'stainless' ? 4 : m.group === 'titanium' ? 2 : 6;
    const minD = Mt.minPunchDia(m, t); const tooSmall = S.holes.some(h => (h.type === 'round' ? h.d : h.w) < Math.max(minD, 0.8 * t));
    const ok = !drawn && t <= tMax && !tooSmall && S.L <= 2500;
    const why = []; if (drawn) why.push('drawn shape'); if (t > tMax) why.push(`over ${tMax} mm for turret punching`); if (tooSmall) why.push('holes too small to punch');
    add({ id: 'turret', name: S.bends.length ? 'Turret punch + press brake' : 'Turret punching', ok, why, tool: specials * 400 + (S.formed ? 1800 : 0) + (shortFl ? 2500 : 0), mat: matCost(sheetUtil * 0.97), util: sheetUtil * 0.97, cycle: turretT * R.turret / 3600 + brakeT * R.brake / 3600 + deburrT * 0.6 * R.deburr / 3600, setup: 0.4 * R.turret + (S.bends.length ? (0.25 + 0.08 * S.bends.length) * R.brake : 0), times: { turret: turretT, brake: brakeT }, lead: '1–3 weeks', note: `${hits} hits per part; louvers and extrusions possible with forming tools.` });
  }
  // 3 compound die (+ brake if bent)
  {
    const ok = !drawn && S.L <= 600 && t <= 8;
    const why = []; if (S.L > 600) why.push('blank larger than 600 mm'); if (drawn) why.push('drawn shape');
    const tool = (4500 + 3500 * S100 + 120 * S.nHoles) * ft * fm + (shortFl ? 2500 : 0);
    const cyc = (60 / 40 + 2) * R.smallPress / 3600 + brakeT * R.brake / 3600;
    add({ id: 'compound', name: S.bends.length ? 'Compound blanking die + press brake' : 'Compound blanking die', ok, why, tool, mat: matCost(blankUtil), util: blankUtil, cycle: cyc, setup: 0.75 * R.smallPress + (S.bends.length ? (0.25 + 0.08 * S.bends.length) * R.brake : 0), lead: '4–8 weeks', note: 'Blank and pierce in one stroke: flat, accurate, burr on one side.' });
  }
  // 4 line dies (blank die + form dies)
  if (S.bends.length) {
    const ok = !drawn && S.L <= 1200 && t <= 10;
    const tool = ((4000 + 3000 * S100 + 100 * S.nHoles) + nGroups * (3500 + 2500 * S100)) * ft * fm;
    const cyc = (1 + nGroups) * 8 * R.smallPress / 3600;
    add({ id: 'line', name: 'Blanking die + form dies (line)', ok, why: ok ? [] : ['size or draw'], tool, mat: matCost(blankUtil), util: blankUtil, cycle: cyc, setup: (0.5 + 0.5 * nGroups) * R.smallPress, lead: '6–10 weeks', note: `${1 + nGroups} single-station dies, parts moved by hand or robot.` });
  }
  // 5 progressive die
  {
    const stripW = strips.prog ? strips.prog.best.W : S.W;
    const ok = stripW <= 500 && pitch <= 400 && t <= 6 && (!drawn || (drawn.d <= 80 && t <= 2.5));
    const why = []; if (stripW > 500) why.push('strip wider than 500 mm'); if (t > 6) why.push('over 6 mm'); if (drawn && !(drawn.d <= 80 && t <= 2.5)) why.push('draw too large for a strip');
    const tool = (6000 + nSt * (2200 + 3300 * S100)) * ft * fm;
    add({ id: 'prog', name: 'Progressive die', ok, why, tool, mat: matCost(progUtil), util: progUtil, cycle: (60 / spm) * R.press / 3600, setup: 1.5 * R.press, spm, stations: nSt, lead: '10–16 weeks', note: `${nSt} stations at about ${Math.round(spm)} strokes/min on a ${frc.press} t press.` });
  }
  // 6 transfer die
  {
    const ok = t <= 10 && S.L <= 2000;
    const tool = (12000 + nOps * (9000 + 9000 * S100)) * ft * fm;
    const tspm = Math.max(8, Math.min(30, 3000 / (S.L + 50)));
    add({ id: 'transfer', name: 'Transfer die', ok, why: ok ? [] : ['size'], tool, mat: matCost(blankUtil * (drawn ? 0.95 : 1)), util: blankUtil, cycle: (60 / tspm) * R.transfer / 3600, setup: 2.5 * R.transfer, lead: '14–22 weeks', note: `${nOps} operations; suits large or deep-drawn parts the strip cannot carry.` });
  }
  // 7 fine blanking (flat only)
  if (S.flat && !drawn) {
    const ok = t >= 1 && t <= 15 && S.L <= 400;
    add({ id: 'fine', name: 'Fine blanking', ok, why: ok ? [] : ['thickness or size outside 1–15 mm / 400 mm'], tool: ((4500 + 3500 * S100 + 120 * S.nHoles) * 1.9) * ft * fm, mat: matCost(blankUtil * 0.9), util: blankUtil * 0.9, cycle: (60 / 35) * R.fine / 3600, setup: 1.5 * R.fine, lead: '10–14 weeks', note: 'Fully sheared, square edges and tight flatness; choose when edges are functional.' });
  }
  // 8 roll forming
  if (S.rollable) {
    const len = Math.max(...S.bends.map(b => b.length));
    add({ id: 'roll', name: 'Roll forming (pre-punched coil)', ok: true, why: [], tool: (2 * S.bends.length + 4) * 4500 + 8000 + S.nHoles * 150, mat: matCost(0.97), util: 0.97, cycle: (len / 1000 / 15 * 60 + 1.5) * R.roll / 3600, setup: 3 * R.roll, lead: '12–16 weeks', note: 'Constant profile along the length; holes punched in line.' });
  }
  // 9 drawn part extras
  if (drawn) {
    add({ id: 'draw-single', name: 'Single-stage draw dies (hydraulic press)', ok: true, why: [], tool: (5000 + 3000 * S100) * ft * fm + drawn.stages.length * (6000 + 12000 * S100) * ft * fm + (4000 + 2500 * S100) * ft * fm, mat: matCost(blankUtil), util: blankUtil, cycle: (drawn.stages.length + 2) * 10 * R.smallPress / 3600, setup: (0.5 * (drawn.stages.length + 2)) * R.smallPress, lead: '8–12 weeks', note: `Blank, ${drawn.stages.length} draw die(s), trim/pierce die.` });
    add({ id: 'hydro', name: 'Sheet hydroforming / spinning', ok: drawn.d >= 30, why: drawn.d >= 30 ? [] : ['too small'], tool: (3000 + 4000 * S100) * ft, mat: matCost(blankUtil * 0.95), util: blankUtil * 0.95, cycle: 90 * R.hydro / 3600, setup: 1 * R.hydro, lead: '3–6 weeks', note: 'One rigid tool half; slow cycle, good for prototypes and low volume.' });
  }
  return { list: out, rates: R, netMass };
}
const STDP = [1, 1.5, 2, 2.5, 3, 3.2, 3.5, 4, 4.2, 4.5, 5, 5.5, 6, 6.4, 6.5, 6.6, 7, 8, 8.4, 9, 10, 10.5, 11, 12, 13, 14, 15, 16, 17, 18, 20, 22, 25, 28, 30, 32, 35, 38, 40, 45, 50];

export function recommend(opts, volume) {
  const ok = opts.list.filter(o => o.ok);
  const ranked = ok.map(o => ({ o, unit: o.unit(volume) })).sort((a, b) => a.unit - b.unit);
  const best = ranked[0];
  // cost curves and crossovers
  const vols = []; for (let e = 1.7; e <= 6.0001; e += 0.1) vols.push(Math.round(10 ** e));
  const curves = ok.map(o => ({ id: o.id, name: o.name, pts: vols.map(V => [V, o.unit(V)]) }));
  const bestAt = vols.map(V => { let b = null; for (const o of ok) { const u = o.unit(V); if (!b || u < b.u) b = { id: o.id, u }; } return b ? b.id : null; });
  const cross = []; for (let i = 1; i < vols.length; i++) if (bestAt[i] !== bestAt[i - 1]) cross.push({ V: vols[i], from: bestAt[i - 1], to: bestAt[i] });
  return { ranked, best, curves, cross, vols };
}
