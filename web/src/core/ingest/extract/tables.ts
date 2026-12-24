// Table recognition. Tool shops keep their structured knowledge in spreadsheets: the bill of
// materials, the maintenance log, the cost calculation, the tryout issue list. This module finds
// the header row, maps its columns by their names in English, Swedish and German, and turns the
// rows into records, so the database is filled without retyping.

import type { BomLine, MaintEvent, TableMeta, TryoutIssue } from '../../types';
import { newId } from '../../types';
import { fold } from '../../text';
import type { Cell, SheetData } from './ooxml';

type Role = 'pos' | 'qty' | 'name' | 'material' | 'hardness' | 'supplier' | 'article' | 'cost' | 'note' | 'date' | 'strokes' | 'type'
  | 'action' | 'cause' | 'component' | 'downtime' | 'hours' | 'rate' | 'activity' | 'issue' | 'station' | 'status' | 'coating' | 'loop';

const SYN: Record<Role, string[]> = {
  pos: ['pos', 'position', 'item', 'item no', 'itemno', 'nr', 'no', 'lopnr', 'rad', 'pos nr', 'posnr', 'lfd nr', 'det nr', 'detnr'],
  qty: ['qty', 'quantity', 'antal', 'st', 'menge', 'stuck', 'anzahl', 'pcs', 'stk', 'ant'],
  name: ['description', 'name', 'benamning', 'beskrivning', 'designation', 'bezeichnung', 'benennung', 'part name', 'titel', 'title', 'detalj', 'komponentnamn', 'item name', 'artikelbenamning'],
  material: ['material', 'werkstoff', 'steel', 'stal', 'materiell', 'tool steel', 'verktygsstal'],
  hardness: ['hardness', 'hardhet', 'hrc', 'harte', 'hardness hrc'],
  coating: ['coating', 'belaggning', 'ytbehandling', 'beschichtung', 'surface treatment', 'ytbelaggning'],
  supplier: ['supplier', 'leverantor', 'lieferant', 'vendor', 'manufacturer', 'tillverkare', 'hersteller', 'make', 'fabrikat', 'brand'],
  article: ['article no', 'article number', 'art nr', 'artnr', 'artikelnr', 'artikelnummer', 'part no', 'part number', 'partno', 'order no', 'bestallningsnr', 'bestellnummer', 'catalog no', 'catalogue no',
    'drawing no', 'ritningsnr', 'ritningsnummer', 'zeichnungsnr', 'typ nr', 'order code', 'bestnr', 'best nr'],
  cost: ['price', 'pris', 'cost', 'kostnad', 'preis', 'kosten', 'belopp', 'amount', 'summa', 'total', 'a pris', 'unit price', 'totalt', 'sum', 'gesamt', 'kostnad sek', 'cost sek', 'cost eur', 'betrag'],
  note: ['note', 'notes', 'remark', 'remarks', 'anm', 'anmarkning', 'kommentar', 'comment', 'comments', 'bemerkung', 'ovrigt'],
  date: ['date', 'datum', 'dag', 'day', 'tag'],
  strokes: ['strokes', 'stroke count', 'stroke counter', 'slag', 'antal slag', 'slagtal', 'hub', 'hubzahl', 'counter', 'rakneverk', 'hits', 'slagraknare', 'total strokes', 'raknarstallning', 'hube'],
  type: ['type', 'typ', 'kind', 'art', 'category', 'kategori', 'event', 'handelse'],
  action: ['action', 'atgard', 'massnahme', 'work done', 'utfort', 'utfort arbete', 'arbete', 'measure', 'correction', 'korrigering', 'atgarder', 'actions', 'action taken', 'durchgefuhrt'],
  cause: ['cause', 'orsak', 'ursache', 'reason', 'felorsak', 'root cause', 'grundorsak', 'fault', 'fel'],
  component: ['component', 'komponent', 'tool part', 'verktygsdel', 'part', 'bauteil', 'del'],
  downtime: ['downtime', 'stopptid', 'stillstand', 'stopp', 'stopp h', 'downtime h', 'stillstandszeit', 'stopptid h'],
  hours: ['hours', 'timmar', 'tim', 'h', 'stunden', 'std', 'hrs', 'tid h', 'antal timmar', 'time h'],
  rate: ['rate', 'timpris', 'stundensatz', 'hourly rate', 'timkostnad', 'kr h', 'sek h', 'eur h'],
  activity: ['activity', 'aktivitet', 'operation', 'moment', 'arbetsmoment', 'tatigkeit', 'post', 'cost item', 'kostnadspost', 'task', 'work', 'arbetsoperation'],
  issue: ['observation', 'issue', 'problem', 'iakttagelse', 'avvikelse', 'beobachtung', 'fehler', 'finding', 'defect', 'observations', 'issues', 'problembeskrivning', 'felbeskrivning'],
  station: ['station', 'steg', 'stn', 'stufe', 'op', 'station no', 'stationsnr'],
  status: ['status', 'klar', 'done', 'solved', 'erledigt', 'lost', 'atgardat', 'closed'],
  loop: ['loop', 'tryout', 'provning', 'provning nr', 'loop no', 'test', 'erprobung', 'trial'],
};

const ROLE_OF = new Map<string, Role[]>();
for (const role of Object.keys(SYN) as Role[]) for (const s of SYN[role]) {
  const list = ROLE_OF.get(s) || [];
  list.push(role);
  ROLE_OF.set(s, list);
}

function norm(c: Cell): string {
  if (c === null || typeof c === 'number') return '';
  const f = fold(c).replace(/[^a-z0-9]+/g, ' ').trim();
  return f.length > 34 ? '' : f;
}

export interface TableHit {
  kind: TableMeta['kind'];
  sheet: string;
  headerRow: number;
  cols: Partial<Record<Role, number>>;
  headers: string[];
  rows: Cell[][];
}

function scoreHeader(row: Cell[]): Partial<Record<Role, number>> {
  const cols: Partial<Record<Role, number>> = {};
  row.forEach((c, i) => {
    const n = norm(c);
    if (!n) return;
    let roles = ROLE_OF.get(n);
    if (!roles) {
      // "Antal (st)" or "Pris SEK": try the first word and the first two words
      const w = n.split(' ');
      roles = ROLE_OF.get(w.slice(0, 2).join(' ')) || ROLE_OF.get(w[0]);
    }
    if (roles) for (const r of roles) if (cols[r] === undefined) cols[r] = i;
  });
  return cols;
}

function kindOf(cols: Partial<Record<Role, number>>, hint?: string): TableMeta['kind'] {
  const has = (r: Role) => cols[r] !== undefined;
  const n = Object.keys(cols).length;
  if (n < 2) return 'generic';
  const maint = has('date') && (has('strokes') || has('downtime') || (has('action') && (has('type') || has('cause') || has('component'))));
  const tryout = (has('issue') || has('loop')) && (has('action') || has('cause') || has('station') || has('status'));
  const bom = has('name') && (has('qty') || has('pos')) && (has('material') || has('supplier') || has('article') || (has('qty') && has('pos')));
  const quote = (has('activity') || has('name')) && has('hours') && (has('rate') || has('cost'));
  const quote2 = has('activity') && has('cost');
  if (hint === 'maintenance' && has('date') && (has('action') || has('cause') || has('strokes'))) return 'maintenance';
  if (hint === 'tryout' && (has('issue') || has('action')) && !has('strokes')) return 'tryout';
  if (hint === 'bom' && has('name') && (has('qty') || has('pos'))) return 'bom';
  if ((hint === 'costing' || hint === 'quote') && (quote || quote2)) return 'quote';
  if (maint && !(has('issue') && !has('strokes') && !has('downtime'))) return 'maintenance';
  if (bom) return 'bom';
  if (quote) return 'quote';
  if (tryout) return 'tryout';
  if (quote2) return 'quote';
  return 'generic';
}

/** Finds the best table in a workbook: the header row with the most recognised columns. */
export function findTable(sheets: SheetData[], hint?: string): TableHit | null {
  let best: TableHit | null = null;
  let bestScore = 0;
  for (const s of sheets) {
    const lim = Math.min(s.rows.length, 40);
    for (let r = 0; r < lim; r++) {
      const row = s.rows[r];
      if (!row || row.length < 2) continue;
      const cols = scoreHeader(row);
      const n = Object.keys(cols).length;
      if (n < 2) continue;
      const kind = kindOf(cols, hint);
      const data = s.rows.slice(r + 1).filter(x => x && x.some(c => c !== null && c !== ''));
      if (!data.length) continue;
      const score = n + (kind !== 'generic' ? 3 : 0) + Math.min(2, data.length / 10);
      if (score > bestScore) {
        bestScore = score;
        best = { kind, sheet: s.name, headerRow: r, cols, headers: row.map(c => (c === null ? '' : String(c))).filter(Boolean), rows: data };
      }
    }
  }
  return best && bestScore >= 4 ? best : null;
}

const str = (row: Cell[], i: number | undefined): string => (i === undefined || row[i] === null || row[i] === undefined ? '' : String(row[i]).trim());
const numOf = (row: Cell[], i: number | undefined): number | undefined => {
  if (i === undefined) return undefined;
  const v = row[i];
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const t = v.replace(/[\s\u00a0]/g, '').replace(/[^\d.,-]/g, '');
    if (!t) return undefined;
    const n = parseFloat(t.includes(',') && !t.includes('.') ? t.replace(',', '.') : t.replace(/,/g, ''));
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
};

const CATALOGUE = /fibro|misumi|dayton|meusburger|strack|hasco|rabourdin|agathon|danly|kaller|stromsholmen|special springs|dadco|steinel|pedrotti|lamina|sankyo|dme|bossard|skf|festo|smc|igus|norelem|halder/;
/** what wears: punches, die buttons and plates, cutting and forming steels, pilots */
const WEAR = /punch|stamp(el)?|stempel|die (insert|button|plate)|insert|insats|\bdyn[a-z]*|matris|matrize|schneid|cutting|klippstal|klippande|bockstal|formstal|forming steel|form (punch|insert)|biegestahl|pilot|sokare|suchstift/;
/** what only carries them */
const NOT_WEAR = /holder|hallare|halter|retainer|backing|stodplatta|tryckplatta|mellanlagg|\bshoe\b|overdel|underdel|typskylt|name plate/;
const STANDARD = /screw|skruv|schraube|dowel|pinne|stift|spring|fjader|feder|guide|styrpelare|pelare|saule|bushing|bussning|buchse|gas ?spring|lifter|lyftare|bolt|washer|bricka|scheibe|sensor|givare/;

export function toBom(t: TableHit): BomLine[] {
  const out: BomLine[] = [];
  for (const r of t.rows) {
    const name = str(r, t.cols.name);
    if (!name || name.length > 120) continue;
    const supplier = str(r, t.cols.supplier) || undefined;
    const article = str(r, t.cols.article) || undefined;
    const fname = fold(name);
    const fsup = fold(supplier || '');
    const standard = CATALOGUE.test(fsup) || CATALOGUE.test(fname) || STANDARD.test(fname);
    const line: BomLine = {
      id: newId('b'), pos: str(r, t.cols.pos) || undefined, name, qty: numOf(r, t.cols.qty),
      kind: standard ? 'standard' : supplier ? 'buy' : 'make',
      material: str(r, t.cols.material) || undefined, hardness: str(r, t.cols.hardness) || undefined, coating: str(r, t.cols.coating) || undefined,
      supplier, article, wear: (WEAR.test(fname) && !NOT_WEAR.test(fname)) || undefined, cost: numOf(r, t.cols.cost), note: str(r, t.cols.note) || undefined,
    };
    out.push(line);
    if (out.length >= 400) break;
  }
  return out;
}

function isoDate(v: Cell): string | undefined {
  if (v === null || v === undefined) return undefined;
  if (typeof v === 'number') {
    if (v > 20000 && v < 80000) { const d = new Date(Math.round((v - 25569) * 86400000)); return isNaN(d.getTime()) ? undefined : d.toISOString().slice(0, 10); }
    return undefined;
  }
  const s = v.trim();
  let m = /^((?:19|20)\d\d)[-./](\d{1,2})[-./](\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})[./](\d{1,2})[./]((?:19|20)\d\d)/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = /^((?:19|20)\d\d)(\d\d)(\d\d)$/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return undefined;
}

export function maintType(text: string): MaintEvent['type'] {
  const f = fold(text);
  if (/haveri|breakdown|crash|krasch|bruch|brott|broken|brusten|gebrochen|kollision|collision/.test(f)) return 'breakdown';
  if (/regrind|sharpen|omslip|slipning|slipad|nachschliff|nachschleif|geschliffen|skarp/.test(f)) return 'regrind';
  if (/preventive|forebyggande|\bfu\b|\bpm\b|planned|planerat|vorbeugend|service|smorj|lubricat|rengor|clean/.test(f)) return 'preventive';
  if (/inspect|kontroll|inspektion|check|prufung|besiktning/.test(f)) return 'inspection';
  if (/modif|andring|ombyggnad|anderung|umbau|change/.test(f)) return 'modification';
  return 'repair';
}

/** "Slipning 0,3 mm": how much was ground off. */
export function groundOf(text: string): number | undefined {
  const f = fold(text);
  if (!/slip|grind|schliff|schleif|sharpen/.test(f)) return undefined;
  const m = /(\d(?:[.,]\d{1,2})?)\s?mm/.exec(f);
  if (!m) return undefined;
  const v = parseFloat(m[1].replace(',', '.'));
  return v > 0 && v <= 5 ? v : undefined;
}

export function toMaint(t: TableHit): MaintEvent[] {
  const out: MaintEvent[] = [];
  for (const r of t.rows) {
    const date = t.cols.date !== undefined ? isoDate(r[t.cols.date]) : undefined;
    const action = str(r, t.cols.action);
    const cause = str(r, t.cols.cause) || str(r, t.cols.issue);
    const type = str(r, t.cols.type);
    if (!date && !action && !cause) continue;
    out.push({
      id: newId('m'), date, strokes: numOf(r, t.cols.strokes), type: maintType(`${type} ${action} ${cause}`),
      component: str(r, t.cols.component) || str(r, t.cols.station) || undefined, cause: cause || undefined, action: action || str(r, t.cols.note) || undefined,
      downtimeH: numOf(r, t.cols.downtime), cost: numOf(r, t.cols.cost), groundMm: groundOf(`${type} ${action}`),
    });
    if (out.length >= 1000) break;
  }
  return out;
}

export function toIssues(t: TableHit): { loop?: number; issue: TryoutIssue }[] {
  const out: { loop?: number; issue: TryoutIssue }[] = [];
  for (const r of t.rows) {
    const desc = str(r, t.cols.issue) || str(r, t.cols.name);
    if (!desc) continue;
    const status = fold(str(r, t.cols.status));
    out.push({
      loop: numOf(r, t.cols.loop),
      issue: {
        id: newId('i'), problem: '', desc, station: numOf(r, t.cols.station), cause: str(r, t.cols.cause) || undefined, action: str(r, t.cols.action) || undefined,
        solved: status ? (/oppen|open|offen|delvis|partly|pagar|ongoing|ej |not |nej|no\b/.test(status) ? false : /ok|klar|done|solved|closed|ja|yes|erledigt|behoben|^x$|atgard|lost|fixed|stangd/.test(status)) : undefined,
      },
    });
    if (out.length >= 300) break;
  }
  return out;
}

export interface CostSummary { hoursDesign: number; hoursMake: number; hoursTryout: number; hoursOther: number; material: number; total: number; lines: number; rate: number; sum: number }

export function toCost(t: TableHit): CostSummary {
  const s: CostSummary = { hoursDesign: 0, hoursMake: 0, hoursTryout: 0, hoursOther: 0, material: 0, total: 0, lines: 0, rate: 0, sum: 0 };
  for (const r of t.rows) {
    const label = fold(str(r, t.cols.activity) || str(r, t.cols.name));
    if (!label) continue;
    const h = numOf(r, t.cols.hours) || 0;
    const c = numOf(r, t.cols.cost) || 0;
    if (/^(total|summa|sum|gesamt|totalt)/.test(label)) { if (c > s.total) s.total = c; continue; }
    s.lines++;
    s.sum += c;
    const rate = numOf(r, t.cols.rate) || 0;
    if (rate > 0 && !s.rate) s.rate = rate;
    if (/konstr|design|cad|projekt|project|engineering|simul|berakn|ritn|draw|method|metod/.test(label)) s.hoursDesign += h;
    else if (/provn|tryout|try out|intrim|test|erprob|inkorn|trial|matn|measur/.test(label)) s.hoursTryout += h;
    else if (/material|normalier|standard|inkop|purchas|kauf|steel|stal|harden|hardn|coating|belagg|extern|outsourc|legotill|transport|frakt/.test(label)) { s.material += c; s.hoursOther += 0; }
    else if (/fras|mill|edm|gnist|slip|grind|svarv|turn|monter|assembl|tillverk|manufact|fertig|bearbet|machin|borr|drill|polish|bank|bench|cam|beredn|wire|trad/.test(label)) s.hoursMake += h;
    else s.hoursOther += h;
  }
  return s;
}

// ---------------------------------------------------------------- time plan and measurement sheet

const PLAN_NAME = /^(aktivitet|activity|moment|fas|phase|task|tatigkeit|milstolpe|milestone|vorgang|arbeitspaket)$/;
const PLAN_START = /^(start|startdatum|start date|beginn|borjan|planned start|planerad start|anfang)$/;
const PLAN_END = /^(klar|klart|slut|slutdatum|finish|end|end date|ende|fardig|due|planned end|planerat klart|deadline|fertig|termin)$/;

/** A time plan: rows of activity, start and finish ("Aktivitet / Start / Klar"). */
export function findPlan(sheets: SheetData[]): { name: string; start?: string; end?: string }[] | null {
  for (const s of sheets) {
    const lim = Math.min(s.rows.length, 30);
    for (let r = 0; r < lim; r++) {
      const head = (s.rows[r] || []).map(norm);
      const cn = head.findIndex(h => PLAN_NAME.test(h)), cs = head.findIndex(h => PLAN_START.test(h)), ce = head.findIndex(h => PLAN_END.test(h));
      if (cn < 0 || ce < 0) continue;
      const out: { name: string; start?: string; end?: string }[] = [];
      for (const row of s.rows.slice(r + 1)) {
        const name = str(row, cn);
        const end = isoDate(row[ce] ?? null);
        const start = cs >= 0 ? isoDate(row[cs] ?? null) : undefined;
        if (!name || (!end && !start)) continue;
        out.push({ name: name.slice(0, 60), start, end: end || start });
        if (out.length >= 40) break;
      }
      if (out.length >= 2) return out;
    }
  }
  return null;
}

/** A measurement sheet ("Mått / Nominellt / Tol / Uppmätt / OK"): how many dimensions, how many out. */
export function findMeasure(sheets: SheetData[]): { n: number; out: number } | null {
  for (const s of sheets) {
    const lim = Math.min(s.rows.length, 20);
    for (let r = 0; r < lim; r++) {
      const head = (s.rows[r] || []).map(norm);
      const cNom = head.findIndex(h => /^(nominellt|nominal|nom|nennmass|soll|sollwert|bor)$/.test(h));
      const cAct = head.findIndex(h => /^(uppmatt|matt varde|measured|actual|ist|istwert|gemessen|utfall|matvarde)$/.test(h));
      if (cNom < 0 || cAct < 0) continue;
      const cOk = head.findIndex(h => /^(ok|i o|io|godkand|result|resultat|status|bedomning)$/.test(h));
      const cPlus = head.findIndex(h => /^(tol|tol \+|tol plus|ovre tol|upper tol|\+|toleranz|tolerans)$/.test(h) || h === 'tol');
      const cMinus = head.findIndex((h, i) => i !== cPlus && /^(tol|tol -|tol minus|undre tol|lower tol|-)$/.test(h));
      let n = 0, out = 0;
      for (const row of s.rows.slice(r + 1)) {
        const nom = numOf(row, cNom), act = numOf(row, cAct);
        if (nom === undefined || act === undefined) continue;
        n++;
        const verdict = cOk >= 0 ? fold(str(row, cOk)) : '';
        if (verdict) { if (/^(nej|no|nein|n|nok|not ok|ej ok|x|fail|underkand)$/.test(verdict)) out++; continue; }
        const up = cPlus >= 0 ? Math.abs(numOf(row, cPlus) ?? 0) : undefined;
        const lo = cMinus >= 0 ? Math.abs(numOf(row, cMinus) ?? 0) : up;
        if (up !== undefined && (act > nom + up + 1e-9 || act < nom - (lo ?? up) - 1e-9)) out++;
      }
      if (n >= 1) return { n, out };
    }
  }
  return null;
}
