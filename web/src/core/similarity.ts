// Similarity between tools, and estimates from the nearest earlier tools.
//
// The measure is Gower's general coefficient of similarity (Gower 1971), chosen because a tool is
// described by mixed data: numbers (thickness, bends, stations), categories (material, tool type)
// and sets (forming operations), with gaps where a value is unknown. Gower compares each attribute
// on its own scale, skips the ones missing on either side, and averages with weights:
//
//     S(a, b) = sum_k w_k * s_k(a, b) / sum_k w_k        over the attributes known for both
//
//     number      s = 1 - |a - b| / range                (log scale for force, volume, price)
//     category    s = 1 if equal; material: 0.6 if the same family (two dual-phase grades)
//     set         s = |A and B| / |A or B|               (Jaccard, for the operations)
//
// The result lists every attribute with its own similarity, so "82 % similar" can be opened and
// read. Coverage says how much of the comparison was possible, because a high score on two shared
// attributes is not the same as a high score on twelve.
//
// Estimates follow case-based reasoning (Aamodt and Plaza 1994): retrieve the most similar past
// cases, reuse their outcome. The estimate is the similarity-weighted median of the neighbours,
// shown together with the neighbours themselves and their spread.

import type { Db } from './db';
import type { ID, Item } from './types';
import type { Profile } from './profile';
import { performance, economy } from './scoring';

export type SimValue = number | string | string[] | undefined;
export type SimProfile = Record<string, SimValue>;

export interface SimPart { attr: string; label: string; unit?: string; sim: number; weight: number; a: SimValue; b: SimValue }
export interface SimScore { score: number; coverage: number; parts: SimPart[]; shared: number }
export interface SimResult extends SimScore { item: Item }

const LOG_SCALE = new Set(['pressKN', 'volume', 'price', 'lifeStrokes', 'weight']);

export function itemProfile(it: Item): SimProfile {
  const p: SimProfile = {};
  for (const k of Object.keys(it.attrs)) { const v = it.attrs[k]; if (typeof v === 'number' || typeof v === 'string') p[k] = v; }
  if (it.type) p.type = it.type;
  if (it.ops.length) p.ops = it.ops.filter(o => o !== 'idle');
  return p;
}

export class Similarity {
  private attrs: { id: string; label: string; unit?: string; kind: 'num' | 'cat' | 'set'; w: number; log: boolean }[] = [];
  private range = new Map<string, [number, number]>();
  private family = new Map<string, string>();
  private profile: Profile;

  constructor(private db: Db) {
    this.profile = db.profile;
    const over = db.meta.settings.simWeights || {};
    for (const a of this.profile.attrs) {
      const w = over[a.id] ?? a.sim ?? 0;
      if (w > 0) this.attrs.push({ id: a.id, label: a.label, unit: a.unit, kind: a.type === 'number' ? 'num' : 'cat', w, log: LOG_SCALE.has(a.id) });
    }
    this.attrs.push({ id: 'type', label: this.profile.item.one + ' type', kind: 'cat', w: over.type ?? 1.5, log: false });
    this.attrs.push({ id: 'ops', label: 'Operations', kind: 'set', w: over.ops ?? 2, log: false });
    for (const m of this.profile.materials) this.family.set(m.id, m.family);
    for (const a of this.attrs) {
      if (a.kind !== 'num') continue;
      let lo = Infinity, hi = -Infinity;
      for (const it of db.items.values()) { const v = it.attrs[a.id]; if (typeof v === 'number' && Number.isFinite(v) && (!a.log || v > 0)) { const x = a.log ? Math.log(v) : v; if (x < lo) lo = x; if (x > hi) hi = x; } }
      if (lo <= hi) this.range.set(a.id, [lo, hi]);
    }
  }

  get weights(): { id: string; label: string; w: number }[] { return this.attrs.map(a => ({ id: a.id, label: a.label, w: a.w })); }

  compare(a: SimProfile, b: SimProfile): SimScore {
    let sw = 0, ss = 0, total = 0, shared = 0;
    const parts: SimPart[] = [];
    for (const at of this.attrs) {
      total += at.w;
      const x = a[at.id], y = b[at.id];
      if (x === undefined || y === undefined || x === '' || y === '') continue;
      let s: number;
      if (at.kind === 'num') {
        if (typeof x !== 'number' || typeof y !== 'number') continue;
        const r = this.range.get(at.id);
        let u = x, v = y;
        if (at.log) { if (x <= 0 || y <= 0) continue; u = Math.log(x); v = Math.log(y); }
        // the range also covers the query itself, so a value outside the archive still compares
        const lo = Math.min(r ? r[0] : u, u, v), hi = Math.max(r ? r[1] : u, u, v);
        s = hi > lo ? 1 - Math.abs(u - v) / (hi - lo) : 1;
      } else if (at.kind === 'set') {
        const A = new Set(Array.isArray(x) ? x : [String(x)]), B = new Set(Array.isArray(y) ? y : [String(y)]);
        if (!A.size || !B.size) continue;
        let inter = 0; for (const v of A) if (B.has(v)) inter++;
        s = inter / (A.size + B.size - inter);
      } else {
        const u = String(x), v = String(y);
        if (u === v) s = 1;
        else if (at.id === 'material' && this.family.get(u) && this.family.get(u) === this.family.get(v)) s = 0.6;
        else s = 0;
      }
      sw += at.w; ss += at.w * s; shared++;
      parts.push({ attr: at.id, label: at.label, unit: at.unit, sim: s, weight: at.w, a: x, b: y });
    }
    parts.sort((p, q) => q.weight * q.sim - p.weight * p.sim);
    return { score: sw ? ss / sw : 0, coverage: total ? sw / total : 0, parts, shared };
  }

  /** The most similar tools to a tool or to a free description (a new inquiry). */
  similar(to: ID | SimProfile, opts: { limit?: number; minShared?: number; phases?: string[] } = {}): SimResult[] {
    const self = typeof to === 'string' ? this.db.items.get(to) : undefined;
    const base = self ? itemProfile(self) : (to as SimProfile);
    const out: SimResult[] = [];
    for (const it of this.db.items.values()) {
      if (self && it.id === self.id) continue;
      if (it.archived) continue;
      if (opts.phases && !opts.phases.includes(it.phase)) continue;
      const r = this.compare(base, itemProfile(it));
      if (r.shared < (opts.minShared ?? 3)) continue;
      out.push({ ...r, item: it });
    }
    // rank by similarity, discounted when little could be compared
    out.sort((a, b) => b.score * (0.5 + 0.5 * b.coverage) - a.score * (0.5 + 0.5 * a.coverage));
    return out.slice(0, opts.limit ?? 10);
  }
}

export interface Estimate { key: string; label: string; unit: string; value: number; low: number; high: number; n: number; cases: { item: Item; value: number; sim: number }[] }

function weightedMedian(pairs: [number, number][]): number {
  const s = [...pairs].sort((a, b) => a[0] - b[0]);
  const total = s.reduce((t, p) => t + p[1], 0);
  let acc = 0;
  for (const [v, w] of s) { acc += w; if (acc >= total / 2) return v; }
  return s[s.length - 1][0];
}

export interface EstimateOptions { k?: number; /** quotations that were lost count too (their price was not accepted by a customer) */ includeLost?: boolean; /** leave out neighbours compared on less than this share of the weight */ minCoverage?: number }

/** What the nearest earlier tools cost and how they went: the base for a quotation, not the quotation. */
export function estimate(neigh: SimResult[], currency: string, opts: EstimateOptions | number = {}): Estimate[] {
  const o: EstimateOptions = typeof opts === 'number' ? { k: opts } : opts;
  const k = o.k ?? 5;
  const priced = (it: Item) => o.includeLost !== false || it.phase !== 'lost';
  const defs: { key: string; label: string; unit: string; get: (it: Item) => number | undefined }[] = [
    { key: 'price', label: 'Price', unit: currency, get: it => (priced(it) ? [...it.quotes].reverse().find(q => q.price && (o.includeLost !== false || q.outcome !== 'lost'))?.price : undefined) },
    { key: 'hoursDesign', label: 'Design hours', unit: 'h', get: it => (priced(it) ? num(it.attrs.hoursDesign) : undefined) },
    { key: 'hoursMake', label: 'Manufacturing hours', unit: 'h', get: it => (priced(it) ? num(it.attrs.hoursMake) : undefined) },
    { key: 'hoursTryout', label: 'Tryout hours', unit: 'h', get: it => (priced(it) ? num(it.attrs.hoursTryout) : undefined) },
    { key: 'overrun', label: 'Hours used against calculated', unit: '%', get: it => { const e = economy(it); return e.calc.hours && e.actual.hours ? Math.round((e.actual.hours - e.calc.hours) / e.calc.hours * 100) : undefined; } },
    { key: 'loops', label: 'Tryout loops', unit: '', get: it => (it.tryouts.length ? it.tryouts.length : undefined) },
    { key: 'stations', label: 'Stations', unit: '', get: it => num(it.attrs.stations) },
    { key: 'pressKN', label: 'Press force', unit: 'kN', get: it => num(it.attrs.pressKN) },
    { key: 'perf', label: 'Performance of these tools', unit: '/100', get: it => performance(it)?.value },
  ];
  const out: Estimate[] = [];
  const pool = o.minCoverage ? neigh.filter(n => n.coverage >= o.minCoverage!) : neigh;
  for (const d of defs) {
    const cases: Estimate['cases'] = [];
    for (const n of pool) { const v = d.get(n.item); if (v !== undefined && Number.isFinite(v)) cases.push({ item: n.item, value: v, sim: n.score }); if (cases.length >= k) break; }
    if (!cases.length) continue;
    const vals = cases.map(c => c.value);
    out.push({ key: d.key, label: d.label, unit: d.unit, value: weightedMedian(cases.map(c => [c.value, Math.max(0.05, c.sim)] as [number, number])), low: Math.min(...vals), high: Math.max(...vals), n: cases.length, cases });
  }
  return out;
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
