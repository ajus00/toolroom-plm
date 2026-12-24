// Application state: the open vault, the route, the running scan and the messages on screen.

import { signal } from '@preact/signals';
import { Db } from '../core/db';
import { HttpKV, IdbKV, MemoryKV, type KV } from '../core/store/kv';
import { SearchIndex } from '../core/search';
import { Similarity } from '../core/similarity';
import { scanSource, type ScanProgress, type ScanReport } from '../core/ingest/pipeline';
import { FileListSource, HandleSource, NativeSource, ZipSource, type FileSource } from '../core/ingest/source';
import type { Edited, FileRec, ID, Item } from '../core/types';
import { asOf, forceFactor } from '../core/scoring';
import { newId } from '../core/types';
import { browserEnv } from './env';

export interface Route { page: string; id?: string; tab?: string; q: URLSearchParams; raw: string }
export interface Toast { id: number; text: string; kind?: 'good' | 'bad'; action?: { label: string; run: () => void } }
export interface ScanState { label: string; progress?: ScanProgress; report?: ScanReport; error?: string; ctrl?: AbortController; started: number }
export interface DesktopInfo { version: string; os: string; home: string; data: string }

function parse(hash: string): Route {
  const raw = hash.replace(/^#\/?/, '');
  const [path, query = ''] = raw.split('?');
  const seg = path.split('/').filter(Boolean).map(decodeURIComponent);
  return { page: seg[0] || 'home', id: seg[1], tab: seg[2], q: new URLSearchParams(query), raw };
}

export const ready = signal(false);
export const bootError = signal('');
export const rev = signal(0);
export const route = signal<Route>(parse(location.hash));
export const toasts = signal<Toast[]>([]);
export const scan = signal<ScanState | null>(null);
export const openFile = signal<ID | null>(null);
export const desktop = signal<DesktopInfo | null>(null);
export const menuOpen = signal(false);
export const storeKind = signal<'browser' | 'desktop' | 'memory'>('browser');

export let db: Db;
export let index: SearchIndex;
let simCache: { rev: number; sim: Similarity } | null = null;
/** The similarity measure, rebuilt when records change (value ranges depend on the archive). */
export function similarity(): Similarity {
  if (!simCache || simCache.rev !== db.rev) simCache = { rev: db.rev, sim: new Similarity(db) };
  return simCache.sim;
}

window.addEventListener('hashchange', () => { route.value = parse(location.hash); menuOpen.value = false; window.scrollTo(0, 0); });
export function go(path: string) { location.hash = '#/' + path.replace(/^#?\/?/, ''); }
export const href = (path: string) => '#/' + path;

let toastSeq = 0;
export function toast(text: string, kind?: Toast['kind'], action?: Toast['action']) {
  const id = ++toastSeq;
  toasts.value = [...toasts.value, { id, text, kind, action }];
  setTimeout(() => { toasts.value = toasts.value.filter(t => t.id !== id); }, action ? 9000 : kind === 'bad' ? 8000 : 4200);
}
export function fail(e: unknown, what = 'That did not work') {
  const msg = e instanceof Error ? e.message : String(e);
  if (e instanceof DOMException && e.name === 'AbortError') return;
  console.error(e);
  toast(`${what}. ${msg}`, 'bad');
}

export function applyTheme() {
  const t = db?.meta.settings.theme || 'auto';
  if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t);
}

export async function boot() {
  try {
    let kv: KV;
    let info: DesktopInfo | null = null;
    // The desktop program serves the app from this computer. On a website there is no such program,
    // so nothing is asked there: the online version makes no request beyond its own files.
    if (location.hostname === '127.0.0.1' || location.hostname === 'localhost') {
      try {
        const res = await fetch('/api/info', { signal: AbortSignal.timeout(1500) });
        if (res.ok && (res.headers.get('content-type') || '').includes('json')) { const j = await res.json(); if (j && j.app === 'toolroom-plm') info = j as DesktopInfo; }
      } catch { info = null; }
    }
    if (info) { kv = new HttpKV(); storeKind.value = 'desktop'; desktop.value = info; }
    else if (typeof indexedDB !== 'undefined') {
      try { kv = new IdbKV(); await kv.get('meta', 'vault'); }
      catch { kv = new MemoryKV(); storeKind.value = 'memory'; }
    } else { kv = new MemoryKV(); storeKind.value = 'memory'; }
    db = await Db.open(kv);
    index = new SearchIndex(db);
    db.subscribe(() => { rev.value = db.rev; });
    rev.value = db.rev;
    applyTheme();
    if (navigator.storage?.persist && !info) navigator.storage.persist().catch(() => false);
    ready.value = true;
  } catch (e) {
    console.error(e);
    bootError.value = e instanceof Error ? e.message : String(e);
  }
}

// ---------------------------------------------------------------- sources that can be read right now

const live = new Map<ID, FileSource>();
let demoZip: Promise<Uint8Array> | null = null;
function fetchDemo(): Promise<Uint8Array> {
  if (!demoZip) demoZip = fetch(new URL('demo/demo-company.zip', document.baseURI)).then(async r => { if (!r.ok) throw new Error('The demo data could not be downloaded.'); return new Uint8Array(await r.arrayBuffer()); });
  demoZip.catch(() => { demoZip = null; });
  return demoZip;
}

/** A readable source for a stored source record, or null when the browser no longer has access. */
export async function sourceFor(id: ID, ask = false): Promise<FileSource | null> {
  const have = live.get(id);
  if (have) return have;
  const s = db.sources.get(id);
  if (!s) return null;
  let src: FileSource | null = null;
  if (s.kind === 'demo') src = new ZipSource(await fetchDemo(), s.label, 'demo');
  else if (s.kind === 'native' && s.root && desktop.value) src = new NativeSource(s.root);
  else if (s.kind === 'handle') {
    const h = await db.kv.get<any>('handles', id);
    if (h) {
      let perm = h.queryPermission ? await h.queryPermission({ mode: 'read' }) : 'granted';
      if (perm !== 'granted' && ask && h.requestPermission) perm = await h.requestPermission({ mode: 'read' });
      if (perm === 'granted') src = new HandleSource(h);
    }
  }
  if (src) live.set(id, src);
  return src;
}

/** The bytes of a stored file, when its source can still be read. */
export async function readFile(f: FileRec, ask = false): Promise<Uint8Array | null> {
  const src = await sourceFor(f.src, ask);
  if (!src) return null;
  return src.read(f.path);
}
export function canAskAccess(f: FileRec): boolean { return db.sources.get(f.src)?.kind === 'handle'; }

// ---------------------------------------------------------------- scanning

export async function runScan(src: FileSource, opts: { sourceId?: ID; force?: boolean } = {}): Promise<ScanReport | null> {
  if (scan.value && !scan.value.report && !scan.value.error) { toast('A scan is already running.'); return null; }
  const ctrl = new AbortController();
  const started = Date.now();
  scan.value = { label: src.label, ctrl, started };
  let last = 0;
  try {
    const report = await scanSource(db, src, browserEnv, {
      sourceId: opts.sourceId, force: opts.force, thumbs: true, signal: ctrl.signal, concurrency: 3,
      onProgress: p => { const now = Date.now(); if (p.stage !== 'read' || now - last > 90) { last = now; scan.value = { label: src.label, ctrl, started, progress: p }; } },
    });
    live.set(report.source.id, src);
    if (src instanceof HandleSource) { try { await db.kv.putMany('handles', [[report.source.id, src.dir]]); } catch { /* the handle cannot be stored in this browser */ } }
    if (!db.meta.settings.onboarded) { db.meta.settings.onboarded = true; await db.saveMeta(); }
    scan.value = { label: src.label, report, started };
    return report;
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') { scan.value = null; toast('The scan was stopped. Nothing was changed.'); return null; }
    console.error(e);
    scan.value = { label: src.label, error: e instanceof Error ? e.message : String(e), started };
    return null;
  }
}

export async function loadDemo() {
  try {
    scan.value = { label: 'Demo company', started: Date.now(), progress: { stage: 'list', done: 0, total: 0 } };
    const data = await fetchDemo();
    scan.value = null;
    const src = new ZipSource(data, 'Demo Verktyg AB', 'demo');
    if (db.empty) { db.meta.name = 'Demo Verktyg AB'; db.meta.settings.company = 'Demo Verktyg AB'; await db.saveMeta(); }
    await runScan(src);
  } catch (e) { scan.value = null; fail(e, 'The demo could not be loaded'); }
}

export const canPickFolder = () => typeof (window as any).showDirectoryPicker === 'function';

/** Folder picker of the browser (Chrome, Edge). The handle is kept, so a rescan needs no new pick. */
export async function pickFolder() {
  try {
    const dir = await (window as any).showDirectoryPicker({ mode: 'read' });
    await runScan(new HandleSource(dir));
  } catch (e) { if (!(e instanceof DOMException && e.name === 'AbortError')) fail(e, 'The folder could not be opened'); }
}

export async function scanFiles(files: { path: string; file: File }[]) {
  if (!files.length) return;
  if (files.length === 1 && /\.zip$/i.test(files[0].file.name)) {
    const f = files[0].file;
    if (f.size > 1.5e9) { toast('This zip is too large for the browser. Unpack it and choose the folder instead.', 'bad'); return; }
    await runScan(new ZipSource(new Uint8Array(await f.arrayBuffer()), f.name.replace(/\.zip$/i, '')));
    return;
  }
  await runScan(new FileListSource(files));
}

export async function scanNative(root: string) { await runScan(new NativeSource(root)); }

export async function rescan(id: ID, force = false) {
  const src = await sourceFor(id, true);
  if (!src) { toast('The browser no longer has access to this folder. Choose it again to rescan.', 'bad'); return; }
  await runScan(src, { sourceId: id, force });
}

/** Reads the entries of a drop, folders included. */
export async function filesFromDrop(dt: DataTransfer): Promise<{ path: string; file: File }[]> {
  const out: { path: string; file: File }[] = [];
  const roots: any[] = [];
  for (const it of Array.from(dt.items || [])) { const e = (it as any).webkitGetAsEntry?.(); if (e) roots.push(e); }
  if (!roots.length) return Array.from(dt.files || []).map(f => ({ path: f.name, file: f }));
  const walk = async (e: any, prefix: string): Promise<void> => {
    if (e.isFile) { const file: File = await new Promise((res, rej) => e.file(res, rej)); out.push({ path: prefix + e.name, file }); return; }
    const reader = e.createReader();
    for (;;) {
      const batch: any[] = await new Promise((res, rej) => reader.readEntries(res, rej));
      if (!batch.length) break;
      for (const c of batch) await walk(c, prefix + e.name + '/');
    }
  };
  for (const r of roots) await walk(r, '');
  return out;
}

// ---------------------------------------------------------------- records

export function blankItem(over: Partial<Item> = {}): Item {
  const now = Date.now();
  return { id: newId('i'), number: '', name: '', phase: db.profile.phases[0].id, parts: [], attrs: {}, prov: {}, ops: [], stations: [], bom: [], tryouts: [], changes: [], maint: [], quotes: [], milestones: [], checks: {}, tags: [], created: now, updated: now, by: 'user', ...over };
}

/** The name typed under Settings > Your name; stamped on every value and row a person changes. */
export const userName = (): string => (db.meta.settings.user || '').trim();

/** The day the planning screens judge by: today, or the day after the newest file when only the demo is loaded. */
export const planDay = () => asOf(db);

/** Saves a tool after an edit by the user. `keys` are the fields the user set, so a scan leaves them alone. */
export async function saveItem(it: Item, keys: string[] = [], note?: string) {
  const now = Date.now();
  const user = userName() || undefined;
  for (const k of keys) it.prov[k] = { by: 'user', user, at: now };
  if (keys.includes('phase')) it.phaseAt = now;
  if (keys.includes('material') || keys.includes('attrs.material')) refreshForces(it);
  it.updated = now;
  await db.putItem(it, note);
}

/** After the sheet material changed: the force estimates from the part model follow the new shear strength. */
export function refreshForces(it: Item) {
  const feat = db.partsOf(it).map(p => p.feat).find(f => f && f.isSheet);
  if (!feat) return;
  const matId = typeof it.attrs.material === 'string' ? it.attrs.material : undefined;
  const k = forceFactor(db.profile, matId);
  const label = db.profile.materials.find(m => m.id === matId)?.label || 'mild steel';
  if (it.prov.pressKN?.by === 'engine' && feat.pressKN) {
    it.attrs.pressKN = Math.round(feat.pressKN * k);
    it.prov.pressKN = { ...it.prov.pressKN, note: `estimate from the part model for ${label}${k !== 1 ? ` (mild steel value x ${k})` : ''}, not from a document`, at: Date.now() };
  }
  if (it.prov.stationPlan?.by === 'engine' && feat.stations && feat.stations.length === it.stations.length)
    it.stations.forEach((s, i) => { const f = feat.stations![i].F; s.forceKN = f ? Math.round(f * k * 10) / 10 : undefined; });
}

const same = (a: unknown, b: unknown) => (a ?? '') === (b ?? '') || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));

/**
 * Marks the fields a person changed on a row (a tryout issue, a maintenance event, a milestone ...),
 * so that no later scan rewrites them. Returns the names of the changed fields.
 */
export function stampRow<T extends Edited>(row: T, before: Record<string, unknown> | undefined, values: Record<string, unknown>): string[] {
  const changed = Object.keys(values).filter(k => !same(before ? before[k] : undefined, values[k]));
  if (changed.length) {
    row.userKeys = [...new Set([...(row.userKeys || []), ...changed])];
    row.editedBy = userName() || undefined;
    row.editedAt = Date.now();
  }
  return changed;
}

/** "Cost 3 800 → 4 200": what a change did, for the activity log. */
export function changeText(labels: Record<string, string>, before: Record<string, unknown> | undefined, values: Record<string, unknown>): string {
  const show = (v: unknown) => (v === undefined || v === null || v === '' ? 'empty' : typeof v === 'boolean' ? (v ? 'yes' : 'no') : Array.isArray(v) ? v.join(', ') : String(v).slice(0, 60));
  const parts: string[] = [];
  for (const k of Object.keys(values)) {
    if (same(before ? before[k] : undefined, values[k])) continue;
    parts.push(before && before[k] !== undefined && before[k] !== '' ? `${labels[k] || k} ${show(before[k])} → ${show(values[k])}` : `${labels[k] || k} ${show(values[k])}`);
  }
  return parts.slice(0, 6).join('; ') + (parts.length > 6 ? ` and ${parts.length - 6} more` : '');
}

export function download(name: string, data: Uint8Array | string, type = 'application/octet-stream') {
  const blob = new Blob([data as BlobPart], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
