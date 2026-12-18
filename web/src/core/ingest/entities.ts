// Finds the facts that tool shops write into file names and documents: tool and part numbers,
// revisions, material grades, sheet thickness, prices, dates, press force, station count, strip
// width and pitch. Every pattern here is a plain rule that can be read and changed; nothing is
// guessed by a model, so a user can always see why a value was picked up.

import type { Money } from '../types';
import type { MaterialDef, Operation, Problem } from '../profile/types';
import { fold, hasPhrase } from '../text';

// ---------------------------------------------------------------- identifiers

const ID_RE = /(?<![A-Za-z0-9])([A-Za-z]{0,4}[-_ ]?\d{2,}(?:[-_.]\d{1,6}){0,3}[A-Za-z]?)(?![A-Za-z0-9])/g;
const UNIT_AFTER = /^\s*(mm|cm|m|kg|kn|ton|tons|tonnes|st|pcs|pc|x|h|hrs|mpa|gpa|hrc|hv|%|sek|eur|kr|usd|°|deg|spm)\b/i;
const NOT_PREFIX = new Set(['rev', 'ver', 'utg', 'idx', 'dp', 'dc', 'dx', 'hc', 'hx', 'aw', 'en', 'iso', 'din', 'ss', 'op', 'st', 'cr', 'hr', 'ms', 'cp', 'img', 'dsc', 'pic', 'scan', 'kn', 'mm', 'ton', 'aisi', 'sis', 'astm', 'vda', 'ap', 'loop', 'steg', 'no', 'nr', 'page', 'sida', 'pos', 'kw', 'cw']);
/** single letters that also start grades, threads, loops and versions (S355, M12, T1, V2): an identifier only with a separator or four digits */
const RISKY_SINGLE = new Set(['s', 'm', 't', 'h', 'r', 'v', 'w', 'q', 'x', 'd']);

export interface IdHit { id: string; raw: string; prefixed: boolean; score: number; index: number }

function isDateLike(digits: string): boolean {
  if (digits.length === 8) {
    const y = +digits.slice(0, 4), m = +digits.slice(4, 6), d = +digits.slice(6, 8);
    if (y >= 1990 && y <= 2040 && m >= 1 && m <= 12 && d >= 1 && d <= 31) return true;
  }
  if (digits.length === 6) {
    const y = +digits.slice(0, 2), m = +digits.slice(2, 4), d = +digits.slice(4, 6);
    if (y >= 10 && y <= 40 && m >= 1 && m <= 12 && d >= 1 && d <= 31) return true;
  }
  return false;
}

/** Candidate tool, project and part numbers in a name or a line of text, best first. */
export function findIds(s: string): IdHit[] {
  const hits: IdHit[] = [];
  ID_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ID_RE.exec(s))) {
    let raw = m[1];
    let index = m.index;
    const lead = /^[-_ ]+/.exec(raw);
    if (lead) { raw = raw.slice(lead[0].length); index += lead[0].length; }
    const after = s.slice(index + raw.length, index + raw.length + 8);
    const before = s.slice(Math.max(0, index - 2), index);
    if (UNIT_AFTER.test(after)) continue;
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 3) continue;
    const prefix = (/^[A-Za-z]+/.exec(raw) || [''])[0].toLowerCase();
    if (prefix && NOT_PREFIX.has(prefix)) continue;
    // "412 000" and "555 55" are number groups, "1.4301" is a material number
    if (!prefix && (/^\s\d/.test(after) || /\d[ .,]$/.test(before))) continue;
    if (prefix && RISKY_SINGLE.has(prefix) && digits.length < 4 && !/[-_.]/.test(raw)) continue;
    if (/^[12]\.\d{4}$/.test(raw)) continue;                    // material numbers such as 1.2379
    // plain years and dates are not identifiers
    if (!prefix && /^(19|20)\d\d$/.test(raw)) continue;
    if (/^(19|20)\d\d[-_.](0?[1-9]|1[0-2])([-_.](0?[1-9]|[12]\d|3[01]))?$/.test(raw)) continue;
    if (/^(0?[1-9]|[12]\d|3[01])[-_.](0?[1-9]|1[0-2])[-_.](19|20)?\d\d$/.test(raw)) continue;
    if (!prefix && !/[-_.]/.test(raw) && isDateLike(digits)) continue;
    // decimals such as 1.5 or 12.75 are measures
    if (/^\d{1,3}[.,]\d{1,2}$/.test(raw)) continue;
    const id = raw.replace(/[ _]/g, '-').replace(/-+/g, '-').toUpperCase();
    let score = digits.length >= 4 ? 2 : 1;
    if (prefix) score += 2;
    if (/[-.]/.test(raw.replace(/^[A-Za-z]+[-_ ]?/, ''))) score += 1;
    if (index < 3) score += 1.5;              // identifiers usually lead the name
    if (digits.length > 10) score -= 1.5;
    hits.push({ id, raw, prefixed: !!prefix, score, index });
  }
  hits.sort((a, b) => b.score - a.score || a.index - b.index);
  return hits;
}

/** Splits a folder name such as "T-2041 Bracket LH" into number and name. */
export function splitNumberName(folder: string): { number: string; name: string; hit?: IdHit } {
  const hits = findIds(folder);
  if (!hits.length) return { number: '', name: folder.trim() };
  const h = hits[0];
  let name = (folder.slice(0, h.index) + ' ' + folder.slice(h.index + h.raw.length)).replace(/[_]+/g, ' ').replace(/\s+/g, ' ').replace(/^[-–\s.,]+|[-–\s.,]+$/g, '');
  if (!name) name = folder.trim();
  return { number: h.id, name, hit: h };
}

// ---------------------------------------------------------------- revisions

const REV_RE = /(?:^|[-_ .(\[])(?:rev(?:ision)?|utg(?:ava)?|ver(?:sion)?|index|idx|issue|andr(?:ing)?|aend)[-_ .]?([a-z]{1,2}|\d{1,3})(?=$|[-_ .)\]])/i;
const REV_SHORT_RE = /(?:^|[-_ .(\[])(?:r|v)[-_.]?(\d{1,3})(?=$|[-_ .)\]])/i;
const INFORMAL_RE = /(?:^|[-_ .(\[])(final|finale|slutlig|old|gammal|gamla|new|ny|nya|neu|alt|copy|kopia|kopie|latest|senaste|backup|temp|draft|utkast|entwurf|use this|anvand denna)(?:\d)?(?=$|[-_ .)\]])|\(\d+\)$| - copy$/i;

export interface RevInfo { rev?: string; key: string; informal?: string }

/** Revision parsed from a file stem; key is the stem without the revision marker. */
export function parseRevision(stem: string): RevInfo {
  let rev: string | undefined;
  let key = stem;
  let m = REV_RE.exec(stem);
  if (!m) m = REV_SHORT_RE.exec(stem);
  if (m) {
    rev = m[1].toUpperCase();
    key = (stem.slice(0, m.index) + stem.slice(m.index + m[0].length)).trim();
  }
  const inf = INFORMAL_RE.exec(stem);
  const informal = inf ? (inf[1] || 'copy').toLowerCase() : undefined;
  if (inf && !rev) key = (stem.slice(0, inf.index) + stem.slice(inf.index + inf[0].length)).trim();
  key = fold(key).replace(/[^a-z0-9]+/g, ' ').trim();
  return { rev, key, informal };
}

/** Orders revisions: A < B < ... < AA, 1 < 2 < 10. Letters and numbers do not mix. */
export function revRank(rev: string | undefined): number {
  if (!rev) return -1;
  if (/^\d+$/.test(rev)) return parseInt(rev, 10);
  let n = 0;
  for (const c of rev.toUpperCase()) n = n * 26 + (c.charCodeAt(0) - 64);
  return 1000 + n;
}

// ---------------------------------------------------------------- materials

const NUMERIC_GRADE_CONTEXT = /(aisi|en ?aw|aw|\bal\b|alu|aluminium|aluminum|ss|sis|rostfri|stainless|edelstahl|inox|legering|alloy)[\s\-:]{0,3}$/;

export function findMaterials(text: string, materials: MaterialDef[]): string[] {
  const f = fold(text);
  const out: string[] = [];
  for (const m of materials) {
    let found = false;
    for (const k of m.kw) {
      const fk = fold(k);
      if (/^\d+$/.test(fk)) {
        // bare numbers like 304 or 5754 count only next to a material word
        let from = 0;
        for (;;) {
          const i = f.indexOf(fk, from);
          if (i < 0) break;
          const before = f.slice(Math.max(0, i - 14), i);
          const next = f[i + fk.length] || ' ';
          if (!/[a-z0-9]/.test(f[i - 1] || ' ') && !/[0-9]/.test(next) && NUMERIC_GRADE_CONTEXT.test(before)) { found = true; break; }
          from = i + 1;
        }
      } else if (hasPhrase(f, fk)) found = true;
      if (found) break;
    }
    if (found) out.push(m.id);
  }
  return out;
}

// ---------------------------------------------------------------- numbers with units

function num(s: string): number { return parseFloat(s.replace(',', '.')); }

/** Sheet thickness in mm, from "t=1.5", "1,5 mm", "tjocklek 2 mm", "1.5x120" (thickness x width). */
export function findThickness(text: string): number[] {
  const f = fold(text);
  const out = new Set<number>();
  const add = (v: number) => { if (v >= 0.1 && v <= 20) out.add(Math.round(v * 100) / 100); };
  let m: RegExpExecArray | null;
  const labelled = /(?:thickness|tjocklek|godstjocklek|platjocklek|plattjocklek|materialtjocklek|blechdicke|dicke|materialstarke|gauge|\bthk\b|\btj\b)[^0-9\n]{0,14}(\d{1,2}(?:[.,]\d{1,2})?)\s*(?:mm)?/g;
  while ((m = labelled.exec(f))) add(num(m[1]));
  const tEq = /(?<![a-z0-9])t\s*[=:]\s*(\d{1,2}(?:[.,]\d{1,2})?)/g;
  while ((m = tEq.exec(f))) add(num(m[1]));
  const tMm = /(?<![a-z0-9])t\s?(\d{1,2}(?:[.,]\d{1,2})?)\s?mm/g;
  while ((m = tMm.exec(f))) add(num(m[1]));
  const strip = /(?<![a-z0-9.,])(\d(?:[.,]\d{1,2})?)\s?x\s?(\d{2,4})(?:[.,]\d)?\s*(?:mm)?(?![a-z0-9])/g;
  while ((m = strip.exec(f))) { const v = num(m[1]); if (v <= 8) add(v); }
  return [...out];
}

/** Thickness written in a file or folder name next to "mm", e.g. "DC04_1,5mm". */
export function findThicknessInName(name: string): number[] {
  const f = fold(name);
  const out = new Set<number>();
  let m: RegExpExecArray | null;
  const re = /(?<![0-9.,])(\d{1,2}[.,]\d{1,2}|\d)\s?mm(?![a-z0-9])/g;
  while ((m = re.exec(f))) { const v = num(m[1]); if (v >= 0.1 && v <= 12) out.add(Math.round(v * 100) / 100); }
  for (const v of findThickness(name)) out.add(v);
  return [...out];
}

export function parseAmount(s: string): number | null {
  let t = s.replace(/[\u00a0\u202f\s']/g, '');
  if (!/\d/.test(t)) return null;
  const lastDot = t.lastIndexOf('.');
  const lastComma = t.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    if (lastDot > lastComma) t = t.replace(/,/g, '');
    else t = t.replace(/\./g, '').replace(',', '.');
  } else if (lastComma >= 0) {
    const tail = t.length - lastComma - 1;
    if (tail === 3 && t.indexOf(',') !== lastComma) t = t.replace(/,/g, '');
    else if (tail === 3 && /^\d{1,3},\d{3}$/.test(t)) t = t.replace(',', '');
    else t = t.replace(',', '.');
  } else if (lastDot >= 0) {
    const tail = t.length - lastDot - 1;
    if (tail === 3 && (t.indexOf('.') !== lastDot || /^\d{1,3}\.\d{3}$/.test(t))) t = t.replace(/\./g, '');
  }
  const v = parseFloat(t);
  return Number.isFinite(v) ? v : null;
}

const CUR: Record<string, string> = { sek: 'SEK', kr: 'SEK', kronor: 'SEK', 'kr.': 'SEK', eur: 'EUR', euro: 'EUR', '€': 'EUR', usd: 'USD', $: 'USD', gbp: 'GBP', '£': 'GBP', nok: 'NOK', dkk: 'DKK', chf: 'CHF' };
const NUM = String.raw`\d{1,3}(?:[ \u00a0.,']\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?`;
const CURS = String.raw`sek|kr\.?|kronor|eur|euro|€|usd|\$|gbp|£|nok|dkk|chf`;

/** Prices in a text. Totals are labelled so the largest labelled total can become the quote price. */
export function findAmounts(text: string): Money[] {
  const out: Money[] = [];
  const f = text.replace(/\u00a0/g, ' ');
  let m: RegExpExecArray | null;
  const labelled = new RegExp(String.raw`(total(?:t|summa| price| amount| sum)?|summa|sum|pris|price|belopp|amount|gesamt(?:preis|summe|betrag)?|preis|summe|netto|net|offertpris|verktygspris|tool price|tooling price|werkzeugpreis)[^\n\d€$£]{0,40}?(?:(${CURS})\s*)?(${NUM})\s*(?::-)?\s*(${CURS})?`, 'gi');
  while ((m = labelled.exec(f))) {
    const v = parseAmount(m[3]);
    const cur = (m[2] || m[4] || '').toLowerCase();
    if (v !== null && v >= 100) out.push({ value: v, currency: CUR[cur] || '', label: fold(m[1]).trim() });
  }
  const bare = new RegExp(String.raw`(?:(${CURS})\s*(${NUM}))|(?:(${NUM})\s*(?::-)?\s*(${CURS})(?![a-z]))`, 'gi');
  while ((m = bare.exec(f))) {
    const v = parseAmount(m[2] || m[3]);
    const cur = (m[1] || m[4] || '').toLowerCase();
    if (v !== null && v >= 100 && !out.some(o => o.value === v)) out.push({ value: v, currency: CUR[cur] || '' });
  }
  return out.slice(0, 40);
}

/** The amount that most likely is the quoted total. */
export function pickTotal(amounts: Money[]): Money | undefined {
  if (!amounts.length) return undefined;
  const isTotal = (a: Money) => !!a.label && /total|summa|sum|gesamt|offertpris|verktygspris|tool|werkzeugpreis/.test(a.label);
  const totals = amounts.filter(isTotal);
  const pool = totals.length ? totals : amounts.filter(a => a.label) .length ? amounts.filter(a => a.label) : amounts;
  return pool.reduce((best, a) => (a.value > best.value ? a : best), pool[0]);
}

function iso(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  if (y < 1990 || y > 2040 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Dates as ISO strings from text or names: 2023-05-12, 12.05.2023, 12/05/2023, 20230512, 230512. */
export function findDates(text: string, inName = false): string[] {
  const out = new Set<string>();
  let m: RegExpExecArray | null;
  const a = /(?<!\d)((?:19|20)\d\d)[-./](0?[1-9]|1[0-2])[-./](0?[1-9]|[12]\d|3[01])(?!\d)/g;
  while ((m = a.exec(text))) { const v = iso(+m[1], +m[2], +m[3]); if (v) out.add(v); }
  const b = /(?<!\d)(0?[1-9]|[12]\d|3[01])[./](0?[1-9]|1[0-2])[./]((?:19|20)\d\d)(?!\d)/g;
  while ((m = b.exec(text))) { const v = iso(+m[3], +m[2], +m[1]); if (v) out.add(v); }
  const c = /(?<!\d)((?:19|20)\d\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?!\d)/g;
  while ((m = c.exec(text))) { const v = iso(+m[1], +m[2], +m[3]); if (v) out.add(v); }
  if (inName) {
    const d = /(?<![\d.])(1\d|2\d|3[0-5])(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?![\d.])/g;
    while ((m = d.exec(text))) { const v = iso(+m[1], +m[2], +m[3]); if (v) out.add(v); }
  }
  return [...out].sort().slice(0, 30);
}

/** Press force in kN from "250 ton", "2500 kN", "presskraft 160 t". */
export function findPressForce(text: string): number | undefined {
  const f = fold(text);
  let best: number | undefined;
  let m: RegExpExecArray | null;
  const kn = /(\d{2,5})\s?kn(?![a-z])/g;
  while ((m = kn.exec(f))) { const v = +m[1]; if (v >= 50 && v <= 50000) best = Math.max(best || 0, v); }
  const ton = /(\d{2,4})\s?(?:tons?|tonnes?|tonne|to\.|ton\.)(?![a-z])/g;
  while ((m = ton.exec(f))) { const v = +m[1] * 9.81; if (v >= 50 && v <= 50000) best = Math.max(best || 0, Math.round(v / 10) * 10); }
  const labelled = /(?:presskraft|press force|tonnage|nennkraft|presskraft)[^0-9\n]{0,16}(\d{2,4})\s?t(?![a-z0-9])/g;
  while ((m = labelled.exec(f))) { const v = +m[1] * 9.81; best = Math.max(best || 0, Math.round(v / 10) * 10); }
  return best;
}

export function findStations(text: string): number | undefined {
  const f = fold(text);
  let best: number | undefined;
  let m: RegExpExecArray | null;
  const a = /(\d{1,2})\s?(?:stations|stationer|stationen|steg|stufen|stn)(?![a-z])/g;
  while ((m = a.exec(f))) { const v = +m[1]; if (v >= 2 && v <= 40) best = Math.max(best || 0, v); }
  // "Antal steg: 8", "Number of stations: 6"
  const c = /(?:antal steg|antal stationer|number of stations|no\.? of stations|stations|stationer|anzahl stufen|anzahl stationen|stufenzahl)\s?[:=]\s?(\d{1,2})(?![\d.,])/g;
  while ((m = c.exec(f))) { const v = +m[1]; if (v >= 1 && v <= 40) best = Math.max(best || 0, v); }
  const b = /(?:station|steg|stufe|stn|st\.)\s?(?:no\.?|nr\.?)?\s?(\d{1,2})(?![\d.,])/g;
  let maxIdx = 0, count = 0;
  while ((m = b.exec(f))) { const v = +m[1]; if (v >= 1 && v <= 40) { maxIdx = Math.max(maxIdx, v); count++; } }
  if (!best && count >= 2 && maxIdx >= 2) best = maxIdx;
  return best;
}

export function findStrip(text: string): { stripW?: number; pitch?: number; util?: number } {
  const f = fold(text);
  const out: { stripW?: number; pitch?: number; util?: number } = {};
  let m = /(?:strip width|bandbredd|remsbredd|streifenbreite|coil width|bandbreite)[^0-9\n]{0,14}(\d{2,4}(?:[.,]\d{1,2})?)/.exec(f);
  if (m) out.stripW = num(m[1]);
  m = /(?:pitch|stegning|steglangd|matningssteg|vorschub|progression|feed length|matningslangd)[^0-9\n]{0,14}(\d{1,4}(?:[.,]\d{1,2})?)/.exec(f);
  if (m) { const v = num(m[1]); if (v >= 2 && v <= 2000) out.pitch = v; }
  if (out.pitch === undefined) {
    // "matning 45 mm": plain "feed" counts only with a length right after it
    m = /(?:matning|feed|vorschub)\s?[:=]?\s?(\d{1,4}(?:[.,]\d{1,2})?)\s?mm/.exec(f);
    if (m) { const v = num(m[1]); if (v >= 2 && v <= 2000) out.pitch = v; }
  }
  m = /(?:utili[sz]ation|materialutnyttjande|utnyttjandegrad|werkstoffausnutzung|ausnutzungsgrad|nutzungsgrad)[^0-9\n]{0,14}(\d{2}(?:[.,]\d)?)\s?%/.exec(f);
  if (m) out.util = num(m[1]);
  return out;
}

export function findCustomer(text: string): string | undefined {
  const m = /(?:^|\n)\s*(?:customer|kund|kunde|client|bestallare|beställare|auftraggeber|to|till)\s*[:\-]\s*([^\n,;]{2,48})/i.exec(text);
  if (!m) return undefined;
  const v = m[1].trim().replace(/\s{2,}.*$/, '');
  if (/^\d+$/.test(v) || v.length < 2) return undefined;
  return v;
}

/** Operations and problems named in a text or a name. */
export function findTerms<T extends Operation | Problem>(text: string, defs: T[]): string[] {
  const f = fold(text);
  const out: string[] = [];
  for (const d of defs) {
    for (const k of d.kw) {
      const fk = fold(k);
      if (fk.length < 3) continue;
      // Swedish "grad" is a burr and a degree: "6 grader" is an angle
      if (fk === 'grad' || fk === 'grader') { if (/(?<!\d\s?)\bgrad(er)?\b(?!\s?c\b)/.test(f) && !/\d\s?grad(er)?\b/.test(f)) { out.push(d.id); break; } continue; }
      if (hasPhrase(f, fk)) { out.push(d.id); break; }
    }
  }
  return out;
}
