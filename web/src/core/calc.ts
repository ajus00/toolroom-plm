// Engineering calculators for the questions a tool designer answers many times a week. Each one
// states its formula and where it comes from. The forming physics is not written again here: it is
// the code of the Sheet Metal Feasibility Checker (src/engines/checker/materials.js), so a force
// computed here equals the force that tool reports for the same input.

// @ts-ignore plain JavaScript engine
import * as Mt from '../engines/checker/materials.js';
import type { Press } from './types';
import type { Profile } from './profile';

export interface CalcInput { id: string; label: string; unit?: string; type: 'number' | 'material' | 'choice'; def: number | string; min?: number; max?: number; step?: number; choices?: [string, string][]; hint?: string }
export interface CalcResult { label: string; value: string; unit?: string; main?: boolean; level?: 'ok' | 'warn' | 'bad'; note?: string }
export interface CalcOutput { results: CalcResult[]; notes: string[]; bars?: { label: string; value: number; max: number; unit: string; on?: boolean }[] }
export interface CalcDef {
  id: string; title: string; group: 'Cutting' | 'Bending' | 'Drawing' | 'Press and strip' | 'Life and cost';
  what: string; formula: string[]; source: string;
  inputs: CalcInput[];
  run(v: Record<string, number | string>, ctx: CalcContext): CalcOutput;
}
export interface CalcContext { profile: Profile; presses: Press[]; currency: string }

type CM = { id: string; short: string; name: string; group: string; E: number; nu: number; Rp: number; Rm: number; shear: number; clear: number; [k: string]: any };

/** A material for the formulas: the checker's own data where it has the grade, otherwise the nearest grade re-scaled to the strength in the profile. */
export function calcMaterial(id: string, profile: Profile): CM {
  const direct = (Mt.MATERIALS as CM[]).find(m => m.id === id);
  if (direct) return direct;
  const alias: Record<string, string> = { al6061: 'al6061t6', ss316: 'ss304', al1050: 'al5754' };
  if (alias[id]) return (Mt.MATERIALS as CM[]).find(m => m.id === alias[id])!;
  const def = profile.materials.find(m => m.id === id);
  if (!def) return (Mt.MATERIALS as CM[])[0];
  const base = (Mt.MATERIALS as CM[]).find(m => m.id === (def.family === 'stainless' ? 'ss304' : def.family === 'aluminium' ? 'al5754' : def.family === 'copper' ? 'cu' : def.family === 'mild' ? 'dc01' : def.family === 'hsla' ? 's355mc' : 'dp600'))!;
  const clear = def.rm < 400 ? 0.07 : def.rm < 550 ? 0.08 : def.rm < 700 ? 0.11 : def.rm < 1000 ? 0.13 : 0.15;
  const hard = def.rm / base.Rm;
  return { ...base, id: def.id, short: def.label, name: def.label, Rm: def.rm, Rp: def.rp || Math.round(def.rm * 0.7), shear: def.shear || base.shear, clear,
    A: Math.max(0.04, (base.A || 0.2) / hard), n: Math.max(0.04, (base.n || 0.15) / Math.sqrt(hard)), RA: Math.max(20, (base.RA || 50) / Math.sqrt(hard)),
    rmin: def.rm > 1000 ? [[3, 3], [99, 4]] : def.rm > 700 ? [[3, 2], [99, 3]] : base.rmin };
}

const f1 = (x: number) => (Math.abs(x) >= 100 ? Math.round(x).toLocaleString('en').replace(/,/g, ' ') : Math.abs(x) >= 10 ? x.toFixed(1) : x.toFixed(2));
const n = (v: Record<string, number | string>, k: string) => (typeof v[k] === 'number' ? (v[k] as number) : parseFloat(String(v[k])) || 0);
const MAT: CalcInput = { id: 'mat', label: 'Sheet material', type: 'material', def: 'dc01' };
const T: CalcInput = { id: 't', label: 'Sheet thickness', unit: 'mm', type: 'number', def: 1.5, min: 0.1, max: 20, step: 0.1 };

export function pressFit(forceKN: number, presses: Press[], dieL?: number, dieW?: number): { press: Press; load: number; ok: boolean; why: string }[] {
  return presses.map(p => {
    const load = forceKN / p.forceKN;
    const tooLong = dieL && p.bedL ? dieL > p.bedL : false, tooWide = dieW && p.bedW ? dieW > p.bedW : false;
    const ok = load <= 0.8 && !tooLong && !tooWide;
    const why = tooLong ? `tool ${dieL} mm is longer than the bed (${p.bedL} mm)` : tooWide ? `tool ${dieW} mm is wider than the bed (${p.bedW} mm)` : load > 1 ? 'force above the nominal force' : load > 0.8 ? 'above 80 % of nominal force' : `${Math.round(load * 100)} % of nominal force`;
    return { press: p, load, ok, why };
  }).sort((a, b) => (a.ok === b.ok ? a.press.forceKN - b.press.forceKN : a.ok ? -1 : 1));
}

export const CALCS: CalcDef[] = [
  {
    id: 'cut', title: 'Cutting force and clearance', group: 'Cutting',
    what: 'Force to blank or pierce a contour, the stripping force, the clearance to start from and the smallest punch that survives.',
    formula: ['F = L · t · τB,  with τB = c · Rm  (c = 0.6 to 0.8 by material)', 'Fstrip ≈ 0.10 to 0.20 · F', 'dmin = 4 · τB · t / σallow  (punch compressive stress)'],
    source: 'Schuler, Metal Forming Handbook (1998), ch. 4 (sheet metal forming and blanking); Kalpakjian and Schmid, Manufacturing Engineering and Technology, ch. 16. Clearance start values per material are those of the Sheet Metal Feasibility Checker.',
    inputs: [MAT, T, { id: 'L', label: 'Cut length', unit: 'mm', type: 'number', def: 240, min: 1, step: 1, hint: 'Sum of all contours cut in the same stroke' },
      { id: 'd', label: 'Smallest punch diameter', unit: 'mm', type: 'number', def: 5, min: 0.2, step: 0.1 }],
    run(v, ctx) {
      const m = calcMaterial(String(v.mat), ctx.profile), t = n(v, 't'), L = n(v, 'L'), d = n(v, 'd');
      const F = Mt.cutForce(m, t, L) / 1000;
      const dmin = Mt.minPunchDia(m, t);
      const c = m.clear;
      const notes: string[] = [];
      if (d < t) notes.push('The punch is thinner than the sheet. Guide it in the stripper and expect a short life.');
      if (m.Rm > 700) notes.push('High-strength sheet: use a tougher powder-metallurgy tool steel with coating and check the edge load in the Shear Cutting FEM Lab.');
      return {
        results: [
          { label: 'Cutting force', value: f1(F), unit: 'kN', main: true }, { label: 'In tonnes', value: f1(F / 9.81), unit: 't' },
          { label: 'Stripping force', value: f1(F * 0.1) + ' to ' + f1(F * 0.2), unit: 'kN' },
          { label: 'Clearance per side', value: f1(c * 100) + ' %', unit: '= ' + (c * t).toFixed(3) + ' mm' },
          { label: 'Smallest safe punch', value: f1(dmin), unit: 'mm', level: d < dmin ? 'bad' : d < dmin * 1.3 ? 'warn' : 'ok', note: d < dmin ? 'your punch is below it' : undefined },
        ], notes,
        bars: [{ label: 'Cutting', value: F, max: F * 1.25, unit: 'kN', on: true }, { label: 'Stripping (15 %)', value: F * 0.15, max: F * 1.25, unit: 'kN' }],
      };
    },
  },
  {
    id: 'bend', title: 'Bending force', group: 'Bending',
    what: 'Force for a V bend, a U bend or a wipe bend over the length of the bend line.',
    formula: ['F = k · Rm · L · t² / W', 'k = 1.33 (V die), 0.7 (U die), 0.33 (wipe);  W = die opening'],
    source: 'Kalpakjian and Schmid, Manufacturing Engineering and Technology, ch. 16 (bending force); same expression as in the Sheet Metal Feasibility Checker.',
    inputs: [MAT, T, { id: 'L', label: 'Bend length', unit: 'mm', type: 'number', def: 120, min: 1, step: 1 },
      { id: 'kind', label: 'Bend type', type: 'choice', def: 'wipe', choices: [['v', 'V die'], ['u', 'U die'], ['wipe', 'Wipe']] },
      { id: 'W', label: 'Die opening', unit: 'mm', type: 'number', def: 0, min: 0, step: 0.5, hint: '0 picks 8 × thickness (V) or radius + 4 × thickness (wipe)' }],
    run(v, ctx) {
      const m = calcMaterial(String(v.mat), ctx.profile), t = n(v, 't'), L = n(v, 'L'), kind = String(v.kind);
      const W = n(v, 'W') || (kind === 'v' ? 8 * t : 5 * t);
      const F = Mt.bendForce(m, t, L, W, kind) / 1000;
      const lim = Mt.bendLimits(m, t);
      return {
        results: [{ label: 'Bending force', value: f1(F), unit: 'kN', main: true }, { label: 'With pad and restrike (×1.3)', value: f1(F * 1.3), unit: 'kN' }, { label: 'Die opening used', value: f1(W), unit: 'mm' },
          { label: 'Smallest inside radius', value: f1(lim.Rmin), unit: 'mm', note: `${lim.ratio.toFixed(1)} × thickness, across the rolling direction` }],
        notes: lim.ratio >= 2 ? ['This material cracks on tight radii. Bend across the rolling direction where possible.'] : [],
      };
    },
  },
  {
    id: 'flat', title: 'Flat length of a bend', group: 'Bending',
    what: 'Developed length of two legs joined by one bend, with the correction factor of DIN 6935.',
    formula: ['Lflat = a + b + v', 'v = π · (180° − β)/180° · (r + k·t/2) − 2·(r + t)   for β ≤ 90°', 'k = 0.65 + 0.5 · log10(r / t), at most 1'],
    source: 'DIN 6935 (cold bending of flat rolled steel), correction factor k for the position of the neutral fibre.',
    inputs: [T, { id: 'a', label: 'Outside leg a', unit: 'mm', type: 'number', def: 40, min: 0, step: 0.5 }, { id: 'b', label: 'Outside leg b', unit: 'mm', type: 'number', def: 60, min: 0, step: 0.5 },
      { id: 'r', label: 'Inside radius', unit: 'mm', type: 'number', def: 2, min: 0.1, step: 0.1 }, { id: 'ang', label: 'Bend angle', unit: '°', type: 'number', def: 90, min: 1, max: 179, step: 1, hint: 'Angle the leg is bent through' }],
    run(v) {
      const t = n(v, 't'), a = n(v, 'a'), b = n(v, 'b'), r = n(v, 'r'), ang = n(v, 'ang');
      const k = Math.min(1, 0.65 + 0.5 * Math.log10(r / t));
      const arc = Math.PI * ang / 180 * (r + k * t / 2);
      const setback = ang <= 90 ? 2 * (r + t) : 2 * (r + t) * Math.tan((180 - ang) * Math.PI / 360);
      const vv = ang <= 90 ? arc - 2 * (r + t) + (ang < 90 ? 2 * (r + t) * (1 - Math.tan(ang * Math.PI / 360)) : 0) : arc - setback;
      const flat = a + b + vv;
      return { results: [{ label: 'Flat length', value: flat.toFixed(2), unit: 'mm', main: true }, { label: 'Bend deduction v', value: vv.toFixed(2), unit: 'mm' }, { label: 'Correction factor k', value: k.toFixed(3) },
        { label: 'K-factor (k/2)', value: (k / 2).toFixed(3) }], notes: r < t ? ['Radius below the sheet thickness: check the smallest radius for the material.'] : [] };
    },
  },
  {
    id: 'spring', title: 'Springback', group: 'Bending',
    what: 'How far a bend opens after the tool releases, and the over-bend that compensates it.',
    formula: ['Ri/Rf = 4x³ − 3x + 1,  x = Ri · Y / (E′ · t)', 'E′ = E / (1 − ν²) (plane strain),  Y = mean flow stress in the bend'],
    source: 'Kalpakjian and Schmid, Manufacturing Engineering and Technology, ch. 16 (springback); implementation of the Sheet Metal Feasibility Checker.',
    inputs: [MAT, T, { id: 'r', label: 'Inside radius', unit: 'mm', type: 'number', def: 3, min: 0.1, step: 0.1 }, { id: 'ang', label: 'Bend angle', unit: '°', type: 'number', def: 90, min: 1, max: 180, step: 1 }],
    run(v, ctx) {
      const m = calcMaterial(String(v.mat), ctx.profile);
      const s = Mt.springback(m, n(v, 't'), n(v, 'r'), n(v, 'ang'));
      return {
        results: [{ label: 'Springback', value: s.dAng.toFixed(1), unit: '°', main: true, level: s.dAng > 4 ? 'bad' : s.dAng > 2 ? 'warn' : 'ok' }, { label: 'Over-bend to hit the angle', value: s.over.toFixed(1), unit: '°' },
          { label: 'Radius after release', value: Number.isFinite(s.Rf) ? s.Rf.toFixed(2) : 'open', unit: 'mm' }],
        notes: s.dAng > 3 ? ['Plan a calibration (restrike or cam) station for this bend already in the strip layout.'] : [],
        bars: (ctx.profile.materials.filter(x => ['dc04', 's355mc', 'dp600', 'dp780', 'dp980'].includes(x.id))).map(x => { const y = Mt.springback(calcMaterial(x.id, ctx.profile), n(v, 't'), n(v, 'r'), n(v, 'ang')); return { label: x.label, value: y.dAng, max: 14, unit: '°', on: x.id === v.mat }; }),
      };
    },
  },
  {
    id: 'draw', title: 'Deep drawing of a cup', group: 'Drawing',
    what: 'Blank diameter, draw ratio against the limit of the material, number of draws, punch force and blank holder force.',
    formula: ['D0 = √(d² + 4·d·h)   (flat-bottom cup, constant area)', 'β = D0 / d ≤ LDR,  LDR = exp(0.74 · √((1 + r̄)/2))', 'F = π · d · t · Rm · (β − 0.7)', 'pBH = 0.0025 · ((β − 1)³ + 0.005 · d/t) · Rm'],
    source: 'Schuler, Metal Forming Handbook (1998), ch. 4 (deep drawing); Siebel blank holder pressure; Whiteley and Hosford-Caddell for the limiting draw ratio; implementation of the Sheet Metal Feasibility Checker.',
    inputs: [{ ...MAT, def: 'dc04' }, { ...T, def: 1 }, { id: 'd', label: 'Cup diameter (mean)', unit: 'mm', type: 'number', def: 60, min: 2, step: 1 }, { id: 'h', label: 'Cup height', unit: 'mm', type: 'number', def: 40, min: 1, step: 1 }],
    run(v, ctx) {
      const m = calcMaterial(String(v.mat), ctx.profile), t = n(v, 't'), d = n(v, 'd'), h = n(v, 'h');
      const D0 = Math.sqrt(d * d + 4 * d * h);
      const p = Mt.drawPlan(m, t, D0, d);
      return {
        results: [{ label: 'Blank diameter', value: f1(D0), unit: 'mm', main: true }, { label: 'Draw ratio', value: p.beta.toFixed(2), level: p.beta > p.b1 ? 'warn' : 'ok', note: `limit for the first draw ${p.b1.toFixed(2)}` },
          { label: 'Draws needed', value: String(p.stages.length), level: p.stages.length > 1 ? 'warn' : 'ok', note: p.stages.map((s: any) => 'Ø' + Math.round(s.to)).join(' → ') },
          { label: 'Punch force, first draw', value: f1(Mt.drawPlan(m, t, D0, p.stages[0].to).F / 1000), unit: 'kN' }, { label: 'Blank holder force', value: f1(p.BHF / 1000), unit: 'kN' }],
        notes: p.relT < 0.5 ? ['The sheet is thin against the blank (t/D0 below 0.5 %): wrinkling is likely, a blank holder is needed in every draw.'] : [],
      };
    },
  },
  {
    id: 'press', title: 'Press selection', group: 'Press and strip',
    what: 'Which of your presses can run the tool: force with a margin, and bed size.',
    formula: ['Fneeded = ΣF stations · 1.15 (strippers, springs)', 'use at most 80 % of the nominal press force'],
    source: 'Schuler, Metal Forming Handbook (1998), ch. 3 (fundamentals of press design); the 80 % rule is common shop practice for mechanical presses, whose nominal force is only available near bottom dead centre.',
    inputs: [{ id: 'F', label: 'Sum of station forces', unit: 'kN', type: 'number', def: 600, min: 1, step: 10 }, { id: 'L', label: 'Tool length', unit: 'mm', type: 'number', def: 900, min: 0, step: 10 }, { id: 'W', label: 'Tool width', unit: 'mm', type: 'number', def: 500, min: 0, step: 10 }],
    run(v, ctx) {
      const F = n(v, 'F') * 1.15;
      const fit = pressFit(F, ctx.presses, n(v, 'L') || undefined, n(v, 'W') || undefined);
      const best = fit.find(x => x.ok);
      return {
        results: [{ label: 'Force with margin', value: f1(F), unit: 'kN', main: true }, { label: 'Nominal press force needed', value: f1(F / 0.8), unit: 'kN' },
          { label: 'Smallest press that fits', value: best ? best.press.name : ctx.presses.length ? 'none of yours' : 'add presses in Settings', level: best ? 'ok' : 'bad' }],
        notes: ctx.presses.length ? [] : ['Your press library is empty. Add presses in Settings, or scan a folder that holds a press list.'],
        bars: fit.slice(0, 6).map(x => ({ label: x.press.name, value: Math.round(x.load * 100), max: 120, unit: '%', on: x.ok })),
      };
    },
  },
  {
    id: 'strip', title: 'Strip utilisation', group: 'Press and strip',
    what: 'Share of the strip that ends up in parts, and the material used per part and per year.',
    formula: ['η = n · A / (W · p)', 'mass per part = W · p · t · ρ / n'],
    source: 'Schuler, Metal Forming Handbook (1998), ch. 4 (blanking, nesting and material utilisation).',
    inputs: [{ ...T }, { id: 'A', label: 'Part area (flat)', unit: 'mm²', type: 'number', def: 4200, min: 1, step: 10 }, { id: 'W', label: 'Strip width', unit: 'mm', type: 'number', def: 118, min: 1, step: 0.5 },
      { id: 'p', label: 'Pitch', unit: 'mm', type: 'number', def: 45, min: 1, step: 0.5 }, { id: 'n', label: 'Parts per stroke', type: 'number', def: 1, min: 1, step: 1 },
      { id: 'vol', label: 'Parts per year', type: 'number', def: 120000, min: 0, step: 1000 }, { id: 'rho', label: 'Density', unit: 'kg/m³', type: 'number', def: 7850, min: 500, step: 10 }],
    run(v) {
      const eta = n(v, 'n') * n(v, 'A') / (n(v, 'W') * n(v, 'p'));
      const kg = n(v, 'W') * n(v, 'p') * n(v, 't') * n(v, 'rho') / 1e9 / n(v, 'n');
      return { results: [{ label: 'Utilisation', value: (eta * 100).toFixed(1), unit: '%', main: true, level: eta > 1 ? 'bad' : eta < 0.55 ? 'warn' : 'ok' }, { label: 'Sheet per part', value: (kg * 1000).toFixed(1), unit: 'g' },
        { label: 'Scrap per part', value: (kg * (1 - Math.min(1, eta)) * 1000).toFixed(1), unit: 'g' }, { label: 'Sheet per year', value: f1(kg * n(v, 'vol') / 1000), unit: 't' }],
        notes: eta > 1 ? ['The part area is larger than width × pitch. Check the numbers.'] : eta < 0.55 ? ['Low utilisation. Try turning the part, a two-row layout or a narrower carrier.'] : [] };
    },
  },
  {
    id: 'life', title: 'Regrind plan and tool life', group: 'Life and cost',
    what: 'How many regrinds a cutting element has in it, the strokes it will make in total and when the next regrind falls.',
    formula: ['regrinds = usable land / grind amount', 'total life = (regrinds + 1) · strokes per regrind'],
    source: 'Shop practice for die maintenance planning: land divided by the grind amount, and an interval counted in strokes. See Ulrich (2013), Establishing a die preventive maintenance program, The Fabricator, on building the programme from recorded data, and Suchy, Handbook of Die Design, 2nd ed. (2006).',
    inputs: [{ id: 'land', label: 'Usable land of the die', unit: 'mm', type: 'number', def: 6, min: 0.1, step: 0.1 }, { id: 'grind', label: 'Removed per regrind', unit: 'mm', type: 'number', def: 0.2, min: 0.01, step: 0.01 },
      { id: 'int', label: 'Strokes between regrinds', type: 'number', def: 60000, min: 100, step: 1000 }, { id: 'done', label: 'Strokes since last regrind', type: 'number', def: 42000, min: 0, step: 1000 },
      { id: 'year', label: 'Strokes per year', type: 'number', def: 120000, min: 0, step: 1000 }],
    run(v) {
      const re = Math.floor(n(v, 'land') / n(v, 'grind'));
      const total = (re + 1) * n(v, 'int');
      const left = n(v, 'int') - n(v, 'done');
      return { results: [{ label: 'Total life of the element', value: f1(total), unit: 'strokes', main: true }, { label: 'Regrinds available', value: String(re) },
        { label: 'Strokes to next regrind', value: f1(Math.max(0, left)), level: left < 0 ? 'bad' : left < n(v, 'int') * 0.15 ? 'warn' : 'ok', note: left < 0 ? 'overdue' : undefined },
        { label: 'Years of production', value: n(v, 'year') ? (total / n(v, 'year')).toFixed(1) : '-', unit: 'years' }], notes: [] };
    },
  },
  {
    id: 'cost', title: 'Tool cost per part', group: 'Life and cost',
    what: 'What the tool adds to each part over its life, with maintenance.',
    formula: ['cost per part = (tool price + maintenance per year · years) / (parts per year · years)'],
    source: 'Standard amortisation; cost structure of tool projects after Jonsson, Stolt and Elgh (2020): manufacturing about 57 % and design about 16 % of the tool cost.',
    inputs: [{ id: 'price', label: 'Tool price', type: 'number', def: 450000, min: 0, step: 1000 }, { id: 'maint', label: 'Maintenance per year', type: 'number', def: 15000, min: 0, step: 500 },
      { id: 'vol', label: 'Parts per year', type: 'number', def: 120000, min: 1, step: 1000 }, { id: 'years', label: 'Years', type: 'number', def: 5, min: 1, step: 1 }],
    run(v, ctx) {
      const total = n(v, 'price') + n(v, 'maint') * n(v, 'years');
      const per = total / (n(v, 'vol') * n(v, 'years'));
      return { results: [{ label: 'Tool cost per part', value: per.toFixed(3), unit: ctx.currency, main: true }, { label: 'Total over the life', value: f1(total), unit: ctx.currency }, { label: 'Share that is maintenance', value: (n(v, 'maint') * n(v, 'years') / total * 100).toFixed(0), unit: '%' }], notes: [] };
    },
  },
];
