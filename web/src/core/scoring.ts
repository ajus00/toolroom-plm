// Three transparent scores per tool, after the three modules of the case-based reasoning framework
// in Menon, Stolt, Elgh and Jonsson (2026), Metals 16(9) 1043:
//
//   difficulty    how demanding the part and the tool are (Easy, Moderate, Difficult)
//   performance   how the tool actually behaved in tryout and production (good, acceptable, poor)
//   similarity    how close two tools are (similarity.ts)
//
// plus completeness: which documents a tool in its phase should have and does not.
//
// Every score is a list of plain rules with points, shown line by line next to the number, so a
// designer can see why a tool scored as it did and disagree with a single line. The point values
// are defaults that encode shop-floor rules of thumb. They are not fitted to any company's data
// and are meant to be read as a structured checklist, not as a measurement.

import type { Db } from './db';
import type { FileRec, Item, Milestone, Quote, TryoutIssue, Tryout, VaultSettings } from './types';
import { revRank } from './ingest/entities';
import type { Profile } from './profile';

export interface ScoreLine { label: string; points: number; detail: string; basis?: string }
export interface Score { value: number; label: string; lines: ScoreLine[]; coverage: number; /** how many kinds of evidence the score rests on */ evidence?: number }

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

// ---------------------------------------------------------------- difficulty

export const DIFFICULTY_BANDS = { moderate: 25, difficult: 50 };

export function difficulty(it: Item, profile: Profile): Score {
  const a = it.attrs;
  const lines: ScoreLine[] = [];
  const add = (label: string, points: number, detail: string, basis?: string) => { if (points) lines.push({ label, points, detail, basis }); };
  let known = 0; const inputs = 9;

  const mat = typeof a.material === 'string' ? profile.materials.find(m => m.id === a.material) : undefined;
  const rm = num(a.rm) ?? mat?.rm;
  if (rm !== undefined) {
    known++;
    add('Material strength', rm > 1000 ? 24 : rm > 700 ? 18 : rm > 500 ? 12 : rm > 400 ? 5 : 0, `Rm about ${Math.round(rm)} MPa${mat ? ' (' + mat.label + ')' : ''}`,
      'Higher strength raises cutting force, tool wear and springback; material strength is a feature of the difficulty model in Menon et al. 2026.');
  }
  const t = num(a.thickness);
  if (t !== undefined) {
    known++;
    add('Sheet thickness', t > 6 ? 14 : t > 4 ? 8 : t < 0.5 ? 6 : 0, `${t} mm`, 'Thick sheet needs high force and large clearances; very thin sheet wrinkles and is hard to feed.');
  }
  const bends = num(a.bends);
  if (bends !== undefined) {
    known++;
    add('Number of bends', bends > 8 ? 14 : bends > 4 ? 10 : bends >= 2 ? 6 : bends >= 1 ? 3 : 0, `${bends} bend${bends === 1 ? '' : 's'}`, 'Each bend adds a forming station and a springback risk; bend count is a feature of the difficulty model in Menon et al. 2026.');
  }
  if (a.drawn !== undefined) {
    known++;
    add('Drawn shape', a.drawn === 'yes' ? 15 : 0, 'the part has drawn (double-curved) walls', 'Deep drawing needs blank holder control and often several draws (Schuler, Metal Forming Handbook, ch. 4).');
  }
  const minHole = num(a.minHole);
  if (minHole !== undefined && t) {
    known++;
    const r = minHole / t;
    add('Small holes', r < 1 ? 10 : r < 1.5 ? 5 : 0, `smallest hole ${minHole} mm in ${t} mm sheet (ratio ${r.toFixed(1)})`, 'Punches thinner than the sheet buckle and break; common rule: hole diameter at least the sheet thickness.');
  }
  const holes = num(a.holes);
  if (holes !== undefined) add('Number of holes', holes > 20 ? 6 : holes > 8 ? 3 : 0, `${holes} holes`, 'Many punches mean more wear parts and more slug handling.');
  const st = num(a.stations);
  if (st !== undefined) {
    known++;
    add('Stations', st > 12 ? 18 : st > 8 ? 12 : st > 5 ? 7 : st > 3 ? 3 : 0, `${st} stations`, 'More stations mean a longer tool, more tolerances to stack and more to tune in tryout.');
  }
  const kn = num(a.pressKN);
  if (kn !== undefined) {
    known++;
    add('Press force', kn > 4000 ? 8 : kn > 2000 ? 4 : 0, `${Math.round(kn)} kN`, 'High force limits the choice of press and loads the tool structure.');
  }
  const dfm = num(a.dfm);
  if (dfm !== undefined) {
    known++;
    add('Part design findings', dfm < 60 ? 12 : dfm < 80 ? 6 : 0, `design-for-manufacture score ${dfm} of 100`, 'From the Sheet Metal Feasibility Checker: holes near bends, short flanges, tight radii and similar findings.');
  }
  if (it.ops.length) {
    known++;
    const special: [string, number, string][] = [['cam', 6, 'cam operation'], ['hem', 4, 'hemming'], ['redraw', 5, 'redrawing'], ['emboss', 3, 'embossing'], ['tap', 5, 'in-die tapping'], ['join', 5, 'in-die joining'], ['collar', 4, 'collar forming'], ['iron', 5, 'ironing']];
    for (const [op, pts, name] of special) if (it.ops.includes(op)) add('Special operation', pts, name, 'Operations beyond cutting and plain bending add mechanisms that must be timed and maintained.');
    const distinct = new Set(it.ops.filter(o => o !== 'idle' && o !== 'pilot')).size;
    add('Variety of operations', distinct > 6 ? 5 : 0, `${distinct} different operations`, 'Many different operations in one tool raise the tuning effort.');
  }
  if (it.type === 'progressive' || it.type === 'transfer') add('Multi-station tool', 5, it.type === 'transfer' ? 'transfer die' : 'progressive die', 'The strip or the transfer has to carry the part through every station; timing and feeding add to the tuning effort.');
  const size = Math.max(num(a.partL) || 0, num(a.partW) || 0);
  if (size) add('Part size', size > 600 ? 6 : 0, `largest flat dimension ${Math.round(size)} mm`, 'Large parts need large tools and handling aids.');

  const value = Math.min(100, lines.reduce((s, l) => s + l.points, 0));
  const label = value >= DIFFICULTY_BANDS.difficult ? 'Difficult' : value >= DIFFICULTY_BANDS.moderate ? 'Moderate' : 'Easy';
  return { value, label, lines: lines.sort((x, y) => y.points - x.points), coverage: known / inputs };
}

// ---------------------------------------------------------------- performance

export const PERFORMANCE_BANDS = { good: 60, acceptable: 45 };

/** Null until the tool has reached tryout: there is nothing to judge yet. */
export function performance(it: Item): Score | null {
  if (!it.tryouts.length && !it.maint.length && !it.quotes.some(q => q.actualCost || q.actualHours)) return null;
  const lines: ScoreLine[] = [];
  const add = (label: string, points: number, detail: string, basis?: string) => { if (points) lines.push({ label, points: -Math.round(points), detail, basis }); };
  let evidence = 0;

  const loops = it.tryouts.length;
  if (loops) {
    evidence++;
    add('Tryout loops', Math.min(32, (loops - 1) * 8), `${loops} loop${loops === 1 ? '' : 's'} (the first is expected)`,
      'Companies report 1 to 6 test loops, and one extra loop can cost the whole margin of a tool project (Jonsson, Stolt and Elgh 2020).');
    const open = openIssues(it).length;
    add('Open tryout issues', Math.min(12, open * 4), `${open} issue${open === 1 ? '' : 's'} not solved yet`);
  }
  if (it.maint.length) {
    evidence++;
    const breakdowns = it.maint.filter(m => m.type === 'breakdown').length;
    const repairs = it.maint.filter(m => m.type === 'repair').length;
    const down = it.maint.reduce((s, m) => s + (m.type === 'breakdown' || m.type === 'repair' ? m.downtimeH || 0 : 0), 0);
    add('Breakdowns', Math.min(30, breakdowns * 10), `${breakdowns} unplanned stop${breakdowns === 1 ? '' : 's'} in the log`, 'Designers want to reuse only tools with good performance and low maintenance (Jonsson, Stolt and Elgh 2021).');
    add('Repairs', Math.min(20, repairs * 5), `${repairs} repair${repairs === 1 ? '' : 's'} in the log`);
    add('Unplanned downtime', Math.min(15, down / 2), `${Math.round(down * 10) / 10} h stopped for repairs and breakdowns`, 'Recording downtime as it happens is the base of a die maintenance programme (Ulrich 2013).');
  }
  const late = it.changes.filter(c => c.origin === 'internal' || c.origin === 'tryout' || c.origin === 'production').length;
  add('Changes after design', Math.min(9, late * 3), `${late} change${late === 1 ? '' : 's'} that did not come from the customer`);
  // economy counts once: cost over the price and hours over the calculation tell the same story,
  // so only the larger of the two deductions is taken
  const q = [...it.quotes].reverse().find(x => x.outcome === 'won' && x.price);
  const eco: { label: string; points: number; detail: string }[] = [];
  if (q && q.price && q.actualCost) {
    evidence++;
    const over = (q.actualCost - q.price) / q.price * 100;
    eco.push({ label: 'Cost against quotation', points: Math.min(20, Math.max(0, over) * 0.5), detail: `actual cost ${over >= 0 ? '+' : ''}${Math.round(over)} % against the quoted price` });
  }
  if (q && q.actualHours) {
    const planned = (q.hoursDesign || 0) + (q.hoursMake || 0) + (q.hoursTryout || 0);
    if (planned > 0) {
      if (!eco.length) evidence++;
      const over = (q.actualHours - planned) / planned * 100;
      eco.push({ label: 'Hours against calculation', points: Math.min(15, Math.max(0, over) * 0.4), detail: `${Math.round(q.actualHours)} h used against ${Math.round(planned)} h calculated (${over >= 0 ? '+' : ''}${Math.round(over)} %)` });
    }
  }
  if (eco.length) {
    const worst = eco.sort((x, y) => y.points - x.points)[0], other = eco[1];
    add(worst.label, worst.points, worst.detail + (other ? `; ${other.detail}` : ''), other ? 'Cost and hours describe the same overrun, so only the larger deduction counts.' : undefined);
  }
  // lateness counts once: the delivery if it has a planned date, otherwise the step that slipped most
  const slips = it.milestones.filter(m => m.due && m.done && m.done > m.due).map(m => ({ m, days: Math.round((Date.parse(m.done!) - Date.parse(m.due!)) / 86400000) }));
  const slip = slips.find(x => x.m.kind === 'delivery') || slips.sort((a, b) => b.days - a.days)[0];
  if (slip) {
    evidence++;
    add(slip.m.kind === 'delivery' ? 'Late delivery' : 'Late milestone', Math.min(10, slip.days / 2), `${slip.m.name} ${slip.days} day${slip.days === 1 ? '' : 's'} after the planned date`);
  } else if (it.milestones.some(m => m.kind === 'delivery' && m.due && m.done)) evidence++;
  const value = Math.max(0, Math.min(100, 100 + lines.reduce((s, l) => s + l.points, 0)));
  const label = value >= PERFORMANCE_BANDS.good ? 'Good' : value >= PERFORMANCE_BANDS.acceptable ? 'Acceptable' : 'Poor';
  return { value, label, lines: lines.sort((x, y) => x.points - y.points), coverage: Math.min(1, evidence / 3), evidence };
}

/** Tryout issues still open: marked not solved, in a loop that was not approved and with no approved loop after it. */
export function openIssues(it: Item): { loop: Tryout; issue: TryoutIssue }[] {
  const out: { loop: Tryout; issue: TryoutIssue }[] = [];
  const lastApproved = Math.max(0, ...it.tryouts.filter(t => t.result === 'approved').map(t => t.loop));
  for (const t of it.tryouts) {
    if (t.loop <= lastApproved) continue;
    for (const i of t.issues) if (i.solved === false) out.push({ loop: t, issue: i });
  }
  return out;
}

// ---------------------------------------------------------------- completeness

const EXPECTED: { phase: string; cats: string[]; label: string; why: string }[] = [
  { phase: 'inquiry', cats: ['part_cad', 'part_drawing'], label: 'Part model or drawing', why: 'the requirement the tool is built for' },
  { phase: 'quoted', cats: ['quote'], label: 'Quotation', why: 'what was promised, and the base for judging the result' },
  { phase: 'quoted', cats: ['costing'], label: 'Cost calculation', why: 'the hours behind the price, needed to quote the next similar tool' },
  { phase: 'design', cats: ['order'], label: 'Order', why: 'what the customer actually ordered' },
  { phase: 'design', cats: ['strip'], label: 'Strip layout or method plan', why: 'the process decision everything else follows from' },
  { phase: 'design', cats: ['tool_cad', 'component'], label: 'Tool model', why: 'the design itself' },
  { phase: 'design', cats: ['bom', 'standard_parts'], label: 'Bill of materials', why: 'wear and standard parts for purchasing and maintenance' },
  { phase: 'build', cats: ['tool_drawing', 'nc', 'planning'], label: 'Drawings, NC programs or routing', why: 'how the tool was made' },
  { phase: 'tryout', cats: ['tryout'], label: 'Tryout report', why: 'what went wrong and how it was solved; the most reusable knowledge of a tool' },
  { phase: 'tryout', cats: ['measurement'], label: 'Measurement report', why: 'evidence that the part met the drawing' },
  { phase: 'approved', cats: ['approval'], label: 'Approval', why: 'the customer accepted the tool' },
  { phase: 'production', cats: ['maintenance'], label: 'Maintenance log', why: 'how the tool behaves in production' },
];

export interface Completeness { pct: number; have: string[]; missing: { label: string; why: string; phase: string }[] }

export function completeness(db: Db, it: Item): Completeness {
  const order = db.profile.phases.map(p => p.id);
  const at = order.indexOf(it.phase);
  const cats = new Set<string>();
  for (const f of db.filesOf(it.id)) if (f.state === 'ok') cats.add(f.cat);
  if (it.quotes.length) cats.add('quote');
  if (it.bom.length) cats.add('bom');
  if (it.tryouts.length) cats.add('tryout');
  if (it.maint.length) cats.add('maintenance');
  const have: string[] = []; const missing: Completeness['missing'] = [];
  const terminal = it.phase === 'lost' || it.phase === 'retired';
  for (const e of EXPECTED) {
    const need = order.indexOf(e.phase);
    if (need < 0 || (terminal ? need > order.indexOf('quoted') && it.phase === 'lost' : need > at)) continue;
    if (!db.profile.categories.some(c => e.cats.includes(c.id))) continue;
    if (e.cats.some(c => cats.has(c))) have.push(e.label); else missing.push({ label: e.label, why: e.why, phase: e.phase });
  }
  const n = have.length + missing.length;
  return { pct: n ? Math.round(have.length / n * 100) : 100, have, missing };
}

// ---------------------------------------------------------------- insights and figures

export interface Insight { id: string; level: 'info' | 'warn' | 'bad'; title: string; detail: string; query?: string; item?: string; count: number }

/** Findings about the state of the archive itself: the housekeeping nobody has time for. */
export function insights(db: Db): Insight[] {
  const out: Insight[] = [];
  const today = asOf(db);
  const ago = (day: string) => Math.round((today.ms - Date.parse(day)) / 86400000);
  const ACTIVE = ['inquiry', 'quoted', 'design', 'build', 'tryout'];
  let review = 0, informal = 0, superseded = 0, dup = 0, dupBytes = 0, missing = 0, unassigned = 0, errors = 0;
  for (const f of db.files.values()) {
    if (f.state === 'missing') { missing++; continue; }
    if (!f.locked && (f.cat === 'other' || f.conf < 0.35)) review++;
    if (f.meta?.error) errors++;
    if (f.ctx?.some(c => c.startsWith('informal:'))) informal++;
    if (f.latest === false) superseded++;
    if (f.dup) { dup++; dupBytes += f.size; }
    if (!f.item) unassigned++;
  }
  const mb = (b: number) => (b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : (b / 1e6).toFixed(1) + ' MB');
  if (review) out.push({ id: 'review', level: 'warn', title: `${review} file${review === 1 ? '' : 's'} the scan was unsure about`, detail: 'Confirm or correct them once; the correction is remembered as a rule.', query: 'is:review', count: review });
  if (informal) out.push({ id: 'informal', level: 'warn', title: `${informal} file${informal === 1 ? '' : 's'} named "final", "old", "copy" or similar`, detail: 'Names like these hide which version is valid. Engineers work with outdated information 29 % of the time (Tech-Clarity 2021).', query: 'is:informal', count: informal });
  if (superseded) out.push({ id: 'superseded', level: 'info', title: `${superseded} superseded revision${superseded === 1 ? '' : 's'}`, detail: 'Older revisions of a document that has a newer one. They rank lower in search and are marked in every list.', query: 'is:superseded', count: superseded });
  if (dup) out.push({ id: 'dup', level: 'info', title: `${dup} duplicate file${dup === 1 ? '' : 's'} (${mb(dupBytes)})`, detail: 'Identical content stored more than once.', query: 'is:duplicate', count: dup });
  if (missing) out.push({ id: 'missing', level: 'bad', title: `${missing} file${missing === 1 ? '' : 's'} no longer found on disk`, detail: 'They were there at an earlier scan. Moved, renamed or deleted.', query: 'is:missing', count: missing });
  if (errors) out.push({ id: 'errors', level: 'warn', title: `${errors} file${errors === 1 ? '' : 's'} could not be read`, detail: 'Damaged, password protected or in a format that is indexed by name only.', query: 'is:review', count: errors });

  // model and documents disagree
  for (const it of db.items.values()) {
    const fl = db.filesOf(it.id);
    const model = fl.find(f => f.meta?.sheet?.isSheet && f.meta.sheet.t && f.latest !== false && f.state === 'ok');
    if (model) {
      const tm = model.meta!.sheet!.t!;
      const off = fl.find(f => f.state === 'ok' && f.latest !== false && (f.cat === 'quote' || f.cat === 'part_drawing' || f.cat === 'strip') && f.meta?.thickness?.length && Math.abs(f.meta.thickness[0] - tm) > 0.051 && !f.meta.thickness.some(x => Math.abs(x - tm) <= 0.051));
      if (off) out.push({ id: 'mismatch:' + it.id, level: 'bad', title: `${it.number || it.name}: thickness differs between model and document`, detail: `${model.name} measures ${tm} mm, ${off.name} states ${off.meta!.thickness![0]} mm.`, item: it.id, count: 1 });
    }
    if (['approved', 'production'].includes(it.phase) && it.tryouts.length && !db.lessonsOf(it.id).length)
      out.push({ id: 'nolesson:' + it.id, level: 'info', title: `${it.number || it.name}: approved without a saved lesson`, detail: 'The tryout is the most expensive lesson of a tool. Write down what you would do differently.', item: it.id, count: 1 });
    const name = it.number || it.name;
    if (!it.archived) {
      // late against the plan
      const d = deliveryState(it, today.day);
      if (d.state === 'late') out.push({ id: 'late:' + it.id, level: 'bad', title: `${name}: delivery was due ${d.due}, ${-d.daysLeft!} day${d.daysLeft === -1 ? '' : 's'} ago`, detail: `The tool is in ${db.profile.phases.find(p => p.id === it.phase)?.label.toLowerCase() || it.phase}.${d.behind ? ` ${d.behind.name} was planned to be ready ${d.behind.due}.` : ''}`, item: it.id, count: 1 });
      else if (d.state === 'risk' && d.behind) out.push({ id: 'behind:' + it.id, level: 'warn', title: `${name}: ${d.behind.name.toLowerCase()} is ${ago(d.behind.due!)} day${ago(d.behind.due!) === 1 ? '' : 's'} behind plan`, detail: `Planned ready ${d.behind.due}; delivery is promised for ${d.due || 'no date'}.`, item: it.id, count: 1 });
      // change requests nobody has decided on
      for (const c of it.changes) if (c.status === 'requested' && c.date && ago(c.date) > 14)
        out.push({ id: 'ecr:' + it.id + c.id, level: 'warn', title: `${name}: change ${c.no || ''} has waited ${ago(c.date)} days for a decision`.replace('  ', ' '), detail: `${c.title}${c.cost ? `. Cost ${Math.round(c.cost).toLocaleString('en')}` : ''}${c.days ? `, ${c.days} days` : ''}. Approve it, reject it, and say who pays.`, item: it.id, count: 1 });
      // tryout actions past their date
      const overdue = openIssues(it).filter(x => x.issue.due && x.issue.due < today.day);
      if (overdue.length) out.push({ id: 'action:' + it.id, level: 'warn', title: `${name}: ${overdue.length} tryout action${overdue.length === 1 ? '' : 's'} past the promised date`, detail: overdue.slice(0, 3).map(x => `${x.issue.desc}${x.issue.owner ? ' (' + x.issue.owner + ')' : ''}`).join('; '), item: it.id, count: overdue.length });
      // the part model is ahead of the drawing
      const pf = fl.filter(f => f.state === 'ok' && f.rev && (f.cat === 'part_cad' || f.cat === 'part_drawing'));
      const top = (cat: string) => pf.filter(f => f.cat === cat).sort((a, b) => revRank(b.rev) - revRank(a.rev))[0];
      const pm = top('part_cad'), pd = top('part_drawing');
      if (pm && pd && revRank(pm.rev) > revRank(pd.rev)) out.push({ id: 'partrev:' + it.id, level: 'warn', title: `${name}: part model is revision ${pm.rev}, the newest drawing is revision ${pd.rev}`, detail: `${pm.name} is newer than ${pd.name}. Ask the customer for the drawing that belongs to the model before steel is cut.`, item: it.id, count: 1 });
      // an old job that was never closed
      if (ACTIVE.includes(it.phase) && it.end && today.ms - it.end > 730 * 86400000)
        out.push({ id: 'stale:' + it.id, level: 'info', title: `${name}: still in ${db.profile.phases.find(p => p.id === it.phase)?.label.toLowerCase() || it.phase}, last file from ${new Date(it.end).toISOString().slice(0, 10)}`, detail: 'Nothing has been filed for more than two years. Set the phase to what really happened so that it stops counting as running work.', item: it.id, count: 1 });
      const life = num(it.attrs.lifeStrokes);
      if (life && it.strokes && it.strokes >= life * 0.9) out.push({ id: 'life:' + it.id, level: 'warn', title: `${name}: ${Math.round(it.strokes / life * 100)} % of the guaranteed tool life is used`, detail: `${it.strokes.toLocaleString('en')} of ${life.toLocaleString('en')} strokes.`, item: it.id, count: 1 });
    }
    const due = maintenanceDue(it);
    if (due && due.over > 0) out.push({ id: 'pm:' + it.id, level: 'warn', title: `${it.number || it.name}: regrind is due`, detail: `${due.since.toLocaleString('en')} strokes since the last regrind; the ${due.planned ? 'planned interval is' : 'average interval so far is'} ${due.interval.toLocaleString('en')}.`, item: it.id, count: 1 });
    const open = it.quotes.find(q => q.outcome === 'open' && q.date);
    if (open && it.phase === 'quoted' && !it.archived) {
      const days = ago(open.date!);
      if (open.followUp && open.followUp <= today.day) out.push({ id: 'follow:' + it.id, level: 'warn', title: `${name}: follow up the quotation${open.responsible ? ' (' + open.responsible + ')' : ''}`, detail: `Follow-up was set for ${open.followUp}. The quotation is ${days} days old.`, item: it.id, count: 1 });
      else if (open.validUntil && open.validUntil < today.day) out.push({ id: 'expired:' + it.id, level: 'warn', title: `${name}: the quotation is no longer valid`, detail: `It was valid until ${open.validUntil}. Renew it, or mark it lost with the reason.`, item: it.id, count: 1 });
      else if (days > 60) out.push({ id: 'openq:' + it.id, level: 'info', title: `${name}: quotation open for ${days} days`, detail: 'Mark it won or lost, with the reason. Lost quotations with a reason are what improves the hit rate.', item: it.id, count: 1 });
    }
  }
  const rank = { bad: 0, warn: 1, info: 2 };
  return out.map((x, i) => ({ x, i })).sort((a, b) => (rank[a.x.level] - rank[b.x.level]) || (a.i - b.i)).map(e => e.x);
}

/** Strokes since the last regrind against the planned interval, or against the average between regrinds so far. */
export function maintenanceDue(it: Item): { since: number; interval: number; over: number; planned: boolean; last: number } | null {
  const grinds = it.maint.filter(m => (m.type === 'regrind' || m.type === 'preventive') && m.strokes).map(m => m.strokes!).sort((a, b) => a - b);
  if (!grinds.length || !it.strokes) return null;
  const gaps: number[] = [];
  let prev = 0;
  for (const g of grinds) { if (g > prev) gaps.push(g - prev); prev = g; }
  const planned = typeof it.attrs.regrindEvery === 'number' && it.attrs.regrindEvery > 0 ? it.attrs.regrindEvery : 0;
  const interval = planned || Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length);
  const last = grinds[grinds.length - 1];
  const since = it.strokes - last;
  return { since, interval, over: since - interval, planned: !!planned, last };
}

/** Hours the tool stood still: all of it, and the part nobody planned (repairs and breakdowns). */
export function downtime(it: Item): { total: number; unplanned: number; ground: number } {
  let total = 0, unplanned = 0, ground = 0;
  for (const m of it.maint) {
    total += m.downtimeH || 0;
    if (m.type === 'breakdown' || m.type === 'repair') unplanned += m.downtimeH || 0;
    ground += m.groundMm || 0;
  }
  return { total: Math.round(total * 10) / 10, unplanned: Math.round(unplanned * 10) / 10, ground: Math.round(ground * 100) / 100 };
}

export interface CustomerRow { name: string; won: number; lost: number; open: number; valueWon: number; valueLost: number; valueOpen: number; hitRate: number | null }
export interface Figures {
  tools: number; parts: number; files: number; lessons: number; bytes: number;
  byPhase: Record<string, number>;
  quotes: { won: number; lost: number; open: number; hitRate: number | null; hitValue: number | null; valueWon: number; valueLost: number; valueOpen: number };
  loops: { avg: number | null; n: number; dist: Record<number, number> };
  problems: [string, number][];
  leadDays: number | null;
  /** actual cost against the price, average in percent (negative is a margin) */
  accuracy: number | null;
  /** actual hours against calculated hours, average in percent, and on how many tools it rests */
  hoursOver: number | null; hoursN: number;
  /** calculated margin of the quotations, average in percent of the price */
  calcMargin: number | null;
  /** tools delivered and how many of them after the promised date */
  delivered: number; deliveredLate: number;
  lostReasons: [string, number][];
  customers: CustomerRow[];
  years: number[];
}

export interface Period { from?: string; to?: string }

/** Key figures. With a period, the quotation figures count quotations dated inside it. */
export function figures(db: Db, period: Period = {}): Figures {
  const byPhase: Record<string, number> = {};
  let won = 0, lost = 0, open = 0, valueWon = 0, valueLost = 0, valueOpen = 0, loopSum = 0, loopN = 0, delivered = 0, deliveredLate = 0;
  const dist: Record<number, number> = {};
  const problems = new Map<string, number>();
  const reasons = new Map<string, number>();
  const cust = new Map<string, CustomerRow>();
  const years = new Set<number>();
  const leads: number[] = []; const acc: number[] = []; const hrs: number[] = []; const margins: number[] = [];
  const inPeriod = (day: string | undefined) => (!period.from || (!!day && day >= period.from)) && (!period.to || (!!day && day <= period.to));
  for (const it of db.items.values()) {
    if (it.archived) continue;
    byPhase[it.phase] = (byPhase[it.phase] || 0) + 1;
    const q = it.quotes[it.quotes.length - 1];
    if (q && q.date) years.add(+q.date.slice(0, 4));
    if (q && inPeriod(q.date)) {
      const c = it.customer || 'No customer';
      let row = cust.get(c);
      if (!row) { row = { name: c, won: 0, lost: 0, open: 0, valueWon: 0, valueLost: 0, valueOpen: 0, hitRate: null }; cust.set(c, row); }
      const v = q.price || 0;
      if (q.outcome === 'won') { won++; valueWon += v; row.won++; row.valueWon += v; }
      else if (q.outcome === 'lost') { lost++; valueLost += v; row.lost++; row.valueLost += v; if (q.reason) reasons.set(q.reason, (reasons.get(q.reason) || 0) + 1); }
      else if (q.outcome === 'open') { open++; valueOpen += v; row.open++; row.valueOpen += v; }
      const e = economy(it, db.meta.settings, q);
      if (q.price && e.actual.cost) acc.push((e.actual.cost - q.price) / q.price * 100);
      if (e.calc.hours && e.actual.hours) hrs.push((e.actual.hours - e.calc.hours) / e.calc.hours * 100);
      if (q.price && e.calc.cost) margins.push((q.price - e.calc.cost) / q.price * 100);
    }
    if (it.tryouts.length && ['approved', 'production', 'retired'].includes(it.phase)) { loopSum += it.tryouts.length; loopN++; dist[it.tryouts.length] = (dist[it.tryouts.length] || 0) + 1; }
    for (const t of it.tryouts) for (const i of t.issues) problems.set(i.problem, (problems.get(i.problem) || 0) + 1);
    const step = (kind: string, name: string) => it.milestones.find(m => m.kind === kind) || it.milestones.find(m => m.name === name);
    const o = step('order', 'Order')?.done, a = step('approval', 'Approval')?.done;
    if (o && a) leads.push((Date.parse(a) - Date.parse(o)) / 86400000);
    const d = step('delivery', 'Delivery');
    if (d?.due && d.done) { delivered++; if (d.done > d.due) deliveredLate++; }
  }
  let bytes = 0;
  for (const f of db.files.values()) bytes += f.size;
  const avg = (x: number[]) => (x.length ? x.reduce((s, v) => s + v, 0) / x.length : null);
  const customers = [...cust.values()].map(r => ({ ...r, hitRate: r.won + r.lost ? r.won / (r.won + r.lost) : null })).sort((x, y) => (y.valueWon + y.valueLost + y.valueOpen) - (x.valueWon + x.valueLost + x.valueOpen));
  return {
    tools: db.items.size, parts: db.parts.size, files: db.files.size, lessons: db.lessons.size, bytes, byPhase,
    quotes: { won, lost, open, hitRate: won + lost ? won / (won + lost) : null, hitValue: valueWon + valueLost ? valueWon / (valueWon + valueLost) : null, valueWon, valueLost, valueOpen },
    loops: { avg: loopN ? loopSum / loopN : null, n: loopN, dist },
    problems: [...problems.entries()].filter(e => e[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 8),
    leadDays: avg(leads), accuracy: avg(acc), hoursOver: avg(hrs), hoursN: hrs.length, calcMargin: avg(margins), delivered, deliveredLate,
    lostReasons: [...reasons.entries()].sort((a, b) => b[1] - a[1]), customers, years: [...years].sort((a, b) => b - a),
  };
}

// ---------------------------------------------------------------- the day the planning screens judge by

/**
 * "Today" for everything that is late, due or old. With only the demo company loaded it is the day
 * after the demo's newest file, so the example stays the same picture whenever it is opened.
 */
export function asOf(db: Db): { day: string; ms: number; demo: boolean } {
  const src = [...db.sources.values()];
  if (src.length && src.every(s => s.kind === 'demo')) {
    let newest = 0;
    for (const f of db.files.values()) if (f.state === 'ok' && f.mtime > newest) newest = f.mtime;
    if (newest) { const ms = Date.parse(new Date(newest).toISOString().slice(0, 10)) + 86400000; return { day: new Date(ms).toISOString().slice(0, 10), ms, demo: true }; }
  }
  const now = new Date();
  const day = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  return { day, ms: Date.parse(day), demo: false };
}

export interface DeliveryState {
  /** none: no planned date. done: delivered. late: past the date. risk: an earlier step is behind. soon: 14 days or less. */
  state: 'none' | 'done' | 'late' | 'risk' | 'soon' | 'ok';
  due?: string; done?: string; daysLeft?: number; lateBy?: number;
  /** the planned step that is overdue */
  behind?: Milestone;
  /** the next planned step that is not done */
  next?: Milestone;
}

/** Where a tool stands against its promised delivery, on a given day. */
export function deliveryState(it: Item, day: string): DeliveryState {
  const d = it.milestones.find(m => m.kind === 'delivery') || it.milestones.find(m => /^(delivery|leverans)/i.test(m.name));
  const closed = ['approved', 'production', 'retired', 'lost'].includes(it.phase);
  const pending = it.milestones.filter(m => m.due && !m.done && m !== d).sort((a, b) => a.due!.localeCompare(b.due!));
  const behind = closed ? undefined : pending.find(m => m.due! < day);
  const next = closed ? undefined : pending.find(m => m.due! >= day) || (d && !d.done && d.due ? d : undefined);
  const diff = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
  if (!d || !d.due) return { state: behind ? 'risk' : 'none', behind, next };
  if (d.done || closed) return { state: 'done', due: d.due, done: d.done, lateBy: d.done ? Math.max(0, diff(d.done, d.due)) : undefined };
  const daysLeft = diff(d.due, day);
  return { state: daysLeft < 0 ? 'late' : behind ? 'risk' : daysLeft <= 14 ? 'soon' : 'ok', due: d.due, daysLeft, behind, next };
}

// ---------------------------------------------------------------- economy of one tool

export interface CostSide { design?: number; make?: number; tryout?: number; hours?: number; material?: number; cost?: number }
export interface Economy {
  quote?: Quote; price?: number; currency?: string; rate?: number;
  calc: CostSide; actual: CostSide;
  /** price of approved changes the customer pays for, and cost of all approved changes */
  changeIncome: number; changeCost: number;
  /** price plus paid changes minus cost; on the actual cost when a post-calculation exists, else on the calculation */
  margin?: number; marginPct?: number; basis?: 'actual' | 'calculated';
}

/** What a tool was sold for, what it was calculated to cost and what it did cost. */
export function economy(it: Item, settings?: VaultSettings, quote?: Quote): Economy {
  const q = quote || [...it.quotes].reverse().find(x => x.outcome === 'won' && x.price) || it.quotes[it.quotes.length - 1];
  const out: Economy = { quote: q, calc: {}, actual: {}, changeIncome: 0, changeCost: 0 };
  for (const c of it.changes) {
    if (c.status !== 'approved' && c.status !== 'implemented') continue;
    if (c.chargeable) out.changeIncome += c.price ?? c.cost ?? 0;
    out.changeCost += c.cost || 0;
  }
  if (!q) return out;
  out.price = q.price; out.currency = q.currency;
  const r = settings?.rates || {};
  const rate = (k: 'design' | 'make' | 'tryout') => q.rate || r[k] || r.make || r.design || r.tryout || 0;
  out.rate = q.rate || r.make || r.design || r.tryout || undefined;
  const side = (d?: number, m?: number, t?: number, mat?: number, stated?: number, hoursStated?: number): CostSide => {
    const hours = (d || 0) + (m || 0) + (t || 0) || hoursStated || undefined;
    let cost = stated;
    if (cost === undefined && hours) {
      const labour = d || m || t ? (d || 0) * rate('design') + (m || 0) * rate('make') + (t || 0) * rate('tryout') : hours * rate('make');
      if (labour) cost = Math.round(labour + (mat || 0));
    }
    return { design: d, make: m, tryout: t, hours, material: mat, cost };
  };
  out.calc = side(q.hoursDesign, q.hoursMake, q.hoursTryout, q.material, q.calcCost);
  out.actual = side(q.actualDesign, q.actualMake, q.actualTryout, q.actualMaterial, q.actualCost, q.actualHours);
  const cost = out.actual.cost ?? out.calc.cost;
  if (q.price && cost) {
    out.basis = out.actual.cost ? 'actual' : 'calculated';
    out.margin = Math.round(q.price + out.changeIncome - cost - (out.basis === 'calculated' ? out.changeCost : 0));
    out.marginPct = Math.round(out.margin / (q.price + out.changeIncome) * 1000) / 10;
  }
  return out;
}

/** Files of a tool grouped the way the lifecycle runs. */
export function filesByPhase(db: Db, it: Item): { phase: string; label: string; cats: { cat: string; label: string; files: FileRec[] }[] }[] {
  const p = db.profile;
  const byCat = new Map<string, FileRec[]>();
  for (const f of db.filesOf(it.id)) { const l = byCat.get(f.cat); if (l) l.push(f); else byCat.set(f.cat, [f]); }
  const groups: { phase: string; label: string; cats: { cat: string; label: string; files: FileRec[] }[] }[] = [];
  const order = [...p.phases.map(x => x.id), ''];
  for (const ph of order) {
    const cats = p.categories.filter(c => (c.phase || '') === ph && byCat.has(c.id)).map(c => ({ cat: c.id, label: c.label, files: byCat.get(c.id)!.sort((a, b) => a.name.localeCompare(b.name)) }));
    if (cats.length) groups.push({ phase: ph, label: p.phases.find(x => x.id === ph)?.label || 'General', cats });
  }
  return groups;
}

// ---------------------------------------------------------------- press force by material

/**
 * The part model is analysed as mild steel (DC01) during a scan. Cutting and bending forces grow with
 * the shear strength of the sheet, so an estimate for another material is the mild steel value times
 * (tensile strength x shear ratio) of that material over the same of DC01.
 */
export function forceFactor(profile: Profile, materialId: string | undefined, base = 'dc01'): number {
  const b = profile.materials.find(m => m.id === base);
  const m = profile.materials.find(x => x.id === materialId);
  if (!b || !m || !b.rm || !m.rm) return 1;
  return Math.round(((m.rm * (m.shear || 0.8)) / (b.rm * (b.shear || 0.8))) * 100) / 100;
}
