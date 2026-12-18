// Material data (typical values, replace with mill-certificate data) and forming physics.
// Units: MPa, GPa, mm, kg/m3, USD/kg.
export const MATERIALS = [
  { id: 'dc01', short: 'DC01', name: 'DC01 cold-rolled mild steel', group: 'steel', E: 210, nu: 0.3, Rp: 210, Rm: 330, A: 0.33, n: 0.18, r: [1.4, 1.0, 1.6], RA: 65, rho: 7850, price: 0.95, m: 0.012, shear: 0.78, air: 0.16, rmin: [[3, 0], [6, 0.5], [99, 1]], cutSpeed: 'ms', clear: 0.07 },
  { id: 'dc04', short: 'DC04', name: 'DC04 deep-drawing steel', group: 'steel', E: 210, nu: 0.3, Rp: 170, Rm: 310, A: 0.40, n: 0.21, r: [1.8, 1.4, 2.1], RA: 70, rho: 7850, price: 1.0, m: 0.013, shear: 0.78, air: 0.15, rmin: [[3, 0], [6, 0.5], [99, 1]], cutSpeed: 'ms', clear: 0.06 },
  { id: 'dc06', short: 'DC06', name: 'DC06 IF extra-deep-drawing steel', group: 'steel', E: 210, nu: 0.3, Rp: 140, Rm: 290, A: 0.44, n: 0.23, r: [2.0, 1.7, 2.5], RA: 72, rho: 7850, price: 1.08, m: 0.014, shear: 0.78, air: 0.15, rmin: [[3, 0], [6, 0.5], [99, 1]], cutSpeed: 'ms', clear: 0.06 },
  { id: 'dx51', short: 'DX51D', name: 'DX51D+Z galvanised steel', group: 'steel', E: 210, nu: 0.3, Rp: 250, Rm: 340, A: 0.26, n: 0.17, r: [1.0, 1.0, 1.3], RA: 60, rho: 7850, price: 1.1, m: 0.012, shear: 0.78, air: 0.16, rmin: [[3, 0.5], [6, 1], [99, 1.5]], cutSpeed: 'ms', clear: 0.07 },
  { id: 's355mc', short: 'S355MC', name: 'S355MC high-strength low-alloy steel', group: 'steel', E: 210, nu: 0.3, Rp: 380, Rm: 480, A: 0.22, n: 0.14, r: [0.9, 1.0, 1.0], RA: 55, rho: 7850, price: 0.98, m: 0.010, shear: 0.78, air: 0.18, rmin: [[3, 0.5], [6, 1], [99, 1.5]], cutSpeed: 'ms', clear: 0.08 },
  { id: 'dp600', short: 'DP600', name: 'DP600 dual-phase steel', group: 'ahss', E: 210, nu: 0.3, Rp: 380, Rm: 620, A: 0.20, n: 0.16, r: [0.8, 0.9, 1.0], RA: 45, rho: 7850, price: 1.25, m: 0.009, shear: 0.75, air: 0.20, rmin: [[3, 1], [6, 1.5], [99, 2]], cutSpeed: 'ms', clear: 0.11, flc0: 0.25 },
  { id: 'ss304', short: '304 stainless', name: '1.4301 / 304 stainless (annealed)', group: 'stainless', E: 195, nu: 0.29, Rp: 290, Rm: 620, A: 0.50, n: 0.40, r: [1.0, 1.1, 0.9], RA: 65, rho: 7900, price: 3.2, m: 0.010, shear: 0.80, air: 0.21, rmin: [[3, 0.5], [6, 1], [99, 1.5]], cutSpeed: 'ss', clear: 0.09, flc0: 0.40 },
  { id: 'ss430', short: '430 stainless', name: '1.4016 / 430 ferritic stainless', group: 'stainless', E: 200, nu: 0.29, Rp: 280, Rm: 480, A: 0.25, n: 0.20, r: [1.2, 1.0, 1.5], RA: 60, rho: 7700, price: 2.2, m: 0.010, shear: 0.80, air: 0.18, rmin: [[3, 0.5], [6, 1], [99, 1.5]], cutSpeed: 'ss', clear: 0.08 },
  { id: 'al5052', short: '5052-H32', name: 'EN AW-5052-H32 aluminium', group: 'aluminium', E: 70, nu: 0.33, Rp: 195, Rm: 230, A: 0.12, n: 0.11, r: [0.6, 0.7, 0.8], RA: 40, rho: 2680, price: 4.0, m: 0.002, shear: 0.62, air: 0.14, rmin: [[1.6, 0.5], [3.2, 1], [6.4, 1.5], [99, 2]], cutSpeed: 'al', clear: 0.05, flc0: 0.20 },
  { id: 'al5754', short: '5754-O', name: 'EN AW-5754-O aluminium', group: 'aluminium', E: 70, nu: 0.33, Rp: 100, Rm: 220, A: 0.22, n: 0.28, r: [0.7, 0.75, 0.8], RA: 55, rho: 2670, price: 4.2, m: 0.001, shear: 0.62, air: 0.13, rmin: [[3, 0.5], [6, 1], [99, 1.5]], cutSpeed: 'al', clear: 0.05, flc0: 0.25 },
  { id: 'al6061t6', short: '6061-T6', name: 'EN AW-6061-T6 aluminium', group: 'aluminium', E: 69, nu: 0.33, Rp: 276, Rm: 310, A: 0.10, n: 0.06, r: [0.6, 0.6, 0.7], RA: 35, rho: 2700, price: 4.5, m: 0.002, shear: 0.65, air: 0.16, rmin: [[1, 1], [1.6, 1.5], [3.2, 2.5], [6.4, 3.5], [99, 4.5]], cutSpeed: 'al', clear: 0.06, flc0: 0.12 },
  { id: 'cu', short: 'Cu-ETP', name: 'Cu-ETP copper, half hard (R240)', group: 'copper', E: 117, nu: 0.34, Rp: 200, Rm: 260, A: 0.15, n: 0.20, r: [0.9, 0.9, 0.9], RA: 60, rho: 8940, price: 10.5, m: 0.005, shear: 0.70, air: 0.14, rmin: [[3, 0.5], [6, 1], [99, 1.5]], cutSpeed: 'cu', clear: 0.05, flc0: 0.25 },
  { id: 'brass', short: 'CuZn37', name: 'CuZn37 brass, half hard (R350)', group: 'copper', E: 110, nu: 0.34, Rp: 250, Rm: 370, A: 0.25, n: 0.35, r: [0.9, 0.95, 1.0], RA: 55, rho: 8440, price: 8.0, m: 0.006, shear: 0.70, air: 0.15, rmin: [[3, 0.5], [6, 1], [99, 1.5]], cutSpeed: 'cu', clear: 0.06, flc0: 0.30 },
  { id: 'ti2', short: 'Ti grade 2', name: 'Titanium grade 2', group: 'titanium', E: 105, nu: 0.34, Rp: 345, Rm: 445, A: 0.25, n: 0.15, r: [3.0, 3.5, 4.0], RA: 45, rho: 4510, price: 32, m: 0.015, shear: 0.70, air: 0.22, rmin: [[1.6, 2], [3.2, 2.5], [99, 3]], cutSpeed: 'ti', clear: 0.08, flc0: 0.22 },
];

export const byId = id => MATERIALS.find(m => m.id === id) || MATERIALS[0];

// ---- anisotropy ----
export function anisotropy(m) { const [r0, r45, r90] = m.r; return { rbar: (r0 + 2 * r45 + r90) / 4, dr: (r0 + r90 - 2 * r45) / 2 }; }

// ---- flow curve (Swift, calibrated to Rp, Rm and n) ----
export function flowModel(m) {
  const K = m.Rm * Math.pow(Math.E / m.n, m.n); // Hollomon strength coefficient from Rm and n
  const e0 = Math.pow(m.Rp / K, 1 / m.n);       // Swift pre-strain so that sigma(0) = Rp
  const sigma = (eps, rate = 0.001) => K * Math.pow(e0 + Math.max(0, eps), m.n) * Math.pow(Math.max(rate, 1e-6) / 0.001, m.m || 0);
  return { K, e0, sigma, uniform: m.n };
}

// ---- forming limit curve ----
// Steels: Keeler-Brazier (NADDRG) FLC0 = (23.3 + 14.13 t) n/0.21 [% eng.], t capped at 3 mm.
// Left side: constant thinning in true strain; right side: slope 0.6 in engineering strain up to e2 = 20 %.
export function flc0(m, t) {
  if (m.flc0) return m.flc0 * (1 + 0.15 * Math.min(Math.max(t - 1, 0), 2) / 2);
  const v = (23.3 + 14.13 * Math.min(t, 3)) * Math.min(m.n, 0.27) / 0.21;
  return Math.min(v, 60) / 100;
}
export function flcCurve(m, t) {
  const F0 = flc0(m, t), e10 = Math.log(1 + F0);
  const pts = [];
  for (let e2 = -0.4; e2 <= 0.0001; e2 += 0.02) pts.push([e2, e10 - e2]);
  for (let e2eng = 0.01; e2eng <= 0.4001; e2eng += 0.01) { const e1eng = e2eng <= 0.2 ? F0 + 0.6 * e2eng : F0 + 0.12 + 0.2 * (e2eng - 0.2); pts.push([Math.log(1 + e2eng), Math.log(1 + e1eng)]); }
  return { F0, pts, at(e2) { if (e2 <= 0) return e10 - e2; const e2eng = Math.exp(e2) - 1; const e1eng = e2eng <= 0.2 ? F0 + 0.6 * e2eng : F0 + 0.12 + 0.2 * (e2eng - 0.2); return Math.log(1 + e1eng); } };
}
// zone of a strain point: safe / marginal (within 10 % eng. major strain of FLC) / fail
export function flcZone(m, t, e1, e2) {
  const c = flcCurve(m, t); const lim = c.at(e2); const limEng = Math.exp(lim) - 1, e1Eng = Math.exp(e1) - 1;
  const margin = limEng - e1Eng;
  return { lim, margin, zone: e1 >= lim ? 'fail' : margin < 0.10 ? 'marginal' : 'safe' };
}

// ---- bending ----
export function rminTable(m, t) { for (const [tmax, k] of m.rmin) if (t <= tmax) return k; return m.rmin[m.rmin.length - 1][1]; }
export function bendLimits(m, t, parallelToRD = false) {
  const dy = Math.max(0, 50 / m.RA - 1);            // Datsko & Yang: Rmin/t = 50/RA - 1
  const tab = rminTable(m, t);
  let ratio = Math.max(dy, tab);
  if (parallelToRD) ratio = ratio * (m.group === 'steel' ? 1.25 : 1.5) + (ratio === 0 ? 0.5 : 0);
  return { ratio, Rmin: ratio * t, datsko: dy, table: tab };
}
export function outerStrain(R, t, K = 0.5) { return Math.log((R + t) / (R + K * t)); } // true outer-fibre strain
export function stdVDies() { return [4, 5, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 25, 30, 32, 35, 40, 45, 50, 60, 70, 80, 100, 125, 160, 200]; }
// pick a V-die for air bending: radius ~ air-fraction * V, V between 6t and 12t
export function pickVDie(m, t, R) {
  const vs = stdVDies(); const want = Math.max(6 * t, Math.min(12 * t, R / m.air));
  let best = vs[vs.length - 1]; for (const v of vs) if (v >= want - 1e-9) { best = v; break; }
  const vMin = vs.find(v => v >= 6 * t - 1e-9) || best;
  return { V: best, Rair: m.air * best, vMin, RairMin: m.air * vMin };
}
// Kalpakjian springback: Ri/Rf = 4x^3 - 3x + 1, x = Ri*Y/(E*t), plane-strain moduli
export function springback(m, t, R, angleDeg) {
  const f = flowModel(m); const eo = outerStrain(R, t);
  const Y = (m.Rp + f.sigma(eo)) / 2 * 2 / Math.sqrt(3);
  const Ep = m.E * 1000 / (1 - m.nu * m.nu);
  const x = Math.min(0.5, R * Y / (Ep * t));
  const ratio = 4 * x ** 3 - 3 * x + 1; // Ri/Rf
  const Rf = ratio > 1e-6 ? R / ratio : Infinity;
  const Ks = (R + t / 2) / (Rf + t / 2);
  const finalAng = angleDeg * Ks, dAng = angleDeg - finalAng;
  const over = angleDeg / Ks - angleDeg; // overbend needed so the part relaxes to the target angle
  return { x, Rf, Ks, finalAng, dAng, over, Y };
}
// press brake (V-die) and wipe-die bending force, Kalpakjian F = k * Rm * L * t^2 / W
export function bendForce(m, t, L, W, kind = 'v') { const k = kind === 'v' ? 1.33 : kind === 'u' ? 0.7 : 0.33; return k * m.Rm * L * t * t / W; } // N
export function cutForce(m, t, Lcut) { return m.shear * m.Rm * Lcut * t; } // N
export function minPunchDia(m, t, sigAllow = 1800) { return 4 * m.shear * m.Rm * t / sigAllow; }

// ---- deep drawing ----
export function ldr(m) { const { rbar } = anisotropy(m); return Math.exp(0.74 * Math.sqrt((1 + rbar) / 2)); } // Whiteley / Hosford-Caddell
export function drawPlan(m, t, D0, d) {
  const L = ldr(m); const b1 = L * 0.93; const bn = 1 + 0.27 * (L - 1);
  const stages = []; let cur = D0, k = 0;
  while (cur / d > 1.0001 && k < 8) { const lim = k === 0 ? b1 : bn; const nd = Math.max(d, cur / lim); stages.push({ from: cur, to: nd, beta: cur / nd }); cur = nd; k++; }
  const beta = D0 / d;
  const F = Math.PI * d * t * m.Rm * (beta - 0.7); // Kalpakjian max punch force (first draw), N
  const pBH = 0.0025 * ((beta - 1) ** 3 + 0.005 * d / t) * m.Rm; // Siebel blank-holder pressure, MPa
  const BHF = pBH * Math.PI / 4 * (D0 * D0 - (d + 10 * t) ** 2);
  const relT = 100 * t / D0;
  const rimT = t * Math.sqrt(D0 / d);
  return { ldr: L, beta, b1, bn, stages, F, pBH, BHF: Math.max(0, BHF), relT, rimT };
}

// ---- laser cutting speed (fiber laser ~4 kW, mm/s) ----
export function laserSpeed(kind, t) {
  const tab = { ms: [[1, 500], [2, 230], [3, 110], [5, 55], [8, 33], [10, 25], [15, 15], [20, 11]], ss: [[1, 480], [2, 190], [3, 90], [5, 35], [8, 15], [10, 10], [15, 5]], al: [[1, 450], [2, 180], [3, 80], [5, 30], [8, 12], [10, 8]], cu: [[1, 200], [2, 80], [3, 35], [5, 12]], ti: [[1, 250], [2, 100], [3, 50], [5, 20], [8, 8]] }[kind] || [[1, 300], [3, 80], [6, 25]];
  if (t <= tab[0][0]) return tab[0][1];
  for (let i = 1; i < tab.length; i++) if (t <= tab[i][0]) { const [t0, v0] = tab[i - 1], [t1, v1] = tab[i]; return v0 + (v1 - v0) * (t - t0) / (t1 - t0); }
  return tab[tab.length - 1][1] * tab[tab.length - 1][0] / t;
}
export function laserMaxT(kind) { return { ms: 25, ss: 20, al: 15, cu: 8, ti: 12 }[kind] || 12; }
