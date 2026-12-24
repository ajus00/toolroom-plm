// Search over everything in the vault: tools, parts, files and lessons in one index.
//
//   ranking      BM25 (Robertson and Zaragoza 2009) over weighted fields: a hit in a tool number
//                counts more than a hit deep in a document
//   recall       a word also finds its translations and trade synonyms (EN, SV, DE) from the
//                profile, words that start with it, and near spellings when nothing else matches
//   filters      field:value, numeric ranges (t:1.5..2.5, bends:>=4), -exclusions, "phrases"
//   facets       counts per customer, material, phase, operation ... for the current result,
//                so a result can be narrowed by clicking (faceted search, Yee et al. 2003)
//   honesty      the result says which extra words were searched and why each hit matched
//
// The index lives in memory and is rebuilt from the records, so it can never disagree with them.

import type { Db } from './db';
import type { FileRec, ID, Item, Lesson, Part } from './types';
import { fold, nameTokens, textTokens } from './text';
import { confidenceLabel } from './ingest/classify';
import { asOf, deliveryState, difficulty, openIssues, performance as toolPerformance } from './scoring';

export type DocType = 'item' | 'part' | 'file' | 'lesson';

export interface Doc {
  type: DocType;
  id: ID;
  title: string;
  sub: string;
  facets: Record<string, string[]>;
  nums: Record<string, number>;
  date: number;
  boost: number;
  hay: string;
}

export interface Hit { doc: Doc; score: number; why: string[] }

export interface Clause {
  kind: 'term' | 'phrase' | 'facet' | 'num';
  neg: boolean;
  field?: string;
  text: string;
  op?: '>' | '>=' | '<' | '<=' | '=' | '..';
  a?: number;
  b?: number;
  /** a filter on a number whose value is not a number ("t:thick"): reported, not applied */
  bad?: boolean;
}

export interface SearchResult {
  hits: Hit[];
  total: number;
  byType: Record<DocType, number>;
  facets: Record<string, [string, number][]>;
  clauses: Clause[];
  expanded: { term: string; also: string[]; how: 'synonym' | 'prefix' | 'spelling' }[];
  relaxed: boolean;
  unknown: string[];
  /** filters that were typed but could not be applied */
  ignored: string[];
  ms: number;
}

export interface SearchOptions { types?: DocType[]; limit?: number; facets?: string[]; sort?: 'relevance' | 'date' | 'title' }

/** Field names a user may type, mapped to the facet or number they filter. */
const ALIAS: Record<string, string> = {
  type: 'type', in: 'type', is: 'is', has: 'has', cat: 'cat', category: 'cat', kind: 'kind', ext: 'ext', customer: 'customer', cust: 'customer', kund: 'customer',
  mat: 'material', material: 'material', family: 'family', phase: 'phase', fas: 'phase', op: 'op', operation: 'op', problem: 'problem', issue: 'problem',
  tool: 'tooltype', tooltype: 'tooltype', tag: 'tag', year: 'year', ar: 'year', src: 'src', source: 'src', conf: 'conf', perf: 'perf', performance: 'perf',
  diff: 'diff', difficulty: 'diff', drawn: 'drawn', origin: 'origin', impact: 'impact',
  t: 'thickness', thickness: 'thickness', tjocklek: 'thickness', rm: 'rm', bends: 'bends', bockar: 'bends', holes: 'holes', hal: 'holes', minhole: 'minHole',
  st: 'stations', stations: 'stations', steg: 'stations', stripw: 'stripW', width: 'stripW', pitch: 'pitch', kn: 'pressKN', force: 'pressKN', press: 'press',
  designer: 'designer', konstruktor: 'designer', by: 'designer',
  price: 'price', pris: 'price', dfm: 'dfm', loops: 'loops', strokes: 'strokes', size: 'size', l: 'partL', w: 'partW', length: 'partL', hours: 'hours', score: 'perfScore',
};
const NUMERIC = new Set(['thickness', 'rm', 'bends', 'holes', 'minHole', 'stations', 'stripW', 'pitch', 'pressKN', 'price', 'dfm', 'loops', 'strokes', 'size', 'partL', 'partW', 'hours', 'perfScore', 'diffScore', 'year']);
const TYPE_WORD: Record<string, DocType> = { tool: 'item', tools: 'item', item: 'item', items: 'item', product: 'item', part: 'part', parts: 'part', file: 'file', files: 'file', document: 'file', lesson: 'lesson', lessons: 'lesson', knowledge: 'lesson' };

export function parseQuery(q: string): Clause[] {
  const out: Clause[] = [];
  const re = /(-?)(?:([A-Za-zÅÄÖåäö]+):)?(?:"([^"]*)"|(\S+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(q))) {
    const neg = m[1] === '-';
    const rawField = m[2] ? fold(m[2]) : undefined;
    const quoted = m[3] !== undefined;
    const value = quoted ? m[3] : m[4];
    if (!value) continue;
    if (rawField && ALIAS[rawField]) {
      let field = ALIAS[rawField];
      // "press:>800" is the force in kN, "press:P2" is the press by name
      if (field === 'press' && /^(>=|<=|>|<|=)?\d+(?:[.,]\d+)?(\.\.\d+(?:[.,]\d+)?)?$/.test(value)) field = 'pressKN';
      if (NUMERIC.has(field)) {
        const v = value.replace(',', '.');
        const range = /^(-?\d+(?:\.\d+)?)\.\.(-?\d+(?:\.\d+)?)$/.exec(v);
        const cmp = /^(>=|<=|>|<|=)?(-?\d+(?:\.\d+)?)$/.exec(v);
        if (range) { out.push({ kind: 'num', neg, field, text: value, op: '..', a: +range[1], b: +range[2] }); continue; }
        if (cmp) { out.push({ kind: 'num', neg, field, text: value, op: (cmp[1] as Clause['op']) || '=', a: +cmp[2] }); continue; }
        if (field !== 'year') { out.push({ kind: 'num', neg, field, text: m[2] + ':' + value, bad: true }); continue; }
      }
      out.push({ kind: 'facet', neg, field, text: value });
      continue;
    }
    const text = rawField ? m[2] + ':' + value : value;
    out.push({ kind: quoted ? 'phrase' : 'term', neg, text });
  }
  return out;
}

function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = new Array(b.length + 1), cur = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let best = cur[0];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1));
      if (cur[j] < best) best = cur[j];
    }
    if (best > max) return max + 1;
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

interface Posting { d: Uint32Array; w: Float32Array }

export class SearchIndex {
  docs: Doc[] = [];
  private post = new Map<string, Posting>();
  private vocab: string[] = [];
  private len = new Float32Array(0);
  private avgLen = 1;
  private syn = new Map<string, string[]>();
  private labels = new Map<string, Map<string, string>>();
  builtAt = -1;

  constructor(private db: Db) {}

  /** Human label of a facet value, e.g. material "dp600" is "DP600". */
  label(field: string, value: string): string {
    return this.labels.get(field)?.get(value) || value;
  }

  ensure() { if (this.builtAt !== this.db.rev) this.build(); }

  build() {
    const db = this.db, p = db.profile;
    const tmp = new Map<string, { d: number[]; w: number[] }>();
    const docs: Doc[] = [];
    const lens: number[] = [];
    this.labels = new Map();
    const lab = (field: string, value: string, label: string) => { let m = this.labels.get(field); if (!m) { m = new Map(); this.labels.set(field, m); } if (!m.has(value)) m.set(value, label); };
    for (const c of p.categories) lab('cat', c.id, c.label);
    for (const m of p.materials) { lab('material', m.id, m.label); }
    for (const ph of p.phases) lab('phase', ph.id, ph.label);
    for (const o of p.ops) lab('op', o.id, o.label);
    for (const pr of p.problems) lab('problem', pr.id, pr.label);
    for (const t of p.types) lab('tooltype', t.id, t.label);
    for (const s of db.sources.values()) lab('src', s.id, s.label);
    lab('type', 'item', p.item.many); lab('type', 'part', p.part.many); lab('type', 'file', 'Files'); lab('type', 'lesson', 'Lessons');
    const matFamily = new Map(p.materials.map(m => [m.id, m.family] as [string, string]));
    const matLabel = new Map(p.materials.map(m => [m.id, m.label] as [string, string]));
    const catLabel = new Map(p.categories.map(c => [c.id, c.label] as [string, string]));
    const opLabel = new Map(p.ops.map(o => [o.id, o.label] as [string, string]));
    const prLabel = new Map(p.problems.map(o => [o.id, o.label] as [string, string]));
    const typeLabel = new Map(p.types.map(o => [o.id, o.label] as [string, string]));
    const phaseLabel = new Map(p.phases.map(o => [o.id, o.label] as [string, string]));

    let cur = 0; let curLen = 0; const acc = new Map<string, number>();
    const add = (text: string | undefined, boost: number, names = false) => {
      if (!text) return;
      const toks = names ? nameTokens(text) : textTokens(text);
      for (const t of toks) { if (t.length < 2 && !/\d/.test(t)) continue; acc.set(t, (acc.get(t) || 0) + boost); curLen += boost; }
    };
    const addId = (id: string | undefined, boost: number) => {
      if (!id) return;
      add(id, boost, true);
      const whole = fold(id).replace(/[^a-z0-9]+/g, '');
      if (whole.length >= 3) { acc.set(whole, (acc.get(whole) || 0) + boost); curLen += boost; }
    };
    const close = (doc: Doc) => {
      docs.push(doc);
      for (const [t, w] of acc) { let e = tmp.get(t); if (!e) { e = { d: [], w: [] }; tmp.set(t, e); } e.d.push(cur); e.w.push(w); }
      lens.push(Math.max(1, curLen));
      acc.clear(); curLen = 0; cur++;
    };
    const fs = (...v: (string | number | undefined | false)[]) => v.filter(Boolean).map(String);
    const itemNo = new Map<ID, Item>();
    for (const it of db.items.values()) itemNo.set(it.id, it);
    const today = asOf(db).day;

    // ---- tools
    for (const it of db.items.values()) {
      const mat = typeof it.attrs.material === 'string' ? it.attrs.material : undefined;
      const parts = db.partsOf(it);
      const problems = new Set<string>();
      for (const t of it.tryouts) for (const i of t.issues) if (prLabel.has(i.problem)) problems.add(i.problem);
      const perf = toolPerformance(it);
      const diff = difficulty(it, p);
      addId(it.number, 5); add(it.name, 3.5, true); add(it.customer, 2.5); add(it.type ? typeLabel.get(it.type) : '', 2); add(mat ? matLabel.get(mat) : '', 2);
      for (const o of it.ops) add(opLabel.get(o), 1.5);
      add(it.tags.join(' '), 2); add(it.notes, 1); add(phaseLabel.get(it.phase), 0.8);
      for (const pt of parts) { addId(pt.number, 3); add(pt.name, 2, true); }
      for (const t of it.tryouts) for (const i of t.issues) { add(i.desc, 1); add(i.cause, 0.8); add(i.action, 0.8); add(prLabel.get(i.problem), 1); }
      for (const m of it.maint) { add(m.component, 0.8); add(m.cause, 0.8); add(m.action, 0.6); }
      for (const b of it.bom) { add(b.name, 0.5); add(b.article, 0.6, true); add(b.supplier, 0.4); }
      for (const s of it.stations) add(s.desc, 0.5);
      for (const c of it.changes) { add(c.title, 0.8); add(c.desc, 0.5); addId(c.no, 1.5); }
      for (const q of it.quotes) addId(q.no, 2);
      const designer = typeof it.attrs.designer === 'string' ? it.attrs.designer : undefined;
      const presses = [...new Set([typeof it.attrs.press === 'string' ? it.attrs.press : '', ...it.tryouts.map(t => t.press || '')].filter(Boolean))];
      add(designer, 1.5); for (const pr of presses) add(pr, 1, true);
      // trade names of the sheet material ("docol 600" finds a DP600 tool)
      if (mat) for (const k of p.materials.find(x => x.id === mat)?.kw || []) add(k, 0.8, true);
      const dstate = deliveryState(it, today);
      const openI = openIssues(it).length, openC = it.changes.filter(c => c.status === 'requested').length;
      const nums: Record<string, number> = {};
      for (const k of Object.keys(it.attrs)) { const v = it.attrs[k]; if (typeof v === 'number') nums[k] = v; }
      nums.loops = it.tryouts.length;
      if (it.strokes) nums.strokes = it.strokes;
      if (perf) nums.perfScore = perf.value;
      nums.diffScore = diff.value;
      const h = (nums.hoursDesign || 0) + (nums.hoursMake || 0) + (nums.hoursTryout || 0);
      if (h) nums.hours = h;
      const year = it.start ? new Date(it.start).getFullYear() : undefined;
      if (year) nums.year = year;
      close({
        type: 'item', id: it.id, title: `${it.number} ${it.name}`.trim(), sub: fs(it.customer, it.type && typeLabel.get(it.type), phaseLabel.get(it.phase)).join(' · '),
        facets: {
          type: ['item'], customer: fs(it.customer), material: fs(mat), family: fs(mat && matFamily.get(mat)), phase: [it.phase], tooltype: fs(it.type), op: it.ops, problem: [...problems], tag: it.tags,
          year: fs(year && String(year)), src: fs(it.src), perf: fs(perf?.label.toLowerCase()), diff: [diff.label.toLowerCase()], drawn: fs(typeof it.attrs.drawn === 'string' && it.attrs.drawn),
          has: fs(it.quotes.length > 0 && 'quote', it.tryouts.length > 0 && 'tryout', it.maint.length > 0 && 'maintenance', it.bom.length > 0 && 'bom', it.changes.length > 0 && 'changes', parts.some(x => x.feat) && 'model',
            openI > 0 && 'openissue', openC > 0 && 'openchange', it.quotes.some(q => q.actualCost || q.actualHours) && 'postcalc'),
          is: fs(it.pinned && 'pinned', it.archived && 'archived', it.by === 'user' && 'manual', dstate.state === 'late' && 'late', dstate.state === 'risk' && 'behind', dstate.state === 'soon' && 'due'),
          designer: fs(designer), press: presses,
        },
        nums, date: it.end || it.updated, boost: 1.3, hay: fold(`${it.number} ${it.name} ${it.customer || ''}`),
      });
    }
    // ---- parts
    for (const pt of db.parts.values()) {
      addId(pt.number, 5); add(pt.name, 3.5, true); add(pt.customer, 2); add(pt.material ? matLabel.get(pt.material) : '', 2); add(pt.tags.join(' '), 2); add(pt.notes, 1);
      for (const it of db.itemsOfPart(pt)) addId(it.number, 2);
      const nums: Record<string, number> = {};
      if (pt.thickness) nums.thickness = pt.thickness;
      const f = pt.feat;
      if (f) { if (f.bends !== undefined) nums.bends = f.bends; if (f.holes !== undefined) nums.holes = f.holes; if (f.minHole) nums.minHole = f.minHole; if (f.score !== undefined) nums.dfm = f.score; if (f.flatL) nums.partL = f.flatL; if (f.flatW) nums.partW = f.flatW; }
      close({
        type: 'part', id: pt.id, title: `${pt.number} ${pt.name}`.trim(), sub: fs(pt.customer, pt.material && matLabel.get(pt.material), pt.thickness ? pt.thickness + ' mm' : '', pt.rev && 'rev ' + pt.rev).join(' · '),
        facets: { type: ['part'], customer: fs(pt.customer), material: fs(pt.material), family: fs(pt.material && matFamily.get(pt.material)), tag: pt.tags, drawn: fs(f ? (f.drawn ? 'yes' : 'no') : undefined), has: fs(f && 'model') },
        nums, date: pt.updated, boost: 1.15, hay: fold(`${pt.number} ${pt.name} ${pt.customer || ''}`),
      });
    }
    // ---- lessons
    for (const l of db.lessons.values()) {
      const it = l.item ? itemNo.get(l.item) : undefined;
      add(l.title, 3); add(l.body, 1.5);
      for (const x of l.problems) add(prLabel.get(x), 2);
      for (const x of l.ops) add(opLabel.get(x), 1.5);
      for (const x of l.materials) add(matLabel.get(x), 1.5);
      if (it) { addId(it.number, 1.5); add(it.name, 1, true); }
      close({
        type: 'lesson', id: l.id, title: l.title, sub: fs(l.origin, it && (it.number || it.name), l.problems.map(x => prLabel.get(x)).filter(Boolean).join(', ')).join(' · '),
        facets: { type: ['lesson'], problem: l.problems, op: l.ops, material: l.materials, family: l.materials.map(x => matFamily.get(x) || '').filter(Boolean), origin: [l.origin], impact: fs(l.impact), customer: fs(it?.customer), is: fs(l.by === 'user' && 'manual') },
        nums: {}, date: l.updated, boost: 1.1, hay: fold(l.title + ' ' + l.body),
      });
    }
    // ---- files
    for (const f of db.files.values()) {
      const it = f.item ? itemNo.get(f.item) : undefined;
      add(f.name, 3, true); add(f.dir, 0.8, true); add(catLabel.get(f.cat), 1.2);
      if (f.kw) add(f.kw, 1);
      const m = f.meta;
      if (m) {
        for (const id of m.ids || []) addId(id, 1.5);
        add(m.title, 2); add(m.email?.subject, 2); add(m.email?.from, 1); add(m.customer, 1.5);
        for (const pn of m.cad?.products || []) add(pn, 2, true);
        add(m.cad?.system, 0.6);
        for (const x of m.materials || []) add(matLabel.get(x), 1);
        for (const x of m.problems || []) add(prLabel.get(x), 0.8);
        for (const x of m.ops || []) add(opLabel.get(x), 0.6);
      }
      if (it) { addId(it.number, 1.2); add(it.name, 0.8, true); add(it.customer, 0.6); }
      const nums: Record<string, number> = { size: Math.round(f.size / 10485.76) / 100, year: new Date(f.mtime).getFullYear() };
      const sh = m?.sheet;
      if (sh?.isSheet) { if (sh.t) nums.thickness = sh.t; if (sh.bends !== undefined) nums.bends = sh.bends; if (sh.holes !== undefined) nums.holes = sh.holes; if (sh.score !== undefined) nums.dfm = sh.score; }
      else if (m?.thickness?.length) nums.thickness = m.thickness[0];
      if (m?.pressKN) nums.pressKN = m.pressKN;
      if (m?.stations) nums.stations = m.stations;
      const total = m?.amounts && m.amounts.length ? Math.max(...m.amounts.map(a => a.value)) : 0;
      if (total) nums.price = total;
      const review = !f.locked && f.state === 'ok' && (f.cat === 'other' || f.conf < 0.35 || !!m?.error);
      close({
        type: 'file', id: f.id, title: f.name, sub: fs(catLabel.get(f.cat), it && (it.number || it.name), f.dir).join(' · '),
        facets: {
          type: ['file'], cat: [f.cat], kind: [f.kind], ext: fs(f.ext), customer: fs(it?.customer || m?.customer), material: m?.materials || [], family: (m?.materials || []).map(x => matFamily.get(x) || '').filter(Boolean),
          op: m?.ops || [], problem: m?.problems || [], src: [f.src], conf: [confidenceLabel(f.conf)], year: [String(nums.year)], phase: fs(it?.phase),
          is: fs(f.latest === false && 'superseded', f.latest === true && 'latest', f.ctx?.some(c => c.startsWith('informal:')) && 'informal', f.dup && 'duplicate', f.state === 'missing' && 'missing', review && 'review', !f.item && 'unassigned', f.locked && 'confirmed'),
          has: fs(f.hasThumb && 'preview', f.hasText && 'text', sh?.isSheet && 'model', m?.table && 'table'),
        },
        nums, date: f.mtime, boost: f.state === 'missing' ? 0.5 : f.dup ? 0.6 : f.latest === false ? 0.7 : 1, hay: fold(f.name),
      });
    }

    this.docs = docs;
    this.len = Float32Array.from(lens);
    this.avgLen = lens.length ? lens.reduce((a, b) => a + b, 0) / lens.length : 1;
    this.post = new Map();
    for (const [t, e] of tmp) this.post.set(t, { d: Uint32Array.from(e.d), w: Float32Array.from(e.w) });
    this.vocab = [...this.post.keys()].sort();
    this.syn = new Map();
    for (const group of p.synonyms) {
      const words = group.map(fold);
      for (const w of words) {
        const others = words.filter(x => x !== w);
        this.syn.set(w, [...(this.syn.get(w) || []), ...others]);
      }
    }
    this.builtAt = db.rev;
  }

  private prefixes(t: string, max: number): string[] {
    const v = this.vocab;
    let lo = 0, hi = v.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (v[mid] < t) lo = mid + 1; else hi = mid; }
    const out: string[] = [];
    for (let i = lo; i < v.length && out.length < max; i++) { if (!v[i].startsWith(t)) break; if (v[i] !== t) out.push(v[i]); }
    return out;
  }

  private near(t: string): string[] {
    if (t.length < 4 || /^\d+$/.test(t)) return [];
    const max = t.length >= 8 ? 2 : 1;
    const out: [string, number, number][] = [];
    for (const [w, p] of this.post) {
      if (w[0] !== t[0] || Math.abs(w.length - t.length) > max) continue;
      const d = editDistance(t, w, max);
      if (d <= max) out.push([w, d, p.d.length]);
    }
    out.sort((a, b) => a[1] - b[1] || b[2] - a[2]);
    return out.slice(0, 4).map(x => x[0]);
  }

  /** Words to complete a query box with. */
  suggest(prefix: string, max = 8): string[] {
    this.ensure();
    const t = fold(prefix).replace(/[^a-z0-9]+/g, '');
    if (t.length < 2) return [];
    return this.prefixes(t, 400).map(w => [w, this.post.get(w)!.d.length] as [string, number]).sort((a, b) => b[1] - a[1]).slice(0, max).map(x => x[0]);
  }

  search(q: string, opts: SearchOptions = {}): SearchResult {
    const t0 = performance_now();
    this.ensure();
    const clauses = parseQuery(q);
    const N = this.docs.length;
    const expanded: SearchResult['expanded'] = [];
    const unknown: string[] = [];
    // a bare word such as "lessons" narrows the type when the user typed type:
    const typeFilter = new Set<DocType>(opts.types || []);

    // ---- text clauses to scored posting lists
    interface TermSet { clause: Clause; lists: { p: Posting; weight: number; word: string }[] }
    const sets: TermSet[] = [];
    const negLists: Posting[] = [];
    const ignored = clauses.filter(c => c.bad).map(c => c.text);
    const textClauses = clauses.filter(c => c.kind === 'term' || c.kind === 'phrase');
    textClauses.forEach((c, ci) => {
      const isLast = ci === textClauses.length - 1 && !/\s$/.test(q);
      const words = c.kind === 'phrase' ? textTokens(c.text) : textTokens(c.text).length ? textTokens(c.text) : nameTokens(c.text);
      const compact = fold(c.text).replace(/[^a-z0-9]+/g, '');
      const all = [...new Set(c.kind === 'term' && compact.length >= 3 && words.length > 1 ? [...words, compact] : words)];
      if (c.neg) { for (const w of all) { const p = this.post.get(w); if (p) negLists.push(p); } return; }
      // a number typed with its dashes ("V-2305", "Q24-031") is one thing: when the index knows it whole, that is the match
      if (c.kind === 'term' && words.length > 1 && compact.length >= 3 && this.post.has(compact)) { sets.push({ clause: c, lists: [{ p: this.post.get(compact)!, weight: 1.2, word: compact }] }); return; }
      for (const w of words) {
        // a single letter is not indexed ("250 t" is searched as 250)
        if (w.length < 2 && !/\d/.test(w) && words.length + textClauses.length > 1) continue;
        const lists: TermSet['lists'] = [];
        const exact = this.post.get(w);
        if (exact) lists.push({ p: exact, weight: 1, word: w });
        if (c.kind === 'term') {
          if (words.length > 1 && compact.length >= 3 && this.post.has(compact)) lists.push({ p: this.post.get(compact)!, weight: 1.2, word: compact });
          const syns = (this.syn.get(w) || []).filter(s => !s.includes(' ') && this.post.has(s));
          if (syns.length) { expanded.push({ term: w, also: syns.slice(0, 6), how: 'synonym' }); for (const s of syns) lists.push({ p: this.post.get(s)!, weight: 0.7, word: s }); }
          if (w.length >= 3 && (isLast || !exact)) {
            const pre = this.prefixes(w, 30);
            if (pre.length) { if (!exact) expanded.push({ term: w, also: pre.slice(0, 5), how: 'prefix' }); for (const s of pre) lists.push({ p: this.post.get(s)!, weight: 0.75, word: s }); }
          }
          if (!lists.length) {
            const nr = this.near(w);
            if (nr.length) { expanded.push({ term: w, also: nr, how: 'spelling' }); for (const s of nr) lists.push({ p: this.post.get(s)!, weight: 0.6, word: s }); }
          }
        }
        if (!lists.length) unknown.push(w);
        sets.push({ clause: c, lists });
      }
    });

    // ---- filters
    const facetClauses = clauses.filter(c => c.kind === 'facet');
    const numClauses = clauses.filter(c => c.kind === 'num' && !c.bad);
    for (const c of facetClauses) if (c.field === 'type' && !c.neg) { const t = TYPE_WORD[fold(c.text)]; if (t) typeFilter.add(t); }
    const facetOk = (d: Doc): boolean => {
      if (typeFilter.size && !typeFilter.has(d.type)) return false;
      for (const c of facetClauses) {
        if (c.field === 'type') { if (c.neg && TYPE_WORD[fold(c.text)] === d.type) return false; continue; }
        const want = fold(c.text);
        const vals = d.facets[c.field!] || [];
        let ok = false;
        // is: and has: are switches and match whole (is:late is not is:latest); names match from their start or inside their label
        const whole = c.field === 'is' || c.field === 'has';
        for (const v of vals) { const fv = fold(v); if (fv === want || (!whole && (fv.startsWith(want) || fv.includes(want) && c.field === 'press' || fold(this.label(c.field!, v)).includes(want)))) { ok = true; break; } }
        if (ok === c.neg) return false;
      }
      for (const c of numClauses) {
        const v = d.nums[c.field!];
        let ok = false;
        if (v !== undefined) {
          const a = c.a!;
          ok = c.op === '>' ? v > a : c.op === '>=' ? v >= a : c.op === '<' ? v < a : c.op === '<=' ? v <= a : c.op === '..' ? v >= a && v <= c.b! : Math.abs(v - a) <= Math.max(1e-9, Math.abs(a) * 0.001);
        }
        if (ok === c.neg) return false;
      }
      return true;
    };

    // ---- score
    const k1 = 1.2, b = 0.3;
    let scores: Float32Array | null = null;
    let matched: Uint16Array | null = null;
    const whyOf = new Map<number, Set<string>>();
    const usable = sets.filter(s => s.lists.length);
    if (usable.length) {
      scores = new Float32Array(N);
      matched = new Uint16Array(N);
      usable.forEach(s => {
        const best = new Float32Array(N);
        // one idf for the word and everything it was widened to: a rare completion must not outrank the word itself
        let dfAll = 0;
        for (const l of s.lists) dfAll += l.p.d.length;
        dfAll = Math.min(N, dfAll);
        const idf = Math.log(1 + (N - dfAll + 0.5) / (dfAll + 0.5));
        for (const l of s.lists) {
          const df = l.p.d.length;
          for (let i = 0; i < df; i++) {
            const d = l.p.d[i], tf = l.p.w[i];
            const sc = idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * this.len[d] / this.avgLen)) * l.weight;
            if (sc > best[d]) { best[d] = sc; if (l.weight < 1) { let w = whyOf.get(d); if (!w) { w = new Set(); whyOf.set(d, w); } w.add(l.word); } else whyOf.get(d)?.clear(); }
          }
        }
        for (let d = 0; d < N; d++) if (best[d] > 0) { scores![d] += best[d]; matched![d]++; }
      });
    }
    const neg = new Uint8Array(negLists.length ? N : 0);
    for (const p of negLists) for (let i = 0; i < p.d.length; i++) neg[p.d[i]] = 1;
    const phrases = clauses.filter(c => c.kind === 'phrase' && !c.neg).map(c => fold(c.text));

    const collect = (need: number): Hit[] => {
      const hits: Hit[] = [];
      for (let d = 0; d < N; d++) {
        if (scores && (matched![d] < need || scores[d] <= 0)) continue;
        if (neg.length && neg[d]) continue;
        const doc = this.docs[d];
        if (!facetOk(doc)) continue;
        let sc = scores ? scores[d] * doc.boost : doc.boost;
        for (const ph of phrases) if (doc.hay.includes(ph)) sc *= 1.6;
        hits.push({ doc, score: sc, why: whyOf.has(d) ? [...whyOf.get(d)!].slice(0, 3) : [] });
      }
      return hits;
    };
    let relaxed = false;
    let hits: Hit[];
    if (sets.length && !usable.length) hits = [];
    else {
      hits = collect(usable.length);
      // nothing holds every word: show what holds most of them, and say so
      if (!hits.length && usable.length > 1) { hits = collect(Math.max(1, usable.length - 1)); relaxed = hits.length > 0; }
    }
    const sort = opts.sort || 'relevance';
    if (sort === 'date') hits.sort((a, b2) => b2.doc.date - a.doc.date);
    else if (sort === 'title') hits.sort((a, b2) => a.doc.title.localeCompare(b2.doc.title));
    else hits.sort((a, b2) => (b2.score - a.score) || (b2.doc.date - a.doc.date));

    const byType: Record<DocType, number> = { item: 0, part: 0, file: 0, lesson: 0 };
    const facetCount = new Map<string, Map<string, number>>();
    const wanted = opts.facets || [];
    for (const f of wanted) facetCount.set(f, new Map());
    for (const h of hits) {
      byType[h.doc.type]++;
      for (const f of wanted) {
        const m = facetCount.get(f)!;
        for (const v of h.doc.facets[f] || []) m.set(v, (m.get(v) || 0) + 1);
      }
    }
    const facets: SearchResult['facets'] = {};
    for (const f of wanted) facets[f] = [...facetCount.get(f)!.entries()].sort((a, b2) => b2[1] - a[1]).slice(0, 14);
    const total = hits.length;
    return { hits: hits.slice(0, opts.limit || 200), total, byType, facets, clauses, expanded, relaxed, unknown, ignored, ms: Math.round((performance_now() - t0) * 10) / 10 };
  }
}

function performance_now(): number {
  return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
}

/** Help text for the query language, shown next to the search box. */
export const QUERY_HELP: { ex: string; what: string }[] = [
  { ex: 'springback dp600', what: 'both words, in any record; translations and synonyms are searched too' },
  { ex: '"blank holder"', what: 'records with the exact phrase rank first' },
  { ex: 'type:tool mat:dp600 t:1..2', what: 'tools in DP600 between 1 and 2 mm' },
  { ex: 'bends:>=2 stations:<8', what: 'numbers compare with >, >=, <, <=, = and a..b' },
  { ex: 'op:hem problem:crack', what: 'by forming operation and by problem met' },
  { ex: 'cat:quote customer:alfa year:2024', what: 'quotations for one customer in one year' },
  { ex: 'is:superseded', what: 'old revisions; also is:duplicate, is:missing, is:review, is:unassigned' },
  { ex: 'is:late', what: 'tools past their delivery date; also is:behind, is:due, has:openissue, has:openchange' },
  { ex: 'designer:demosson press:P2', what: 'by responsible designer and by press; press:>800 is the force in kN' },
  { ex: 'bracket -beta', what: 'a minus excludes a word or a filter' },
];
