// Shared building blocks of the screens.

import { signal } from '@preact/signals';
import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { Edited, FileRec, ID, Item, Prov } from '../core/types';
import { db, go, openFile } from './state';

// ---------------------------------------------------------------- icons

const I: Record<string, string> = {
  home: 'M3 11l9-7 9 7M5 10v10h5v-6h4v6h5V10',
  tool: 'M3 6h18v4H3zM3 14h18v4H3zM7 10v4M17 10v4M10 14v-2h4v2',
  part: 'M4 16V8l8-4 8 4v8l-8 4zM4 8l8 4 8-4M12 12v8',
  board: 'M4 4h5v16H4zM10 4h5v10h-5zM16 4h4v13h-4z',
  search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM20 20l-4-4',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4',
  bulb: 'M9 18h6M10 21h4M12 3a6 6 0 00-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0012 3z',
  quote: 'M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2zM9 8h6M9 12h6',
  wrench: 'M14.5 6.5a4 4 0 005 5L21 13l-8 8-2-2 8-8M14.5 6.5L17 4a5 5 0 00-6 6l-8 8 3 3 8-8',
  calc: 'M6 3h12v18H6zM9 7h6M9 12h.01M12 12h.01M15 12h.01M9 16h.01M12 16h.01M15 16h.01',
  inbox: 'M3 13l3-9h12l3 9v7H3zM3 13h5l1 3h6l1-3h5',
  folder: 'M3 6h6l2 2h10v11H3z',
  gear: 'M12 9a3 3 0 100 6 3 3 0 000-6zM19 12l2-1-1-3-2 .5-1.5-1.5.5-2-3-1-1 2h-2l-1-2-3 1 .5 2L6 8.5 4 8l-1 3 2 1v2l-2 1 1 3 2-.5L7.5 19l-.5 2 3 1 1-2h2l1 2 3-1-.5-2 1.5-1.5 2 .5 1-3-2-1z',
  book: 'M4 5a2 2 0 012-2h13v16H6a2 2 0 00-2 2zM4 21V5M9 7h6',
  plus: 'M12 5v14M5 12h14',
  x: 'M6 6l12 12M18 6L6 18',
  right: 'M9 6l6 6-6 6',
  down: 'M6 9l6 6 6-6',
  ext: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  download: 'M12 4v11M7 11l5 5 5-5M4 20h16',
  upload: 'M12 16V5M7 9l5-5 5 5M4 20h16',
  refresh: 'M20 11a8 8 0 10-2.3 6.3M20 5v6h-6',
  edit: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
  trash: 'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13',
  link: 'M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1',
  pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7',
  warn: 'M12 4l9 16H3zM12 10v5M12 17.5v.5',
  info: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 11v6M12 7.5v.5',
  sun: 'M12 8a4 4 0 100 8 4 4 0 000-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z',
  menu: 'M4 6h16M4 12h16M4 18h16',
  check: 'M5 12l5 5 9-10',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6z',
  play: 'M7 4l13 8-13 8z',
  cube: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5',
  layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5M3 17l9 5 9-5',
  clock: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 7v5l3 2',
  print: 'M7 8V3h10v5M7 17H4v-7h16v7h-3M7 14h10v7H7z',
  press: 'M5 3h14v4H5zM8 7v4M16 7v4M6 11h12v3H6zM4 18h16v3H4zM10 14v4M14 14v4',
  star: 'M12 3l2.7 5.6 6.3.9-4.5 4.4 1 6.1-5.5-3-5.5 3 1-6.1L3 9.5l6.3-.9z',
  filter: 'M4 5h16l-6 7v6l-4 2v-8z',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M9 9.5a1 1 0 100 .01',
  mail: 'M3 6h18v12H3zM3 7l9 6 9-6',
  table: 'M4 5h16v14H4zM4 10h16M4 15h16M10 5v14',
  code: 'M8 8l-4 4 4 4M16 8l4 4-4 4M13 6l-2 12',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
};

export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={I[name] || I.file} /></svg>;
}

export function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect x="1" y="1" width="30" height="30" rx="6" fill="#c8962e" />
      <path d="M6 8h20v5H6zM6 19h20v5H6z" fill="#17362c" />
      <path d="M9 13v6M23 13v6" stroke="#17362c" stroke-width="2.4" />
      <path d="M14 13h4v3.2h-4z" fill="#17362c" />
    </svg>
  );
}

export const KIND_ICON: Record<string, string> = { cad3d: 'cube', cad2d: 'layers', pdf: 'file', sheet: 'table', doc: 'file', slide: 'file', image: 'image', video: 'play', email: 'mail', text: 'file', nc: 'code', sim: 'sparkle', archive: 'folder', data: 'table', other: 'file' };

// ---------------------------------------------------------------- formatting

const nfs = new Map<number, Intl.NumberFormat>();
export function nf(x: number | undefined | null, digits = 0): string {
  if (x === undefined || x === null || !Number.isFinite(x)) return '';
  let f = nfs.get(digits);
  if (!f) { f = new Intl.NumberFormat('en-GB', { minimumFractionDigits: 0, maximumFractionDigits: digits }); nfs.set(digits, f); }
  return f.format(x).replace(/,/g, '\u202f');
}
export const sig3 = (x: number) => nf(x, Math.abs(x) >= 100 ? 0 : Math.abs(x) >= 10 ? 1 : 2);
export function money(v: number | undefined, cur?: string): string { return v === undefined || !Number.isFinite(v) ? '' : `${nf(Math.round(v))}\u00a0${cur || db.meta.settings.currency}`; }
export function day(v: number | string | undefined): string {
  if (v === undefined || v === '') return '';
  const d = typeof v === 'number' ? new Date(v) : new Date(v.length === 10 ? v + 'T12:00:00' : v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString().slice(0, 10);
}
export function bytes(n: number): string { return n >= 1e9 ? nf(n / 1e9, 1) + ' GB' : n >= 1e6 ? nf(n / 1e6, 1) + ' MB' : n >= 1e3 ? nf(n / 1e3, 0) + ' kB' : n + ' B'; }
export function ago(ms: number): string {
  const s = (Date.now() - ms) / 1000;
  if (s < 90) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  if (s < 86400 * 30) return Math.round(s / 86400) + ' days ago';
  return day(ms);
}
export const plural = (n: number, one: string, many = one + 's') => `${nf(n)} ${n === 1 ? one : many}`;
export const today = () => new Date().toISOString().slice(0, 10);

export const phaseLabel = (id: string) => db.profile.phases.find(p => p.id === id)?.label || id;
export const catLabel = (id: string) => db.profile.categories.find(c => c.id === id)?.label || id;
export const typeLabel = (id?: string) => (id ? db.profile.types.find(t => t.id === id)?.label || id : '');
export const opLabel = (id: string) => db.profile.ops.find(o => o.id === id)?.label || id;
export const problemLabel = (id: string) => db.profile.problems.find(p => p.id === id)?.label || id;
export const matLabel = (id: unknown) => (typeof id === 'string' && id ? db.profile.materials.find(m => m.id === id)?.label || id.toUpperCase() : '');
export const itemTitle = (it: Item) => [it.number, it.name].filter(Boolean).join(' · ') || 'Unnamed';

// ---------------------------------------------------------------- small pieces

export function PhaseChip({ phase }: { phase: string }) { return <span class={`chip ph-${phase}`}>{phaseLabel(phase)}</span>; }

export function Empty({ icon = 'inbox', title, children }: { icon?: string; title: string; children?: ComponentChildren }) {
  return <div class="empty"><Icon name={icon} size={34} /><h3>{title}</h3>{children && <div class="stack tight" style="justify-items:center;max-width:52ch">{children}</div>}</div>;
}

export function Card({ title, tag, actions, children, flush, class: cls }: { title?: ComponentChildren; tag?: ComponentChildren; actions?: ComponentChildren; children?: ComponentChildren; flush?: boolean; class?: string }) {
  return (
    <section class={'card ' + (cls || '')}>
      {(title || actions) && <div class="card-h"><h3>{title}</h3>{tag && <span class="tag">{tag}</span>}<span class="grow" />{actions}</div>}
      <div class={'card-b' + (flush ? ' flush' : '')}>{children}</div>
    </section>
  );
}

export function Kpi({ label, value, unit, note, onClick }: { label: string; value: ComponentChildren; unit?: string; note?: ComponentChildren; onClick?: () => void }) {
  return <div class={'card kpi' + (onClick ? ' click' : '')} onClick={onClick}><p class="lbl">{label}</p><b>{value}{unit && <small>{unit}</small>}</b>{note && <span>{note}</span>}</div>;
}

export function Bars({ rows, max, cls }: { rows: { label: ComponentChildren; value: number; text?: string; cls?: string; onClick?: () => void }[]; max?: number; cls?: string }) {
  const m = max ?? Math.max(1, ...rows.map(r => r.value));
  return <div class="bars">{rows.map((r, i) => <div key={i} class={`bar ${r.cls || cls || ''}`} style={r.onClick ? 'cursor:pointer' : ''} onClick={r.onClick}><span class="ell">{r.label}</span><i style={`--v:${Math.max(0, Math.min(100, r.value / m * 100))}%`} /><b>{r.text ?? nf(r.value)}</b></div>)}</div>;
}

export function Dial({ value, label, color }: { value: number | null; label?: string; color?: string }) {
  return <div class="dial" style={`--p:${value ?? 0};${color ? `--c:${color}` : ''}`} title={label}><b>{value === null ? '–' : Math.round(value)}</b></div>;
}

export function Tabs({ tabs, value, onChange }: { tabs: { id: string; label: string; n?: number }[]; value: string; onChange: (id: string) => void }) {
  return <div class="tabs" role="tablist">{tabs.map(t => <button key={t.id} role="tab" aria-selected={t.id === value} onClick={() => onChange(t.id)}>{t.label}{t.n !== undefined && t.n > 0 && <span class="n">{t.n}</span>}</button>)}</div>;
}

export function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return <div class="seg" role="group">{options.map(([v, l]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{l}</button>)}</div>;
}

const PROV_TEXT: Record<Prov['by'], string> = { scan: 'Read from a file by the scan', engine: 'Computed by the program', user: 'Entered by a person' };
/** The dot beside a value that tells where it came from. */
export function ProvDot({ p }: { p?: Prov }) {
  if (!p) return null;
  const f = p.file ? db.files.get(p.file) : undefined;
  const who = p.by === 'user' ? `Entered by ${p.user || 'a person'}${p.at ? ', ' + day(p.at) : ''}. A rescan keeps it.` : PROV_TEXT[p.by];
  const title = `${who}${p.note ? ': ' + p.note : ''}${f ? '\n' + f.path : ''}${f ? '\nClick to open the file' : ''}`;
  return <span class={`prov ${p.by}`} title={title} style={f ? 'cursor:pointer' : ''} onClick={f ? (e: Event) => { e.stopPropagation(); openFile.value = f.id; } : undefined} />;
}

/** The mark on a row a person has worked on: which fields were typed, by whom and when. */
export function EditedDot({ row, labels }: { row: Edited; labels?: Record<string, string> }) {
  if (!row.userKeys?.length) return null;
  const names = row.userKeys.map(k => labels?.[k] || k).join(', ');
  return <span class="prov user" title={`Typed${row.editedBy ? ' by ' + row.editedBy : ''}${row.editedAt ? ', ' + day(row.editedAt) : ''}: ${names}.\nA rescan keeps these values.`} />;
}

/** Whole days from one ISO day to another. */
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

/** A table as a CSV file that Excel opens directly. Numbers use a decimal comma when Settings say so. */
export function toCsv(rows: (string | number | boolean | undefined | null)[][]): string {
  const comma = !!db.meta.settings.decimalComma;
  const cell = (v: unknown) => {
    if (v === undefined || v === null) return '';
    if (typeof v === 'number') return Number.isFinite(v) ? (comma ? String(v).replace('.', ',') : String(v)) : '';
    if (typeof v === 'boolean') return v ? 'yes' : 'no';
    // a cell that starts like a formula is text for a spreadsheet, not a formula
    const t = /^[=+@]/.test(String(v)) ? "'" + String(v) : String(v);
    return /[";\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  };
  return '\ufeffsep=;\n' + rows.map(r => r.map(cell).join(';')).join('\n');
}

const thumbs = new Map<ID, string | null>();
export function Thumb({ file, sq, icon }: { file?: FileRec; sq?: boolean; icon?: string }) {
  const [url, setUrl] = useState<string | null>(file ? thumbs.get(file.id) ?? null : null);
  useEffect(() => {
    if (!file || !file.hasThumb) { setUrl(null); return; }
    if (thumbs.has(file.id)) { setUrl(thumbs.get(file.id)!); return; }
    let on = true;
    db.thumb(file.id).then(u => { if (thumbs.size > 1500) thumbs.clear(); thumbs.set(file.id, u || null); if (on) setUrl(u || null); }).catch(() => undefined);
    return () => { on = false; };
  }, [file?.id, file?.hasThumb]);
  return <div class={'thumb' + (sq ? ' sq' : '')}>{url ? <img src={url} alt="" loading="lazy" /> : <Icon name={icon || KIND_ICON[file?.kind || 'other']} size={sq ? 20 : 34} />}</div>;
}

const COVER_ORDER = ['part_cad', 'strip', 'part_drawing', 'tool_cad', 'tool_drawing', 'photo', 'component'];
let coverRev = -1;
const covers = new Map<ID, FileRec | undefined>();
/** The picture that stands for a tool: its part model if there is one, else the strip layout, a drawing or a photo. */
export function coverOf(it: Item): FileRec | undefined {
  if (coverRev !== db.rev) { covers.clear(); coverRev = db.rev; }
  if (covers.has(it.id)) return covers.get(it.id);
  let best: FileRec | undefined, rank = 99;
  for (const f of db.filesOf(it.id)) {
    if (!f.hasThumb || f.state !== 'ok' || f.latest === false) continue;
    let r = COVER_ORDER.indexOf(f.cat);
    if (r < 0) r = 50;
    if (f.kind === 'cad3d' && f.cat === 'part_cad') r -= 1;
    if (r < rank) { rank = r; best = f; }
  }
  covers.set(it.id, best);
  return best;
}

export function FileRow({ f, extra }: { f: FileRec; extra?: ComponentChildren }) {
  return (
    <div class="li click" onClick={() => { openFile.value = f.id; }}>
      <Thumb file={f} sq />
      <div class="grow"><div class="t ell">{f.name}</div><div class="s ell">{catLabel(f.cat)}{f.rev ? ` · rev ${f.rev}` : ''}{f.latest === false ? ' · superseded' : ''}{f.dup ? ' · duplicate' : ''}{f.state === 'missing' ? ' · missing' : ''}</div></div>
      {extra}<span class="faint small mono nowrap">{day(f.mtime)}</span>
    </div>
  );
}

export function ItemLink({ id }: { id?: ID }) {
  const it = id ? db.items.get(id) : undefined;
  if (!it) return null;
  return <a href={`#/tool/${it.id}`} onClick={(e: Event) => e.stopPropagation()}>{it.number || it.name}</a>;
}

// ---------------------------------------------------------------- overlays

export const modal = signal<(() => JSX.Element) | null>(null);
export const closeModal = () => { modal.value = null; };

export function Modal({ title, children, footer, wide, onClose }: { title: ComponentChildren; children: ComponentChildren; footer?: ComponentChildren; wide?: boolean; onClose?: () => void }) {
  const close = onClose || closeModal;
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);
  return (
    <div class="veil" onMouseDown={(e: MouseEvent) => { if (e.target === e.currentTarget) close(); }}>
      <div class={'modal' + (wide ? ' wide' : '')} role="dialog" aria-modal="true">
        <div class="modal-h"><h2 class="grow">{title}</h2><button class="btn ghost icon sm" onClick={close} aria-label="Close"><Icon name="x" /></button></div>
        <div class="modal-b">{children}</div>
        {footer && <div class="modal-f">{footer}</div>}
      </div>
    </div>
  );
}

export function ask(p: { title: string; text: ComponentChildren; yes: string; danger?: boolean; run: () => void | Promise<void> }) {
  modal.value = () => (
    <Modal title={p.title} footer={<><button class="btn line" onClick={closeModal}>Cancel</button><button class={'btn' + (p.danger ? ' danger' : '')} onClick={async () => { closeModal(); await p.run(); }}>{p.yes}</button></>}>
      <div>{p.text}</div>
    </Modal>
  );
}

export interface FieldDef {
  key: string; label: string;
  type?: 'text' | 'number' | 'date' | 'select' | 'textarea' | 'check' | 'multi';
  options?: [string, string][];
  unit?: string; step?: number; hint?: string; wide?: boolean; required?: boolean; list?: string[];
}

export function Fields({ fields, v, set }: { fields: FieldDef[]; v: Record<string, any>; set: (k: string, val: any) => void }) {
  return (
    <div class="grid g2">
      {fields.map(f => {
        const val = v[f.key];
        const style = f.wide || f.type === 'textarea' || f.type === 'multi' ? 'grid-column:1/-1' : '';
        if (f.type === 'check') return <label key={f.key} class="check" style={style}><input type="checkbox" checked={!!val} onChange={(e: any) => set(f.key, e.target.checked)} /><span>{f.label}{f.hint && <span class="hint"> {f.hint}</span>}</span></label>;
        if (f.type === 'multi') {
          const cur: string[] = Array.isArray(val) ? val : [];
          return <div key={f.key} class="stack tight" style={style}><span class="lbl">{f.label}</span><div class="row tight">{(f.options || []).map(([id, l]) => <button key={id} type="button" class={'chip btnlike' + (cur.includes(id) ? ' on' : '')} onClick={() => set(f.key, cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id])}>{l}</button>)}</div></div>;
        }
        const listId = f.list ? 'dl-' + f.key : undefined;
        return (
          <label key={f.key} class="f" style={style}>
            <span>{f.label}{f.required && ' *'}</span>
            {f.type === 'select' ? <select value={val ?? ''} onChange={(e: any) => set(f.key, e.target.value)}><option value="">–</option>{(f.options || []).map(([id, l]) => <option key={id} value={id}>{l}</option>)}</select>
              : f.type === 'textarea' ? <textarea value={val ?? ''} onInput={(e: any) => set(f.key, e.target.value)} />
              : <div class={f.unit ? 'unitf' : ''}><input type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} step={f.type === 'number' ? (f.step ?? 'any') : undefined} list={listId} value={val ?? ''} onInput={(e: any) => set(f.key, e.target.value)} />{f.unit && <span>{f.unit}</span>}</div>}
            {listId && <datalist id={listId}>{f.list!.map(o => <option key={o} value={o} />)}</datalist>}
            {f.hint && <span class="hint">{f.hint}</span>}
          </label>
        );
      })}
    </div>
  );
}

/** Turns the strings of a form back into numbers and drops empty values. */
export function cleanForm(fields: FieldDef[], v: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = { ...v };
  for (const f of fields) {
    const x = out[f.key];
    if (f.type === 'number') { const n = typeof x === 'number' ? x : parseFloat(String(x ?? '').replace(',', '.')); out[f.key] = Number.isFinite(n) ? n : undefined; }
    else if (f.type === 'check') out[f.key] = !!x;
    else if (f.type === 'multi') out[f.key] = Array.isArray(x) ? x : [];
    else if (typeof x === 'string') out[f.key] = x.trim() === '' ? undefined : x.trim();
  }
  return out;
}

export interface FormProps { title: string; fields: FieldDef[]; value: Record<string, any>; intro?: ComponentChildren; save?: string; wide?: boolean; onSave: (v: Record<string, any>) => void | Promise<void>; onDelete?: () => void | Promise<void> }

function FormModal(p: FormProps) {
  const [v, setV] = useState<Record<string, any>>({ ...p.value });
  const [err, setErr] = useState('');
  const submit = async () => {
    const out = cleanForm(p.fields, v);
    const miss = p.fields.find(f => f.required && (out[f.key] === undefined || out[f.key] === ''));
    if (miss) { setErr(`"${miss.label}" is needed.`); return; }
    closeModal();
    await p.onSave(out);
  };
  return (
    <Modal title={p.title} wide={p.wide} footer={<>
      {p.onDelete && <button class="btn danger" onClick={async () => { closeModal(); await p.onDelete!(); }}><Icon name="trash" />Delete</button>}
      <span class="grow" />
      <button class="btn line" onClick={closeModal}>Cancel</button>
      <button class="btn" onClick={submit}>{p.save || 'Save'}</button>
    </>}>
      {p.intro && <div class="muted small">{p.intro}</div>}
      <Fields fields={p.fields} v={v} set={(k, val) => setV(s => ({ ...s, [k]: val }))} />
      {err && <p class="note bad">{err}</p>}
    </Modal>
  );
}
export function openForm(p: FormProps) { modal.value = () => <FormModal {...p} />; }

export function PageHead({ title, sub, children }: { title: ComponentChildren; sub?: ComponentChildren; children?: ComponentChildren }) {
  return <div class="page-h"><div class="grow"><h1>{title}</h1>{sub && <p class="sub">{sub}</p>}</div><div class="row noprint">{children}</div></div>;
}

/** Sortable table header helper. */
export function useSort<T>(rows: T[], init: string, get: (r: T, key: string) => number | string | undefined, desc = false) {
  const [key, setKey] = useState(init);
  const [down, setDown] = useState(desc);
  const sorted = [...rows].sort((a, b) => {
    const x = get(a, key), y = get(b, key);
    if (x === y) return 0;
    if (x === undefined || x === '') return 1;
    if (y === undefined || y === '') return -1;
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
    return down ? -c : c;
  });
  const th = (k: string, label: string, num = false) => <th class={'sort' + (num ? ' num' : '')} onClick={() => { if (k === key) setDown(!down); else { setKey(k); setDown(num); } }}>{label}{k === key ? (down ? ' ↓' : ' ↑') : ''}</th>;
  return { sorted, th };
}

export function gotoSearch(q: string) { go('search?q=' + encodeURIComponent(q)); }
