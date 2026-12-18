// Reads Office files without Office: XLSX, DOCX, PPTX and their OpenDocument cousins are zip
// archives of XML. Only what the index needs is read: cell values per sheet, paragraph text and
// slide text. Works in the browser, in a worker and in Node.

import { unzipSync, strFromU8 } from 'fflate';

export type Cell = string | number | null;
export interface SheetData { name: string; rows: Cell[][] }

const MAX_ROWS = 3000;
const MAX_COLS = 40;
const MAX_SHEETS = 10;

function decodeXml(s: string): string {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x?[0-9a-fA-F]+|amp|lt|gt|quot|apos);/g, (_, e: string) => {
    if (e === 'amp') return '&';
    if (e === 'lt') return '<';
    if (e === 'gt') return '>';
    if (e === 'quot') return '"';
    if (e === 'apos') return "'";
    const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : '';
  });
}

function unzip(data: Uint8Array, want: (name: string) => boolean): Record<string, Uint8Array> {
  return unzipSync(data, { filter: f => want(f.name) && f.originalSize < 60e6 });
}

function colIndex(ref: string): number {
  let n = 0;
  for (let i = 0; i < ref.length; i++) {
    const c = ref.charCodeAt(i);
    if (c >= 65 && c <= 90) n = n * 26 + (c - 64);
    else if (c >= 97 && c <= 122) n = n * 26 + (c - 96);
    else break;
  }
  return n - 1;
}

/** Excel serial date to ISO date (1900 date system, with Excel's leap-year bug). */
export function excelDate(serial: number): string {
  const ms = Math.round((serial - 25569) * 86400000);
  const d = new Date(ms);
  if (isNaN(d.getTime())) return String(serial);
  return d.toISOString().slice(0, 10);
}

function dateStyles(stylesXml: string | undefined): Set<number> {
  const out = new Set<number>();
  if (!stylesXml) return out;
  const custom = new Map<number, string>();
  const nf = /<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = nf.exec(stylesXml))) custom.set(+m[1], decodeXml(m[2]));
  const xfsBlock = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml);
  if (!xfsBlock) return out;
  const xf = /<xf\b([^>]*)>/g;
  let i = 0;
  while ((m = xf.exec(xfsBlock[1]))) {
    const id = /numFmtId="(\d+)"/.exec(m[1]);
    const n = id ? +id[1] : 0;
    let isDate = (n >= 14 && n <= 22) || (n >= 45 && n <= 47);
    const code = custom.get(n);
    if (code) {
      const bare = code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
      isDate = /[ymd]/i.test(bare) && !/0|#/.test(bare.replace(/[ymdhs:\-/. ]/gi, ''));
    }
    if (isDate) out.add(i);
    i++;
  }
  return out;
}

export function readXlsx(data: Uint8Array): SheetData[] {
  const files = unzip(data, n => n === 'xl/workbook.xml' || n === 'xl/_rels/workbook.xml.rels' || n === 'xl/sharedStrings.xml' || n === 'xl/styles.xml' || /^xl\/worksheets\/[^/]+\.xml$/.test(n));
  const get = (n: string) => (files[n] ? strFromU8(files[n]) : undefined);
  const wb = get('xl/workbook.xml');
  if (!wb) throw new Error('Not an Excel workbook');
  const rels = get('xl/_rels/workbook.xml.rels') || '';
  const relMap = new Map<string, string>();
  let m: RegExpExecArray | null;
  const relRe = /<Relationship\b([^>]*)\/?>/g;
  while ((m = relRe.exec(rels))) {
    const id = /Id="([^"]+)"/.exec(m[1]);
    const target = /Target="([^"]+)"/.exec(m[1]);
    if (id && target) relMap.set(id[1], target[1].replace(/^\/?xl\//, '').replace(/^\.\//, ''));
  }
  const shared: string[] = [];
  const ss = get('xl/sharedStrings.xml');
  if (ss) {
    const si = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
    while ((m = si.exec(ss))) {
      let text = '';
      const t = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
      const body = m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
      let tm: RegExpExecArray | null;
      while ((tm = t.exec(body))) text += tm[1];
      shared.push(decodeXml(text));
    }
  }
  const dates = dateStyles(get('xl/styles.xml'));
  const sheets: SheetData[] = [];
  const sheetRe = /<sheet\b([^>]*)\/?>/g;
  while ((m = sheetRe.exec(wb)) && sheets.length < MAX_SHEETS) {
    const name = decodeXml((/name="([^"]*)"/.exec(m[1]) || ['', 'Sheet'])[1]);
    const rid = (/r:id="([^"]+)"/.exec(m[1]) || /id="([^"]+)"/.exec(m[1]) || ['', ''])[1];
    const target = relMap.get(rid);
    const xml = target ? get('xl/' + target) : get(`xl/worksheets/sheet${sheets.length + 1}.xml`);
    if (!xml) continue;
    const rows: Cell[][] = [];
    const rowRe = /<row\b([^>]*)>([\s\S]*?)<\/row>/g;
    let rm: RegExpExecArray | null;
    while ((rm = rowRe.exec(xml)) && rows.length < MAX_ROWS) {
      const rAttr = /\br="(\d+)"/.exec(rm[1]);
      const rowIdx = rAttr ? +rAttr[1] - 1 : rows.length;
      if (rowIdx >= MAX_ROWS) break;
      while (rows.length < rowIdx) rows.push([]);
      const row: Cell[] = [];
      const cRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
      let cm: RegExpExecArray | null;
      let next = 0;
      while ((cm = cRe.exec(rm[2]))) {
        const attrs = cm[1];
        const ref = /\br="([A-Za-z]+)\d+"/.exec(attrs);
        const col = ref ? colIndex(ref[1]) : next;
        next = col + 1;
        if (col >= MAX_COLS || cm[2] === undefined) continue;
        const type = (/\bt="([^"]+)"/.exec(attrs) || ['', ''])[1];
        const v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(cm[2]);
        let val: Cell = null;
        if (type === 's') val = v ? shared[+v[1]] ?? '' : null;
        else if (type === 'inlineStr') {
          let text = ''; const t = /<t\b[^>]*>([\s\S]*?)<\/t>/g; let tm: RegExpExecArray | null;
          while ((tm = t.exec(cm[2]))) text += tm[1];
          val = decodeXml(text);
        } else if (type === 'str' || type === 'e') val = v ? decodeXml(v[1]) : null;
        else if (type === 'b') val = v ? (v[1] === '1' ? 'TRUE' : 'FALSE') : null;
        else if (v) {
          const num = parseFloat(v[1]);
          const style = /\bs="(\d+)"/.exec(attrs);
          if (Number.isFinite(num)) val = style && dates.has(+style[1]) && num > 20000 && num < 80000 ? excelDate(num) : num;
          else val = decodeXml(v[1]);
        }
        if (val !== null && val !== '') { while (row.length < col) row.push(null); row[col] = val; }
      }
      rows.push(row);
    }
    while (rows.length && !rows[rows.length - 1].length) rows.pop();
    sheets.push({ name, rows });
  }
  return sheets;
}

/** CSV or TSV text to rows. Detects ; , and tab; handles quoted fields. */
export function readCsv(text: string): SheetData[] {
  const head = text.slice(0, 4000);
  const count = (c: string) => head.split(c).length - 1;
  const sep = count('\t') > count(';') && count('\t') > count(',') ? '\t' : count(';') >= count(',') ? ';' : ',';
  const rows: Cell[][] = [];
  let row: Cell[] = []; let cur = ''; let q = false;
  const push = () => {
    const t = cur.trim();
    const n = t !== '' && /^-?\d+([.,]\d+)?$/.test(t) && !(sep === ',' && t.includes(',')) ? parseFloat(t.replace(',', '.')) : NaN;
    row.push(t === '' ? null : Number.isFinite(n) && !/^0\d/.test(t) ? n : t);
    cur = '';
  };
  for (let i = 0; i < text.length && rows.length < MAX_ROWS; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c;
    } else if (c === '"') q = true;
    else if (c === sep) push();
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      push(); rows.push(row); row = [];
    } else cur += c;
  }
  if (cur !== '' || row.length) { push(); rows.push(row); }
  return [{ name: 'CSV', rows: rows.filter(r => r.some(c => c !== null)) }];
}

export function sheetsToText(sheets: SheetData[], maxChars = 30000): string {
  let out = '';
  for (const s of sheets) {
    out += s.name + '\n';
    for (const r of s.rows) {
      const line = r.filter(c => c !== null && c !== '').join('\t');
      if (line) out += line + '\n';
      if (out.length > maxChars) return out.slice(0, maxChars);
    }
  }
  return out;
}

function paragraphs(xml: string, pTag: string, tTag: string): string {
  const out: string[] = [];
  const pRe = new RegExp(`<${pTag}\\b[^>]*>([\\s\\S]*?)</${pTag}>`, 'g');
  const tRe = new RegExp(`<${tTag}\\b[^>]*>([\\s\\S]*?)</${tTag}>|<w:tab\\b[^>]*/>|<w:br\\b[^>]*/>`, 'g');
  let m: RegExpExecArray | null;
  while ((m = pRe.exec(xml))) {
    let line = ''; let t: RegExpExecArray | null;
    tRe.lastIndex = 0;
    while ((t = tRe.exec(m[1]))) line += t[1] !== undefined ? t[1] : '\t';
    line = decodeXml(line).trim();
    if (line) out.push(line);
  }
  return out.join('\n');
}

export function readDocx(data: Uint8Array): string {
  const files = unzip(data, n => n === 'word/document.xml' || /^word\/(header|footer)\d*\.xml$/.test(n));
  const doc = files['word/document.xml'];
  if (!doc) throw new Error('Not a Word document');
  let xml = strFromU8(doc);
  // keep table cells of one row on one line
  xml = xml.replace(/<\/w:tc>/g, '<w:r><w:tab/></w:r></w:tc>');
  const rows: string[] = [];
  const body = xml.replace(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g, (_, inner: string) => {
    const cells: string[] = [];
    const tc = /<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g; let c: RegExpExecArray | null;
    while ((c = tc.exec(inner))) cells.push(paragraphs(c[1], 'w:p', 'w:t').replace(/\n/g, ' '));
    rows.push(cells.join('\t'));
    return `<w:p><w:r><w:t>\u0000ROW${rows.length - 1}\u0000</w:t></w:r></w:p>`;
  });
  let text = paragraphs(body, 'w:p', 'w:t');
  text = text.replace(/\u0000ROW(\d+)\u0000/g, (_, i: string) => rows[+i]);
  for (const k of Object.keys(files)) if (k !== 'word/document.xml') text += '\n' + paragraphs(strFromU8(files[k]), 'w:p', 'w:t');
  return text;
}

export function readPptx(data: Uint8Array): string {
  const files = unzip(data, n => /^ppt\/slides\/slide\d+\.xml$/.test(n) || /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(n));
  const names = Object.keys(files).sort((a, b) => (parseInt(a.replace(/\D+/g, ''), 10) || 0) - (parseInt(b.replace(/\D+/g, ''), 10) || 0));
  if (!names.length) throw new Error('Not a PowerPoint file');
  return names.map(n => paragraphs(strFromU8(files[n]), 'a:p', 'a:t')).filter(Boolean).join('\n\n');
}

export function readOpenDocument(data: Uint8Array): string {
  const files = unzip(data, n => n === 'content.xml');
  if (!files['content.xml']) throw new Error('Not an OpenDocument file');
  const xml = strFromU8(files['content.xml']);
  return decodeXml(xml.replace(/<text:(p|h)\b[^>]*>/g, '\n').replace(/<table:table-cell\b[^>]*>/g, '\t').replace(/<[^>]+>/g, '')).replace(/\n{3,}/g, '\n\n').trim();
}

/** Docx tables come back as tab-separated lines; turn those into rows for table detection. */
export function textToRows(text: string): SheetData[] {
  const rows = text.split('\n').filter(l => l.includes('\t')).map(l => l.split('\t').map(c => {
    const t = c.trim();
    if (t === '') return null;
    return /^-?\d+([.,]\d+)?$/.test(t) ? parseFloat(t.replace(',', '.')) : t;
  }));
  return rows.length ? [{ name: 'table', rows }] : [];
}

export function readRtf(text: string): string {
  return text.replace(/\\par[d]?/g, '\n').replace(/\\'([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\u(-?\d+)\??/g, (_, n: string) => String.fromCharCode((+n + 65536) % 65536))
    .replace(/\{\\\*[^{}]*\}/g, '').replace(/\\[a-z]+-?\d* ?/gi, '').replace(/[{}]/g, '').replace(/\n{3,}/g, '\n\n').trim();
}
