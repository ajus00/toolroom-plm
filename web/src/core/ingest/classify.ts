// Document classification: what does a file mean in the life of a tool?
//
// The method is an additive evidence score, chosen over a trained model on purpose. A small
// company has no labelled data to train on, and an engineer has to be able to see why a file
// landed where it did. Every signal adds a weight to one category and is kept as evidence:
//
//   extension      .msg is correspondence, .nc is an NC program
//   file name      "Offert_2041.pdf" names a quotation
//   folders        a file inside "Provning" belongs to tryout; nearer folders weigh more
//   content        "Quotation no", "strip width", "stroke counter" in the text
//   table shape    a sheet with Pos / Qty / Description columns is a bill of materials
//   geometry       a thin constant-thickness solid is a sheet metal part, a multi-body one a tool
//   learned        corrections the user made earlier
//
// The category with the highest score wins. Confidence combines how strong the winner is with
// how far it is ahead of the runner-up; low confidence sends the file to the review queue.

import type { Evidence, FileKind, FileMeta, LearnedRule } from '../types';
import type { Profile } from '../profile/types';
import { bag, fold, hasPhrase, matchKeyword, parseKeyword, type Bag, type Keyword } from '../text';
import { isTempName } from './kinds';

export interface ClassifyInput {
  name: string;
  ext: string;
  kind: FileKind;
  /** ancestor folder names, outermost first */
  dirs: string[];
  text?: string;
  meta?: FileMeta;
}

export interface ClassifyResult {
  cat: string;
  conf: number;
  ev: Evidence[];
  ctx: string[];
  scores: Record<string, number>;
}

interface Hit { ci: number; w: number; t: string }

const NAME_W = 2.0;
const FOLDER_W = [1.6, 1.0, 0.6, 0.35];
const CUE_W = 1.6;
const CUE_CAP = 4.8;
const LEARNED_W = 8;

const MODEL_CATS = new Set(['part_cad', 'tool_cad', 'component']);
const DRAWING_CATS = new Set(['part_drawing', 'tool_drawing']);
/** when a folder speaks for a category the file kind cannot carry, the nearest sensible one */
const FALLBACK: Record<string, Partial<Record<FileKind, string>>> = {
  part_cad: { cad2d: 'part_drawing', pdf: 'part_drawing', image: 'part_drawing' },
  tool_cad: { cad2d: 'tool_drawing', pdf: 'tool_drawing', image: 'tool_drawing' },
  component: { cad2d: 'tool_drawing', pdf: 'tool_drawing' },
  part_drawing: { cad3d: 'part_cad' },
  tool_drawing: { cad3d: 'tool_cad' },
};
/** kinds whose own nature is stronger than their folder: a photo in "Provning" stays a photo */
const SELF_KINDS = new Set<FileKind>(['image', 'video', 'email', 'archive']);

export function confidenceLabel(conf: number): 'high' | 'medium' | 'low' {
  return conf >= 0.6 ? 'high' : conf >= 0.35 ? 'medium' : 'low';
}

export class Classifier {
  private cats: string[];
  private index: Map<string, number>;
  private single = new Map<string, Hit[]>();
  private longSingles: { word: string; ci: number; w: number; raw: string }[] = [];
  private multi: { k: Keyword; ci: number }[] = [];
  private cues: { ci: number; phrases: string[] }[] = [];
  private exts = new Map<string, { ci: number; w: number }[]>();
  private tokenCache = new Map<string, Hit[]>();
  private folderCache = new Map<string, Hit[]>();
  private learnedFolder = new Map<string, string>();
  private learnedToken = new Map<string, string>();
  private learnedExt = new Map<string, string>();

  constructor(public profile: Profile, rules: LearnedRule[] = []) {
    this.cats = profile.categories.map(c => c.id);
    this.index = new Map(this.cats.map((c, i) => [c, i]));
    profile.categories.forEach((c, ci) => {
      for (const raw of c.kw) {
        const k = parseKeyword(raw);
        if (!k.words.length) continue;
        if (k.words.length === 1) {
          const w = k.words[0];
          const list = this.single.get(w) || [];
          list.push({ ci, w: k.w, t: k.raw });
          this.single.set(w, list);
          if (w.length >= 5) this.longSingles.push({ word: w, ci, w: k.w, raw: k.raw });
        } else this.multi.push({ k, ci });
      }
      if (c.cue && c.cue.length) this.cues.push({ ci, phrases: c.cue.map(fold) });
      if (c.ext) for (const e of Object.keys(c.ext)) {
        const list = this.exts.get(e) || [];
        list.push({ ci, w: c.ext[e] });
        this.exts.set(e, list);
      }
    });
    for (const r of rules) {
      if (!r.cat) continue;
      if (r.type === 'folder') this.learnedFolder.set(r.pattern, r.cat);
      else if (r.type === 'token') this.learnedToken.set(r.pattern, r.cat);
      else if (r.type === 'ext') this.learnedExt.set(r.pattern, r.cat);
    }
  }

  private tokenHits(token: string): Hit[] {
    let hits = this.tokenCache.get(token);
    if (hits) return hits;
    hits = [];
    const exact = this.single.get(token);
    if (exact) for (const h of exact) hits.push(h);
    if (token.length >= 6 && /[a-z]/.test(token)) {
      for (const k of this.longSingles) {
        if (token.length > k.word.length && token.includes(k.word)) hits.push({ ci: k.ci, w: k.w * 0.85, t: k.raw });
      }
    }
    if (this.tokenCache.size < 200000) this.tokenCache.set(token, hits);
    return hits;
  }

  /** best keyword match per category in one name, with a small bonus for further matches */
  private bagScores(b: Bag): Hit[] {
    const best = new Map<number, Hit>();
    const extra = new Map<number, number>();
    const put = (h: Hit) => {
      const cur = best.get(h.ci);
      if (!cur) best.set(h.ci, h);
      else if (h.w > cur.w) { extra.set(h.ci, (extra.get(h.ci) || 0) + cur.w); best.set(h.ci, h); }
      else if (h.t !== cur.t) extra.set(h.ci, (extra.get(h.ci) || 0) + h.w);
    };
    for (const t of b.tokens) {
      // one token speaks at most once per category
      const perCat = new Map<number, Hit>();
      for (const h of this.tokenHits(t)) { const c = perCat.get(h.ci); if (!c || h.w > c.w) perCat.set(h.ci, h); }
      for (const h of perCat.values()) put(h);
    }
    for (const m of this.multi) {
      const s = matchKeyword(b, m.k);
      if (s > 0) put({ ci: m.ci, w: m.k.w * s * 1.15, t: m.k.raw });
    }
    const out: Hit[] = [];
    for (const [ci, h] of best) out.push({ ci, w: h.w + Math.min(h.w, 0.35 * (extra.get(ci) || 0)), t: h.t });
    return out;
  }

  private folderHits(dir: string): Hit[] {
    let hits = this.folderCache.get(dir);
    if (!hits) { hits = this.bagScores(bag(dir)); this.folderCache.set(dir, hits); }
    return hits;
  }

  /** Categories a folder name speaks for, strongest first. Used by the structure inference. */
  folderCategories(dir: string): { cat: string; w: number }[] {
    const learned = this.learnedFolder.get(fold(dir).trim());
    const out = this.folderHits(dir).map(h => ({ cat: this.cats[h.ci], w: h.w })).sort((a, b) => b.w - a.w);
    if (learned) out.unshift({ cat: learned, w: LEARNED_W });
    return out;
  }

  classify(input: ClassifyInput): ClassifyResult {
    const { name, ext, kind, dirs } = input;
    if (isTempName(name, ext)) {
      return { cat: 'temp', conf: 1, ev: [{ s: 'name', c: 'temp', w: 9, t: 'temporary or system file' }], ctx: [], scores: { temp: 9 } };
    }
    const n = this.cats.length;
    const score = new Float64Array(n);
    const ev: Evidence[] = [];
    const ctx = new Set<string>();
    const add = (ci: number, w: number, s: Evidence['s'], t: string) => {
      if (w <= 0) return;
      score[ci] += w;
      ev.push({ s, c: this.cats[ci], w: Math.round(w * 100) / 100, t });
    };
    const route = (ci: number): { ci: number; factor: number } | null => {
      // can this file kind carry the category at all?
      const cat = this.cats[ci];
      if (MODEL_CATS.has(cat) && kind !== 'cad3d') {
        const fb = FALLBACK[cat][kind];
        return fb && this.index.has(fb) ? { ci: this.index.get(fb)!, factor: 0.8 } : null;
      }
      if (DRAWING_CATS.has(cat) && kind === 'cad3d') {
        const fb = FALLBACK[cat][kind];
        return fb && this.index.has(fb) ? { ci: this.index.get(fb)!, factor: 0.8 } : null;
      }
      if (cat === 'photo' && kind !== 'image' && kind !== 'video') return null;
      if (cat === 'archive' && kind !== 'archive') return null;
      return { ci, factor: 1 };
    };

    // 1. extension
    const eh = this.exts.get(ext);
    if (eh) for (const h of eh) add(h.ci, h.w, 'ext', '.' + ext);

    // 2. file name
    const nb = bag(name.replace(/\.[^.]+$/, ''));
    for (const h of this.bagScores(nb)) {
      const r = route(h.ci);
      if (r) add(r.ci, h.w * NAME_W * r.factor, 'name', `name contains "${h.t}"`);
    }

    // 3. folders, nearest first
    const selfKind = SELF_KINDS.has(kind);
    for (let d = dirs.length - 1, depth = 0; d >= 0 && depth < FOLDER_W.length; d--, depth++) {
      const dir = dirs[d];
      const learned = this.learnedFolder.get(fold(dir).trim());
      if (learned && this.index.has(learned)) {
        const r = route(this.index.get(learned)!);
        if (r) add(r.ci, LEARNED_W * FOLDER_W[depth] / FOLDER_W[0], 'learned', `you filed folder "${dir}" as ${learned}`);
      }
      for (const h of this.folderHits(dir)) {
        const r = route(h.ci);
        const cat = this.cats[h.ci];
        if (!r) { if (h.w >= 1.2 && cat !== 'photo' && cat !== 'archive') ctx.add(cat); continue; }
        if (selfKind && this.cats[r.ci] !== 'photo' && this.cats[r.ci] !== 'correspondence' && this.cats[r.ci] !== 'archive') {
          if (h.w >= 1.2) ctx.add(cat);
          add(r.ci, h.w * FOLDER_W[depth] * 0.3, 'context', `folder "${dir}"`);
        } else add(r.ci, h.w * FOLDER_W[depth] * r.factor, 'folder', `folder "${dir}"`);
      }
    }

    // 4. content
    if (input.text) {
      const f = fold(input.text.slice(0, 6000));
      for (const c of this.cues) {
        let got = 0; let first = '';
        for (const p of c.phrases) {
          if (hasPhrase(f, p)) { got += CUE_W; if (!first) first = p; if (got >= CUE_CAP) break; }
        }
        if (got > 0) {
          const r = route(c.ci);
          if (r) add(r.ci, Math.min(CUE_CAP, got) * r.factor, 'content', `text contains "${first}"`);
        }
      }
      // the heading of a document often names its type
      const head = bag(input.text.slice(0, 240));
      for (const h of this.bagScores(head)) {
        const r = route(h.ci);
        if (r && h.w >= 1.5) add(r.ci, h.w * 0.9 * r.factor, 'content', `heading contains "${h.t}"`);
      }
    }

    // 5. table shape and geometry
    const meta = input.meta;
    if (meta?.table) {
      const map: Record<string, string> = { bom: 'bom', maintenance: 'maintenance', quote: 'costing', tryout: 'tryout' };
      const cat = map[meta.table.kind];
      if (cat && this.index.has(cat)) add(this.index.get(cat)!, 4, 'table', `columns look like a ${meta.table.kind} table: ${meta.table.headers.slice(0, 4).join(', ')}`);
    }
    if (meta?.email && this.index.has('correspondence')) add(this.index.get('correspondence')!, 1.5, 'content', 'has e-mail headers');
    if (kind === 'cad3d' && meta) {
      if (meta.sheet?.isSheet && this.index.has('part_cad')) {
        add(this.index.get('part_cad')!, 3, 'geometry', `constant thickness ${meta.sheet.t} mm: a sheet metal part`);
      } else if (meta.cad && (meta.cad.bodies || 0) > 3 && this.index.has('tool_cad')) {
        add(this.index.get('tool_cad')!, 3, 'geometry', `${meta.cad.bodies} solid bodies: an assembly`);
      } else if (meta.sheet && !meta.sheet.isSheet && this.index.has('component')) {
        add(this.index.get('component')!, 1.5, 'geometry', 'a solid that is not sheet metal');
      }
    }

    // 6. learned rules on tokens and extensions
    for (const t of nb.tokens) {
      const cat = this.learnedToken.get(t);
      if (cat && this.index.has(cat)) add(this.index.get(cat)!, LEARNED_W, 'learned', `you filed names with "${t}" as ${cat}`);
    }
    const le = this.learnedExt.get(ext);
    if (le && this.index.has(le)) add(this.index.get(le)!, LEARNED_W, 'learned', `you filed .${ext} files as ${le}`);

    // decide
    let b1 = -1, b2 = -1;
    for (let i = 0; i < n; i++) {
      if (b1 < 0 || score[i] > score[b1]) { b2 = b1; b1 = i; }
      else if (b2 < 0 || score[i] > score[b2]) b2 = i;
    }
    const s1 = b1 >= 0 ? score[b1] : 0;
    const s2 = b2 >= 0 ? score[b2] : 0;
    const scores: Record<string, number> = {};
    for (let i = 0; i < n; i++) if (score[i] > 0) scores[this.cats[i]] = Math.round(score[i] * 100) / 100;
    if (s1 < 0.95) return { cat: 'other', conf: 0, ev: [], ctx: [...ctx], scores };
    const strength = 1 - Math.exp(-s1 / 3);
    const margin = (s1 - s2) / s1;
    const conf = Math.round(strength * (0.5 + 0.5 * margin) * 100) / 100;
    const cat = this.cats[b1];
    ctx.delete(cat);
    for (let i = 0; i < n; i++) if (i !== b1 && score[i] >= 1.5 && score[i] >= 0.45 * s1) ctx.add(this.cats[i]);
    ctx.delete('other'); ctx.delete('temp');
    const runner = b2 >= 0 && s2 > 0 ? this.cats[b2] : '';
    const kept = ev.filter(e => e.c === cat || e.c === runner).sort((a, b) => (a.c === cat ? 0 : 1) - (b.c === cat ? 0 : 1) || b.w - a.w).slice(0, 6);
    return { cat, conf, ev: kept, ctx: [...ctx], scores };
  }
}
