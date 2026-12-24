// The scan: from a folder to a filled database, without the user sorting anything first.
//
//   1  list       every file with size and date; temporary files and system folders are skipped
//   2  compare    files already known with the same size and date are not read again
//   3  structure  which folders are tool projects, which only group them (structure.ts)
//   4  read       content, facts and a preview per file (extract/)
//   5  classify   what each file is, with the evidence kept as the "why" (classify.ts)
//   6  relate     duplicates by content, revision chains by name
//   7  build      one tool record per project folder and one part record per customer part,
//                 filled from the files; every value remembers the file it came from
//   8  review     what the scan was unsure about is queued for the user instead of guessed
//
// The scan only reads. A value a person has typed is never overwritten by a later scan: not a field
// of the tool, and not a field of a row (a tryout issue, a maintenance event, a milestone ...).
// Each row remembers which of its fields were typed (userKeys) and where in its file it came from
// (srcKey), so even a full rescan puts the file's values around the typed ones.

import type { Db } from '../db';
import type { BomLine, Change, Edited, FileRec, ID, Item, Lesson, MaintEvent, Milestone, Part, Press, Prov, Quote, Source, Tryout, TryoutIssue, LearnedRule } from '../types';
import { newId, SCAN_VERSION } from '../types';
import { forceFactor } from '../scoring';
import type { Profile } from '../profile';
import { extOf, fold, keywordsOf, stemOf } from '../text';
import { Classifier } from './classify';
import { kindOf, isTempName, SKIP_DIRS } from './kinds';
import { inferStructure, type ProjectGuess, type ScanEntry } from './structure';
import { deliveryWeekDate, findTerms, parseRevision, pickTotal, revRank } from './entities';
import { extractFile, type ExtractEnv, type Extracted } from './extract';
import type { FileSource } from './source';
import type { SheetData } from './extract/ooxml';

export interface ScanProgress { stage: 'list' | 'structure' | 'read' | 'build' | 'save' | 'done'; done: number; total: number; current?: string }

export interface ScanOptions {
  sourceId?: ID;
  force?: boolean;
  thumbs?: boolean;
  signal?: AbortSignal;
  onProgress?: (p: ScanProgress) => void;
  concurrency?: number;
}

export interface ScanReport {
  source: Source;
  files: number; added: number; changed: number; unchanged: number; missing: number; skipped: number;
  read: number; errors: number;
  items: number; newItems: number; parts: number; lessons: number; review: number; duplicates: number;
  byCat: Record<string, number>;
  ms: number;
}

interface Side { bom?: BomLine[]; maint?: MaintEvent[]; issues?: { loop?: number; issue: TryoutIssue }[]; text?: string; sheets?: SheetData[] }

const findIdsQuick = (w: string) => /\d{3,}/.test(w);
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const LOST_DIR = /^(forlorad|forlorade|lost|ej order|avbojd|avbojda|verloren|abgelehnt|not won|tappade)\b/;

function fnv(data: Uint8Array): string {
  let h = 0x811c9dc5;
  const n = data.length;
  const step = (a: number, b: number) => { for (let i = a; i < b; i++) { h ^= data[i]; h = Math.imul(h, 0x01000193); } };
  if (n <= 131072) step(0, n); else { step(0, 65536); step(n - 65536, n); }
  return (h >>> 0).toString(36);
}

/** True for a file the review queue should show. */
export function needsReview(f: FileRec): boolean {
  if (f.locked || f.state !== 'ok' || f.cat === 'temp' || f.cat === 'archive') return false;
  return f.cat === 'other' || f.conf < 0.35 || !!(f.meta && f.meta.error);
}

export async function scanSource(db: Db, src: FileSource, env: ExtractEnv, opts: ScanOptions = {}): Promise<ScanReport> {
  const t0 = Date.now();
  const profile = db.profile;
  const settings = db.meta.settings;
  const progress = (p: ScanProgress) => { if (opts.onProgress) opts.onProgress(p); };
  const stop = () => { if (opts.signal?.aborted) throw new DOMException('The scan was stopped.', 'AbortError'); };

  // ---- 1 list
  progress({ stage: 'list', done: 0, total: 0 });
  const listed = await src.list(n => progress({ stage: 'list', done: n, total: 0 }), opts.signal);
  stop();
  let source = (opts.sourceId && db.sources.get(opts.sourceId)) || [...db.sources.values()].find(s => s.kind === src.kind && s.label === src.label && (s.root || '') === (src.root || ''));
  if (!source) source = { id: newId('s'), kind: src.kind, label: src.label, root: src.root, added: Date.now() };
  const exclude = new Set((source.exclude || []).map(fold));
  let skipped = 0;
  const entries: ScanEntry[] = [];
  for (const e of listed) {
    const segs = e.path.split('/');
    const name = segs[segs.length - 1];
    if (!name || name.startsWith('.')) { skipped++; continue; }
    let bad = false;
    for (let i = 0; i < segs.length - 1; i++) { const s = segs[i].toLowerCase(); if (SKIP_DIRS.has(s) || exclude.has(fold(segs[i])) || s.startsWith('.')) { bad = true; break; } }
    if (bad) { skipped++; continue; }
    const ext = extOf(name);
    if (settings.ignoreTemp && isTempName(name, ext)) { skipped++; continue; }
    entries.push({ path: e.path, name, ext, kind: kindOf(ext), size: e.size, mtime: e.mtime });
  }
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  // ---- 2 compare with what is known
  const known = new Map<string, FileRec>();
  for (const f of db.files.values()) if (f.src === source.id) known.set(f.path, f);
  const run = ++db.meta.scanRun;

  // ---- 3 structure
  progress({ stage: 'structure', done: 0, total: entries.length });
  const classifier = new Classifier(profile, db.meta.rules);
  const structure = inferStructure(entries, profile, classifier, db.meta.rules, src.label);
  stop();

  // ---- 4 + 5 read and classify
  const limits = { contentMaxBytes: settings.contentMaxMB * 1048576, geometryMaxBytes: settings.geometryMaxMB * 1048576, thumbs: opts.thumbs !== false };
  const recs: FileRec[] = new Array(entries.length);
  const side = new Map<ID, Side>();
  const texts: [string, unknown][] = [];
  const thumbs: [string, unknown][] = [];
  let added = 0, changed = 0, unchanged = 0, read = 0, errors = 0, done = 0;
  const todo: number[] = [];
  entries.forEach((e, i) => {
    const old = known.get(e.path);
    if (old && !opts.force && old.size === e.size && old.mtime === e.mtime && old.state === 'ok') {
      old.seen = run;
      recs[i] = old; unchanged++;
    } else todo.push(i);
  });
  const flush = async () => {
    if (texts.length) await db.kv.putMany('texts', texts.splice(0));
    if (thumbs.length) await db.kv.putMany('thumbs', thumbs.splice(0));
  };
  let cursor = 0;
  const worker = async () => {
    for (;;) {
      stop();
      const k = cursor++;
      if (k >= todo.length) return;
      const i = todo[k];
      const e = entries[i];
      const old = known.get(e.path);
      const segs = e.path.split('/');
      const dirs = segs.slice(0, -1);
      const first = classifier.classify({ name: e.name, ext: e.ext, kind: e.kind, dirs });
      let sig: string | undefined;
      const reader = async () => { const d = await src.read(e.path); sig = e.size + ':' + fnv(d); return d; };
      let ex: Extracted;
      try { ex = await extractFile({ name: e.name, ext: e.ext, kind: e.kind, size: e.size, hint: first.cat }, reader, env, limits, profile); }
      catch (err: any) { ex = { text: '', meta: { error: String(err?.message || err).slice(0, 160) } }; }
      if (sig) read++;
      if (ex.meta.error) errors++;
      const c = ex.text || ex.meta.table || ex.meta.sheet || ex.meta.dxf
        ? classifier.classify({ name: e.name, ext: e.ext, kind: e.kind, dirs, text: ex.text.slice(0, 20000), meta: ex.meta })
        : first;
      const rv = parseRevision(stemOf(e.name));
      const id = old ? old.id : newId('f');
      const rec: FileRec = {
        id, src: source!.id, path: e.path, name: e.name, ext: e.ext, dir: dirs.join('/'), size: e.size, mtime: e.mtime, kind: e.kind,
        cat: c.cat, conf: Math.round(c.conf * 100) / 100, ev: c.ev.slice(0, 8), ctx: c.ctx.length ? c.ctx : undefined,
        rev: rv.rev, revKey: rv.key || undefined, sig: sig || (e.size > 1024 ? 'w:' + e.size + ':' + e.name.toLowerCase() : undefined),
        meta: Object.keys(ex.meta).length ? ex.meta : undefined, kw: ex.text ? keywordsOf(ex.text) : undefined,
        hasText: !!ex.text, hasThumb: !!ex.thumb, state: 'ok', added: old ? old.added : Date.now(), seen: run,
      };
      if (old && old.locked) { rec.cat = old.cat; rec.conf = old.conf; rec.ev = old.ev; rec.locked = true; }
      if (rv.informal) (rec.ctx = rec.ctx || []).push('informal:' + rv.informal);
      recs[i] = rec;
      if (old) changed++; else added++;
      if (ex.text) texts.push([id, ex.text.slice(0, 8000)]);
      if (ex.thumb) thumbs.push([id, ex.thumb]);
      if (ex.bom || ex.maint || ex.issues || ex.sheets || ex.text) side.set(id, { bom: ex.bom, maint: ex.maint, issues: ex.issues, text: ex.text, sheets: ex.sheets });
      done++;
      if (done % 5 === 0 || done === todo.length) progress({ stage: 'read', done, total: todo.length, current: e.path });
      if (texts.length + thumbs.length > 300) await flush();
    }
  };
  progress({ stage: 'read', done: 0, total: todo.length });
  await Promise.all(Array.from({ length: Math.max(1, Math.min(opts.concurrency || 4, todo.length || 1)) }, worker));
  await flush();
  stop();

  // ---- 6 relate: duplicates and revisions
  progress({ stage: 'build', done: 0, total: structure.projects.length });
  const bySig = new Map<string, FileRec>();
  let duplicates = 0;
  for (const f of recs) {
    f.dup = undefined;
    if (!f.sig) continue;
    const firstSeen = bySig.get(f.sig);
    if (firstSeen) { f.dup = firstSeen.id; duplicates++; } else bySig.set(f.sig, f);
  }

  // ---- 7 build tools and parts
  const itemByKey = new Map<string, Item>();
  const existingByDir = new Map<string, Item>();
  const existingByNumber = new Map<string, Item>();
  for (const it of db.items.values()) {
    if (it.src === source.id && it.dir !== undefined) existingByDir.set(it.dir, it);
    if (it.number) existingByNumber.set(fold(it.number), it);
  }
  const now = Date.now();
  let newItems = 0;
  const touchedItems: Item[] = [];
  for (const g of structure.projects) {
    let it = g.dir !== undefined ? existingByDir.get(g.dir) : undefined;
    if (!it && g.number) { const same = existingByNumber.get(fold(g.number)); if (same && (same.src === source.id || same.by === 'user')) it = same; }
    if (!it) {
      it = { id: newId('t'), number: g.number, name: g.name, phase: 'inquiry', parts: [], src: source.id, dir: g.dir, attrs: {}, prov: {}, ops: [], stations: [], bom: [], tryouts: [], changes: [], maint: [],
        quotes: [], milestones: [], checks: {}, tags: [], created: now, updated: now, by: 'scan' };
      newItems++;
    }
    itemByKey.set(g.key, it);
    touchedItems.push(it);
  }
  for (let i = 0; i < recs.length; i++) {
    const key = structure.owner[i];
    const it = key ? itemByKey.get(key) : undefined;
    // a link the user made by hand is kept
    if (recs[i].item && db.items.has(recs[i].item!) && !it && recs[i].ctx?.includes('linked')) continue;
    recs[i].item = it ? it.id : undefined;
  }
  // a model whose name carries the tool number belongs to the tool, not to the customer's part
  const ASM = new Set(['sldasm', 'iam', 'asm', 'catproduct']);
  for (const f of recs) {
    if (f.kind !== 'cad3d' || f.locked || f.conf >= 0.5 || !f.item) continue;
    if (f.cat !== 'part_cad' && f.cat !== 'other') continue;
    const no = fold(touchedItems.find(t => t.id === f.item)?.number || '');
    if (no.length < 3 || !fold(f.name).includes(no) || f.meta?.sheet?.isSheet) continue;
    const cat = ASM.has(f.ext) ? 'tool_cad' : 'component';
    if (!profile.categories.some(c => c.id === cat)) continue;
    f.cat = cat; f.conf = 0.5;
    f.ev = [{ s: 'context', c: cat, w: 2, t: 'the file name carries the tool number ' + no.toUpperCase() }, ...f.ev.slice(0, 5)];
  }
  // revision chains inside one tool (or one folder for loose files)
  const chains = new Map<string, FileRec[]>();
  for (const f of recs) {
    f.latest = undefined;
    if (!f.revKey) continue;
    const k = (f.item || 'd:' + f.dir) + '|' + f.revKey + '.' + f.ext;
    const l = chains.get(k); if (l) l.push(f); else chains.set(k, [f]);
  }
  for (const list of chains.values()) {
    if (list.length < 2) continue;
    if (!list.some(f => f.rev || f.ctx?.some(c => c.startsWith('informal:')))) continue;
    list.sort((a, b) => (revRank(b.rev) - revRank(a.rev)) || (b.mtime - a.mtime));
    list.forEach((f, i) => { f.latest = i === 0; });
  }

  const partsByNumber = new Map<string, Part>();
  for (const p of db.parts.values()) if (p.number) partsByNumber.set(fold(p.number), p);
  const touchedParts = new Map<ID, Part>();
  const newLessons: Lesson[] = [];
  const fixedLessons: Lesson[] = [];
  const lessonKeys = new Set<string>();
  const lessonByKey = new Map<string, Lesson>();
  for (const l of db.lessons.values()) { const k = (l.item || '') + '|' + fold(l.title); lessonKeys.add(k); lessonByKey.set(k, l); }
  const filesByItem = new Map<ID, FileRec[]>();
  for (const f of recs) if (f.item) { const l = filesByItem.get(f.item); if (l) l.push(f); else filesByItem.set(f.item, [f]); }
  let built = 0;
  for (const g of structure.projects) {
    const it = itemByKey.get(g.key)!;
    const fl = filesByItem.get(it.id) || [];
    buildItem(it, g, fl, side, profile, now, src.label);
    const part = buildPart(it, g, fl, partsByNumber, db.parts, profile, now);
    if (part) touchedParts.set(part.id, part);
    for (const l of lessonsFromItem(it, profile, now)) {
      const k = (l.item || '') + '|' + fold(l.title);
      if (!lessonKeys.has(k)) { lessonKeys.add(k); newLessons.push(l); continue; }
      // a lesson nobody has edited follows the record: its operation comes from the documented station plan
      const old = lessonByKey.get(k);
      if (old && old.by === 'scan' && old.updated === old.created && old.origin === 'tryout' && (old.ops.join() !== l.ops.join() || old.station !== l.station)) {
        old.ops = l.ops; old.station = l.station; fixedLessons.push(old);
      }
    }
    built++;
    if (built % 10 === 0) progress({ stage: 'build', done: built, total: structure.projects.length });
  }
  // lessons written down in documents that belong to no single tool
  for (const f of recs) {
    if (f.cat !== 'lessons') continue;
    const s = side.get(f.id);
    if (!s || !s.text) continue;
    for (const l of lessonsFromText(f, s.text, profile, now)) {
      const k = (l.item || '') + '|' + fold(l.title);
      if (!lessonKeys.has(k)) { lessonKeys.add(k); newLessons.push(l); }
    }
  }
  // a press list anywhere in the folder fills the press library
  const pressAdded = importPresses(db, recs, side);

  // ---- files that disappeared
  let missing = 0;
  const gone: FileRec[] = [];
  const present = new Set(entries.map(e => e.path));
  for (const f of known.values()) if (!present.has(f.path) && f.state !== 'missing') { f.state = 'missing'; gone.push(f); missing++; }

  // ---- save
  progress({ stage: 'save', done: 0, total: recs.length });
  await db.putFiles([...recs, ...gone], true);
  await db.putItems(touchedItems);
  await db.putParts([...touchedParts.values()]);
  if (newLessons.length || fixedLessons.length) await db.putLessons([...newLessons, ...fixedLessons]);
  const byCat: Record<string, number> = {};
  let review = 0, bytes = 0;
  for (const f of recs) { byCat[f.cat] = (byCat[f.cat] || 0) + 1; bytes += f.size; if (needsReview(f)) review++; }
  source.lastScan = Date.now();
  // every file went through the current readers: the folder is up to date with this version
  if (opts.force || unchanged === 0) source.scanVersion = SCAN_VERSION;
  source.stats = { files: recs.length, bytes, items: touchedItems.length, ms: Date.now() - t0 };
  await db.putSource(source);
  await db.saveMeta();
  const report: ScanReport = {
    source, files: recs.length, added, changed, unchanged, missing, skipped, read, errors, items: touchedItems.length, newItems, parts: touchedParts.size,
    lessons: newLessons.length, review, duplicates, byCat, ms: Date.now() - t0,
  };
  await db.log('scan', 'source', source.id,
    `${src.label}: ${recs.length} files (${added} new, ${changed} changed, ${missing} missing), ${touchedItems.length} ${profile.item.many.toLowerCase()} (${newItems} new), ${newLessons.length} lessons${pressAdded ? `, ${pressAdded} presses` : ''}, ${review} to review`);
  db.bump('all');
  progress({ stage: 'done', done: recs.length, total: recs.length });
  return report;
}

// ---------------------------------------------------------------- building a tool record

/** Sets a value unless the user has set it. Returns true when the value was written. */
function setAttr(it: Item, key: string, value: number | string | boolean | undefined, prov: Prov): boolean {
  if (value === undefined || value === '' || (typeof value === 'number' && !Number.isFinite(value))) return false;
  const p = it.prov[key];
  if (p && p.by === 'user') return false;
  it.attrs[key] = value;
  it.prov[key] = prov;
  return true;
}

const CAT_RANK: Record<string, number> = { part_drawing: 6, part_cad: 5, spec: 5, rfq: 4, strip: 4, quote: 3, order: 3, costing: 2, tryout: 2, material_cert: 1 };
const ENGINE_OP: Record<string, string> = { pierce: 'pierce', lance: 'lance', draw: 'draw', restrike: 'restrike', cut: 'cutoff', trim: 'trim', form: 'bend', cam: 'cam', idle: 'idle', blank: 'blank', notch: 'notch' };
const OP_CATS = new Set(['strip', 'quote', 'planning', 'tool_drawing', 'spec', 'simulation']);
const WON_CATS = new Set(['order', 'tool_cad', 'tool_drawing', 'strip', 'bom', 'nc', 'tryout', 'approval', 'maintenance', 'component', 'measurement']);

function vote<T extends string | number>(pairs: [T, number][]): T | undefined {
  const m = new Map<T, number>();
  for (const [v, w] of pairs) m.set(v, (m.get(v) || 0) + w);
  let best: T | undefined, bw = 0;
  for (const [v, w] of m) if (w > bw) { bw = w; best = v; }
  return best;
}

function loopOf(name: string): number | undefined {
  const f = fold(stemOf(name)).replace(/[_\-.]+/g, ' ');
  const m = /(?:^|\s)(?:t|loop|provning|tryout|try out|utfall|erprobung|intrimning|test)\s?0?(\d{1,2})(?=$|\s)/.exec(f);
  return m ? +m[1] : undefined;
}

function latestFirst(a: FileRec, b: FileRec): number {
  const la = a.latest === false ? 0 : 1, lb = b.latest === false ? 0 : 1;
  return (lb - la) || (b.mtime - a.mtime);
}

export function buildItem(it: Item, g: ProjectGuess, files: FileRec[], side: Map<ID, Side>, profile: Profile, now: number, sourceLabel = '') {
  const scanProv = (f: FileRec | undefined, note: string): Prov => ({ by: 'scan', file: f?.id, note, at: now });
  const userSet = (k: string) => it.prov[k]?.by === 'user';
  const mine = new Set(files.map(f => f.id));
  // a copy counts as a duplicate only next to its original; the same template in two tools is not one
  const live = files.filter(f => f.state === 'ok').map(f => (f.dup && !mine.has(f.dup) ? { ...f, dup: undefined } : f));
  const cats = new Set(live.map(f => f.cat));

  // number, name, customer
  if (!userSet('number') && g.number && !it.number) it.number = g.number;
  if (!userSet('name') && g.name && (it.by === 'scan')) {
    // "verktyg 1187 konsol": the word for the product itself is not part of the name
    const own = new Set([fold(profile.item.one), 'tool', 'tools', 'die', 'verktyg', 'verktyget', 'werkzeug', 'project', 'projekt', 'order', 'job', 'jobb', 'mould', 'mold', 'form']);
    const words = g.name.split(/\s+/).filter(w => !own.has(fold(w)));
    it.name = words.length ? words.join(' ') : g.name;
  }
  if (!userSet('customer')) {
    const fromText = vote(live.filter(f => f.meta?.customer && (f.cat === 'quote' || f.cat === 'order' || f.cat === 'rfq' || f.cat === 'approval')).map(f => [f.meta!.customer!, 1] as [string, number]));
    const c = fromText || g.customer;
    if (c && fold(c) !== fold(sourceLabel)) { it.customer = c; it.prov.customer = scanProv(undefined, fromText ? 'named in quotation and order documents' : 'folder above the project'); }
  }
  // "Bracket Alfa" in a folder name: the customer's short name is not part of the tool name
  if (it.customer && it.by === 'scan' && !userSet('name')) {
    const tag = fold(it.customer).split(' ')[0];
    const words = it.name.split(/\s+/);
    if (tag.length >= 3 && words.length > 1 && fold(words[words.length - 1]) === tag) it.name = words.slice(0, -1).join(' ');
  }
  if (g.year && !it.attrs.year) it.attrs.year = g.year;
  if (g.program && !userSet('program')) setAttr(it, 'program', g.program, scanProv(undefined, 'folder above the project'));

  // tool type: folder name first, then documents
  if (!userSet('type')) {
    const pairs: [string, number][] = [];
    for (const t of findTerms(g.name + ' ' + (g.dir || ''), profile.types)) pairs.push([t, 4]);
    const TYPE_CATS: Record<string, number> = { quote: 3, strip: 3, order: 3, rfq: 2, spec: 2, meeting: 1, tool_drawing: 1, tool_cad: 1, planning: 1, approval: 1 };
    for (const f of live) { const w = TYPE_CATS[f.cat]; if (w) for (const t of f.meta?.toolTypes || []) pairs.push([t, w]); }
    const t = vote(pairs);
    if (t) { it.type = t; it.prov.type = scanProv(undefined, 'tool type named in the folder or its documents'); }
  }

  // sheet material and thickness: geometry first, then documents by how close they are to the requirement
  const partModels = live.filter(f => f.meta?.sheet?.isSheet && (f.cat === 'part_cad' || f.cat === 'rfq' || f.cat === 'other' || f.cat === 'quote')).sort(latestFirst);
  const model = partModels.find(f => f.cat === 'part_cad') || partModels[0];
  const feat = model?.meta?.sheet;
  // loose files grouped by a number have no folder name: the model's product name names the tool
  if (!userSet('name') && it.by === 'scan' && (!it.name || fold(it.name) === fold(it.number))) {
    const prod = (model?.meta?.cad?.products || []).find(p => !/open cascade|translator|unnamed|assembly|part\s?\d*$/i.test(p));
    if (prod) {
      const clean = prod.split(/\s+/).filter(w => !findIdsQuick(w)).join(' ').replace(/\brev\.?\s?[a-z0-9]{1,2}$/i, '').trim();
      if (clean.length >= 3) it.name = clean.charAt(0).toUpperCase() + clean.slice(1);
    }
  }
  const matPairs: [string, number][] = [];
  const matFile = new Map<string, FileRec>();
  for (const f of live) {
    const r = CAT_RANK[f.cat];
    if (!r || !f.meta?.materials) continue;
    const m = f.meta.materials[0];
    matPairs.push([m, r * (f.latest === false ? 0.3 : 1)]);
    if (!matFile.has(m) || (CAT_RANK[matFile.get(m)!.cat] || 0) < r) matFile.set(m, f);
  }
  const mat = vote(matPairs);
  if (mat) {
    setAttr(it, 'material', mat, scanProv(matFile.get(mat), 'material named in ' + (matFile.get(mat)?.name || 'documents')));
    const def = profile.materials.find(m => m.id === mat);
    if (def) setAttr(it, 'rm', def.rm, { by: 'engine', note: 'typical tensile strength of ' + def.label, at: now });
  }
  if (feat?.t) setAttr(it, 'thickness', feat.t, { by: 'engine', file: model!.id, note: 'measured in the part model', at: now });
  else {
    const thPairs: [number, number][] = [];
    const thFile = new Map<number, FileRec>();
    for (const f of live) {
      const r = CAT_RANK[f.cat];
      if (!r || !f.meta?.thickness) continue;
      const t = f.meta.thickness[0];
      thPairs.push([t, r]);
      if (!thFile.has(t)) thFile.set(t, f);
    }
    const th = vote(thPairs);
    if (th) setAttr(it, 'thickness', th, scanProv(thFile.get(th), 'thickness stated in ' + (thFile.get(th)?.name || 'documents')));
  }

  // part features from the model (Sheet Metal Feasibility Checker engine)
  if (feat && model) {
    const ep: Prov = { by: 'engine', file: model.id, note: 'recognised in ' + model.name, at: now };
    setAttr(it, 'bends', feat.bends, ep);
    setAttr(it, 'holes', feat.holes, ep);
    setAttr(it, 'minHole', feat.minHole, ep);
    setAttr(it, 'drawn', feat.drawn ? 'yes' : 'no', ep);
    setAttr(it, 'dfm', feat.score, { ...ep, note: 'design-for-manufacture score of ' + model.name });
    setAttr(it, 'partL', feat.flatL, { ...ep, note: 'flat blank length from ' + model.name });
    setAttr(it, 'partW', feat.flatW, { ...ep, note: 'flat blank width from ' + model.name });
  }

  // strip and press: stated in documents, otherwise the engine's estimate (marked as such)
  type DocKey = 'stations' | 'stripW' | 'pitch' | 'pressKN' | 'util';
  const docRank = (f: FileRec) => (f.cat === 'strip' ? 2 : f.cat === 'quote' ? 1 : 0);
  const docs = live.filter(f => f.meta && (f.meta.stations || f.meta.stripW || f.meta.pitch || f.meta.pressKN || f.meta.util)).sort((a, b) => (docRank(b) - docRank(a)) || latestFirst(a, b));
  const pick = (k: DocKey) => docs.find(f => f.meta![k] !== undefined);
  const matId = typeof it.attrs.material === 'string' ? it.attrs.material : undefined;
  const matLabel = profile.materials.find(m => m.id === matId)?.label;
  // the part model is analysed as mild steel during the scan; cutting and bending forces follow the shear strength
  const factor = forceFactor(profile, matId);
  const est: Prov | undefined = feat && model ? { by: 'engine', file: model.id, note: 'estimate from the part model, not from a document', at: now } : undefined;
  const fromDoc = (key: string, mk: DocKey, fallback: number | undefined, note?: string) => {
    const f = pick(mk);
    if (f) setAttr(it, key, f.meta![mk], scanProv(f, 'stated in ' + f.name));
    else if (fallback !== undefined && est && it.prov[key]?.by !== 'scan') setAttr(it, key, fallback, note ? { ...est, note } : est);
  };
  fromDoc('stations', 'stations', feat?.stations?.length);
  fromDoc('stripW', 'stripW', feat?.stripW);
  fromDoc('pitch', 'pitch', feat?.stripPitch);
  fromDoc('pressKN', 'pressKN', feat?.pressKN && feat.pressKN < 20000 ? Math.round(feat.pressKN * factor) : undefined,
    `estimate from the part model for ${matLabel || 'mild steel'}${factor !== 1 ? ` (mild steel value x ${factor})` : ''}, not from a document`);
  fromDoc('util', 'util', feat?.stripUtil);

  // operations
  if (!userSet('ops')) {
    const ops = new Set<string>();
    for (const f of live) if (OP_CATS.has(f.cat) && f.latest !== false) for (const o of f.meta?.ops || []) ops.add(o);
    for (const s of feat?.stations || []) { const o = ENGINE_OP[s.op]; if (o) ops.add(o); }
    if (feat?.bends) ops.add('bend');
    if (feat?.holes) ops.add('pierce');
    if (feat?.drawn) ops.add('draw');
    const order = profile.ops.map(o => o.id);
    it.ops = [...ops].filter(o => order.includes(o)).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  }

  // station plan: the strip layout's own list of operations is the plan; without one, the part model's
  // proposal stands in and is marked as a proposal. A plan a person has edited is left alone.
  const planTyped = it.prov.stationPlan?.by === 'user' || (userSet('stations') && it.stations.length > 0 && it.prov.stationPlan?.by !== 'engine' && it.prov.stationPlan?.by !== 'scan');
  if (!planTyped) {
    const layout = live.filter(f => f.meta?.stationOps && f.meta.stationOps.length >= 2 && f.latest !== false && !f.dup).sort((a, b) => (docRank(b) - docRank(a)) || latestFirst(a, b))[0];
    if (layout) {
      it.stations = layout.meta!.stationOps!.map((s, i) => ({ no: i + 1, op: s.op || 'other', desc: s.name }));
      it.prov.stationPlan = scanProv(layout, 'operations listed in ' + layout.name);
    } else if (feat?.stations && (!it.stations.length || it.prov.stationPlan?.by === 'engine')) {
      it.stations = feat.stations.map((s, i) => ({ no: i + 1, op: ENGINE_OP[s.op] || s.op, desc: s.name, forceKN: s.F ? Math.round(s.F * factor * 10) / 10 : undefined }));
      it.prov.stationPlan = { by: 'engine', file: model!.id, note: 'station plan proposed from the part model', at: now };
    }
  }

  // who designs it, how long it is guaranteed to last, how it is set up in the press
  const who = vote(live.filter(f => f.meta?.designer && f.latest !== false).map(f => [f.meta!.designer!, f.cat === 'meeting' || f.cat === 'tool_drawing' || f.cat === 'strip' ? 2 : 1] as [string, number]));
  if (who) { const f = live.find(x => x.meta?.designer === who); setAttr(it, 'designer', who, scanProv(f, 'named as designer in ' + (f?.name || 'a document'))); }
  const lifeDoc = live.filter(f => f.meta?.lifeStrokes && f.latest !== false).sort((a, b) => ((b.cat === 'order' ? 2 : b.cat === 'quote' ? 1 : 0) - (a.cat === 'order' ? 2 : a.cat === 'quote' ? 1 : 0)) || latestFirst(a, b))[0];
  if (lifeDoc) setAttr(it, 'lifeStrokes', lifeDoc.meta!.lifeStrokes, scanProv(lifeDoc, 'guaranteed life stated in ' + lifeDoc.name));
  const setupDoc = live.filter(f => f.meta?.setup && (f.meta.setup.shutH || f.meta.setup.spm) && f.cat !== 'tryout' && f.latest !== false).sort(latestFirst)[0];
  if (setupDoc) {
    const su = setupDoc.meta!.setup!;
    const sp = scanProv(setupDoc, 'set-up sheet ' + setupDoc.name);
    setAttr(it, 'press', su.press, sp);
    setAttr(it, 'shutH', su.shutH, sp);
    setAttr(it, 'spm', su.spm, sp);
    setAttr(it, 'lubricant', su.lube, sp);
  }

  // quotations
  const lost = live.some(f => f.meta?.flags?.includes('lost')) || (g.dir || '').split('/').some(s => LOST_DIR.test(fold(s))) || live.some(f => f.dir.split('/').some(s => LOST_DIR.test(fold(s))));
  const won = live.some(f => WON_CATS.has(f.cat));
  const auto: Quote['outcome'] = won ? 'won' : lost ? 'lost' : 'open';
  const keyed = (r: Edited | undefined, k: string) => !!r?.userKeys?.includes(k);
  const outcomeOf = (old: Quote | undefined): Quote['outcome'] => (!old ? auto : keyed(old, 'outcome') ? old.outcome : won ? 'won' : old.outcome !== 'open' ? old.outcome : auto);
  const quoteFiles = live.filter(f => f.cat === 'quote' && f.meta?.amounts?.length && f.latest !== false && !f.dup);
  const calcFile = live.filter(f => f.meta?.cost && !f.meta.cost.post && !f.dup).sort(latestFirst)[0];
  const postFile = live.filter(f => f.meta?.cost?.post && !f.dup).sort(latestFirst)[0];
  const scanQuotes: Quote[] = [];
  const itemNo = fold(it.number);
  for (const f of quoteFiles) {
    const total = pickTotal(f.meta!.amounts!);
    if (!total) continue;
    const old = it.quotes.find(q => q.file === f.id);
    // the quotation's own number: the line that names it, else a number that looks like one. Never the part number.
    const no = f.meta!.quoteNo || (f.meta!.ids || []).find(x => fold(x) !== itemNo && /^(q|of|off|ang)[\s\-_]?\d/i.test(x));
    const q = mergeRow(old, { id: newId('q'), date: f.meta!.dates?.[0] || isoDay(f.mtime), price: total.value, currency: total.currency, file: f.id, outcome: auto, leadWeeks: f.meta!.leadWeeks });
    q.outcome = outcomeOf(old);
    if (!keyed(old, 'no')) q.no = no;
    scanQuotes.push(q);
  }
  scanQuotes.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const setQ = <K extends keyof Quote>(q: Quote, k: K, v: Quote[K]) => { if (v !== undefined && !keyed(q, k as string)) q[k] = v; };
  if (calcFile) {
    const c = calcFile.meta!.cost!;
    let q = scanQuotes[scanQuotes.length - 1];
    if (!q) {
      const old = it.quotes.find(x => x.file === calcFile.id);
      q = mergeRow(old, { id: newId('q'), date: isoDay(calcFile.mtime), outcome: auto, file: calcFile.id });
      q.outcome = outcomeOf(old);
      scanQuotes.push(q);
    }
    setQ(q, 'hoursDesign', c.hoursDesign || undefined); setQ(q, 'hoursMake', c.hoursMake || undefined); setQ(q, 'hoursTryout', c.hoursTryout || undefined);
    setQ(q, 'material', c.material || undefined); setQ(q, 'rate', c.rate || undefined); setQ(q, 'calcCost', c.total || undefined); setQ(q, 'calcFile', calcFile.id);
    const cp = scanProv(calcFile, 'cost calculation ' + calcFile.name);
    setAttr(it, 'hoursDesign', c.hoursDesign || undefined, cp);
    setAttr(it, 'hoursMake', c.hoursMake || undefined, cp);
    setAttr(it, 'hoursTryout', c.hoursTryout || undefined, cp);
  }
  // a post-calculation is the actual outcome; it never replaces what was quoted
  if (postFile) {
    const c = postFile.meta!.cost!;
    const q = [...scanQuotes].reverse().find(x => x.outcome === 'won') || scanQuotes[scanQuotes.length - 1];
    if (q) {
      setQ(q, 'actualDesign', c.hoursDesign || undefined); setQ(q, 'actualMake', c.hoursMake || undefined); setQ(q, 'actualTryout', c.hoursTryout || undefined);
      setQ(q, 'actualMaterial', c.material || undefined); setQ(q, 'actualHours', (c.hoursDesign + c.hoursMake + c.hoursTryout) || undefined);
      setQ(q, 'actualCost', c.total || undefined); setQ(q, 'postFile', postFile.id);
      if (!q.rate && c.rate) q.rate = c.rate;
    }
  }
  // quotations typed by hand stay, and so does one a person worked on whose file is no longer the latest
  const keepQuotes = it.quotes.filter(q => !scanQuotes.some(x => x.id === q.id) && (!q.file || !files.some(f => f.id === q.file) || !!q.userKeys?.length));
  it.quotes = [...keepQuotes, ...scanQuotes];
  const wonQuote = [...it.quotes].reverse().find(q => q.outcome === 'won' && q.price);
  if (wonQuote) setAttr(it, 'price', wonQuote.price, scanProv(files.find(f => f.id === wonQuote.file), 'price of the accepted quotation'));

  // tables: bill of materials and maintenance log (only from files read in this scan)
  for (const f of live) {
    const s = side.get(f.id);
    if (!s) continue;
    if (s.bom && s.bom.length && f.latest !== false && !f.dup) it.bom = mergeRows(it.bom, s.bom, f.id, bomKey);
    if (s.maint && s.maint.length && !f.dup) it.maint = mergeRows(it.maint, s.maint, f.id, maintKey).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  }
  const counted = it.maint.filter(m => m.strokes).sort((a, b) => (b.strokes || 0) - (a.strokes || 0))[0];
  if (counted && (!it.strokes || it.strokes < counted.strokes!)) { it.strokes = counted.strokes; it.strokesAt = counted.date; it.strokesBy = undefined; }

  // tryout loops: one per loop number; the report gives the issues, measurement sheets and notes join it
  const tryFiles = live.filter(f => f.cat === 'tryout' && (f.kind === 'doc' || f.kind === 'pdf' || f.kind === 'sheet' || f.kind === 'text') && !f.dup).sort((a, b) => a.mtime - b.mtime);
  for (const f of tryFiles) {
    const s = side.get(f.id);
    const had = it.tryouts.find(t => t.files?.includes(f.id));
    if (!s && had) continue;                 // unchanged since the last scan
    const table: TryoutIssue[] = (s?.issues || []).map(x => x.issue);
    for (const i of table) if (!profile.problems.some(d => d.id === i.problem)) { const m = findTerms(i.desc + ' ' + (i.cause || ''), profile.problems); if (m.length) i.problem = m[0]; }
    const loop = loopOf(f.name) || (had ? had.loop : undefined);
    let t = had || (loop ? it.tryouts.find(x => x.loop === loop) : undefined);
    if (!t) {
      // a measurement sheet without a loop number does not open a loop of its own
      if (!loop && f.kind === 'sheet' && !table.length && it.tryouts.length) { const last = it.tryouts[it.tryouts.length - 1]; (last.files = last.files || []).push(f.id); continue; }
      t = { id: newId('y'), loop: loop || (it.tryouts.length ? Math.max(...it.tryouts.map(x => x.loop)) + 1 : 1), date: f.meta?.dates?.[0] || isoDay(f.mtime), result: 'rework', issues: [], files: [] };
      it.tryouts.push(t);
    }
    if (!(t.files || []).includes(f.id)) (t.files = t.files || []).push(f.id);
    const day = f.meta?.dates?.[0] || isoDay(f.mtime);
    if (!keyed(t, 'date') && (!t.date || day < t.date)) t.date = day;
    if (!t.press && f.meta?.setup?.press && f.kind !== 'sheet') t.press = f.meta.setup.press;
    if (table.length) {
      // rows of this file are matched again by what the file called them; typed fields stay
      const tag = f.id + '|';
      const pool = new Map<string, TryoutIssue[]>();
      const others: TryoutIssue[] = [];
      for (const i of t.issues) {
        if (i.srcKey && !i.srcKey.startsWith(tag)) { others.push(i); continue; }
        const k = i.srcKey ? i.srcKey.slice(tag.length) : fold(i.desc);
        const l = pool.get(k); if (l) l.push(i); else pool.set(k, [i]);
      }
      const merged = table.map(x => { const k = fold(x.desc); return { ...mergeRow(pool.get(k)?.shift(), x), srcKey: tag + k }; });
      // not in the file (any more): kept when a person typed it or worked on it
      const rest = [...pool.values()].flat().filter(i => i.userKeys?.length || (!i.srcKey && (i.cause || i.action)));
      t.issues = [...others, ...rest, ...merged];
    } else if (!t.issues.length && f.kind !== 'sheet' && f.meta?.problems) {
      t.issues = f.meta.problems.slice(0, 6).map(p => ({ id: newId('i'), problem: p, desc: profile.problems.find(d => d.id === p)?.label || p }));
    }
  }
  it.tryouts.sort((a, b) => a.loop - b.loop);
  // related tryout files (photos, measurement reports) join the loop they name
  for (const f of live) {
    if (f.cat === 'tryout' || !(f.ctx?.includes('tryout') || f.cat === 'measurement')) continue;
    const n = loopOf(f.name);
    const t = n ? it.tryouts.find(x => x.loop === n) : undefined;
    if (t && !(t.files || []).includes(f.id)) (t.files = t.files || []).push(f.id);
  }
  // measurements of a loop: the newest measurement sheet filed with it
  for (const t of it.tryouts) {
    if (keyed(t, 'meas')) continue;
    const sheets = live.filter(f => f.meta?.meas && (t.files || []).includes(f.id)).sort((a, b) => b.mtime - a.mtime);
    if (sheets.length) t.meas = sheets[0].meta!.meas;
  }

  // engineering changes: one per change document; what a person has filled in is never rewritten
  for (const f of live.filter(x => x.cat === 'change' && !x.dup)) {
    const old = it.changes.find(c => c.files?.includes(f.id));
    const stemTitle = stemOf(f.name).replace(/[_]+/g, ' ');
    const body = f.meta?.change;
    const said = (body?.desc || '').split(/(?<=[.!?])\s+/).map(x => x.trim()).filter(x => x.length >= 16 && !(itemNo && fold(x).replace(/[^a-z0-9]/g, '').length <= itemNo.replace(/[^a-z0-9]/g, '').length + 10 && fold(x).includes(itemNo)));
    const title = said.length ? said[0].replace(/[.]$/, '').slice(0, 90) : stemTitle;
    const total = f.meta?.amounts ? pickTotal(f.meta.amounts) : undefined;
    const fresh: Change = { id: newId('c'), no: (f.meta?.ids || []).find(x => /^(ecr|eco|ecn|ae|cr)/i.test(x)), date: f.meta?.dates?.[0] || isoDay(f.mtime),
      origin: /kund|customer|kunde/.test(fold((f.kw || '') + ' ' + (body?.desc || ''))) ? 'customer' : 'internal', title, desc: body?.desc, status: 'requested', cost: total?.value,
      days: body?.weeks ? body.weeks * 7 : undefined, revTo: body?.revTo, files: [f.id] };
    if (!old) { it.changes.push(fresh); continue; }
    for (const k of ['no', 'date', 'desc', 'cost', 'days', 'revTo'] as const) if (old[k] === undefined && fresh[k] !== undefined && !keyed(old, k)) (old as any)[k] = fresh[k];
    if (!keyed(old, 'title') && old.title === stemTitle && title !== stemTitle) old.title = title;
    if (!keyed(old, 'origin') && old.origin === 'internal' && fresh.origin === 'customer') old.origin = 'customer';
  }

  // lifecycle phase from the kinds of documents that exist
  const phaseBefore = it.phase;
  if (!userSet('phase')) {
    const has = (...c: string[]) => c.some(x => cats.has(x));
    let phase = 'inquiry';
    if (it.maint.length || has('maintenance')) phase = 'production';
    else if (has('approval')) phase = 'approved';
    else if (has('tryout', 'measurement')) phase = 'tryout';
    else if (has('nc')) phase = 'build';
    else if (has('tool_cad', 'strip', 'tool_drawing', 'bom', 'component', 'order', 'simulation')) phase = 'design';
    else if (lost && profile.phases.some(p => p.id === 'lost')) phase = 'lost';
    else if (has('quote', 'costing')) phase = 'quoted';
    if (!profile.phases.some(p => p.id === phase)) phase = profile.phases[0].id;
    it.phase = phase;
    it.prov.phase = scanProv(undefined, 'latest kind of document found in the folder');
  }
  // tryout results follow the phase: approved tools closed their last loop. A result a person set stays.
  const closed = ['approved', 'production', 'retired'].includes(it.phase);
  it.tryouts.forEach((t, i) => {
    if (keyed(t, 'result')) return;
    const last = i === it.tryouts.length - 1;
    const open = t.issues.some(x => x.solved === false);
    if (last) t.result = closed ? 'approved' : open || !t.issues.length ? 'open' : 'rework';
    else t.result = 'rework';
  });

  // milestones: what was planned (time plan, order confirmation, quoted lead time) next to what the documents show
  buildMilestones(it, live, files, now);
  // a row a person removed stays removed, although its file is still in the folder
  if (it.removed?.length) {
    const gone = new Set(it.removed);
    const keep = (list: ListName) => (r: any) => { const k = removedKey(list, r); return !k || !gone.has(k); };
    it.bom = it.bom.filter(keep('bom')); it.maint = it.maint.filter(keep('maint')); it.changes = it.changes.filter(keep('changes'));
    it.quotes = it.quotes.filter(keep('quotes')); it.milestones = it.milestones.filter(keep('milestones'));
    it.tryouts = it.tryouts.filter(keep('tryouts'));
    for (const t of it.tryouts) t.issues = t.issues.filter(keep('issues'));
  }
  const dlv = it.milestones.find(m => m.kind === 'delivery');
  if (dlv?.due) setAttr(it, 'delivery', dlv.due, scanProv(files.find(f => f.id === dlv.dueFile), 'delivery date promised or planned'));

  if (live.length) { it.start = Math.min(...live.map(f => f.mtime)); it.end = Math.max(...live.map(f => f.mtime)); }
  // when the tool entered its phase: the first document of that phase
  if (it.phase !== phaseBefore || it.phaseAt === undefined) {
    const KIND_OF: Record<string, string> = { inquiry: 'inquiry', quoted: 'quote', lost: 'quote', design: 'design', build: 'build', tryout: 'tryout', approved: 'approval', production: 'approval' };
    const m = it.milestones.find(x => x.kind === KIND_OF[it.phase]);
    const day = it.phase === 'production' ? (it.maint.find(x => x.date)?.date || m?.done) : (m?.began || m?.done);
    if (!userSet('phase') || it.phaseAt === undefined) it.phaseAt = day ? Date.parse(day) : it.end;
  }
  it.updated = now;
}

// ---------------------------------------------------------------- rows a person may have worked on

export type ListName = 'bom' | 'maint' | 'changes' | 'quotes' | 'milestones' | 'tryouts' | 'issues';
/**
 * The name under which a removed row is remembered on the tool (Item.removed), so that the next scan
 * does not bring it back. Empty for a row a person added: nothing would bring that back.
 */
export function removedKey(list: ListName, r: any): string {
  if (!r) return '';
  if (list === 'bom' || list === 'maint') return r.file && r.srcKey ? `${list}|${r.file}|${r.srcKey}` : '';
  if (list === 'issues') return r.srcKey ? `issues|${r.srcKey}` : '';
  if (list === 'tryouts') return r.files?.length ? `tryouts|${r.loop}` : '';
  if (list === 'changes') return r.files?.length ? `changes|${r.files[0]}` : '';
  if (list === 'quotes') return r.file || r.calcFile ? `quotes|${r.file || r.calcFile}` : '';
  if (list === 'milestones') return r.kind ? `milestones|${r.kind}` : '';
  return '';
}

/** A row read from a file, laid over the row already stored: typed fields stay, the rest follows the file. */
export function mergeRow<T extends Edited & { id: ID }>(old: T | undefined, fresh: T): T {
  if (!old) return fresh;
  const out: any = { ...old };
  const keep = new Set(old.userKeys || []);
  for (const k of Object.keys(fresh)) {
    if (k === 'id' || k === 'userKeys' || k === 'editedBy' || k === 'editedAt' || keep.has(k)) continue;
    const v = (fresh as any)[k];
    if (v === undefined || v === '') continue;       // the scan never erases what it cannot replace
    out[k] = v;
  }
  return out as T;
}

const bomKey = (b: BomLine) => (b.pos || '') + '|' + fold(b.name);
const maintKey = (m: MaintEvent) => (m.date || '') + '|' + (m.strokes ?? '') + '|' + m.type + '|' + fold(m.component || '');

/** Replaces the rows of one file by what the file says now, keeping typed fields and rows a person worked on. */
function mergeRows<T extends Edited & { id: ID; file?: ID }>(stored: T[], fresh: T[], fileId: ID, keyOf: (r: T) => string): T[] {
  const others = stored.filter(r => r.file !== fileId);
  const pool = new Map<string, T[]>();
  for (const r of stored) {
    if (r.file !== fileId) continue;
    const k = r.srcKey || keyOf(r);
    const l = pool.get(k); if (l) l.push(r); else pool.set(k, [r]);
  }
  const out: T[] = [];
  for (const f of fresh) {
    const k = keyOf(f);
    out.push({ ...mergeRow(pool.get(k)?.shift(), { ...f, file: fileId }), srcKey: k });
  }
  for (const rest of pool.values()) for (const r of rest) if (r.userKeys?.length) out.push(r);
  return [...others, ...out];
}

// ---------------------------------------------------------------- milestones

interface StepDef { kind: string; name: string; cats: string[]; point?: boolean; plan?: RegExp; old?: string[] }
/** The steps every tool order passes, in order. A point is a day; the others are periods with a start and an end. */
export const STEPS: StepDef[] = [
  { kind: 'inquiry', name: 'Inquiry received', cats: ['rfq', 'part_cad', 'part_drawing'], point: true },
  { kind: 'quote', name: 'Quotation sent', cats: ['quote'], point: true },
  { kind: 'order', name: 'Order', cats: ['order'], point: true, plan: /^(order|bestallning|auftrag|orderdatum)\b/ },
  { kind: 'design', name: 'Design', cats: ['strip', 'tool_cad', 'tool_drawing'], plan: /konstru|design|engineering|\bcad\b/ },
  { kind: 'build', name: 'Manufacture', cats: ['nc'], plan: /tillverk|manufact|fertigung|machining|bearbetning|\bbuild\b|montering|assembly/ },
  { kind: 'tryout', name: 'Tryout', cats: ['tryout'], plan: /provn|tryout|try out|erprobung|intrimning|utprovning|inkorning/, old: ['First tryout'] },
  { kind: 'approval', name: 'Approval', cats: ['approval'], point: true, plan: /godkann|approval|abnahme|freigabe|ppap|utfallsprov|buy ?off/ },
  { kind: 'delivery', name: 'Delivery', cats: [], point: true, plan: /leverans|delivery|liefer|utleverans|shipment|frakt/ },
];

function buildMilestones(it: Item, live: FileRec[], files: FileRec[], now: number) {
  void now;
  const first = (cats: string[]) => { let m = Infinity; for (const f of live) if (cats.includes(f.cat) && f.mtime < m) m = f.mtime; return Number.isFinite(m) ? isoDay(m) : undefined; };
  const began: Record<string, string | undefined> = {};
  for (const s of STEPS) began[s.kind] = first(s.cats);
  // a part file dated after the quotation is not the inquiry
  if (began.inquiry && began.quote && began.inquiry > began.quote) began.inquiry = undefined;

  // what was planned: the newest time plan, the delivery week of the order confirmation, the quoted lead time
  const planFile = live.filter(f => f.meta?.plan && f.latest !== false && !f.dup).sort((a, b) => ((b.cat === 'planning' ? 1 : 0) - (a.cat === 'planning' ? 1 : 0)) || latestFirst(a, b))[0];
  const planned: Record<string, { start?: string; due?: string; file?: ID }> = {};
  const extra: { name: string; start?: string; due?: string }[] = [];
  for (const row of planFile?.meta?.plan || []) {
    const f = fold(row.name);
    const s = STEPS.find(x => x.plan && x.plan.test(f));
    if (s) { if (!planned[s.kind]) planned[s.kind] = { start: s.point ? undefined : row.start, due: row.end || row.start, file: planFile!.id }; }
    else extra.push({ name: row.name, start: row.start, due: row.end });
  }
  // approval is expected when the planned tryout ends
  if (!planned.approval && planned.tryout?.due) planned.approval = { due: planned.tryout.due, file: planned.tryout.file };
  // the promise to the customer comes first: the delivery week on the order confirmation
  const orderDoc = live.filter(f => f.meta?.deliveryWeek && (f.cat === 'order' || f.cat === 'planning') && f.latest !== false).sort((a, b) => ((b.cat === 'order' ? 1 : 0) - (a.cat === 'order' ? 1 : 0)) || latestFirst(a, b))[0];
  if (orderDoc) planned.delivery = { due: deliveryWeekDate(orderDoc.meta!.deliveryWeek!, orderDoc.meta!.dates?.[0] || isoDay(orderDoc.mtime)), file: orderDoc.id };
  else if (!planned.delivery && began.order) {
    const q = [...it.quotes].reverse().find(x => x.outcome === 'won' && x.leadWeeks);
    if (q) planned.delivery = { due: isoDay(Date.parse(began.order) + q.leadWeeks! * 7 * 86400000), file: q.file };
  }

  // what happened: a period is over on the day the next one shows its first document
  const order = STEPS.map(s => s.kind);
  const doneOf = (s: StepDef): { day?: string; note?: string } => {
    if (s.kind === 'delivery') return began.approval ? { day: began.approval, note: 'date of the approval document' } : {};
    if (s.point) return began[s.kind] ? { day: began[s.kind], note: 'first document of this kind' } : {};
    for (const later of order.slice(order.indexOf(s.kind) + 1)) {
      const nx = STEPS.find(x => x.kind === later)!;
      if (began[later]) return { day: began[later]! < (began[s.kind] || '') ? began[s.kind] : began[later], note: 'the day ' + nx.name.toLowerCase() + ' shows its first document' };
    }
    return {};
  };

  // rows from version 1.0 carry no kind: they are recognised by name, and a planned date on them was typed
  for (const m of it.milestones) {
    if (m.kind) continue;
    const s = STEPS.find(x => x.name === m.name || x.old?.includes(m.name));
    if (!s || it.milestones.some(x => x !== m && x.kind === s.kind)) continue;
    m.kind = s.kind;
    if (m.due && !m.userKeys?.includes('due')) m.userKeys = [...(m.userKeys || []), 'due'];
    if (s.old?.includes(m.name)) m.name = s.name;
  }
  const out: Milestone[] = [];
  const used = new Set<Milestone>();
  for (const s of STEPS) {
    const old = it.milestones.find(m => m.kind === s.kind);
    const p = planned[s.kind] || {};
    const d = doneOf(s);
    const b = s.point ? undefined : began[s.kind];
    // a period needs a plan or a document of its own; that a later step exists does not show it
    if (!old && !p.due && !p.start && !(s.point ? d.day : b)) continue;
    const m: Milestone = old ? { ...old } : { id: newId('m'), name: s.name, kind: s.kind };
    const uk = new Set(m.userKeys || []);
    if (!uk.has('start')) m.start = p.start;
    if (!uk.has('due')) { m.due = p.due; m.dueFile = p.due ? p.file : undefined; }
    if (!uk.has('began')) m.began = b;
    if (!uk.has('done')) { const shown = s.point || b || p.due || p.start ? d : {}; m.done = shown.day; m.doneNote = shown.note; }
    if (old) used.add(old);
    out.push(m);
  }
  // further rows of the time plan (hardening, material order ...) are milestones of their own
  for (const e of extra) {
    const kind = 'plan:' + fold(e.name);
    const old = it.milestones.find(m => m.kind === kind);
    const m: Milestone = old ? { ...old } : { id: newId('m'), name: e.name, kind };
    const uk = new Set(m.userKeys || []);
    if (!uk.has('start')) m.start = e.start;
    if (!uk.has('due')) { m.due = e.due; m.dueFile = planFile!.id; }
    if (old) used.add(old);
    out.push(m);
  }
  // everything else was added by a person (or came from a plan that is gone but was worked on) and stays
  for (const m of it.milestones) if (!used.has(m) && (!m.kind?.startsWith('plan:') || m.userKeys?.length || m.done)) out.push(m);
  void files;
  it.milestones = out;
}

function buildPart(it: Item, g: ProjectGuess, files: FileRec[], byNumber: Map<string, Part>, byId: Map<ID, Part>, profile: Profile, now: number): Part | null {
  const live = files.filter(f => f.state === 'ok');
  const partFiles = live.filter(f => f.cat === 'part_cad' || f.cat === 'part_drawing');
  const reqFiles = partFiles.length ? partFiles : live.filter(f => f.cat === 'rfq' || f.meta?.sheet?.isSheet);
  if (!reqFiles.length && !it.parts.length) return null;
  const itemNo = fold(it.number);
  const pairs: [string, number][] = [];
  for (const f of reqFiles) for (const id of (f.meta?.ids || []).slice(0, 3)) {
    const fid = fold(id);
    if (!fid || fid === itemNo || (itemNo.length >= 3 && fid.includes(itemNo.replace(/^[a-z]+\W?/, '')))) continue;
    pairs.push([id, f.cat === 'part_drawing' ? 3 : 2]);
  }
  const number = vote(pairs) || '';
  let part = it.parts.map(id => byId.get(id)).find(Boolean) || undefined;
  if (!part && number) part = byNumber.get(fold(number));
  if (!part) {
    part = { id: newId('p'), number, name: it.name || g.name, prov: {}, items: [], tags: [], created: now, updated: now, by: 'scan' };
    if (number) byNumber.set(fold(number), part);
    byId.set(part.id, part);
  }
  const set = <K extends keyof Part>(k: K, v: Part[K], prov: Prov) => { if (v === undefined || v === '' || part!.prov[k as string]?.by === 'user') return; part![k] = v; part!.prov[k as string] = prov; };
  if (number && !part.number) part.number = number;
  if (part.by === 'scan' && !part.prov.name && part.items.length <= 1 && it.name) part.name = it.name;
  if (it.customer) set('customer', it.customer, { by: 'scan', note: 'customer of ' + (it.number || it.name), at: now });
  const model = live.filter(f => f.meta?.sheet?.isSheet).sort(latestFirst)[0];
  if (model) {
    set('feat', model.meta!.sheet, { by: 'engine', file: model.id, note: 'recognised in ' + model.name, at: now });
    if (model.meta!.cad?.bbox) set('bbox', model.meta!.cad.bbox, { by: 'engine', file: model.id, note: 'bounding box of ' + model.name, at: now });
  }
  if (typeof it.attrs.material === 'string') set('material', it.attrs.material, it.prov.material || { by: 'scan', at: now });
  if (typeof it.attrs.thickness === 'number') set('thickness', it.attrs.thickness, it.prov.thickness || { by: 'scan', at: now });
  const revs = partFiles.filter(f => f.rev).sort((a, b) => revRank(b.rev) - revRank(a.rev));
  if (revs.length) set('rev', revs[0].rev, { by: 'scan', file: revs[0].id, note: 'highest revision among the part files', at: now });
  if (!part.items.includes(it.id)) part.items.push(it.id);
  if (!it.parts.includes(part.id)) it.parts.push(part.id);
  for (const f of partFiles) f.part = part.id;
  part.updated = now;
  void profile;
  return part;
}

// ---------------------------------------------------------------- lessons

/** Every solved tryout issue with a cause and an action is a lesson someone paid for. */
function lessonsFromItem(it: Item, profile: Profile, now: number): Lesson[] {
  const out: Lesson[] = [];
  const mat = typeof it.attrs.material === 'string' ? [it.attrs.material] : [];
  const documented = !!it.prov.stationPlan && it.prov.stationPlan.by !== 'engine';
  for (const t of it.tryouts) {
    for (const i of t.issues) {
      if (!i.cause || !i.action || i.desc.length < 6) continue;
      const known = profile.problems.some(p => p.id === i.problem);
      // the operation: the station of a documented or typed plan, else the words of the issue. A proposal
      // from the part model numbers its stations differently from the real tool and is never used here.
      const st = i.station && documented ? it.stations.find(s => s.no === i.station) : undefined;
      const said = findTerms(`${i.desc} ${i.cause} ${i.action}`, profile.ops).filter(o => o !== 'idle' && o !== 'sensor');
      const ops = st && profile.ops.some(o => o.id === st.op) && st.op !== 'idle' ? [st.op] : said.slice(0, 2);
      out.push({
        id: newId('l'), title: i.desc.slice(0, 90), body: `Cause: ${i.cause}\nAction: ${i.action}`, kind: 'solution', origin: 'tryout', problems: known ? [i.problem] : [],
        ops, materials: mat, item: it.id, part: it.parts[0], station: i.station,
        impact: t.loop >= 3 ? 'high' : t.loop === 2 ? 'medium' : 'low', files: t.files, created: now, updated: now, by: 'scan',
      });
    }
  }
  for (const m of it.maint) {
    if (!(m.type === 'breakdown' || m.type === 'repair') || !m.cause || !m.action) continue;
    const text = `${m.component || ''} ${m.cause} ${m.action}`;
    out.push({
      id: newId('l'), title: `${m.component ? m.component + ': ' : ''}${m.cause}`.slice(0, 90), body: `Cause: ${m.cause}\nAction: ${m.action}${m.downtimeH ? `\nDowntime: ${m.downtimeH} h` : ''}`, kind: 'problem', origin: 'maintenance',
      problems: findTerms(text, profile.problems).slice(0, 3), ops: [], materials: mat, item: it.id, impact: m.type === 'breakdown' ? 'high' : 'medium', files: m.file ? [m.file] : undefined,
      created: now, updated: now, by: 'scan',
    });
  }
  return out;
}

/** A lessons-learned document: each sentence-length paragraph becomes one lesson. */
function lessonsFromText(f: FileRec, text: string, profile: Profile, now: number): Lesson[] {
  const out: Lesson[] = [];
  const title0 = stemOf(f.name);
  for (const raw of text.split(/\r?\n+/)) {
    const line = raw.trim();
    if (line.length < 40 || line.length > 600 || /\t/.test(line)) continue;
    if (fold(line) === fold(title0)) continue;
    const first = line.split(/(?<=[.!?])\s/)[0];
    out.push({
      id: newId('l'), title: (first.length > 96 ? first.slice(0, 93) + '…' : first), body: line, kind: 'rule', origin: 'design', problems: findTerms(line, profile.problems).slice(0, 3),
      ops: findTerms(line, profile.ops).slice(0, 3), materials: [], item: f.item, files: [f.id], impact: 'medium', created: now, updated: now, by: 'scan',
    });
    if (out.length >= 40) break;
  }
  return out;
}

// ---------------------------------------------------------------- press list

function importPresses(db: Db, recs: FileRec[], side: Map<ID, Side>): number {
  let added = 0;
  for (const f of recs) {
    const s = side.get(f.id);
    if (!s || !s.sheets || f.kind !== 'sheet') continue;
    for (const sh of s.sheets) {
      for (let r = 0; r < Math.min(sh.rows.length, 12); r++) {
        const head = (sh.rows[r] || []).map(c => fold(String(c ?? '')));
        const nameCol = head.findIndex(h => /^(press|machine|maskin|presse)\b/.test(h) && !/kraft|force|kn|ton/.test(h));
        const forceCol = head.findIndex(h => /presskraft|press force|tonnage|kraft|force|\bkn\b|\bton\b/.test(h));
        if (nameCol < 0 || forceCol < 0) continue;
        const col = (re: RegExp) => head.findIndex(h => re.test(h));
        const cL = col(/bordslangd|bed length|bolster length|tischlange|\blangd\b|\blength\b/), cW = col(/bordsbredd|bed width|bolster width|tischbreite|\bbredd\b|\bwidth\b/);
        const cS = col(/slutenhojd|shut height|einbauhohe/), cSt = col(/slaglangd|stroke length|hublange|^stroke$|^slag$/), cR = col(/slagtal|strokes per|spm|hubzahl|stroke rate/);
        const inTon = /ton/.test(head[forceCol]) && !/kn/.test(head[forceCol]);
        for (const row of sh.rows.slice(r + 1)) {
          const name = String(row[nameCol] ?? '').trim();
          const force = typeof row[forceCol] === 'number' ? (row[forceCol] as number) : parseFloat(String(row[forceCol] ?? '').replace(',', '.'));
          if (!name || !Number.isFinite(force) || force <= 0) continue;
          if (db.meta.presses.some(p => fold(p.name) === fold(name))) continue;
          const num = (c: number) => (c >= 0 && typeof row[c] === 'number' ? (row[c] as number) : undefined);
          const p: Press = { id: newId('r'), name, forceKN: Math.round(inTon ? force * 9.81 : force), bedL: num(cL), bedW: num(cW), shutMax: num(cS), stroke: num(cSt), spm: num(cR), note: 'from ' + f.name };
          db.meta.presses.push(p);
          added++;
        }
        break;
      }
    }
  }
  return added;
}

// ---------------------------------------------------------------- corrections by the user

/** Changes the type of files and, when asked, remembers the rule for every later scan. */
export async function reclassify(db: Db, fileIds: ID[], cat: string, learn?: { type: 'folder' | 'token' | 'ext'; pattern: string }): Promise<number> {
  const changed: FileRec[] = [];
  const label = db.profile.categories.find(c => c.id === cat)?.label || cat;
  for (const id of fileIds) {
    const f = db.files.get(id);
    if (!f) continue;
    f.cat = cat; f.conf = 1; f.locked = true;
    f.ev = [{ s: 'user', c: cat, w: 10, t: 'set by you' }];
    changed.push(f);
  }
  if (learn && learn.pattern) {
    const pattern = fold(learn.pattern);
    const rule: LearnedRule = { id: newId('u'), type: learn.type, pattern, cat, made: Date.now(), hits: 0 };
    db.meta.rules = [...db.meta.rules.filter(r => !(r.type === rule.type && r.pattern === pattern)), rule];
    for (const f of db.files.values()) {
      if (f.locked || f.state !== 'ok') continue;
      const hit = learn.type === 'folder' ? f.dir.split('/').some(s => fold(s) === pattern) : learn.type === 'ext' ? f.ext === pattern : fold(f.name).includes(pattern);
      if (!hit || f.cat === cat) continue;
      f.cat = cat; f.conf = 0.95;
      f.ev = [{ s: 'learned', c: cat, w: 8, t: `your rule: ${learn.type} "${learn.pattern}" is ${label}` }];
      rule.hits = (rule.hits || 0) + 1;
      changed.push(f);
    }
    await db.saveMeta();
  }
  await db.putFiles(changed);
  await db.log('classify', 'file', fileIds[0], `${changed.length} file${changed.length === 1 ? '' : 's'} set to ${label}${learn ? ` (rule saved for ${learn.type} "${learn.pattern}")` : ''}`);
  return changed.length;
}

/** Moves files to another tool (or to none). The link is marked so a later scan keeps it. */
export async function assignFiles(db: Db, fileIds: ID[], itemId: ID | undefined): Promise<void> {
  const changed: FileRec[] = [];
  for (const id of fileIds) {
    const f = db.files.get(id);
    if (!f) continue;
    f.item = itemId;
    f.ctx = [...(f.ctx || []).filter(c => c !== 'linked'), 'linked'];
    changed.push(f);
  }
  await db.putFiles(changed);
  const it = itemId ? db.items.get(itemId) : undefined;
  await db.log('link', 'file', fileIds[0], `${changed.length} file${changed.length === 1 ? '' : 's'} ${it ? 'linked to ' + (it.number || it.name) : 'unlinked'}`);
}
