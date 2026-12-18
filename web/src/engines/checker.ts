// Bridge to the engine of the Sheet Metal Feasibility Checker
// (https://github.com/ajus00/sheet-metal-feasibility-checker, MIT). The files in ./checker are
// copied unchanged from that project's app/js folder, so the numbers shown here are the numbers
// the checker itself reports. To update: copy the files again and run the tests.
//
// What the PLM takes from it for every STEP file of a part:
//   thickness, bends, holes, cut-outs, drawn walls, flat blank size and cut length  (recognition)
//   design-for-manufacture score and findings with their rule sources                (rules)
//   station plan, press force, strip width, pitch and utilisation                    (process, strip)
//   the cheapest process route at the stated volume                                  (process)

import earcut from 'earcut';
import polygonClipping from 'polygon-clipping';
import type { CadMeta, SheetFeatures } from '../core/types';
// @ts-ignore engine modules are plain JavaScript
import { loadStep, V } from './checker/step.js';
// @ts-ignore
import { analyzeBody } from './checker/sheet.js';
// @ts-ignore
import { tessellate } from './checker/tess.js';
// @ts-ignore
import { prepare, evaluate } from './checker/pipeline.js';
// @ts-ignore
import { DEFAULT_RATES } from './checker/process.js';
// @ts-ignore
import * as Mt from './checker/materials.js';

const g = globalThis as any;
if (!g.earcut) g.earcut = (earcut as any).default || earcut;
if (!g.polygonClipping) g.polygonClipping = (polygonClipping as any).default || polygonClipping;

export interface MeshData { position: Float32Array; normal: Float32Array; index: Uint32Array }

export interface StepAnalysis {
  cad: CadMeta;
  sheet?: SheetFeatures;
  mesh?: MeshData;
  /** flat pattern outline and holes in mm, for a 2D preview */
  flat?: { outer: [number, number][]; inner: [number, number][][]; bends: { a: [number, number]; b: [number, number] }[] };
}

/** Materials of the checker, so the PLM can offer the same list. */
export const CHECKER_MATERIALS: { id: string; short: string; name: string; Rm: number; Rp: number; shear: number }[] =
  (Mt.MATERIALS as any[]).map(m => ({ id: m.id, short: m.short, name: m.name, Rm: m.Rm, Rp: m.Rp, shear: m.shear }));

/** Maps a PLM material id to the nearest checker material. */
export function checkerMaterial(id: string | undefined, rm?: number): string {
  if (id && (Mt.MATERIALS as any[]).some(m => m.id === id)) return id;
  const alias: Record<string, string> = { hc340la: 's355mc', s700mc: 'dp600', s960mc: 'dp600', dp780: 'dp600', dp980: 'dp600', dp1180: 'dp600', ms1500: 'dp600', ss316: 'ss304', al6061: 'al6061t6', al1050: 'al5754' };
  if (id && alias[id]) return alias[id];
  if (rm) {
    let best = 'dc01', d = Infinity;
    for (const m of Mt.MATERIALS as any[]) if (m.group === 'steel' || m.group === 'ahss') { const e = Math.abs(m.Rm - rm); if (e < d) { d = e; best = m.id; } }
    return best;
  }
  return 'dc01';
}

function meshFaces(m: any) {
  const pos = m.attributes.position.array, nor = m.attributes.normal ? m.attributes.normal.array : null, idx = m.index.array;
  return m.brep_faces.map((bf: any) => {
    let area = 0; const samples: any[] = []; const step = Math.max(1, Math.floor((bf.last - bf.first + 1) / 60));
    for (let t = bf.first; t <= bf.last; t++) {
      const a = idx[3 * t], b = idx[3 * t + 1], c = idx[3 * t + 2];
      const A = [pos[3 * a], pos[3 * a + 1], pos[3 * a + 2]], B = [pos[3 * b], pos[3 * b + 1], pos[3 * b + 2]], C = [pos[3 * c], pos[3 * c + 1], pos[3 * c + 2]];
      area += V.len(V.cross(V.sub(B, A), V.sub(C, A))) / 2;
      if (nor && (t - bf.first) % step === 0 && samples.length < 60) samples.push({ p: A, n: V.norm([nor[3 * a], nor[3 * a + 1], nor[3 * a + 2]]) });
    }
    return { area, samples };
  });
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;

/** Header facts of a STEP file: schema, originating system, product names. Cheap, no geometry. */
export function stepHeader(text: string): CadMeta {
  const head = text.slice(0, 6000);
  const cad: CadMeta = {};
  const schema = /FILE_SCHEMA\s*\(\s*\(\s*'([^']+)'/i.exec(head);
  if (schema) {
    const s = schema[1].toUpperCase();
    cad.schema = /AP242|MANAGED_MODEL_BASED/.test(s) ? 'AP242' : /AUTOMOTIVE_DESIGN|AP214/.test(s) ? 'AP214' : /CONFIG_CONTROL_DESIGN|AP203/.test(s) ? 'AP203' : s.split(/\s|\{/)[0];
  }
  const fn = /FILE_NAME\s*\(([\s\S]*?)\)\s*;/i.exec(head);
  if (fn) {
    const parts = fn[1].match(/'((?:[^']|'')*)'/g) || [];
    // FILE_NAME(name, time_stamp, author, organization, preprocessor_version, originating_system, authorisation)
    const clean = parts.map(p => p.slice(1, -1).replace(/''/g, "'").trim());
    const sys = clean.length >= 2 ? clean[clean.length - 2] : '';
    if (sys && sys.length < 80) cad.system = sys;
  }
  const products = new Set<string>();
  const re = /=\s*PRODUCT\s*\(\s*'((?:[^']|'')*)'\s*,\s*'((?:[^']|'')*)'/g;
  let m: RegExpExecArray | null; let guard = 0;
  while ((m = re.exec(text)) && guard++ < 400) {
    const name = (m[2] || m[1]).replace(/''/g, "'").trim();
    if (name && name.length < 80) products.add(name);
    if (products.size >= 12) break;
  }
  if (products.size) cad.products = [...products];
  return cad;
}

export interface AnalyseOptions { materialId?: string; volume?: number; mesh?: boolean }

/** Full analysis of a STEP text: recognition, rules, strip and process. Throws on unreadable files. */
export function analyseStep(text: string, opts: AnalyseOptions = {}): StepAnalysis {
  const cad = stepHeader(text);
  const { bodies } = loadStep(text) as { bodies: any[] };
  cad.bodies = bodies.length;
  if (!bodies.length) return { cad };
  let bi = 0;
  bodies.forEach((b: any, i: number) => { if (b.brep.faces.length > bodies[bi].brep.faces.length) bi = i; });
  const body = bodies[bi];
  cad.faces = body.brep.faces.length;
  let mesh: any = null;
  try { mesh = tessellate(body.brep); } catch { mesh = null; }
  const an: any = analyzeBody(body.brep, { meshFaces: mesh ? meshFaces(mesh) : null });
  if (an.bbox) {
    const s = [an.bbox.max[0] - an.bbox.min[0], an.bbox.max[1] - an.bbox.min[1], an.bbox.max[2] - an.bbox.min[2]].sort((a, b) => b - a);
    cad.bbox = [r1(s[0]), r1(s[1]), r1(s[2])];
  }
  const out: StepAnalysis = { cad };
  if (opts.mesh && mesh) out.mesh = { position: mesh.attributes.position.array, normal: mesh.attributes.normal.array, index: mesh.index.array };
  // an assembly export holds many solids; sheet analysis is only meaningful for a single part
  if (bodies.length > 3) { out.sheet = { isSheet: false }; return out; }
  const sheet: SheetFeatures = { isSheet: !!an.isSheet };
  if (an.isSheet) {
    sheet.t = r2(an.t);
    const bends: any[] = an.bends || [];
    sheet.bends = bends.length;
    sheet.bendAngles = bends.map(b => Math.round(b.angle)).slice(0, 40);
    if (bends.length) sheet.minBendR = r2(Math.min(...bends.map(b => b.Ri)));
    sheet.drawn = !!(an.drawnWalls && an.drawnWalls.length);
    try {
      const base = prepare(an);
      const set = { matId: checkerMaterial(opts.materialId), volume: opts.volume || 20000, kOverride: null, rates: { ...DEFAULT_RATES, laser: 110, turret: 110 * 0.77, brake: 75, press: 120, smallPress: 120 * 0.62, transfer: 180, years: 5 }, mods: [] };
      const r = evaluate(an, base, set);
      sheet.score = r.verdict?.score;
      sheet.verdict = r.verdict?.label;
      sheet.issues = (r.issues || []).slice(0, 30).map((i: any) => ({ code: i.code, sev: i.sev, title: i.title }));
      if (r.ok && r.S) {
        const S = r.S;
        sheet.flatL = r1(S.L); sheet.flatW = r1(S.W); sheet.flatArea = Math.round(S.area); sheet.cutLength = r1(S.cut);
        sheet.holes = S.nHoles;
        const rounds = (S.holes || []).filter((h: any) => h.type === 'round').map((h: any) => h.d);
        if (rounds.length) sheet.minHole = r2(Math.min(...rounds));
        sheet.cutouts = S.nonStd;
        if (r.frc) {
          sheet.stations = (r.frc.stations || []).map((s: any) => ({ op: s.op, name: s.name, F: s.F ? r1(s.F) : undefined }));
          sheet.pressKN = r.frc.totalKN ? Math.round(r.frc.totalKN) : undefined;
        }
        const prog = r.strips?.prog?.best;
        if (prog) { sheet.stripW = r1(prog.W); sheet.stripPitch = r1(prog.p); sheet.stripUtil = Math.round(prog.util * 1000) / 10; }
        if (r.rec?.best) sheet.route = r.rec.best.o.name;
      }
      if (an.flat && an.flat.outer && an.flat.outer.length) {
        const pt = (p: number[]) => [r2(p[0]), r2(p[1])] as [number, number];
        out.flat = {
          outer: (an.flat.outer[0].pts || []).map(pt),
          inner: (an.flat.inner || []).map((ring: any) => (ring.pts || []).map(pt)),
          bends: bends.filter(b => b.flat && b.flat.center).map(b => ({ a: pt(b.flat.center[0]), b: pt(b.flat.center[1]) })),
        };
      }
    } catch (e) {
      sheet.verdict = 'Recognised as sheet metal; the rule check could not run on this geometry';
    }
  }
  out.sheet = sheet;
  return out;
}
