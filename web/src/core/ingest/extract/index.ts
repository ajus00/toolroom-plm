// Content extraction: one entry point that turns a file into text, facts and (where possible) a
// preview. What can be read depends on what the file is:
//
//   PDF                text of every page, page count, first page as a thumbnail   (pdf.js)
//   Excel, CSV, ODS    cells as text, plus the table it holds (BOM, log, cost sheet, issue list)
//   Word, PowerPoint   text including tables
//   DXF                entities, layers, size, cut length, drawing as a thumbnail
//   STEP               header facts, and for single sheet metal parts the full feature recognition
//   E-mail             sender, subject, date, body
//   Images             size and a thumbnail
//   Native CAD         nothing is opened; the file is indexed by name, folder and CAD system
//
// The PDF, image and STEP readers need a browser (canvas, workers), so they come in through
// `ExtractEnv`. In tests the same functions are supplied by Node versions.

import type { FileKind, FileMeta, BomLine, MaintEvent, TryoutIssue } from '../../types';
import type { Profile } from '../../profile';
import { findAmounts, findChange, findCustomer, findDates, findDeliveryWeek, findDesigner, findIds, findLeadWeeks, findLifeStrokes, findMaterials, findPressForce, findQuoteNo, findSetup, findStationOps, findStations, findStrip, findTerms, findThickness, findThicknessInName } from '../entities';
import { readCsv, readDocx, readOpenDocument, readPptx, readRtf, readXlsx, sheetsToText, textToRows, type SheetData } from './ooxml';
import { findMeasure, findPlan, findTable, toBom, toCost, toIssues, toMaint, type CostSummary, type TableHit } from './tables';
import { parseDxf } from './dxf';
import { fold } from '../../text';
import { readEml, readMsg } from './email';

export interface StepInfo { cad?: FileMeta['cad']; sheet?: FileMeta['sheet']; thumb?: string }

export interface ExtractEnv {
  pdf?: (data: Uint8Array, wantThumb: boolean) => Promise<{ text: string; pages: number; title?: string; thumb?: string }>;
  image?: (data: Uint8Array, ext: string) => Promise<{ w: number; h: number; thumb?: string }>;
  /** full = run recognition and rules; otherwise header only */
  step?: (text: string, opts: { full: boolean; materialId?: string }) => Promise<StepInfo>;
}

export interface Extracted {
  text: string;
  meta: FileMeta;
  thumb?: string;
  bom?: BomLine[];
  maint?: MaintEvent[];
  issues?: { loop?: number; issue: TryoutIssue }[];
  cost?: CostSummary;
  sheets?: SheetData[];
}

export interface ExtractInput { name: string; ext: string; kind: FileKind; size: number; hint?: string }
export interface ExtractLimits { contentMaxBytes: number; geometryMaxBytes: number; thumbs: boolean }

/** phrases a customer uses to say the order went elsewhere */
const LOST = /valt en annan leverantor|vald annan leverantor|annan leverantor den har gangen|chosen another supplier|selected another supplier|decided to go with another|awarded to another|anderen lieferanten|leider absagen|tackar nej till offert|we regret to inform/;

const POST_CALC = /efterkalkyl|efter kalkyl|slutkalkyl|nachkalkulation|post ?calc|postcalculation|post calculation|actual cost|verkligt utfall|utfall kostnad/;

const svgUrl = (svg: string) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace('stroke="currentColor"', 'stroke="#1f4a3d"'));

export function decodeText(data: Uint8Array, max = 400000): string {
  const d = data.length > max ? data.subarray(0, max) : data;
  if (d.length >= 2 && d[0] === 0xff && d[1] === 0xfe) return new TextDecoder('utf-16le').decode(d);
  const utf = new TextDecoder('utf-8').decode(d);
  let bad = 0;
  for (let i = 0; i < utf.length && bad < 6; i++) if (utf.charCodeAt(i) === 0xfffd) bad++;
  return bad >= 3 ? new TextDecoder('windows-1252').decode(d) : utf;
}

/** Facts found in a file name and its text. Used for every file, read or not. */
export function entitiesOf(name: string, text: string, profile: Profile, meta: FileMeta = {}, prose = true): FileMeta {
  const stem = name.replace(/\.[^.]+$/, '');
  const both = stem.replace(/[_]+/g, ' ') + '\n' + text;
  const ids = findIds(both).slice(0, 12).map(h => h.id);
  if (ids.length) meta.ids = [...new Set(ids)];
  const mats = findMaterials(both, profile.materials);
  if (mats.length) meta.materials = mats;
  const th = [...new Set([...findThicknessInName(stem), ...findThickness(text)])].slice(0, 6);
  if (th.length) meta.thickness = th;
  if (text) {
    const am = findAmounts(text);
    if (am.length) meta.amounts = am.slice(0, 12);
    const dates = findDates(text);
    if (dates.length) meta.dates = dates.slice(0, 8);
    const kn = findPressForce(text);
    if (kn) meta.pressKN = kn;
    const st = findStations(text);
    if (st) meta.stations = st;
    const strip = findStrip(text);
    if (strip.stripW) meta.stripW = strip.stripW;
    if (strip.pitch) meta.pitch = strip.pitch;
    if (strip.util) meta.util = strip.util;
    const cust = findCustomer(text);
    if (cust) meta.customer = cust;
    const qn = findQuoteNo(text);
    if (qn) meta.quoteNo = qn;
    const lw = findLeadWeeks(text);
    if (lw) meta.leadWeeks = lw;
    const dw = findDeliveryWeek(text);
    if (dw) meta.deliveryWeek = dw;
    const life = findLifeStrokes(text);
    if (life) meta.lifeStrokes = life;
    const who = findDesigner(text);
    if (who) meta.designer = who;
    const setup = findSetup(text);
    if (setup) meta.setup = setup;
    const so = findStationOps(text, profile.ops);
    if (so) meta.stationOps = so;
    const ch = findChange(stem, text);
    if (ch) meta.change = ch;
  }
  const ops = findTerms(both, profile.ops);
  if (ops.length) meta.ops = ops.slice(0, 16);
  const pr = findTerms(both, profile.problems);
  if (pr.length) meta.problems = pr.slice(0, 12);
  if (prose) { const tt = findTerms(both.slice(0, 6000), profile.types); if (tt.length) meta.toolTypes = tt.slice(0, 4); }
  if (text && LOST.test(fold(text.slice(0, 4000)))) meta.flags = ['lost'];
  return meta;
}

export async function extractFile(f: ExtractInput, read: () => Promise<Uint8Array>, env: ExtractEnv, limits: ExtractLimits, profile: Profile): Promise<Extracted> {
  const out: Extracted = { text: '', meta: {} };
  const ext = f.ext;
  const readable = f.size <= limits.contentMaxBytes && f.size > 0;
  try {
    if (!readable) {
      // too large or empty: indexed by name and folder only
    } else if (ext === 'pdf' && env.pdf) {
      const r = await env.pdf(await read(), limits.thumbs);
      out.text = r.text; out.meta.pages = r.pages; if (r.title) out.meta.title = r.title; if (r.thumb) out.thumb = r.thumb;
    } else if (ext === 'xlsx' || ext === 'xlsm') {
      out.sheets = readXlsx(await read());
    } else if (ext === 'csv' || ext === 'tsv') {
      out.sheets = readCsv(decodeText(await read()));
    } else if (ext === 'docx' || ext === 'docm') {
      out.text = readDocx(await read());
      out.sheets = textToRows(out.text);
    } else if (ext === 'pptx' || ext === 'pptm') {
      out.text = readPptx(await read());
    } else if (ext === 'ods' || ext === 'odt' || ext === 'odp') {
      out.text = readOpenDocument(await read());
      if (ext === 'ods') out.sheets = textToRows(out.text);
    } else if (ext === 'rtf') {
      out.text = readRtf(decodeText(await read()));
    } else if (ext === 'dxf') {
      const r = parseDxf(decodeText(await read(), 30_000_000));
      out.meta.dxf = r.meta; out.text = r.text;
      if (limits.thumbs && r.svg) out.thumb = svgUrl(r.svg);
    } else if (ext === 'step' || ext === 'stp' || ext === 'p21') {
      if (env.step) {
        const full = f.size <= limits.geometryMaxBytes;
        const data = await read();
        const text = new TextDecoder('utf-8').decode(full ? data : data.subarray(0, 200000));
        const r = await env.step(text, { full });
        if (r.cad) out.meta.cad = r.cad;
        if (r.sheet) out.meta.sheet = r.sheet;
        if (r.thumb) out.thumb = r.thumb;
        if (r.cad?.products) out.text = r.cad.products.join(' ');
      }
    } else if (ext === 'eml') {
      const m = readEml(await read());
      out.meta.email = { from: m.from, to: m.to, subject: m.subject, date: m.date };
      out.text = [m.subject, m.from, m.text].filter(Boolean).join('\n');
    } else if (ext === 'msg') {
      const m = readMsg(await read());
      out.meta.email = { from: m.from, subject: m.subject };
      out.text = [m.subject, m.text].filter(Boolean).join('\n');
    } else if (f.kind === 'image' && env.image && ext !== 'svg' && ext !== 'heic' && ext !== 'heif' && ext !== 'tif' && ext !== 'tiff') {
      const r = await env.image(await read(), ext);
      out.meta.img = { w: r.w, h: r.h }; if (r.thumb && limits.thumbs) out.thumb = r.thumb;
    } else if (f.kind === 'text' || f.kind === 'nc' || ext === 'txt' || ext === 'md' || ext === 'log') {
      if (f.size <= 2_000_000) {
        const t = decodeText(await read(), 200000);
        // skip binaries that only look like text by their extension
        let ctrl = 0;
        for (let i = 0; i < Math.min(t.length, 2000); i++) { const c = t.charCodeAt(i); if (c < 9 || (c > 13 && c < 32)) ctrl++; }
        if (ctrl < 20) out.text = f.kind === 'nc' ? t.slice(0, 3000) : t;
      }
    }
  } catch (e: any) {
    out.meta.error = String(e && e.message ? e.message : e).slice(0, 160);
  }
  if (out.sheets && out.sheets.length) {
    if (!out.text) out.text = sheetsToText(out.sheets);
    let table: TableHit | null = null;
    try { table = findTable(out.sheets, f.hint); } catch { table = null; }
    if (table) {
      out.meta.table = { kind: table.kind, sheet: table.sheet, headers: table.headers.slice(0, 14), rows: table.rows.length };
      try {
        if (table.kind === 'bom') out.bom = toBom(table);
        else if (table.kind === 'maintenance') out.maint = toMaint(table);
        else if (table.kind === 'tryout') out.issues = toIssues(table);
        else if (table.kind === 'quote') {
          out.cost = toCost(table); const c = out.cost;
          // a post-calculation says so in its name, its sheet name or its heading
          const post = POST_CALC.test(fold(f.name + ' ' + out.sheets.map(s => s.name).join(' ') + ' ' + out.text.slice(0, 300)));
          if (c.lines) out.meta.cost = { hoursDesign: c.hoursDesign, hoursMake: c.hoursMake, hoursTryout: c.hoursTryout, material: c.material, total: c.total || c.sum, rate: c.rate || undefined, post: post || undefined };
        }
      } catch { /* the table stays searchable as text */ }
    }
    try {
      const plan = findPlan(out.sheets);
      if (plan) out.meta.plan = plan;
      const meas = findMeasure(out.sheets);
      if (meas) out.meta.meas = meas;
    } catch { /* not a plan and not a measurement sheet */ }
  }
  if (out.text.length > 200000) out.text = out.text.slice(0, 200000);
  entitiesOf(f.name, out.text, profile, out.meta, f.kind !== 'nc' && f.kind !== 'cad3d' && f.kind !== 'data');
  return out;
}
