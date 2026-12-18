// Where files come from. The scan only needs two things from a source: a list of files with size
// and date, and the bytes of one file. Four sources provide that:
//
//   ZipSource       a zip archive held in memory (the demo company, or a zipped project folder)
//   HandleSource    a folder picked with the browser's File System Access API (Chrome, Edge)
//   FileListSource  a folder picked with an <input webkitdirectory> or dropped (all browsers)
//   NativeSource    a folder on disk, read through the desktop program
//
// Nothing here writes. The scan never changes, moves or deletes a file in the user's folders.

import { inflateSync } from 'fflate';
import type { Source } from '../types';

export interface SourceEntry { path: string; size: number; mtime: number }

export interface FileSource {
  kind: Source['kind'];
  label: string;
  root?: string;
  list(onCount?: (n: number) => void, signal?: AbortSignal): Promise<SourceEntry[]>;
  read(path: string): Promise<Uint8Array>;
}

const clean = (p: string) => p.replace(/\\/g, '/').replace(/^\/+/, '');

// ---------------------------------------------------------------- zip

interface ZipItem { path: string; size: number; csize: number; method: number; offset: number; mtime: number }

function dosTime(date: number, time: number): number {
  const y = ((date >> 9) & 0x7f) + 1980, m = ((date >> 5) & 0xf) - 1, d = date & 0x1f;
  const h = (time >> 11) & 0x1f, mi = (time >> 5) & 0x3f, s = (time & 0x1f) * 2;
  return new Date(y, m, d || 1, h, mi, s).getTime();
}

/** Reads the central directory of a zip, so single files can be inflated on demand. */
export class ZipSource implements FileSource {
  kind: Source['kind'] = 'upload';
  private items = new Map<string, ZipItem>();
  private view: DataView;

  constructor(private data: Uint8Array, public label: string, kind: Source['kind'] = 'upload') {
    this.kind = kind;
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    this.readDirectory();
  }

  private readDirectory() {
    const v = this.view, n = this.data.length;
    let eocd = -1;
    for (let i = n - 22; i >= Math.max(0, n - 22 - 65536); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('This file is not a zip archive.');
    let count = v.getUint16(eocd + 10, true);
    let off = v.getUint32(eocd + 16, true);
    if (off === 0xffffffff || count === 0xffff) {
      // zip64: the locator sits just before the end record
      const loc = eocd - 20;
      if (loc >= 0 && v.getUint32(loc, true) === 0x07064b50) {
        const z = Number(v.getBigUint64(loc + 8, true));
        count = Number(v.getBigUint64(z + 32, true));
        off = Number(v.getBigUint64(z + 48, true));
      }
    }
    const dec = new TextDecoder('utf-8'), dec437 = new TextDecoder('windows-1252');
    let p = off;
    for (let i = 0; i < count && p + 46 <= n; i++) {
      if (v.getUint32(p, true) !== 0x02014b50) break;
      const flags = v.getUint16(p + 8, true), method = v.getUint16(p + 10, true);
      const time = v.getUint16(p + 12, true), date = v.getUint16(p + 14, true);
      let csize = v.getUint32(p + 20, true), size = v.getUint32(p + 24, true);
      const nl = v.getUint16(p + 28, true), el = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true);
      let offset = v.getUint32(p + 42, true);
      const nameBytes = this.data.subarray(p + 46, p + 46 + nl);
      const name = (flags & 0x800 ? dec : dec437).decode(nameBytes);
      // zip64 extra field
      let q = p + 46 + nl; const qe = q + el;
      while (q + 4 <= qe) {
        const id = v.getUint16(q, true), len = v.getUint16(q + 2, true);
        if (id === 1) {
          let r = q + 4;
          if (size === 0xffffffff) { size = Number(v.getBigUint64(r, true)); r += 8; }
          if (csize === 0xffffffff) { csize = Number(v.getBigUint64(r, true)); r += 8; }
          if (offset === 0xffffffff) { offset = Number(v.getBigUint64(r, true)); }
        }
        q += 4 + len;
      }
      p += 46 + nl + el + cl;
      if (name.endsWith('/')) continue;
      const path = clean(name);
      if (path.startsWith('__MACOSX/')) continue;
      this.items.set(path, { path, size, csize, method, offset, mtime: dosTime(date, time) });
    }
    // a zip of one folder: drop that folder from the paths so the tree starts at its content
    const tops = new Set<string>();
    for (const k of this.items.keys()) { const i = k.indexOf('/'); tops.add(i < 0 ? '' : k.slice(0, i)); if (tops.size > 1) break; }
    if (tops.size === 1 && !tops.has('')) {
      const top = [...tops][0];
      const next = new Map<string, ZipItem>();
      for (const it of this.items.values()) { it.path = it.path.slice(top.length + 1); next.set(it.path, it); }
      this.items = next;
      if (!this.label) this.label = top;
    }
  }

  async list(onCount?: (n: number) => void): Promise<SourceEntry[]> {
    const out = [...this.items.values()].map(i => ({ path: i.path, size: i.size, mtime: i.mtime }));
    if (onCount) onCount(out.length);
    return out;
  }

  async read(path: string): Promise<Uint8Array> {
    const it = this.items.get(path);
    if (!it) throw new Error('File is not in the archive: ' + path);
    const v = this.view;
    if (v.getUint32(it.offset, true) !== 0x04034b50) throw new Error('The archive is damaged at ' + path);
    const start = it.offset + 30 + v.getUint16(it.offset + 26, true) + v.getUint16(it.offset + 28, true);
    const raw = this.data.subarray(start, start + it.csize);
    if (it.method === 0) return raw;
    if (it.method === 8) return inflateSync(raw, { out: new Uint8Array(it.size) });
    throw new Error('Unsupported compression in the archive for ' + path);
  }
}

// ---------------------------------------------------------------- File System Access API

export class HandleSource implements FileSource {
  kind: Source['kind'] = 'handle';
  label: string;
  private handles = new Map<string, any>();
  constructor(public dir: any) { this.label = dir.name; }

  async list(onCount?: (n: number) => void, signal?: AbortSignal): Promise<SourceEntry[]> {
    const out: SourceEntry[] = [];
    const walk = async (d: any, prefix: string, depth: number) => {
      if (depth > 24) return;
      const pending: Promise<void>[] = [];
      for await (const [name, h] of d.entries()) {
        if (signal?.aborted) throw new DOMException('Scan stopped', 'AbortError');
        if (h.kind === 'directory') {
          const low = name.toLowerCase();
          if (low.startsWith('.') || low === '$recycle.bin' || low === 'system volume information' || low === 'node_modules') continue;
          await walk(h, prefix + name + '/', depth + 1);
        } else {
          const path = prefix + name;
          this.handles.set(path, h);
          pending.push(h.getFile().then((f: File) => { out.push({ path, size: f.size, mtime: f.lastModified }); }, () => { /* unreadable file: skipped */ }));
          if (pending.length >= 64) { await Promise.all(pending.splice(0)); if (onCount) onCount(out.length); }
        }
      }
      await Promise.all(pending);
      if (onCount) onCount(out.length);
    };
    await walk(this.dir, '', 0);
    return out;
  }

  async file(path: string): Promise<File> {
    let h = this.handles.get(path);
    if (!h) {
      const parts = path.split('/');
      let d = this.dir;
      for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p);
      h = await d.getFileHandle(parts[parts.length - 1]);
      this.handles.set(path, h);
    }
    return h.getFile();
  }

  async read(path: string): Promise<Uint8Array> { return new Uint8Array(await (await this.file(path)).arrayBuffer()); }
}

// ---------------------------------------------------------------- <input webkitdirectory> and drag and drop

export class FileListSource implements FileSource {
  kind: Source['kind'] = 'upload';
  label: string;
  private map = new Map<string, File>();
  constructor(files: { path: string; file: File }[], label?: string) {
    let top: string | null = null, sameTop = true;
    for (const f of files) {
      const p = clean(f.path);
      const i = p.indexOf('/');
      const t = i < 0 ? '' : p.slice(0, i);
      if (top === null) top = t; else if (top !== t) sameTop = false;
    }
    const strip = sameTop && top ? top.length + 1 : 0;
    for (const f of files) this.map.set(clean(f.path).slice(strip), f.file);
    this.label = label || (sameTop && top ? top : 'Selected files');
  }
  async list(onCount?: (n: number) => void): Promise<SourceEntry[]> {
    const out = [...this.map.entries()].map(([path, f]) => ({ path, size: f.size, mtime: f.lastModified }));
    if (onCount) onCount(out.length);
    return out;
  }
  async file(path: string): Promise<File> {
    const f = this.map.get(path);
    if (!f) throw new Error('File is no longer available: ' + path);
    return f;
  }
  async read(path: string): Promise<Uint8Array> { return new Uint8Array(await (await this.file(path)).arrayBuffer()); }
}

// ---------------------------------------------------------------- desktop program

export class NativeSource implements FileSource {
  kind: Source['kind'] = 'native';
  label: string;
  constructor(public root: string, private api = '') {
    const parts = root.replace(/[\\/]+$/, '').split(/[\\/]/);
    this.label = parts[parts.length - 1] || root;
  }
  async list(onCount?: (n: number) => void, signal?: AbortSignal): Promise<SourceEntry[]> {
    const res = await fetch(this.api + '/api/fs/list?root=' + encodeURIComponent(this.root), { signal });
    if (!res.ok) throw new Error((await res.text()) || 'The folder could not be read.');
    // one JSON array per line, so a long listing arrives in pieces
    const out: SourceEntry[] = [];
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (value) buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
        if (!line) continue;
        const a = JSON.parse(line) as [string, number, number];
        out.push({ path: a[0], size: a[1], mtime: a[2] });
      }
      if (onCount) onCount(out.length);
      if (done) break;
    }
    return out;
  }
  url(path: string): string { return this.api + '/api/fs/read?root=' + encodeURIComponent(this.root) + '&path=' + encodeURIComponent(path); }
  async read(path: string): Promise<Uint8Array> {
    const res = await fetch(this.url(path));
    if (!res.ok) throw new Error('The file could not be read: ' + path);
    return new Uint8Array(await res.arrayBuffer());
  }
}
