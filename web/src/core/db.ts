// The vault: every record in memory, written through to the key-value store. A tool shop's archive
// is small by database standards (tens of thousands of files, hundreds of tools), so holding the
// records in memory keeps search and similarity instant and the code simple. Text excerpts and
// thumbnails are the bulky part; they stay in the store and are read when a file is opened.

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { Activity, FileRec, ID, Item, Lesson, Part, Source, VaultMeta } from './types';
import { DEFAULT_SETTINGS, SCHEMA_VERSION, newId } from './types';
import { getProfile, type Profile } from './profile';
import type { KV, StoreName } from './store/kv';

export type ChangeKind = 'files' | 'items' | 'parts' | 'lessons' | 'sources' | 'meta' | 'activity' | 'all';

export class Db {
  meta!: VaultMeta;
  sources = new Map<ID, Source>();
  files = new Map<ID, FileRec>();
  items = new Map<ID, Item>();
  parts = new Map<ID, Part>();
  lessons = new Map<ID, Lesson>();
  activity: Activity[] = [];
  /** bumped on every change; the screens and the search index watch it */
  rev = 0;
  private listeners = new Set<(k: ChangeKind) => void>();
  private byItem: Map<ID, ID[]> | null = null;

  constructor(public kv: KV) {}

  static async open(kv: KV): Promise<Db> {
    const db = new Db(kv);
    await db.load();
    return db;
  }

  async load() {
    const meta = await this.kv.get<VaultMeta>('meta', 'vault');
    if (meta) {
      this.meta = { ...meta, settings: { ...DEFAULT_SETTINGS, ...meta.settings }, rules: meta.rules || [], searches: meta.searches || [], presses: meta.presses || [], scanRun: meta.scanRun || 0 };
    } else {
      this.meta = { id: 'vault', name: 'My toolroom', schema: SCHEMA_VERSION, created: Date.now(), settings: { ...DEFAULT_SETTINGS }, rules: [], searches: [], presses: [], scanRun: 0 };
    }
    const [sources, files, items, parts, lessons, activity] = await Promise.all([
      this.kv.getAll<Source>('sources'), this.kv.getAll<FileRec>('files'), this.kv.getAll<Item>('items'),
      this.kv.getAll<Part>('parts'), this.kv.getAll<Lesson>('lessons'), this.kv.getAll<Activity>('activity'),
    ]);
    this.sources = new Map(sources.map(s => [s.id, s]));
    this.files = new Map(files.map(f => [f.id, f]));
    this.items = new Map(items.map(i => [i.id, i]));
    this.parts = new Map(parts.map(p => [p.id, p]));
    this.lessons = new Map(lessons.map(l => [l.id, l]));
    this.activity = activity.sort((a, b) => b.at - a.at).slice(0, 2000);
    this.byItem = null;
    this.bump('all');
  }

  get profile(): Profile { return getProfile(this.meta.settings.profile); }
  get empty(): boolean { return this.items.size === 0 && this.files.size === 0; }

  subscribe(fn: (k: ChangeKind) => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  bump(kind: ChangeKind) {
    this.rev++;
    if (kind === 'files' || kind === 'all') this.byItem = null;
    for (const fn of this.listeners) fn(kind);
  }

  // ------------------------------------------------------------ writes

  async saveMeta() { await this.kv.putMany('meta', [['vault', this.meta]]); this.bump('meta'); }

  async putItem(item: Item, note?: string) {
    const isNew = !this.items.has(item.id);
    item.updated = Date.now();
    this.items.set(item.id, item);
    await this.kv.putMany('items', [[item.id, item]]);
    if (note !== '') await this.log(isNew ? 'create' : 'update', 'item', item.id, note || `${item.number} ${item.name}`.trim(), false);
    this.bump('items');
  }
  async putItems(items: Item[]) {
    for (const i of items) this.items.set(i.id, i);
    await this.kv.putMany('items', items.map(i => [i.id, i]));
    this.bump('items');
  }
  async delItem(id: ID) {
    const it = this.items.get(id);
    if (!it) return;
    this.items.delete(id);
    await this.kv.delMany('items', [id]);
    const touched: FileRec[] = [];
    for (const f of this.files.values()) if (f.item === id) { f.item = undefined; touched.push(f); }
    if (touched.length) await this.kv.putMany('files', touched.map(f => [f.id, f]));
    const parts: Part[] = [];
    for (const p of this.parts.values()) if (p.items.includes(id)) { p.items = p.items.filter(x => x !== id); parts.push(p); }
    if (parts.length) await this.kv.putMany('parts', parts.map(p => [p.id, p]));
    await this.log('delete', 'item', id, `${it.number} ${it.name}`.trim(), false);
    this.bump('all');
  }

  async putPart(part: Part, note?: string) {
    const isNew = !this.parts.has(part.id);
    part.updated = Date.now();
    this.parts.set(part.id, part);
    await this.kv.putMany('parts', [[part.id, part]]);
    if (note !== '') await this.log(isNew ? 'create' : 'update', 'part', part.id, note || `${part.number} ${part.name}`.trim(), false);
    this.bump('parts');
  }
  async putParts(parts: Part[]) {
    for (const p of parts) this.parts.set(p.id, p);
    await this.kv.putMany('parts', parts.map(p => [p.id, p]));
    this.bump('parts');
  }
  async delPart(id: ID) {
    const p = this.parts.get(id);
    if (!p) return;
    this.parts.delete(id);
    await this.kv.delMany('parts', [id]);
    const items: Item[] = [];
    for (const it of this.items.values()) if (it.parts.includes(id)) { it.parts = it.parts.filter(x => x !== id); items.push(it); }
    if (items.length) await this.kv.putMany('items', items.map(i => [i.id, i]));
    await this.log('delete', 'part', id, `${p.number} ${p.name}`.trim(), false);
    this.bump('all');
  }

  async putLesson(l: Lesson, note?: string) {
    const isNew = !this.lessons.has(l.id);
    l.updated = Date.now();
    this.lessons.set(l.id, l);
    await this.kv.putMany('lessons', [[l.id, l]]);
    if (note !== '') await this.log(isNew ? 'create' : 'update', 'lesson', l.id, note || l.title, false);
    this.bump('lessons');
  }
  async putLessons(ls: Lesson[]) {
    for (const l of ls) this.lessons.set(l.id, l);
    await this.kv.putMany('lessons', ls.map(l => [l.id, l]));
    this.bump('lessons');
  }
  async delLesson(id: ID) {
    const l = this.lessons.get(id);
    if (!l) return;
    this.lessons.delete(id);
    await this.kv.delMany('lessons', [id]);
    await this.log('delete', 'lesson', id, l.title, false);
    this.bump('lessons');
  }

  async putFiles(recs: FileRec[], silent = false) {
    for (const f of recs) this.files.set(f.id, f);
    await this.kv.putMany('files', recs.map(f => [f.id, f]));
    if (!silent) this.bump('files');
  }
  async delFiles(ids: ID[]) {
    for (const id of ids) this.files.delete(id);
    await Promise.all([this.kv.delMany('files', ids), this.kv.delMany('texts', ids), this.kv.delMany('thumbs', ids)]);
    this.bump('files');
  }

  async putSource(s: Source) {
    this.sources.set(s.id, s);
    await this.kv.putMany('sources', [[s.id, s]]);
    this.bump('sources');
  }
  /** Removes a source and what the scan made from it. Records the user edited stay. */
  async delSource(id: ID) {
    const s = this.sources.get(id);
    if (!s) return;
    const fileIds: ID[] = [];
    for (const f of this.files.values()) if (f.src === id) fileIds.push(f.id);
    await this.delFiles(fileIds);
    const drop: ID[] = [];
    for (const it of this.items.values()) if (it.src === id && it.by === 'scan' && !userTouched(it)) drop.push(it.id);
    for (const d of drop) this.items.delete(d);
    await this.kv.delMany('items', drop);
    const gone = new Set(drop);
    const dropParts: ID[] = [];
    for (const p of this.parts.values()) {
      const left = p.items.filter(x => !gone.has(x));
      if (left.length !== p.items.length) { p.items = left; if (!left.length && p.by === 'scan') dropParts.push(p.id); }
    }
    for (const d of dropParts) this.parts.delete(d);
    await this.kv.delMany('parts', dropParts);
    const dropLessons: ID[] = [];
    for (const l of this.lessons.values()) if (l.by === 'scan' && l.item && gone.has(l.item)) dropLessons.push(l.id);
    for (const d of dropLessons) this.lessons.delete(d);
    await this.kv.delMany('lessons', dropLessons);
    this.sources.delete(id);
    await this.kv.delMany('sources', [id]);
    await this.kv.delMany('handles', [id]);
    await this.log('delete', 'source', id, s.label, false);
    this.bump('all');
  }

  async log(action: Activity['action'], entity: Activity['entity'], ref: ID | undefined, text: string, bump = true) {
    const a: Activity = { id: newId('a'), at: Date.now(), action, entity, ref, text };
    // a person's change carries the person's name; the scan's own entries do not
    if (action !== 'scan' && this.meta.settings.user) a.by = this.meta.settings.user;
    this.activity.unshift(a);
    if (this.activity.length > 2000) {
      const old = this.activity.splice(2000);
      await this.kv.delMany('activity', old.map(o => o.id));
    }
    await this.kv.putMany('activity', [[a.id, a]]);
    if (bump) this.bump('activity');
  }

  // ------------------------------------------------------------ reads

  filesOf(itemId: ID): FileRec[] {
    if (!this.byItem) {
      this.byItem = new Map();
      for (const f of this.files.values()) if (f.item) { const l = this.byItem.get(f.item); if (l) l.push(f.id); else this.byItem.set(f.item, [f.id]); }
    }
    return (this.byItem.get(itemId) || []).map(id => this.files.get(id)!).filter(Boolean);
  }
  partsOf(item: Item): Part[] { return item.parts.map(id => this.parts.get(id)!).filter(Boolean); }
  itemsOfPart(part: Part): Item[] { return part.items.map(id => this.items.get(id)!).filter(Boolean); }
  lessonsOf(itemId: ID): Lesson[] { return [...this.lessons.values()].filter(l => l.item === itemId); }
  text(fileId: ID): Promise<string | undefined> { return this.kv.get<string>('texts', fileId); }
  thumb(fileId: ID): Promise<string | undefined> { return this.kv.get<string>('thumbs', fileId); }

  // ------------------------------------------------------------ backup

  /** Everything except thumbnails (they are rebuilt by a rescan) as one zip of JSON files. */
  async exportBackup(includeText = true): Promise<Uint8Array> {
    const j = (v: unknown) => strToU8(JSON.stringify(v));
    const out: Record<string, Uint8Array> = {
      'toolroom-plm.json': j({ app: 'Toolroom PLM', schema: SCHEMA_VERSION, exported: new Date().toISOString(), counts: { items: this.items.size, parts: this.parts.size, files: this.files.size, lessons: this.lessons.size } }),
      'meta.json': j(this.meta), 'sources.json': j([...this.sources.values()]), 'items.json': j([...this.items.values()]), 'parts.json': j([...this.parts.values()]),
      'lessons.json': j([...this.lessons.values()]), 'files.json': j([...this.files.values()]), 'activity.json': j(this.activity.slice(0, 2000)),
    };
    if (includeText) {
      const texts: Record<string, string> = {};
      for (const k of await this.kv.keys('texts')) { const t = await this.kv.get<string>('texts', k); if (t) texts[k] = t; }
      out['texts.json'] = j(texts);
    }
    return zipSync(out, { level: 6 });
  }

  async importBackup(data: Uint8Array): Promise<{ items: number; files: number }> {
    const z = unzipSync(data);
    const read = <T>(name: string, fallback: T): T => (z[name] ? JSON.parse(strFromU8(z[name])) as T : fallback);
    const head = read<any>('toolroom-plm.json', null);
    if (!head || head.app !== 'Toolroom PLM') throw new Error('This file is not a Toolroom PLM backup.');
    if (head.schema > SCHEMA_VERSION) throw new Error('This backup was made by a newer version of Toolroom PLM. Update the program first.');
    for (const s of ['meta', 'sources', 'files', 'texts', 'thumbs', 'items', 'parts', 'lessons', 'activity'] as StoreName[]) await this.kv.clear(s);
    const meta = read<VaultMeta | null>('meta.json', null);
    if (meta) await this.kv.putMany('meta', [['vault', meta]]);
    const put = async (store: StoreName, name: string) => { const a = read<any[]>(name, []); await this.kv.putMany(store, a.map(x => [x.id, x])); return a.length; };
    await put('sources', 'sources.json');
    const items = await put('items', 'items.json');
    await put('parts', 'parts.json');
    await put('lessons', 'lessons.json');
    const files = await put('files', 'files.json');
    await put('activity', 'activity.json');
    const texts = read<Record<string, string>>('texts.json', {});
    await this.kv.putMany('texts', Object.entries(texts));
    await this.load();
    await this.log('restore', 'vault', undefined, `Backup restored: ${items} records, ${files} files`);
    return { items, files };
  }

  async wipe() {
    for (const s of ['meta', 'sources', 'files', 'texts', 'thumbs', 'items', 'parts', 'lessons', 'activity', 'handles'] as StoreName[]) await this.kv.clear(s);
    await this.load();
  }
}

/** True when a person has worked on the record, so an automatic clean-up must not remove it. */
export function userTouched(it: Item): boolean {
  if (it.notes || it.pinned) return true;
  for (const k of Object.keys(it.prov)) if (it.prov[k].by === 'user') return true;
  if (Object.values(it.checks).some(list => list.some(c => c.done))) return true;
  return false;
}
