// The tool is the product: list of tools and the record of one tool with everything that hangs on it.

import { useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { BomLine, Change, ID, Item, Lesson, MaintEvent, Milestone, Quote, Station, Tryout, TryoutIssue } from '../../core/types';
import { newId } from '../../core/types';
import type { AttrDef } from '../../core/profile';
import { completeness, deliveryState, difficulty, downtime, economy, filesByPhase, forceFactor, maintenanceDue, openIssues, performance, type DeliveryState, type Score } from '../../core/scoring';
import { removedKey } from '../../core/ingest/pipeline';
import { estimate, type SimResult } from '../../core/similarity';
import { blankItem, changeText, db, download, go, openFile, planDay, rev, route, saveItem, similarity, stampRow, toast, userName } from '../state';
import { Card, Dial, EditedDot, Empty, FileRow, Icon, Kpi, PageHead, PhaseChip, ProvDot, Seg, Tabs, Thumb, ask, catLabel, coverOf, day, daysBetween, gotoSearch, itemTitle, matLabel, modal, money, nf, opLabel, openForm, phaseLabel, plural, problemLabel, toCsv, today, typeLabel, useSort, type FieldDef } from '../ui';

const GROUPS: [AttrDef['group'], string][] = [['part', 'The part it makes'], ['strip', 'Strip and method'], ['press', 'Press'], ['tool', 'Tool'], ['commercial', 'Commercial'], ['project', 'Project']];

export function attrText(a: AttrDef, v: unknown): string {
  if (v === undefined || v === null || v === '') return '';
  if (a.id === 'material') return matLabel(v);
  if (typeof v === 'number') return a.id === 'price' ? money(v) : nf(v, v % 1 ? 2 : 0) + (a.unit ? '\u00a0' + a.unit : '');
  if (a.type === 'date') return day(String(v));
  return String(v);
}
const scoreColor = (label: string) => (/(easy|good)/i.test(label) ? 'var(--good)' : /(moderate|acceptable)/i.test(label) ? 'var(--brass-bg)' : 'var(--bad)');
const scoreChip = (label: string) => (/(easy|good)/i.test(label) ? 'good' : /(moderate|acceptable)/i.test(label) ? 'brass' : 'bad');

/** Kept under its old name for the screens that import it. */
export const csv = toCsv;

const customers = () => [...new Set([...db.items.values()].map(i => i.customer).filter(Boolean) as string[])].sort();

function coreFields(): FieldDef[] {
  const p = db.profile;
  return [
    { key: 'number', label: `${p.item.one} number`, required: true },
    { key: 'name', label: 'Name' },
    { key: 'customer', label: 'Customer', list: customers() },
    { key: 'type', label: 'Type', type: 'select', options: p.types.map(t => [t.id, t.label]) },
    { key: 'phase', label: 'Lifecycle phase', type: 'select', options: p.phases.map(t => [t.id, t.label]) },
    { key: 'tagText', label: 'Tags', hint: 'separate with commas' },
    { key: 'ops', label: 'Operations in the tool', type: 'multi', options: p.ops.map(o => [o.id, o.label]) },
    { key: 'notes', label: 'Notes', type: 'textarea' },
  ];
}

export function editCore(it: Item | null) {
  const cur = it || blankItem();
  openForm({
    title: it ? `Edit ${itemTitle(it)}` : `New ${db.profile.item.one.toLowerCase()}`, wide: true, fields: coreFields(),
    value: { number: cur.number, name: cur.name, customer: cur.customer, type: cur.type, phase: cur.phase, tagText: cur.tags.join(', '), ops: cur.ops, notes: cur.notes },
    intro: it ? 'Values you set here are kept by every later scan.' : 'A record you create by hand. Files can be linked to it later.',
    onSave: async v => {
      const keys: string[] = [];
      const set = (k: 'number' | 'name' | 'customer' | 'type' | 'phase' | 'notes', val: any) => { if ((cur[k] || '') !== (val || '')) { (cur as any)[k] = val || (k === 'phase' ? cur.phase : k === 'number' || k === 'name' ? '' : undefined); keys.push(k); } };
      set('number', v.number); set('name', v.name); set('customer', v.customer); set('type', v.type); set('phase', v.phase); set('notes', v.notes);
      const tags = String(v.tagText || '').split(',').map(s => s.trim()).filter(Boolean);
      cur.tags = tags;
      if (JSON.stringify(cur.ops) !== JSON.stringify(v.ops)) { cur.ops = v.ops; keys.push('ops'); }
      await saveItem(cur, keys);
      if (!it) go('tool/' + cur.id);
    },
    onDelete: it ? () => ask({ title: `Delete ${itemTitle(it)}?`, text: 'The record and its history are removed. The files stay in the library, unlinked. If the folder is scanned again, the tool comes back from its files.', yes: 'Delete', danger: true, run: async () => { await db.delItem(it.id); go('tools'); } }) : undefined,
  });
}

// ---------------------------------------------------------------- list

export function Tools() {
  rev.value;
  const p = db.profile;
  const q = route.value.q;
  const [view, setView] = useState<'cards' | 'table'>('cards');
  const [text, setText] = useState('');
  const [type, setType] = useState('');
  const [cust, setCust] = useState('');
  const phase = q.get('phase') || '';
  const all = [...db.items.values()].filter(i => !i.archived);
  const needle = text.trim().toLowerCase();
  const rows = all.filter(i => (!phase || i.phase === phase) && (!type || i.type === type) && (!cust || i.customer === cust) && (!needle || `${i.number} ${i.name} ${i.customer || ''} ${i.tags.join(' ')}`.toLowerCase().includes(needle)));
  const perf = (i: Item) => performance(i)?.value;
  const tday = planDay().day;
  const dstate = (i: Item) => deliveryState(i, tday);
  const { sorted, th } = useSort(rows, 'date', (i, k) => (k === 'date' ? i.end || i.updated : k === 'perf' ? perf(i) : k === 'diff' ? difficulty(i, p).value : k === 'loops' ? i.tryouts.length || undefined : k === 'files' ? db.filesOf(i.id).length : k === 'stations' ? stationCount(i) || undefined : k === 'delivery' ? dstate(i).due : k in i ? (i as any)[k] : (i.attrs[k] as any)), true);
  const exportCsv = () => {
    const attrs = p.attrs;
    download('tools.csv', csv([['Number', 'Name', 'Customer', 'Type', 'Phase', ...attrs.map(a => a.label + (a.unit ? ` (${a.unit})` : '')), 'Tryout loops', 'Open tryout issues', 'Delivery promised', 'Days left', 'Ready', 'Days late', 'Performance', 'Difficulty'],
      ...sorted.map(i => { const d = dstate(i); return [i.number, i.name, i.customer, typeLabel(i.type), phaseLabel(i.phase), ...attrs.map(a => (a.id === 'material' ? matLabel(i.attrs[a.id]) : (i.attrs[a.id] as any))), i.tryouts.length || '', openIssues(i).length || '', d.due, d.daysLeft, d.done, d.lateBy, perf(i) ?? '', difficulty(i, p).value]; })]), 'text/csv');
  };
  return (
    <div class="page">
      <PageHead title={p.item.many} sub={`Each ${p.item.one.toLowerCase()} is a product with its own lifecycle. ${plural(rows.length, 'record')}${rows.length !== all.length ? ` of ${nf(all.length)}` : ''}.`}>
        <Seg value={view} options={[['cards', 'Cards'], ['table', 'Table']]} onChange={setView} />
        <button class="btn line" onClick={exportCsv}><Icon name="download" />CSV</button>
        <button class="btn" onClick={() => editCore(null)}><Icon name="plus" />New {p.item.one.toLowerCase()}</button>
      </PageHead>
      <div class="row">
        <input style="max-width:260px" placeholder="Filter by number, name, customer" value={text} onInput={(e: any) => setText(e.target.value)} />
        <select style="max-width:200px" value={type} onChange={(e: any) => setType(e.target.value)}><option value="">All types</option>{p.types.filter(t => all.some(i => i.type === t.id)).map(t => <option key={t.id} value={t.id}>{t.label}</option>)}</select>
        <select style="max-width:200px" value={cust} onChange={(e: any) => setCust(e.target.value)}><option value="">All customers</option>{customers().map(c => <option key={c}>{c}</option>)}</select>
      </div>
      <div class="row tight">
        <button class={'chip btnlike' + (!phase ? ' on' : '')} onClick={() => go('tools')}>All</button>
        {p.phases.filter(ph => all.some(i => i.phase === ph.id)).map(ph => <button key={ph.id} class={'chip btnlike' + (phase === ph.id ? ' on' : '')} onClick={() => go('tools?phase=' + ph.id)}>{ph.label} <span class="mono faint">{all.filter(i => i.phase === ph.id).length}</span></button>)}
      </div>
      {!rows.length && <Card><Empty icon="tool" title={all.length ? 'No tool matches these filters' : 'No tools yet'}><p>{all.length ? 'Clear a filter to see more.' : 'Scan a project folder and the tools are created from what is found, or add one by hand.'}</p>{!all.length && <a class="btn" href="#/sources">Add a folder</a>}</Empty></Card>}
      {view === 'cards' ? (
        <div class="grid gauto">
          {sorted.map(it => {
            const pf = performance(it), df = difficulty(it, p);
            return (
              <a key={it.id} class="card click" href={`#/tool/${it.id}`} style="color:inherit;text-decoration:none">
                <Thumb file={coverOf(it)} icon="tool" />
                <div class="stack tight" style="padding:10px 12px 12px">
                  <div class="row tight between"><b class="mono">{it.number || '–'}</b><PhaseChip phase={it.phase} /></div>
                  <div class="ell" style="font-weight:600">{it.name || 'Unnamed'}</div>
                  <div class="faint small ell">{[it.customer, typeLabel(it.type)].filter(Boolean).join(' · ') || ' '}</div>
                  <div class="row tight">
                    {it.attrs.material && <span class="chip">{matLabel(it.attrs.material)}{typeof it.attrs.thickness === 'number' ? ` ${nf(it.attrs.thickness, 2)} mm` : ''}</span>}
                    {stationCount(it) > 0 && <span class="chip">{stationCount(it)} st</span>}
                    <DeliveryChip d={dstate(it)} short />
                    {pf && <span class={'chip ' + scoreChip(pf.label)} title="Performance of the tool">{pf.label}</span>}
                    {df.coverage > 0.3 && <span class={'chip ' + scoreChip(df.label)} title="Manufacturing difficulty of the part">{df.label}</span>}
                  </div>
                </div>
              </a>
            );
          })}
        </div>
      ) : rows.length > 0 && (
        <Card flush><div class="scroll"><table>
          <thead><tr>{th('number', 'Number')}{th('name', 'Name')}{th('customer', 'Customer')}{th('type', 'Type')}{th('phase', 'Phase')}{th('material', 'Material')}{th('thickness', 't mm', true)}{th('stations', 'Stations', true)}{th('pressKN', 'kN', true)}{th('loops', 'Loops', true)}{th('designer', 'Designer')}{th('delivery', 'Delivery')}{th('perf', 'Perf.', true)}{th('diff', 'Diff.', true)}{th('files', 'Files', true)}{th('date', 'Last file', true)}</tr></thead>
          <tbody>{sorted.map(i => { const pf = performance(i); return (
            <tr key={i.id} class="click" onClick={() => go('tool/' + i.id)}>
              <td class="mono"><b>{i.number}</b></td><td>{i.name}</td><td>{i.customer}</td><td>{typeLabel(i.type)}</td><td><PhaseChip phase={i.phase} /></td><td>{matLabel(i.attrs.material)}</td>
              <td class="num">{nf(i.attrs.thickness as number, 2)}</td><td class="num">{stationCount(i) || ''}</td><td class="num">{nf(i.attrs.pressKN as number)}</td><td class="num">{i.tryouts.length || ''}</td><td>{i.attrs.designer as string}</td><td class="mono nowrap">{day(dstate(i).due)} <DeliveryChip d={dstate(i)} short /></td>
              <td class="num">{pf ? Math.round(pf.value) : ''}</td><td class="num">{Math.round(difficulty(i, p).value)}</td><td class="num">{db.filesOf(i.id).length}</td><td class="num">{day(i.end)}</td>
            </tr>); })}</tbody>
        </table></div></Card>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- record editing helpers

type ListKey = 'bom' | 'tryouts' | 'changes' | 'maint' | 'quotes' | 'stations' | 'milestones';
const rowName = (key: ListKey, r: any): string => String(key === 'bom' ? r.name || '' : key === 'tryouts' ? r.loop ?? '' : key === 'changes' ? r.no || r.title || '' : key === 'maint' ? [r.date, r.type].filter(Boolean).join(' ') : key === 'quotes' ? r.no || r.date || '' : key === 'stations' ? r.no ?? '' : r.name || '');

interface RowOpts { defaults?: Record<string, any>; toForm?: (row: any) => Record<string, any>; fromForm?: (v: Record<string, any>) => Record<string, any>; after?: (row: any, before: any) => void | Promise<void> }

/**
 * Opens the form of one row. What the person changes is marked on the row (which fields, who, when),
 * so a later scan puts the file's values around the typed ones, and the activity log says what changed.
 */
function editRow(it: Item, key: ListKey, what: string, fields: FieldDef[], row?: any, o: RowOpts = {}) {
  const labels: Record<string, string> = Object.fromEntries(fields.map(f => [f.key, f.label]));
  const shown = row ? { ...row, ...(o.toForm ? o.toForm(row) : {}) } : { ...(o.defaults || {}) };
  openForm({
    title: `${row ? 'Edit' : 'Add'} ${what}`, fields, wide: fields.length > 6, value: shown,
    intro: row && (row.file || row.srcKey || row.files?.length || row.kind) ? 'Read from a file by the scan. What you change here is yours: every later scan keeps it.' : undefined,
    onSave: async form => {
      // an unticked box on a row that never had the value is "not stated", not a change to "no"
      for (const f of fields) if (f.type === 'check' && form[f.key] === false && (!row || row[f.key] === undefined)) form[f.key] = undefined;
      const v = o.fromForm ? o.fromForm(form) : form;
      const before = row ? { ...row } : undefined;
      const target = row || { id: newId(key[0]) };
      const changed = key === 'stations' ? Object.keys(v).filter(k => (before?.[k] ?? '') !== (v[k] ?? '')) : stampRow(target, before, v);
      if (row && !changed.length) return;
      const text = changeText(labels, before ? { ...before, ...(o.toForm ? o.toForm(before) : {}) } : undefined, form);
      Object.assign(target, v);
      if (!row) (it[key] as any[]).push(target);
      if (key === 'stations') it.stations.sort((a, b) => a.no - b.no);
      if (key === 'tryouts') it.tryouts.sort((a, b) => a.loop - b.loop);
      await saveItem(it, key === 'stations' ? ['stationPlan'] : [], `${it.number}: ${what} ${rowName(key, target)} ${row ? 'changed' : 'added'}${text ? ': ' + text : ''}`);
      if (o.after) await o.after(target, before);
    },
    onDelete: row ? async () => {
      (it as any)[key] = (it[key] as any[]).filter(x => x !== row);
      const gone = key === 'stations' ? '' : removedKey(key, row);
      if (gone) it.removed = [...new Set([...(it.removed || []), gone])];
      await saveItem(it, key === 'stations' ? ['stationPlan'] : [], `${it.number}: ${what} ${rowName(key, row)} removed`);
    } : undefined,
  });
}

const people = () => [...new Set([userName(), ...[...db.items.values()].flatMap(i => [typeof i.attrs.designer === 'string' ? i.attrs.designer : '', ...i.tryouts.flatMap(t => t.issues.map(x => x.owner || '')), ...i.quotes.map(q => q.responsible || '')])].filter(Boolean))].sort();

const F = {
  station: (): FieldDef[] => [{ key: 'no', label: 'Station', type: 'number', step: 1, required: true }, { key: 'op', label: 'Operation', type: 'select', options: db.profile.ops.map(o => [o.id, o.label]), required: true }, { key: 'desc', label: 'What happens here', wide: true }, { key: 'forceKN', label: 'Force', type: 'number', unit: 'kN' }, { key: 'note', label: 'Note' }],
  bom: (): FieldDef[] => [{ key: 'pos', label: 'Position' }, { key: 'name', label: 'Name', required: true }, { key: 'qty', label: 'Quantity', type: 'number', step: 1 }, { key: 'kind', label: 'Kind', type: 'select', options: [['make', 'Made in house'], ['buy', 'Bought to drawing'], ['standard', 'Standard part']] }, { key: 'material', label: 'Material' }, { key: 'hardness', label: 'Hardness' }, { key: 'coating', label: 'Coating' }, { key: 'supplier', label: 'Supplier' }, { key: 'article', label: 'Article number' }, { key: 'cost', label: 'Cost', type: 'number', unit: db.meta.settings.currency }, { key: 'lifeStrokes', label: 'Strokes per regrind', type: 'number', step: 1000 }, { key: 'stock', label: 'Spares on the shelf', type: 'number', step: 1 }, { key: 'wear', label: 'Wear part', type: 'check', hint: 'tracked in maintenance' }, { key: 'note', label: 'Note', wide: true }],
  tryout: (): FieldDef[] => [{ key: 'loop', label: 'Loop number', type: 'number', step: 1, required: true }, { key: 'result', label: 'Result', type: 'select', options: [['rework', 'Rework needed'], ['approved', 'Approved'], ['open', 'Not judged yet']], required: true }, { key: 'date', label: 'Date', type: 'date' }, { key: 'planned', label: 'Planned for', type: 'date' }, { key: 'press', label: 'Press', list: db.meta.presses.map(p => p.name) }, { key: 'hours', label: 'Press hours', type: 'number', unit: 'h' }, { key: 'reworkHours', label: 'Rework hours after it', type: 'number', unit: 'h', hint: 'toolroom hours for the corrections' }, { key: 'note', label: 'Note', type: 'textarea' }],
  issue: (): FieldDef[] => [{ key: 'problem', label: 'Problem', type: 'select', options: db.profile.problems.map(o => [o.id, o.label]), required: true }, { key: 'station', label: 'Station', type: 'number', step: 1 }, { key: 'desc', label: 'What was seen', required: true, wide: true }, { key: 'cause', label: 'Cause', wide: true }, { key: 'action', label: 'What was done or will be done', wide: true }, { key: 'owner', label: 'Who takes the action', list: people() }, { key: 'due', label: 'Promised for', type: 'date' }, { key: 'state', label: 'Status', type: 'select', options: [['open', 'Open'], ['solved', 'Solved']], hint: 'leave empty when the report does not say' }],
  change: (): FieldDef[] => [{ key: 'no', label: 'Number' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'title', label: 'What changes, in one line', required: true, wide: true }, { key: 'origin', label: 'Came from', type: 'select', options: [['customer', 'Customer'], ['internal', 'Internal'], ['tryout', 'Tryout'], ['production', 'Production']], required: true }, { key: 'requestedBy', label: 'Requested by' }, { key: 'status', label: 'Status', type: 'select', options: [['requested', 'Requested'], ['approved', 'Approved'], ['implemented', 'Implemented'], ['rejected', 'Rejected']], required: true }, { key: 'approvedDate', label: 'Approved on', type: 'date' },
    { key: 'revFrom', label: 'Part revision before' }, { key: 'revTo', label: 'Part revision after' }, { key: 'cost', label: 'Cost to carry out', type: 'number', unit: db.meta.settings.currency }, { key: 'days', label: 'Delay', type: 'number', unit: 'days' }, { key: 'payer', label: 'Who pays', type: 'select', options: [['customer', 'The customer'], ['us', 'We do']], hint: 'empty: not decided yet' }, { key: 'price', label: 'Price to the customer', type: 'number', unit: db.meta.settings.currency }, { key: 'ref', label: 'Customer reference', hint: 'order or e-mail that approves it' }, { key: 'invoiced', label: 'Invoiced', type: 'check' }, { key: 'desc', label: 'Description', type: 'textarea' }],
  maint: (): FieldDef[] => [{ key: 'date', label: 'Date', type: 'date' }, { key: 'type', label: 'Type', type: 'select', options: [['preventive', 'Preventive service'], ['regrind', 'Regrind'], ['repair', 'Repair'], ['breakdown', 'Breakdown'], ['inspection', 'Inspection'], ['modification', 'Modification']], required: true }, { key: 'strokes', label: 'Stroke counter', type: 'number', step: 1000 }, { key: 'component', label: 'Component' }, { key: 'cause', label: 'Cause', wide: true }, { key: 'action', label: 'What was done', wide: true }, { key: 'downtimeH', label: 'Downtime', type: 'number', unit: 'h' }, { key: 'cost', label: 'Cost', type: 'number', unit: db.meta.settings.currency }, { key: 'groundMm', label: 'Ground off', type: 'number', unit: 'mm', step: 0.05 }],
  quote: (): FieldDef[] => [{ key: 'no', label: 'Quotation number' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'price', label: 'Price', type: 'number', unit: db.meta.settings.currency }, { key: 'leadWeeks', label: 'Lead time', type: 'number', unit: 'weeks' }, { key: 'validUntil', label: 'Valid until', type: 'date' }, { key: 'followUp', label: 'Follow up on', type: 'date' }, { key: 'responsible', label: 'Responsible', list: people() }, { key: 'outcome', label: 'Outcome', type: 'select', options: [['open', 'Open'], ['won', 'Won'], ['lost', 'Lost'], ['withdrawn', 'Withdrawn']], required: true }, { key: 'reason', label: 'Why won or lost', wide: true, list: ['Price', 'Lead time', 'Capacity', 'Technical solution', 'Customer chose another supplier', 'Project cancelled'] },
    { key: 'hoursDesign', label: 'Calculated design hours', type: 'number', unit: 'h' }, { key: 'hoursMake', label: 'Calculated manufacturing hours', type: 'number', unit: 'h' }, { key: 'hoursTryout', label: 'Calculated tryout hours', type: 'number', unit: 'h' }, { key: 'material', label: 'Calculated material and bought parts', type: 'number', unit: db.meta.settings.currency }, { key: 'rate', label: 'Cost per hour', type: 'number', unit: db.meta.settings.currency, hint: 'empty: the rate from Settings' }, { key: 'calcCost', label: 'Calculated cost', type: 'number', unit: db.meta.settings.currency, hint: 'empty: hours x rate + material' },
    { key: 'actualDesign', label: 'Actual design hours', type: 'number', unit: 'h' }, { key: 'actualMake', label: 'Actual manufacturing hours', type: 'number', unit: 'h' }, { key: 'actualTryout', label: 'Actual tryout hours', type: 'number', unit: 'h' }, { key: 'actualMaterial', label: 'Actual material and bought parts', type: 'number', unit: db.meta.settings.currency }, { key: 'actualCost', label: 'Actual cost', type: 'number', unit: db.meta.settings.currency, hint: 'empty: hours x rate + material' }],
  milestone: (): FieldDef[] => [{ key: 'name', label: 'Step', required: true, wide: true, list: ['Design review', 'Design freeze', 'Steel ordered', 'Hardening', 'Assembly', 'First tryout', 'Customer buy-off', 'Delivery'] }, { key: 'start', label: 'Planned start', type: 'date' }, { key: 'due', label: 'Planned ready', type: 'date' }, { key: 'began', label: 'Started', type: 'date' }, { key: 'done', label: 'Done', type: 'date' }],
};

export function lessonFields(): FieldDef[] {
  const p = db.profile;
  return [
    { key: 'title', label: 'Lesson in one line', required: true, wide: true }, { key: 'body', label: 'What happened and what to do next time', type: 'textarea' },
    { key: 'kind', label: 'Kind', type: 'select', options: [['problem', 'Problem'], ['solution', 'Solution'], ['rule', 'Design rule'], ['tip', 'Tip']], required: true },
    { key: 'origin', label: 'Learned in', type: 'select', options: [['quotation', 'Quotation'], ['design', 'Design'], ['manufacture', 'Manufacture'], ['tryout', 'Tryout'], ['production', 'Production'], ['maintenance', 'Maintenance']], required: true },
    { key: 'impact', label: 'Impact', type: 'select', options: [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']] }, { key: 'station', label: 'Station', type: 'number', step: 1 },
    { key: 'problems', label: 'Problems it concerns', type: 'multi', options: p.problems.map(o => [o.id, o.label]) },
    { key: 'ops', label: 'Operations it concerns', type: 'multi', options: p.ops.map(o => [o.id, o.label]) },
  ];
}
export function editLesson(l: Lesson | null, over: Partial<Lesson> = {}) {
  const now = Date.now();
  const cur: Lesson = l || { id: newId('l'), title: '', body: '', kind: 'solution', origin: 'tryout', problems: [], ops: [], materials: [], created: now, updated: now, by: 'user', ...over };
  openForm({
    title: l ? 'Edit lesson' : 'Write down a lesson', wide: true, fields: lessonFields(), value: { ...cur },
    intro: 'One lesson, one line. It will come up when someone searches the problem, the operation or the material, and on similar tools.',
    onSave: async v => { Object.assign(cur, v, { by: 'user', updated: Date.now() }); await db.putLesson(cur); toast('Lesson saved.', 'good'); },
    onDelete: l ? async () => { await db.delLesson(l.id); } : undefined,
  });
}

// ---------------------------------------------------------------- similar tools

export function SimilarList({ results, empty }: { results: SimResult[]; empty?: string }) {
  const [open, setOpen] = useState<ID | null>(null);
  if (!results.length) return <Empty icon="search" title="No comparable tool yet"><p>{empty || 'A comparison needs at least three attributes in common, such as material, thickness and number of bends.'}</p></Empty>;
  const val = (a: string, v: unknown) => (v === undefined ? '–' : Array.isArray(v) ? v.map(opLabel).join(', ') || '–' : a === 'material' ? matLabel(v) : a === 'type' ? typeLabel(String(v)) : typeof v === 'number' ? nf(v, 2) : String(v));
  return (
    <div class="list">
      {results.map(r => {
        const pf = performance(r.item);
        const isOpen = open === r.item.id;
        return (
          <div key={r.item.id}>
            <div class="li click" onClick={() => setOpen(isOpen ? null : r.item.id)}>
              <Dial value={r.score * 100} label="Similarity" color="var(--green-bg)" />
              <Thumb file={coverOf(r.item)} sq icon="tool" />
              <div class="grow">
                <div class="t"><a href={`#/tool/${r.item.id}`} onClick={(e: Event) => e.stopPropagation()}>{itemTitle(r.item)}</a></div>
                <div class="s">{[r.item.customer, typeLabel(r.item.type), matLabel(r.item.attrs.material), typeof r.item.attrs.thickness === 'number' ? nf(r.item.attrs.thickness, 2) + ' mm' : ''].filter(Boolean).join(' · ')}</div>
                <div class="s">compared on {r.shared} attributes ({Math.round(r.coverage * 100)} % of the weight)</div>
              </div>
              <div class="stack tight" style="justify-items:end">
                {pf ? <span class={'chip ' + scoreChip(pf.label)} title="How the tool itself performed. Reuse from tools that performed well.">{pf.label} performance</span> : <span class="chip" title="No tryout or maintenance history yet">not proven yet</span>}
                <PhaseChip phase={r.item.phase} />
              </div>
              <Icon name={isOpen ? 'down' : 'right'} size={16} />
            </div>
            {isOpen && <div style="padding:0 14px 14px"><div class="scroll"><table>
              <thead><tr><th>Attribute</th><th>This</th><th>{r.item.number || 'Other'}</th><th class="num">Match</th><th class="num">Weight</th></tr></thead>
              <tbody>{r.parts.map(p => <tr key={p.attr}><td>{p.label}{p.unit ? ` (${p.unit})` : ''}</td><td>{val(p.attr, p.a)}</td><td>{val(p.attr, p.b)}</td><td class="num">{Math.round(p.sim * 100)} %</td><td class="num">{nf(p.weight, 1)}</td></tr>)}</tbody>
            </table></div>
            {pf && pf.value < 45 && <p class="note bad" style="margin-top:10px">This tool performed poorly ({pf.lines.slice(0, 3).map(l => l.label.toLowerCase()).join(', ')}). Read its tryout history before reusing the concept.</p>}</div>}
          </div>
        );
      })}
    </div>
  );
}

export function Estimates({ results, includeLost = true, minCoverage }: { results: SimResult[]; includeLost?: boolean; minCoverage?: number }) {
  const est = estimate(results, db.meta.settings.currency, { includeLost, minCoverage });
  if (!est.length) return null;
  const fmt = (e: { key: string; unit: string }, x: number) => (e.key === 'overrun' && x > 0 ? '+' : '') + nf(x, Math.abs(x) < 20 && e.key !== 'overrun' ? 1 : 0);
  return (
    <div class="grid g4">
      {est.map(e => <div key={e.key} class="card kpi" title={e.cases.map(c => `${c.item.number}: ${nf(c.value, 1)} (${Math.round(c.sim * 100)} % similar)`).join('\n')}>
        <p class="lbl">{e.label}</p><b>{fmt(e, e.value)}<small>{e.unit}</small></b>
        <span>{e.key === 'perf' ? `worst ${nf(e.low)}, best ${nf(e.high)} over ${plural(e.n, 'tool')}` : e.n > 1 ? `range ${fmt(e, e.low)} to ${fmt(e, e.high)} over ${e.n} tools` : 'from 1 tool only'}</span>
      </div>)}
    </div>
  );
}

// ---------------------------------------------------------------- detail

function ScoreCard({ title, score, what, tone }: { title: string; score: Score | null; what: string; tone?: string }) {
  const thin = score && score.evidence !== undefined && score.evidence < 2;
  return (
    <Card title={title} tag={score ? score.label : 'not enough data'} actions={thin ? <span class="chip" title="The score rests on one kind of evidence only (for example tryout loops, with no maintenance log, post-calculation or delivery date). Read it as a first impression.">little evidence</span> : undefined}>
      <div class="row start">
        <Dial value={score ? score.value : null} color={score ? tone || scoreColor(score.label) : undefined} />
        <div class="grow stack tight">
          <p class="muted small">{what}</p>
          {score && score.lines.length > 0 && <details><summary class="small" style="cursor:pointer;color:var(--green)">How this number is built ({score.lines.length} rules)</summary>
            <table style="margin-top:6px"><tbody>{score.lines.map((l, i) => <tr key={i}><td>{l.label}<div class="faint small">{l.detail}{l.basis ? ` · ${l.basis}` : ''}</div></td><td class="num">{l.points > 0 ? '+' : ''}{nf(l.points)}</td></tr>)}</tbody></table>
          </details>}
        </div>
      </div>
    </Card>
  );
}

/** What people changed on this tool, newest first: the answer to "who moved this date, and when". */
function History({ it }: { it: Item }) {
  // A component with its own state is skipped when its props are unchanged, and `it` is the same object after a save, so it listens to the data itself.
  rev.value;
  const [all, setAll] = useState(false);
  const rows = db.activity.filter(a => a.ref === it.id && a.action !== 'scan');
  if (!rows.length) return null;
  const head = it.number ? it.number + ': ' : '';
  const shown = all ? rows : rows.slice(0, 8);
  return (
    <Card title="History" tag={`${plural(rows.length, 'change')} made by people`} actions={rows.length > 8 ? <button class="btn ghost sm" onClick={() => setAll(!all)}>{all ? 'Show fewer' : 'Show all'}</button> : undefined} flush>
      <table><tbody>{shown.map(a => <tr key={a.id}><td class="mono nowrap faint small" style="width:1%">{day(a.at)}</td><td class="nowrap small" style="width:1%">{a.by || <span class="faint">no name</span>}</td><td>{a.text.startsWith(head) ? a.text.slice(head.length).replace(/^./, c => c.toUpperCase()) : a.text}</td></tr>)}</tbody></table>
      {!userName() && <p class="card-b faint small">Changes are logged without a name. Set your name under Settings.</p>}
    </Card>
  );
}

/** Where a tool stands against its promised delivery, as one chip. */
export function DeliveryChip({ d, short }: { d: DeliveryState; short?: boolean }) {
  if (d.state === 'none') return null;
  if (d.state === 'done') {
    if (!d.done) return null;
    return d.lateBy ? <span class="chip warn" title={`Promised ${d.due}, ready ${d.done}`}>ready {d.lateBy} d late</span> : short ? null : <span class="chip good" title={`Promised ${d.due}, ready ${d.done}`}>ready on time</span>;
  }
  if (d.state === 'late') return <span class="chip bad" title={`Delivery was promised for ${d.due}`}>{-d.daysLeft!} d late</span>;
  if (d.state === 'risk') return <span class="chip warn" title={`${d.behind?.name} was planned ready ${d.behind?.due}.${d.due ? ' Delivery is promised for ' + d.due + '.' : ''}`}>behind plan{d.daysLeft !== undefined ? ` · ${d.daysLeft} d left` : ''}</span>;
  return <span class={'chip ' + (d.state === 'soon' ? 'brass' : '')} title={`Delivery is promised for ${d.due}`}>{d.daysLeft} d left</span>;
}

const MS_LABELS: Record<string, string> = { name: 'step', start: 'planned start', due: 'planned ready', began: 'started', done: 'done' };

/** The plan next to what happened: one row per step, with where each date comes from. */
function PlanCard({ it }: { it: Item }) {
  const t = planDay();
  const d = deliveryState(it, t.day);
  const src = (id?: ID) => { const f = id ? db.files.get(id) : undefined; return f ? <span class="prov scan" style="cursor:pointer" title={`Planned dates read from ${f.name}\nClick to open the file`} onClick={(e: Event) => { e.stopPropagation(); openFile.value = f.id; }} /> : null; };
  const status = (m: Milestone) => {
    if (m.done) return m.due && m.done > m.due ? <span class="chip warn">{daysBetween(m.due, m.done)} d late</span> : <span class="chip good">done</span>;
    if (m.due && m.due < t.day && !['approved', 'production', 'retired', 'lost'].includes(it.phase)) return <span class="chip bad">{daysBetween(m.due, t.day)} d overdue</span>;
    return m.began ? <span class="chip brass">in progress</span> : <span class="chip">open</span>;
  };
  return (
    <Card title="Plan and progress" tag={d.due ? `delivery promised ${day(d.due)}` : 'no delivery date'} actions={<><DeliveryChip d={d} /><button class="btn ghost sm" onClick={() => editRow(it, 'milestones', 'step', F.milestone())}><Icon name="plus" size={14} />Add</button></>} flush>
      {it.milestones.length ? <div class="scroll"><table><thead><tr><th>Step</th><th>Planned</th><th>Happened</th><th /></tr></thead>
        <tbody>{it.milestones.map((m: Milestone) => (
          <tr key={m.id} class="click" onClick={() => editRow(it, 'milestones', 'step', F.milestone(), m)}>
            <td>{m.name} <EditedDot row={m} labels={MS_LABELS} /></td>
            <td class="mono">{m.start && m.due && m.start !== m.due ? `${day(m.start)} to ${day(m.due)}` : day(m.due || m.start)} {src(m.dueFile)}</td>
            <td class="mono" title={m.doneNote ? 'Shown by: ' + m.doneNote : undefined}>{m.began && m.done && m.began !== m.done ? `${day(m.began)} to ${day(m.done)}` : m.done ? day(m.done) : m.began ? `since ${day(m.began)}` : ''}</td>
            <td class="right">{status(m)}</td>
          </tr>))}</tbody></table></div>
        : <div class="card-b muted small">No step yet. Planned dates are read from a time plan (activity, start, ready), from the delivery week on an order confirmation and from the lead time of the quotation. What happened is read from the first document of each kind.</div>}
      <p class="card-b faint small">"Happened" is the date of the first document of each kind, so it shows the latest day a step can have started or ended. Type a date to correct it; a typed date is kept.{t.demo ? ` Late and overdue are judged as of ${t.day}, the day after the newest file of the demo company.` : ''}</p>
    </Card>
  );
}

/** What the tool was sold for, calculated to cost and did cost. */
function EconomyCard({ it }: { it: Item }) {
  const e = economy(it, db.meta.settings);
  const q = e.quote;
  if (!q || (!e.calc.cost && !e.actual.cost && !e.calc.hours)) return null;
  const cur = q.currency || db.meta.settings.currency;
  const rows: [string, number | undefined, number | undefined, string][] = [['Design', e.calc.design, e.actual.design, 'h'], ['Manufacture', e.calc.make, e.actual.make, 'h'], ['Tryout', e.calc.tryout, e.actual.tryout, 'h'], ['Hours in all', e.calc.hours, e.actual.hours, 'h'], ['Material, bought parts', e.calc.material, e.actual.material, cur], ['Cost', e.calc.cost, e.actual.cost, cur]];
  const diff = (a?: number, b?: number) => (a && b ? <span style={`color:var(--${b > a * 1.02 ? 'bad' : b < a * 0.98 ? 'good' : 'ink-3'})`}>{b > a ? '+' : ''}{nf((b - a) / a * 100)} %</span> : null);
  const file = (id: ID | undefined, label: string) => (id && db.files.get(id) ? <button class="btn ghost sm" onClick={() => { openFile.value = id; }}><Icon name="file" size={14} />{label}</button> : null);
  const hasActual = !!(e.actual.cost || e.actual.hours);
  return (
    <Card title="Economy" tag={e.margin !== undefined ? `margin ${e.margin > 0 ? '+' : ''}${nf(e.marginPct, 1)} %, ${e.basis}` : undefined} flush>
      <div class="scroll"><table class="dense"><thead><tr><th /><th class="num">Calculated</th><th class="num">Actual</th><th class="num">+/-</th></tr></thead>
        <tbody>{rows.filter(r => r[1] !== undefined || r[2] !== undefined).map(r => <tr key={r[0]}><td>{r[0] === 'Hours in all' || r[0] === 'Cost' ? <b>{r[0]}</b> : r[0]} <span class="faint small">{r[3]}</span></td><td class="num">{nf(r[1])}</td><td class="num">{nf(r[2])}</td><td class="num nowrap">{diff(r[1], r[2])}</td></tr>)}</tbody></table></div>
      <dl class="tb" style="margin:0">
        <div><dt>Price</dt><dd>{money(e.price, cur) || '–'}</dd></div>
        {e.changeIncome > 0 && <div><dt>Changes the customer pays</dt><dd>{money(e.changeIncome, cur)}</dd></div>}
        {e.margin !== undefined && <div><dt>Margin</dt><dd style={`color:var(--${e.margin >= 0 ? 'good' : 'bad'})`}>{money(e.margin, cur)}</dd></div>}
        {e.rate !== undefined && <div><dt>Cost per hour</dt><dd>{money(e.rate, cur)}</dd></div>}
      </dl>
      {(q.calcFile || q.postFile) && <div class="row tight card-b" style="padding-bottom:0">{file(q.calcFile, 'Calculation')}{file(q.postFile, 'Post-calculation')}</div>}
      <p class="card-b faint small">{hasActual ? 'The margin is the price, plus the changes the customer pays, minus the actual cost.' : 'No post-calculation yet: the margin is on the calculated cost. Add the hours really used on the quotation, or file a post-calculation sheet (Efterkalkyl) in the folder, and the margin becomes the real one.'}{!e.rate && !e.calc.cost ? ' Set the cost per hour in Settings to turn hours into cost.' : ''}</p>
    </Card>
  );
}

function Overview({ it }: { it: Item }) {
  const p = db.profile;
  const diff = difficulty(it, p), perf = performance(it), comp = completeness(db, it);
  const parts = db.partsOf(it);
  const editGroup = (g: AttrDef['group'], label: string) => {
    const attrs = p.attrs.filter(a => a.group === g);
    const fields: FieldDef[] = attrs.map(a => ({ key: a.id, label: a.label, unit: a.unit, step: a.step, type: a.type === 'number' ? 'number' : a.type === 'date' ? 'date' : a.type === 'choice' ? 'select' : 'text', options: a.id === 'material' ? p.materials.map(m => [m.id, m.label] as [string, string]) : (a.choices || []).map(c => [c, c] as [string, string]) }));
    const labels: Record<string, string> = Object.fromEntries(attrs.map(a => [a.id, a.label]));
    openForm({ title: `${label}: ${itemTitle(it)}`, fields, wide: true, value: { ...it.attrs }, intro: 'A value you type replaces what the scan read, and the scan will not change it again.',
      onSave: async v => {
        const keys: string[] = []; const before: Record<string, unknown> = { ...it.attrs };
        for (const a of attrs) if ((it.attrs[a.id] ?? '') !== (v[a.id] ?? '')) { it.attrs[a.id] = v[a.id]; keys.push(a.id); }
        if (!keys.length) return;
        if (keys.includes('material')) { const m = p.materials.find(x => x.id === it.attrs.material); if (m && it.prov.rm?.by !== 'user') { it.attrs.rm = m.rm; it.prov.rm = { by: 'engine', note: 'typical tensile strength of ' + m.label, at: Date.now() }; } }
        await saveItem(it, keys, `${it.number}: ${changeText(labels, before, Object.fromEntries(keys.map(k => [k, v[k]])))}`);
      } });
  };
  return (
    <div class="cols">
      <div class="stack">
        <PlanCard it={it} />
        {GROUPS.map(([g, label]) => {
          const attrs = p.attrs.filter(a => a.group === g);
          const filled = attrs.filter(a => it.attrs[a.id] !== undefined && it.attrs[a.id] !== '');
          return (
            <section key={g} class="card">
              <div class="card-h"><h3>{label}</h3><span class="tag">{filled.length} of {attrs.length}</span><span class="grow" /><button class="btn ghost sm" onClick={() => editGroup(g, label)}><Icon name="edit" size={14} />Edit</button></div>
              {filled.length ? <dl class="tb" style="margin:0;border-top:0">{filled.map(a => <div key={a.id}><dt>{a.label}{it.prov[a.id]?.by === 'engine' && (a.id === 'pressKN' || a.id === 'stations' || a.id === 'stripW' || a.id === 'pitch' || a.id === 'util') ? ' (estimate)' : ''}</dt><dd>{attrText(a, it.attrs[a.id])}<ProvDot p={it.prov[a.id]} /></dd></div>)}</dl> : <div class="card-b muted small">Nothing recorded. Use Edit to fill in.</div>}
            </section>
          );
        })}
        <Card title="Operations" tag="what the tool does to the sheet" actions={<button class="btn ghost sm" onClick={() => editCore(it)}><Icon name="edit" size={14} />Edit</button>}>
          {it.ops.length ? <div class="row tight">{it.ops.map(o => <button key={o} class="chip btnlike" onClick={() => gotoSearch('op:' + o)}>{opLabel(o)}</button>)}<ProvDot p={it.prov.ops} /></div> : <p class="muted small">No operations recorded.</p>}
        </Card>
        {it.notes && <Card title="Notes"><p style="white-space:pre-wrap">{it.notes}</p></Card>}
        <History it={it} />
      </div>
      <div class="stack">
        <div class="card"><Thumb file={coverOf(it)} icon="tool" /></div>
        <EconomyCard it={it} />
        <ScoreCard title="Performance" score={perf} what="How the tool behaved: tryout loops, open issues, breakdowns, downtime, hours against the calculation and the delivery date. Reuse concepts from tools that score well." />
        <ScoreCard title="Difficulty of the part" score={diff.coverage > 0 ? diff : null} what="Material strength, bends, drawn shapes, small holes and stations. Higher means harder to make." />
        <Card title="Record completeness" tag={`${comp.pct} %`}>
          <div class="meter"><i style={`width:${comp.pct}%`} /></div>
          {comp.missing.length > 0 ? <div class="stack tight" style="margin-top:10px">{comp.missing.map(m => <div key={m.label} class="small"><b>Missing: {m.label}</b><div class="muted">{m.why}</div></div>)}</div> : <p class="muted small" style="margin-top:8px">Every document expected at this phase is here.</p>}
        </Card>
        <Card title={parts.length === 1 ? 'Part' : 'Parts'} tag="the requirement this tool fulfils" flush>
          {parts.length ? <div class="list">{parts.map(pt => <a key={pt.id} class="li click" href={`#/part/${pt.id}`} style="color:inherit;text-decoration:none"><Icon name="part" /><div class="grow"><div class="t">{pt.number} {pt.name}</div><div class="s">{[matLabel(pt.material), pt.thickness ? nf(pt.thickness, 2) + ' mm' : '', pt.rev ? 'rev ' + pt.rev : ''].filter(Boolean).join(' · ')}</div></div></a>)}</div> : <div class="card-b muted small">No part linked yet.</div>}
        </Card>
        {it.tags.length > 0 && <Card title="Tags"><div class="row tight">{it.tags.map(t => <button key={t} class="chip btnlike" onClick={() => gotoSearch('tag:' + t)}>{t}</button>)}</div></Card>}
      </div>
    </div>
  );
}

function FilesTab({ it }: { it: Item }) {
  rev.value;
  const [old, setOld] = useState(false);
  const groups = filesByPhase(db, it);
  const hidden = db.filesOf(it.id).filter(f => f.latest === false || f.dup).length;
  if (!groups.length) return <Card><Empty icon="file" title="No files linked"><p>Files join a tool when they sit in its folder or carry its number. A file can also be linked by hand from the file view.</p></Empty></Card>;
  return (
    <div class="stack">
      {hidden > 0 && <label class="check"><input type="checkbox" checked={old} onChange={(e: any) => setOld(e.target.checked)} /><span>Show {plural(hidden, 'superseded revision or duplicate', 'superseded revisions and duplicates')}</span></label>}
      {groups.map(g => (
        <Card key={g.phase} title={g.label} tag={plural(g.cats.reduce((n, c) => n + c.files.length, 0), 'file')} flush>
          {g.cats.map(c => { const fs = c.files.filter(f => old || (f.latest !== false && !f.dup)); return fs.length ? <div key={c.cat}><div class="lbl" style="padding:10px 14px 4px">{c.label}</div><div class="list">{fs.map(f => <FileRow key={f.id} f={f} />)}</div></div> : null; })}
        </Card>
      ))}
    </div>
  );
}

/** True when the station plan is the tool's own (read from a strip layout or typed), not a proposal from the part model. */
export const planIsReal = (it: Item) => it.stations.length > 0 && it.prov.stationPlan?.by !== 'engine';
/** The number to show for "stations": the real plan, else what the documents state, else the proposal. */
export const stationCount = (it: Item) => (planIsReal(it) ? it.stations.length : typeof it.attrs.stations === 'number' ? it.attrs.stations : it.stations.length);

function Stations({ it }: { it: Item }) {
  const plan = it.prov.stationPlan;
  const proposal = plan?.by === 'engine';
  const total = it.stations.reduce((s, x) => s + (x.forceKN || 0), 0);
  const stated = typeof it.attrs.stations === 'number' ? it.attrs.stations : undefined;
  const src = plan?.file ? db.files.get(plan.file) : undefined;
  const matId = typeof it.attrs.material === 'string' ? it.attrs.material : undefined;
  const k = forceFactor(db.profile, matId);
  // the proposal of the part model stays available for comparison next to a documented plan
  const feat = db.partsOf(it).map(p => p.feat).find(f => f && f.stations && f.stations.length);
  const add = () => editRow(it, 'stations', 'station', F.station(), undefined, { defaults: { no: it.stations.length + 1 } });
  return (
    <div class="stack">
      <Card title="Station plan" tag={proposal ? 'proposal from the part model' : src ? 'from ' + src.name : plan?.by === 'user' ? `edited${plan.user ? ' by ' + plan.user : ''}` : undefined}
        actions={<>{src && !proposal && <button class="btn ghost sm" onClick={() => { openFile.value = src.id; }}><Icon name="file" size={14} />Open the layout</button>}<button class="btn sm" onClick={add}><Icon name="plus" size={14} />Add station</button></>} flush>
        {it.stations.length ? <>
          <div class="row tight" style="padding:14px;overflow-x:auto;flex-wrap:nowrap">{it.stations.map((s: Station) => <div key={s.no} class="card" style="flex:none;width:118px;padding:8px 10px;cursor:pointer" onClick={() => editRow(it, 'stations', 'station', F.station(), s)}><div class="mono faint small">St {s.no}</div><div style="font-weight:600;font-size:.8125rem">{opLabel(s.op)}</div>{s.forceKN ? <div class="mono small">{nf(s.forceKN, 1)} kN</div> : null}</div>)}</div>
          <div class="scroll"><table><thead><tr><th>Station</th><th>Operation</th><th>Description</th><th class="num">Force kN</th><th>Note</th></tr></thead>
            <tbody>{it.stations.map((s: Station) => <tr key={s.no} class="click" onClick={() => editRow(it, 'stations', 'station', F.station(), s)}><td class="mono">{s.no}</td><td>{opLabel(s.op)}</td><td>{s.desc}</td><td class="num">{nf(s.forceKN, 1)}</td><td>{s.note}</td></tr>)}
              {total > 0 && <tr><td colSpan={3} class="muted">Sum of station forces{proposal ? ' (estimate)' : ''}</td><td class="num"><b>{nf(total, 0)}</b></td><td /></tr>}</tbody></table></div>
          {proposal && <p class="note" style="margin:14px">This is a proposal by the Sheet Metal Feasibility Checker from the part model, with {plural(it.stations.length, 'station')}{stated !== undefined && stated !== it.stations.length ? <>. <b>The documents state {plural(stated, 'station')}</b>, and that is the number shown on the record</> : ''}. Forces are estimates for {matLabel(matId) || 'mild steel'}{k !== 1 ? ` (mild steel value x ${k})` : ''}. It is a starting point for a quotation, not the designed strip. A strip layout that lists its operations replaces it at the next scan; so does any station you edit.</p>}
          {!proposal && src && <p class="card-b faint small">Read from the operations line of the strip layout. Forces per station are not in the layout; type them if you have them.{typeof it.attrs.pressKN === 'number' ? ` The press force for the whole tool is ${nf(it.attrs.pressKN as number)} kN.` : ''}</p>}
        </> : <Empty icon="layers" title="No station plan"><p>Add the stations by hand. A strip layout that lists its operations is read at the next scan, and a part model gives a first proposal.</p></Empty>}
      </Card>
      {!proposal && feat && it.stations.length > 0 && <Card title="Proposal from the part model" tag={`${plural(feat.stations!.length, 'station')} · for comparison`} flush>
        <details><summary class="card-b small" style="cursor:pointer;color:var(--green)">Show what the Feasibility Checker would propose for this part</summary>
          <table><tbody>{feat.stations!.map((s, i) => <tr key={i}><td class="mono">{i + 1}</td><td>{opLabel(s.op)}</td><td>{s.name}</td><td class="num">{s.F ? nf(s.F * k, 1) + ' kN' : ''}</td></tr>)}</tbody></table>
          <p class="card-b faint small">A different count is normal: the proposal knows the part, not the choices of the designer (idle stations, split bends, pilots). Forces are estimates for {matLabel(matId) || 'mild steel'}.</p>
        </details>
      </Card>}
    </div>
  );
}

const BOM_LABELS: Record<string, string> = { pos: 'position', name: 'name', qty: 'quantity', kind: 'kind', material: 'material', hardness: 'hardness', coating: 'coating', supplier: 'supplier', article: 'article', cost: 'cost', lifeStrokes: 'strokes per regrind', stock: 'spares', wear: 'wear part', note: 'note' };

function Bom({ it }: { it: Item }) {
  const cost = it.bom.reduce((s, b) => s + (b.cost || 0) * (b.qty || 1), 0);
  const exp = () => download(`${it.number || 'tool'}-bom.csv`, toCsv([['Pos', 'Name', 'Qty', 'Kind', 'Material', 'Hardness', 'Coating', 'Supplier', 'Article', 'Wear part', 'Spares on the shelf', 'Cost'], ...it.bom.map(b => [b.pos, b.name, b.qty, b.kind, b.material, b.hardness, b.coating, b.supplier, b.article, b.wear ? 'yes' : '', b.stock, b.cost])]), 'text/csv');
  const noSpare = it.bom.filter(b => b.wear && b.stock === 0).length;
  return (
    <Card title="Bill of materials" tag={`${plural(it.bom.length, 'line')}${cost ? ' · ' + money(cost) : ''}${noSpare ? ` · ${noSpare} wear part${noSpare === 1 ? '' : 's'} without a spare` : ''}`} actions={<>{it.bom.length > 0 && <button class="btn line sm" onClick={exp}><Icon name="download" size={14} />CSV</button>}<button class="btn sm" onClick={() => editRow(it, 'bom', 'component', F.bom(), undefined, { defaults: { qty: 1, kind: 'make' } })}><Icon name="plus" size={14} />Add</button></>} flush>
      {it.bom.length ? <div class="scroll"><table><thead><tr><th>Pos</th><th>Name</th><th class="num">Qty</th><th>Kind</th><th>Material</th><th>Hardness</th><th>Coating</th><th>Supplier</th><th>Article</th><th class="num">Spares</th><th class="num">Cost</th></tr></thead>
        <tbody>{it.bom.map((b: BomLine) => <tr key={b.id} class="click" onClick={() => editRow(it, 'bom', 'component', F.bom(), b)}><td class="mono">{b.pos}</td><td>{b.name} {b.wear && <span class="chip brass">wear part</span>} <EditedDot row={b} labels={BOM_LABELS} /></td><td class="num">{b.qty}</td><td>{b.kind}</td><td>{b.material}</td><td>{b.hardness}</td><td>{b.coating}</td><td>{b.supplier}</td><td class="mono">{b.article}</td><td class="num">{b.stock === 0 && b.wear ? <span class="chip bad">0</span> : b.stock}</td><td class="num">{nf(b.cost)}</td></tr>)}</tbody></table></div>
        : <Empty icon="table" title="No bill of materials"><p>It is read from a spreadsheet with columns such as position, name, quantity and material, or entered here.</p></Empty>}
    </Card>
  );
}

const ISSUE_LABELS: Record<string, string> = { problem: 'problem', station: 'station', desc: 'what was seen', cause: 'cause', action: 'action', owner: 'who', due: 'promised for', solved: 'status' };
const issueToForm = (r: TryoutIssue) => ({ state: r.solved === true ? 'solved' : r.solved === false ? 'open' : '' });
const issueFromForm = (v: Record<string, any>) => { const { state, ...rest } = v; return { ...rest, solved: state === 'solved' ? true : state === 'open' ? false : undefined }; };

function Tryouts({ it }: { it: Item }) {
  const t0 = planDay();
  const real = planIsReal(it);
  const toLesson = (t: Tryout, i: TryoutIssue) => editLesson(null, { title: `${problemLabel(i.problem)}: ${i.desc}`.slice(0, 140), body: [i.cause && 'Cause: ' + i.cause, i.action && 'Action: ' + i.action].filter(Boolean).join('\n'), kind: i.solved ? 'solution' : 'problem', origin: 'tryout', problems: [i.problem], ops: real ? it.stations.filter(s => s.no === i.station && s.op !== 'idle').map(s => s.op) : [], materials: typeof it.attrs.material === 'string' ? [it.attrs.material] : [], item: it.id, station: i.station, impact: t.loop >= 3 ? 'high' : t.loop === 2 ? 'medium' : 'low' });
  const labels: Record<string, string> = Object.fromEntries(F.issue().map(f => [f.key, f.label]));
  const editIssue = (t: Tryout, row?: TryoutIssue) => openForm({ title: `${row ? 'Edit' : 'Add'} issue, loop ${t.loop}`, fields: F.issue(), wide: true, value: row ? { ...row, ...issueToForm(row) } : { state: 'open' },
    intro: row?.srcKey ? 'Read from the tryout report. What you change here is yours: every later scan keeps it.' : undefined,
    onSave: async form => {
      const v = issueFromForm(form);
      const before = row ? { ...row } : undefined;
      const target: TryoutIssue = row || ({ id: newId('i') } as TryoutIssue);
      const changed = stampRow(target, before, v);
      if (row && !changed.length) return;
      Object.assign(target, v);
      if (!row) t.issues.push(target);
      await saveItem(it, [], `${it.number}: tryout issue in loop ${t.loop} ${row ? 'changed' : 'added'}: ${changeText(labels, before ? { ...before, ...issueToForm(before as TryoutIssue) } : undefined, form)}`);
    },
    onDelete: row ? async () => { t.issues = t.issues.filter(x => x !== row); const gone = removedKey('issues', row); if (gone) it.removed = [...new Set([...(it.removed || []), gone])]; await saveItem(it, [], `${it.number}: tryout issue removed from loop ${t.loop}: ${row.desc}`); } : undefined });
  const open = openIssues(it);
  const e = economy(it, db.meta.settings);
  const logged = it.tryouts.reduce((s, t) => s + (t.hours || 0) + (t.reworkHours || 0), 0);
  const used = e.actual.tryout ?? (logged || undefined);
  const editLoop = (t?: Tryout) => editRow(it, 'tryouts', 'tryout loop', F.tryout(), t, { defaults: { loop: (it.tryouts[it.tryouts.length - 1]?.loop || 0) + 1, date: today(), result: 'open', issues: [] } });
  return (
    <div class="stack">
      <div class="row between"><p class="muted" style="max-width:70ch">Each test loop with what was seen, why, and what was done. This is the knowledge that usually stays in a designer's head; here it becomes searchable and shows up on similar tools.</p><button class="btn" onClick={() => editLoop()}><Icon name="plus" />Add loop</button></div>
      {it.tryouts.length > 0 && <div class="grid g4">
        <Kpi label="Loops" value={nf(it.tryouts.length)} note={it.tryouts.some(t => t.result === 'approved') ? 'approved' : 'not approved yet'} />
        <Kpi label="Open issues" value={nf(open.length)} note={open.length ? open.filter(x => x.issue.due && x.issue.due < t0.day).length + ' past the promised date' : 'nothing waiting'} />
        <Kpi label="Tryout hours" value={used !== undefined ? nf(used) : '–'} unit={used !== undefined ? 'h' : ''} note={e.calc.tryout ? `${nf(e.calc.tryout)} h calculated${used !== undefined ? `, ${used > e.calc.tryout ? '+' : ''}${nf((used - e.calc.tryout) / e.calc.tryout * 100)} %` : ''}` : e.actual.tryout !== undefined ? 'from the post-calculation' : 'type the hours on each loop'} />
        <Kpi label="Out of tolerance" value={it.tryouts[it.tryouts.length - 1].meas ? nf(it.tryouts[it.tryouts.length - 1].meas!.out) : '–'} note={it.tryouts[it.tryouts.length - 1].meas ? `of ${plural(it.tryouts[it.tryouts.length - 1].meas!.n, 'dimension')} in the last loop` : 'no measurement sheet in the last loop'} />
      </div>}
      {!it.tryouts.length && <Card><Empty icon="refresh" title="No tryout loop recorded" /></Card>}
      {it.tryouts.map((t: Tryout) => (
        <Card key={t.id} title={<>Loop {t.loop} <EditedDot row={t} /></>} tag={[t.date ? day(t.date) : t.planned ? 'planned ' + day(t.planned) : '', t.press, t.hours ? t.hours + ' h press' : '', t.reworkHours ? t.reworkHours + ' h rework' : '', t.meas ? `${t.meas.n} measured, ${t.meas.out} out` : ''].filter(Boolean).join(' · ')} actions={<><span class={'chip ' + (t.result === 'approved' ? 'good' : t.result === 'rework' ? 'warn' : '')}>{t.result === 'approved' ? 'Approved' : t.result === 'rework' ? 'Rework' : 'Open'}</span><button class="btn ghost sm" onClick={() => editIssue(t)}><Icon name="plus" size={14} />Issue</button><button class="btn ghost sm" onClick={() => editLoop(t)}><Icon name="edit" size={14} /></button></>} flush>
          {t.issues.length ? <div class="scroll"><table><thead><tr><th>Problem</th><th class="num">St</th><th>What was seen</th><th>Cause</th><th>Action</th><th>Who</th><th>By</th><th /><th /></tr></thead>
            <tbody>{t.issues.map(i => { const isOpen = open.some(x => x.issue === i); return <tr key={i.id} class="click" onClick={() => editIssue(t, i)}><td><span class="chip brass">{problemLabel(i.problem)}</span></td><td class="num">{i.station}</td><td>{i.desc} <EditedDot row={i} labels={ISSUE_LABELS} /></td><td>{i.cause}</td><td>{i.action}</td><td>{i.owner}</td><td class="mono nowrap" style={isOpen && i.due && i.due < t0.day ? 'color:var(--bad)' : ''}>{day(i.due)}</td>
              <td>{i.solved === true ? <span class="chip good">solved</span> : isOpen ? <span class="chip bad">open</span> : i.solved === false ? <span class="chip" title="Marked not solved in this loop; a later loop was approved">closed later</span> : null}</td>
              <td><button class="btn ghost sm" title="Save as a lesson" onClick={(e: Event) => { e.stopPropagation(); toLesson(t, i); }}><Icon name="bulb" size={14} /></button></td></tr>; })}</tbody></table></div>
            : <div class="card-b muted small">No issues written down for this loop.</div>}
          {t.note && <p class="card-b muted">{t.note}</p>}
          {t.files && t.files.length > 0 && <div class="list" style="border-top:1px solid var(--line-2)">{t.files.map(id => db.files.get(id)).filter(Boolean).map(f => <FileRow key={f!.id} f={f!} />)}</div>}
        </Card>
      ))}
    </div>
  );
}

const CHANGE_LABELS: Record<string, string> = { no: 'number', date: 'date', title: 'title', desc: 'description', origin: 'origin', status: 'status', cost: 'cost', days: 'delay', requestedBy: 'requested by', revFrom: 'revision before', revTo: 'revision after', price: 'price', chargeable: 'who pays', invoiced: 'invoiced', approvedDate: 'approved on', ref: 'reference' };
const changeToForm = (c: Change) => ({ payer: c.chargeable === true ? 'customer' : c.chargeable === false ? 'us' : '' });
const changeFromForm = (v: Record<string, any>) => { const { payer, ...rest } = v; return { ...rest, chargeable: payer === 'customer' ? true : payer === 'us' ? false : undefined }; };

function Changes({ it }: { it: Item }) {
  const t0 = planDay();
  const cost = it.changes.reduce((s, c) => s + (c.cost || 0), 0);
  const charged = it.changes.reduce((s, c) => s + (c.chargeable && c.status !== 'rejected' ? c.price ?? c.cost ?? 0 : 0), 0);
  const waiting = it.changes.filter(c => c.status === 'requested');
  const delay = it.changes.reduce((s, c) => s + (c.status !== 'rejected' ? c.days || 0 : 0), 0);
  const o = { toForm: changeToForm, fromForm: changeFromForm };
  const exp = () => download(`${it.number || 'tool'}-changes.csv`, toCsv([['No', 'Date', 'Change', 'Description', 'From', 'Requested by', 'Revision before', 'Revision after', 'Status', 'Approved on', 'Reference', 'Cost', 'Delay days', 'Who pays', 'Price to customer', 'Invoiced'],
    ...it.changes.map(c => [c.no, c.date, c.title, c.desc, c.origin, c.requestedBy, c.revFrom, c.revTo, c.status, c.approvedDate, c.ref, c.cost, c.days, c.chargeable === true ? 'customer' : c.chargeable === false ? 'us' : '', c.price, c.invoiced ? 'yes' : ''])]), 'text/csv');
  const payer = (c: Change) => (c.chargeable === true ? <span class={'chip ' + (c.invoiced ? 'good' : 'brass')}>{c.invoiced ? 'customer, invoiced' : 'customer, not invoiced'}</span> : c.chargeable === false ? <span class="chip">we pay</span> : c.status === 'rejected' ? null : <span class="chip warn">not decided</span>);
  return (
    <div class="stack">
      {it.changes.length > 0 && <div class="grid g4">
        <Kpi label="Changes" value={nf(it.changes.length)} note={waiting.length ? `${waiting.length} waiting for a decision` : 'all decided'} />
        <Kpi label="Cost of the changes" value={nf(cost)} unit={db.meta.settings.currency} />
        <Kpi label="Charged to the customer" value={nf(charged)} unit={db.meta.settings.currency} note={cost > charged ? `${money(cost - charged)} carried by us or not decided` : undefined} />
        <Kpi label="Delay caused" value={nf(delay)} unit="days" />
      </div>}
      <Card title="Engineering changes" tag={plural(it.changes.length, 'change')} actions={<>{it.changes.length > 0 && <button class="btn line sm" onClick={exp}><Icon name="download" size={14} />CSV</button>}<button class="btn sm" onClick={() => editRow(it, 'changes', 'change', F.change(), undefined, { ...o, defaults: { date: today(), origin: 'customer', status: 'requested' } })}><Icon name="plus" size={14} />Add</button></>} flush>
        {it.changes.length ? <div class="scroll"><table><thead><tr><th>No</th><th>Date</th><th>Change</th><th>From</th><th>Rev</th><th>Status</th><th class="num">Cost</th><th class="num">Days</th><th>Who pays</th><th /></tr></thead>
          <tbody>{it.changes.map((c: Change) => { const f = c.files?.map(id => db.files.get(id)).find(Boolean); const age = c.status === 'requested' && c.date ? daysBetween(c.date, t0.day) : 0; return (
            <tr key={c.id} class="click" onClick={() => editRow(it, 'changes', 'change', F.change(), c, o)}><td class="mono nowrap">{c.no}</td><td class="mono nowrap">{day(c.date)}</td><td><b>{c.title}</b> <EditedDot row={c} labels={CHANGE_LABELS} />{c.desc && c.desc !== c.title && <div class="muted small">{c.desc}</div>}</td><td>{c.origin}{c.requestedBy ? <div class="faint small">{c.requestedBy}</div> : null}</td><td class="mono nowrap">{[c.revFrom, c.revTo].filter(Boolean).join(' → ')}</td>
              <td><span class={'chip ' + (c.status === 'implemented' ? 'good' : c.status === 'rejected' ? 'bad' : c.status === 'approved' ? 'brass' : 'warn')}>{c.status}</span>{age > 14 && <div class="small" style="color:var(--bad)">{age} days waiting</div>}{c.approvedDate && <div class="faint small">{day(c.approvedDate)}{c.ref ? ' · ' + c.ref : ''}</div>}</td>
              <td class="num">{nf(c.cost)}{c.price !== undefined && c.price !== c.cost ? <div class="faint small">price {nf(c.price)}</div> : null}</td><td class="num">{c.days}</td><td>{payer(c)}</td>
              <td>{f && <button class="btn ghost sm" onClick={(e: Event) => { e.stopPropagation(); openFile.value = f.id; }}><Icon name="file" size={14} /></button>}</td></tr>); })}</tbody></table></div>
          : <Empty icon="edit" title="No change recorded"><p>Late changes are the most common reason a tool project overruns. A change request filed in the folder is read with what it says about cost and delay. Decide here who pays, and the margin of the tool follows.</p></Empty>}
      </Card>
    </div>
  );
}

const MAINT_LABELS: Record<string, string> = { date: 'date', type: 'type', strokes: 'strokes', component: 'component', cause: 'cause', action: 'action', downtimeH: 'downtime', cost: 'cost', groundMm: 'ground off' };

function Maintenance({ it }: { it: Item }) {
  const due = maintenanceDue(it);
  const dt = downtime(it);
  const cost = it.maint.reduce((s, m) => s + (m.cost || 0), 0);
  const life = typeof it.attrs.lifeStrokes === 'number' ? it.attrs.lifeStrokes : 0;
  const allow = typeof it.attrs.regrindAllowance === 'number' ? it.attrs.regrindAllowance : 0;
  const breakdowns = it.maint.filter(m => m.type === 'breakdown').length;
  const setStrokes = () => openForm({ title: 'Stroke counter', fields: [{ key: 'strokes', label: 'Strokes made so far', type: 'number', step: 1000 }, { key: 'strokesAt', label: 'Counter read on', type: 'date' },
    { key: 'regrindEvery', label: 'Planned regrind interval', type: 'number', unit: 'strokes', step: 1000, hint: 'empty: the average of past regrinds is used' }, { key: 'lifeStrokes', label: 'Guaranteed tool life', type: 'number', unit: 'strokes', step: 10000 }, { key: 'regrindAllowance', label: 'Regrind allowance', type: 'number', unit: 'mm', step: 0.1, hint: 'how much can be ground off before the cutting parts are replaced' }],
    value: { strokes: it.strokes, strokesAt: today(), regrindEvery: it.attrs.regrindEvery, lifeStrokes: it.attrs.lifeStrokes, regrindAllowance: it.attrs.regrindAllowance },
    onSave: async v => {
      const keys: string[] = [];
      for (const k of ['regrindEvery', 'lifeStrokes', 'regrindAllowance']) if ((it.attrs[k] ?? '') !== (v[k] ?? '')) { it.attrs[k] = v[k]; keys.push(k); }
      const moved = v.strokes !== it.strokes;
      if (moved) { it.strokes = v.strokes; it.strokesAt = v.strokesAt || today(); it.strokesBy = userName() || undefined; }
      if (!moved && !keys.length) return;
      await saveItem(it, keys, `${it.number}: ${moved ? `stroke counter ${nf(v.strokes)} as of ${it.strokesAt}` : 'maintenance plan changed'}`);
    } });
  const exp = () => download(`${it.number || 'tool'}-maintenance.csv`, toCsv([['Date', 'Type', 'Strokes', 'Component', 'Cause', 'Action', 'Downtime h', 'Cost', 'Ground off mm'], ...it.maint.map(m => [m.date, m.type, m.strokes, m.component, m.cause, m.action, m.downtimeH, m.cost, m.groundMm])]), 'text/csv');
  return (
    <div class="stack">
      <div class="grid g4">
        <Kpi label="Stroke counter" value={it.strokes ? nf(it.strokes) : '–'} note={it.strokesAt ? `as of ${day(it.strokesAt)}${it.strokesBy ? ', ' + it.strokesBy : ''} · click to update` : 'click to update'} onClick={setStrokes} />
        <Kpi label="Since last regrind" value={due ? nf(due.since) : '–'} note={due ? `${due.planned ? 'planned every' : 'average so far'} ${nf(due.interval)}` : 'needs a regrind with a stroke count'} onClick={setStrokes} />
        <Kpi label="Downtime" value={nf(dt.total, 1)} unit="h" note={`${nf(dt.unplanned, 1)} h unplanned · ${plural(breakdowns, 'breakdown')}`} />
        <Kpi label="Maintenance cost" value={nf(cost)} unit={db.meta.settings.currency} note={plural(it.maint.length, 'event')} />
      </div>
      {(life > 0 || dt.ground > 0) && <div class="grid g2">
        <Kpi label="Guaranteed tool life" value={life && it.strokes ? nf(it.strokes / life * 100) : '–'} unit={life && it.strokes ? '% used' : ''} note={life ? `${nf(it.strokes || 0)} of ${nf(life)} strokes` : 'set the guaranteed life to follow it'} onClick={setStrokes} />
        <Kpi label="Ground off so far" value={nf(dt.ground, 2)} unit="mm" note={allow ? `${nf(Math.max(0, allow - dt.ground), 2)} mm left of ${nf(allow, 2)} mm allowance` : 'set the regrind allowance to see what is left'} onClick={setStrokes} />
      </div>}
      {due && <div class={'note ' + (due.over > 0 ? 'bad' : 'good')}>{due.over > 0 ? `Regrind is overdue by ${nf(due.over)} strokes.` : `${nf(-due.over)} strokes left until the next regrind.`} {due.planned ? 'Against the planned interval.' : 'Against the average interval so far; set a planned interval on the stroke counter to judge against the plan.'}<div class="meter" style="margin-top:8px"><i style={`width:${Math.min(100, due.since / due.interval * 100)}%;background:var(--${due.over > 0 ? 'bad' : 'good'})`} /></div></div>}
      <Card title="Maintenance log" actions={<>{it.maint.length > 0 && <button class="btn line sm" onClick={exp}><Icon name="download" size={14} />CSV</button>}<button class="btn sm" onClick={() => editRow(it, 'maint', 'maintenance event', F.maint(), undefined, { defaults: { date: today(), type: 'preventive', strokes: it.strokes } })}><Icon name="plus" size={14} />Add event</button></>} flush>
        {it.maint.length ? <div class="scroll"><table><thead><tr><th>Date</th><th>Type</th><th class="num">Strokes</th><th>Component</th><th>Cause</th><th>Action</th><th class="num">Down h</th><th class="num">Ground mm</th><th class="num">Cost</th></tr></thead>
          <tbody>{[...it.maint].reverse().map((m: MaintEvent) => <tr key={m.id} class="click" onClick={() => editRow(it, 'maint', 'maintenance event', F.maint(), m)}><td class="mono nowrap">{day(m.date)} <EditedDot row={m} labels={MAINT_LABELS} /></td><td><span class={'chip ' + (m.type === 'breakdown' ? 'bad' : m.type === 'repair' ? 'warn' : '')}>{m.type}</span></td><td class="num">{nf(m.strokes)}</td><td>{m.component}</td><td>{m.cause}</td><td>{m.action}</td><td class="num">{nf(m.downtimeH, 1)}</td><td class="num">{nf(m.groundMm, 2)}</td><td class="num">{nf(m.cost)}</td></tr>)}</tbody></table></div>
          : <Empty icon="wrench" title="No maintenance recorded"><p>Read from a maintenance log spreadsheet when one is found, or entered here after each service.</p></Empty>}
      </Card>
    </div>
  );
}

const QUOTE_LABELS: Record<string, string> = Object.fromEntries([['no', 'number'], ['date', 'date'], ['price', 'price'], ['outcome', 'outcome'], ['reason', 'reason'], ['leadWeeks', 'lead time'], ['validUntil', 'valid until'], ['followUp', 'follow-up'], ['responsible', 'responsible'], ['hoursDesign', 'design hours'], ['hoursMake', 'manufacturing hours'], ['hoursTryout', 'tryout hours'], ['material', 'material'], ['rate', 'cost per hour'], ['calcCost', 'calculated cost'], ['actualDesign', 'actual design hours'], ['actualMake', 'actual manufacturing hours'], ['actualTryout', 'actual tryout hours'], ['actualMaterial', 'actual material'], ['actualCost', 'actual cost'], ['actualHours', 'actual hours']]);

/** After a quotation is marked won or lost: offer to move the tool to the phase that follows. */
export function offerPhase(it: Item, q: Quote, before?: Quote) {
  if (before && before.outcome === q.outcome) return;
  const early = it.phase === 'inquiry' || it.phase === 'quoted';
  const to = q.outcome === 'won' && early ? 'design' : q.outcome === 'lost' && early ? 'lost' : '';
  if (!to || !db.profile.phases.some(p => p.id === to)) return;
  ask({ title: `Move ${it.number || it.name} to ${phaseLabel(to)}?`, text: `The quotation is marked ${q.outcome}. The tool is still in ${phaseLabel(it.phase)}.`, yes: `Move to ${phaseLabel(to)}`,
    run: async () => { it.phase = to; await saveItem(it, ['phase'], `${it.number}: moved to ${phaseLabel(to)} (quotation ${q.outcome})`); } });
}

function Quotes({ it }: { it: Item }) {
  const t0 = planDay();
  const set = db.meta.settings;
  const edit = (q?: Quote) => editRow(it, 'quotes', 'quotation', F.quote(), q, { defaults: { date: today(), outcome: 'open', currency: set.currency, responsible: userName() || undefined }, after: (row, before) => offerPhase(it, row, before) });
  return (
    <div class="stack">
      <Card title="Quotations" actions={<button class="btn sm" onClick={() => edit()}><Icon name="plus" size={14} />Add</button>} flush>
        {it.quotes.length ? <div class="scroll"><table><thead><tr><th>No</th><th>Date</th><th class="num">Price</th><th class="num">Calculated cost</th><th class="num">Calculated margin</th><th>Outcome</th><th>Reason</th><th>Valid until</th><th>Follow up</th><th class="num">Actual cost</th><th class="num">Actual cost against price</th><th /></tr></thead>
          <tbody>{it.quotes.map((q: Quote) => { const e = economy(it, set, q); const cm = q.price && e.calc.cost ? (q.price - e.calc.cost) / q.price * 100 : undefined; const openQ = q.outcome === 'open'; return (
            <tr key={q.id} class="click" onClick={() => edit(q)}><td class="mono nowrap">{q.no} <EditedDot row={q} labels={QUOTE_LABELS} /></td><td class="mono nowrap">{day(q.date)}</td><td class="num">{money(q.price, q.currency)}</td><td class="num">{nf(e.calc.cost)}</td><td class="num" style={cm !== undefined && cm < 0 ? 'color:var(--bad)' : ''}>{cm !== undefined ? nf(cm, 1) + ' %' : ''}</td>
              <td><span class={'chip ' + (q.outcome === 'won' ? 'good' : q.outcome === 'lost' ? 'bad' : 'brass')}>{q.outcome}</span></td><td>{q.reason}</td>
              <td class="mono nowrap" style={openQ && q.validUntil && q.validUntil < t0.day ? 'color:var(--bad)' : ''}>{day(q.validUntil)}</td><td class="mono nowrap" style={openQ && q.followUp && q.followUp <= t0.day ? 'color:var(--bad)' : ''}>{day(q.followUp)}{q.responsible ? <div class="faint small">{q.responsible}</div> : null}</td>
              <td class="num">{nf(e.actual.cost)}</td><td class="num" style={q.price && e.actual.cost && e.actual.cost > q.price ? 'color:var(--bad)' : ''}>{q.price && e.actual.cost ? `${e.actual.cost > q.price ? '+' : ''}${nf((e.actual.cost - q.price) / q.price * 100, 1)} %` : ''}</td>
              <td>{q.file && <button class="btn ghost sm" onClick={(ev: Event) => { ev.stopPropagation(); openFile.value = q.file!; }}><Icon name="file" size={14} /></button>}</td></tr>); })}</tbody></table></div>
          : <Empty icon="quote" title="No quotation recorded" />}
        <p class="card-b muted small">The calculated cost comes from the cost calculation filed with the quotation; the actual cost from a post-calculation sheet, or from the hours you type here. "Actual cost against price" above zero means the tool cost more than it was sold for.</p>
      </Card>
      <EconomyCard it={it} />
    </div>
  );
}

function Checklists({ it }: { it: Item }) {
  const lists = db.profile.checklists;
  const toggle = async (listId: string, listLabel: string, id: string, text: string) => {
    const cur = it.checks[listId] || [];
    let st = cur.find(c => c.id === id);
    if (st) { st.done = !st.done; st.at = Date.now(); st.by = userName() || undefined; } else { st = { id, done: true, at: Date.now(), by: userName() || undefined }; cur.push(st); }
    it.checks[listId] = cur;
    await saveItem(it, [], `${it.number}: ${listLabel}, "${text.slice(0, 70)}" ${st.done ? 'ticked' : 'unticked'}`);
  };
  return (
    <div class="grid g2">
      {lists.map(l => {
        const st = it.checks[l.id] || [];
        const done = l.items.filter(i => st.find(s => s.id === i.id)?.done).length;
        const last = st.filter(s => s.done && s.at).sort((a, b) => (b.at || 0) - (a.at || 0))[0];
        return (
          <Card key={l.id} title={l.label} tag={`${done} of ${l.items.length} · ${phaseLabel(l.phase)}`} actions={done === l.items.length ? <span class="chip good" title={last ? `Last point ticked ${day(last.at)}${last.by ? ' by ' + last.by : ''}` : undefined}>signed off{last?.by ? ' · ' + last.by : ''}</span> : undefined}>
            <div class="meter" style="margin-bottom:8px"><i style={`width:${done / l.items.length * 100}%`} /></div>
            {l.items.map(i => { const s = st.find(x => x.id === i.id); const on = !!s?.done; return <label key={i.id} class={'check' + (on ? ' done' : '')}><input type="checkbox" checked={on} onChange={() => toggle(l.id, l.label, i.id, i.text)} /><div><span>{i.text}</span>{on && s?.at ? <span class="faint small"> · {s.by ? s.by + ', ' : ''}{day(s.at)}</span> : null}{i.why && <div class="hint">{i.why}</div>}</div></label>; })}
            <p class="faint small" style="margin-top:8px">Source: {l.source}</p>
          </Card>
        );
      })}
    </div>
  );
}

/** Moves a tool to a phase. A checklist of an earlier phase that is not signed off is named first. */
export function movePhase(it: Item, phase: string) {
  if (it.phase === phase) return;
  const order = db.profile.phases.map(p => p.id);
  const from = order.indexOf(it.phase), to = order.indexOf(phase);
  const open = db.profile.checklists.map(l => ({ l, at: order.indexOf(l.phase), left: l.items.filter(i => !(it.checks[l.id] || []).find(s => s.id === i.id)?.done).length }))
    .filter(x => x.left > 0 && x.at >= 0 && x.at >= from && x.at < to && !db.profile.phases[to]?.terminal);
  const run = async () => { it.phase = phase; await saveItem(it, ['phase'], `${it.number}: moved to ${phaseLabel(phase)}${open.length ? ` with ${open.map(x => x.l.label.toLowerCase()).join(' and ')} not signed off` : ''}`); };
  if (!open.length) { void run(); return; }
  ask({ title: `${open[0].l.label} is not signed off`, yes: `Move to ${phaseLabel(phase)} anyway`,
    text: <div class="stack tight"><p>{open.map(x => `${x.l.label}: ${x.left} of ${x.l.items.length} points open`).join('. ')}.</p><p class="muted small">The checklists are on the Checklists tab of the tool. Moving on without them is your decision, and the activity log will say so.</p><p><a href={`#/tool/${it.id}/checklists`} onClick={() => { modal.value = null; }}>Open the checklists</a></p></div>, run });
}

function Lessons({ it }: { it: Item }) {
  const own = db.lessonsOf(it.id);
  const near = similarity().similar(it.id, { limit: 5 }).filter(r => r.score > 0.6);
  const fromNear = near.flatMap(r => db.lessonsOf(r.item.id).map(l => ({ l, r }))).slice(0, 12);
  return (
    <div class="grid g2">
      <Card title="Lessons from this tool" actions={<button class="btn sm" onClick={() => editLesson(null, { item: it.id, materials: typeof it.attrs.material === 'string' ? [it.attrs.material] : [] })}><Icon name="plus" size={14} />Add</button>} flush>
        {own.length ? <div class="list">{own.map(l => <LessonRow key={l.id} l={l} />)}</div> : <Empty icon="bulb" title="No lessons yet"><p>Lessons are drawn from tryout issues and breakdowns, or written down by hand.</p></Empty>}
      </Card>
      <Card title="Lessons from similar tools" tag="read before you design" flush>
        {fromNear.length ? <div class="list">{fromNear.map(({ l, r }) => <LessonRow key={l.id} l={l} extra={<span class="chip green">{r.item.number} · {Math.round(r.score * 100)} %</span>} />)}</div> : <Empty icon="search" title="None found"><p>When a similar tool has lessons, they appear here.</p></Empty>}
      </Card>
    </div>
  );
}

export function LessonRow({ l, extra, showItem }: { l: Lesson; extra?: ComponentChildren; showItem?: boolean }) {
  const it = l.item ? db.items.get(l.item) : undefined;
  return (
    <div class="li click" style="align-items:flex-start" onClick={() => editLesson(l)}>
      <span style={`color:var(--${l.kind === 'problem' ? 'bad' : l.kind === 'solution' ? 'good' : 'brass'})`}><Icon name={l.kind === 'problem' ? 'warn' : l.kind === 'solution' ? 'check' : 'bulb'} /></span>
      <div class="grow">
        <div class="t">{l.title}</div>
        {l.body && <div class="s" style="white-space:pre-wrap">{l.body.length > 260 ? l.body.slice(0, 260) + '…' : l.body}</div>}
        <div class="row tight" style="margin-top:6px">{l.problems.map(p => <span key={p} class="chip brass">{problemLabel(p)}</span>)}{l.ops.map(o => <span key={o} class="chip">{opLabel(o)}</span>)}{l.materials.map(m => <span key={m} class="chip">{matLabel(m)}</span>)}{l.impact === 'high' && <span class="chip bad">high impact</span>}{showItem && it && <a class="chip green" href={`#/tool/${it.id}`} onClick={(e: Event) => e.stopPropagation()}>{it.number || it.name}</a>}{extra}</div>
      </div>
    </div>
  );
}

function Similar({ it }: { it: Item }) {
  rev.value;
  const [lost, setLost] = useState(false);
  const res = similarity().similar(it.id, { limit: 8 });
  return (
    <div class="stack">
      <div class="row between"><p class="muted" style="max-width:76ch">Tools ranked by how alike the job is: material, thickness, part size, bends, holes, drawn shape, stations, press force, type and operations. Each attribute counts with a weight you can change in Settings. Open a row to see what matched.</p>
        {res.length > 0 && <label class="check" style="padding:0"><input type="checkbox" checked={lost} onChange={(e: any) => setLost(e.target.checked)} /><span class="small">Count lost quotations too</span></label>}</div>
      {res.length > 0 && <Estimates results={res} includeLost={lost} />}
      {res.length > 0 && <p class="faint small">{lost ? 'Prices and hours of lost quotations are counted.' : 'Prices and hours of lost quotations are left out, because no customer accepted them.'} "Hours used against calculated" is what these tools really took compared with their own calculation.</p>}
      <Card flush><SimilarList results={res} /></Card>
    </div>
  );
}

export function ToolDetail() {
  rev.value;
  const r = route.value;
  const it = r.id ? db.items.get(r.id) : undefined;
  if (!it) return <div class="page"><Card><Empty icon="tool" title="This tool is not in the database"><a class="btn" href="#/tools">Back to the tools</a></Empty></Card></div>;
  const tab = r.tab || 'overview';
  const nFiles = db.filesOf(it.id).length;
  const openI = openIssues(it).length, openC = it.changes.filter(c => c.status === 'requested').length;
  const tabs = [{ id: 'overview', label: 'Overview' }, { id: 'files', label: 'Files', n: nFiles }, { id: 'stations', label: 'Stations', n: stationCount(it) }, { id: 'bom', label: 'Bill of materials', n: it.bom.length }, { id: 'tryout', label: openI ? `Tryout · ${openI} open` : 'Tryout', n: it.tryouts.length }, { id: 'changes', label: openC ? `Changes · ${openC} to decide` : 'Changes', n: it.changes.length }, { id: 'maintenance', label: 'Maintenance', n: it.maint.length }, { id: 'quotes', label: 'Quotations', n: it.quotes.length }, { id: 'similar', label: 'Similar tools' }, { id: 'lessons', label: 'Lessons', n: db.lessonsOf(it.id).length }, { id: 'checklists', label: 'Checklists' }];
  const src = it.src ? db.sources.get(it.src) : undefined;
  const d = deliveryState(it, planDay().day);
  const designer = typeof it.attrs.designer === 'string' ? it.attrs.designer : '';
  return (
    <div class="page">
      <div class="small"><a href="#/tools">{db.profile.item.many}</a> <span class="faint">/</span> <span class="mono">{it.number}</span></div>
      <PageHead title={<><span class="mono">{it.number}</span>{it.number && it.name ? ' · ' : ''}{it.name}</>} sub={<>{[it.customer, typeLabel(it.type), designer && 'designer ' + designer, d.due && 'delivery ' + day(d.due)].filter(Boolean).join(' · ')} <DeliveryChip d={d} short />{src && <span class="faint"> · from {src.label}{it.dir ? '/' + it.dir : ''}</span>}{it.by === 'user' && <span class="faint"> · created by hand</span>}</>}>
        <select style="width:auto" value={it.phase} onChange={(e: any) => { const to = e.target.value; e.target.value = it.phase; movePhase(it, to); }} aria-label="Lifecycle phase">{db.profile.phases.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
        <button class="btn line icon" title={it.pinned ? 'Unpin' : 'Pin'} onClick={async () => { it.pinned = !it.pinned; await saveItem(it, [], ''); }}><span style={it.pinned ? 'color:var(--brass)' : ''}><Icon name="pin" /></span></button>
        <a class="btn line" href={`#/passport/${it.id}`}><Icon name="print" />Passport</a>
        <button class="btn" onClick={() => editCore(it)}><Icon name="edit" />Edit</button>
      </PageHead>
      <Tabs tabs={tabs} value={tab} onChange={t => go(`tool/${it.id}/${t}`)} />
      {tab === 'overview' && <Overview it={it} />}
      {tab === 'files' && <FilesTab it={it} />}
      {tab === 'stations' && <Stations it={it} />}
      {tab === 'bom' && <Bom it={it} />}
      {tab === 'tryout' && <Tryouts it={it} />}
      {tab === 'changes' && <Changes it={it} />}
      {tab === 'maintenance' && <Maintenance it={it} />}
      {tab === 'quotes' && <Quotes it={it} />}
      {tab === 'similar' && <Similar it={it} />}
      {tab === 'lessons' && <Lessons it={it} />}
      {tab === 'checklists' && <Checklists it={it} />}
    </div>
  );
}

// ---------------------------------------------------------------- passport (print view)

/** What stays in the toolroom: money, hours, scores and who designed it. */
const INTERNAL_ATTRS = new Set(['price', 'hoursDesign', 'hoursMake', 'hoursTryout', 'dfm', 'designer', 'delivery']);
/** Documents the press shop or the customer needs with the tool. */
const HANDOVER_CATS = new Set(['part_cad', 'part_drawing', 'strip', 'tool_drawing', 'tool_cad', 'bom', 'standard_parts', 'approval', 'measurement', 'press', 'manual', 'maintenance', 'material_cert', 'spec']);

export function Passport() {
  rev.value;
  const it = route.value.id ? db.items.get(route.value.id) : undefined;
  if (!it) return <div class="page"><Empty title="Tool not found" /></div>;
  const internal = route.value.q.get('for') === 'internal';
  const p = db.profile;
  const perf = performance(it), diff = difficulty(it, p);
  const all = db.filesOf(it.id).filter(f => f.latest !== false && !f.dup && f.state === 'ok' && f.cat !== 'temp');
  const files = internal ? all : all.filter(f => HANDOVER_CATS.has(f.cat));
  const lessons = db.lessonsOf(it.id);
  const due = maintenanceDue(it);
  const dt = downtime(it);
  const e = economy(it, db.meta.settings);
  const real = planIsReal(it);
  const SETUP = ['press', 'shutH', 'pitch', 'stripW', 'spm', 'lubricant', 'pressKN'];
  const setup = SETUP.map(id => p.attrs.find(a => a.id === id)).filter(a => a && it.attrs[a.id] !== undefined && it.attrs[a.id] !== '') as AttrDef[];
  // the press shop version shows the set-up data in a card of its own
  const attrs = p.attrs.filter(a => it.attrs[a.id] !== undefined && it.attrs[a.id] !== '' && (internal || (!INTERNAL_ATTRS.has(a.id) && a.group !== 'commercial' && !SETUP.includes(a.id))) && !(a.id === 'stations' && real));
  const wear = it.bom.filter(b => b.wear);
  const life = typeof it.attrs.lifeStrokes === 'number' ? it.attrs.lifeStrokes : 0;
  return (
    <div class="page" style="max-width:900px">
      <div class="row noprint"><a class="btn line" href={`#/tool/${it.id}`}>Back</a>
        <Seg value={internal ? 'internal' : 'customer'} options={[['customer', 'For the press shop or customer'], ['internal', 'Internal summary']]} onChange={v => go(`passport/${it.id}${v === 'internal' ? '?for=internal' : ''}`)} />
        <button class="btn" onClick={() => window.print()}><Icon name="print" />Print or save as PDF</button></div>
      <p class="muted small noprint">{internal ? 'Everything on one page, with price, hours and scores. For use inside the company.' : 'What travels with the tool: set-up data, stations, wear parts and maintenance. No price, no hours, no scores and no commercial documents.'}</p>
      <section class="card">
        <div class="card-h"><h3>{internal ? 'Tool summary, internal' : 'Tool passport'}</h3><span class="tag">{db.meta.settings.company || db.meta.name} · {today()}</span></div>
        <div class="row start" style="padding:14px;gap:18px"><div style="width:200px;flex:none"><Thumb file={coverOf(it)} icon="tool" /></div><div class="grow"><h1><span class="mono">{it.number}</span> {it.name}</h1><p class="muted">{[it.customer, typeLabel(it.type), phaseLabel(it.phase)].filter(Boolean).join(' · ')}</p><div class="row tight" style="margin-top:8px">{it.ops.map(o => <span key={o} class="chip">{opLabel(o)}</span>)}</div></div></div>
        <dl class="tb" style="margin:0">{attrs.map(a => <div key={a.id}><dt>{a.label}{it.prov[a.id]?.by === 'engine' && (a.id === 'pressKN' || a.id === 'stripW' || a.id === 'pitch' || a.id === 'util' || a.id === 'stations') ? ' (estimate)' : ''}</dt><dd>{attrText(a, it.attrs[a.id])}</dd></div>)}
          {real && <div><dt>Stations</dt><dd>{it.stations.length}</dd></div>}
          <div><dt>Strokes made</dt><dd>{it.strokes ? nf(it.strokes) + (it.strokesAt ? ` (${day(it.strokesAt)})` : '') : '–'}</dd></div><div><dt>Next regrind</dt><dd>{due ? (due.over > 0 ? `overdue by ${nf(due.over)} strokes` : `in ${nf(-due.over)} strokes`) : '–'}</dd></div>
          {life > 0 && it.strokes ? <div><dt>Guaranteed life used</dt><dd>{nf(it.strokes / life * 100)} %</dd></div> : null}
          {dt.ground > 0 && <div><dt>Ground off so far</dt><dd>{nf(dt.ground, 2)} mm</dd></div>}
          {internal && <><div><dt>Tryout loops</dt><dd>{it.tryouts.length || '–'}</dd></div><div><dt>Performance</dt><dd>{perf ? `${Math.round(perf.value)} (${perf.label})` : '–'}</dd></div><div><dt>Part difficulty</dt><dd>{Math.round(diff.value)} ({diff.label})</dd></div>
            {e.margin !== undefined && <div><dt>Margin ({e.basis})</dt><dd>{money(e.margin)} · {nf(e.marginPct, 1)} %</dd></div>}</>}</dl>
      </section>
      {!internal && setup.length > 0 && <Card title="Set-up in the press" flush><dl class="tb" style="margin:0;border-top:0">{setup.map(a => <div key={a.id}><dt>{a.label}{it.prov[a.id]?.by === 'engine' ? ' (estimate)' : ''}</dt><dd>{attrText(a, it.attrs[a.id])}</dd></div>)}</dl></Card>}
      {real ? <Card title="Stations" flush><table><tbody>{it.stations.map(s => <tr key={s.no}><td class="mono">{s.no}</td><td>{opLabel(s.op)}</td><td>{s.desc}</td><td class="num">{s.forceKN ? nf(s.forceKN, 1) + ' kN' : ''}</td></tr>)}</tbody></table></Card>
        : internal && it.stations.length > 0 ? <Card title="Stations" tag="proposal from the part model, not the designed strip" flush><table><tbody>{it.stations.map(s => <tr key={s.no}><td class="mono">{s.no}</td><td>{opLabel(s.op)}</td><td>{s.desc}</td><td class="num">{s.forceKN ? nf(s.forceKN, 1) + ' kN' : ''}</td></tr>)}</tbody></table></Card> : null}
      {wear.length > 0 && <Card title="Wear parts" tag="what to keep on the shelf" flush><table><thead><tr><th>Pos</th><th>Part</th><th class="num">Qty</th><th>Material</th><th>Supplier</th><th>Article</th><th class="num">Strokes per regrind</th></tr></thead><tbody>{wear.map(b => <tr key={b.id}><td class="mono">{b.pos}</td><td>{b.name}</td><td class="num">{b.qty}</td><td>{[b.material, b.hardness, b.coating].filter(Boolean).join(' · ')}</td><td>{b.supplier}</td><td class="mono">{b.article}</td><td class="num">{b.lifeStrokes ? nf(b.lifeStrokes) : ''}</td></tr>)}</tbody></table></Card>}
      {it.maint.length > 0 && <Card title="Maintenance history" flush><table><tbody>{it.maint.slice(-12).map(m => <tr key={m.id}><td class="mono">{day(m.date)}</td><td>{m.type}</td><td class="num">{nf(m.strokes)}</td><td>{m.component}</td><td>{m.action || m.cause}</td></tr>)}</tbody></table></Card>}
      {internal && lessons.length > 0 && <Card title="Known behaviour and lessons"><div class="stack tight">{lessons.slice(0, 12).map(l => <div key={l.id}><b>{l.title}</b>{l.body && <div class="muted small" style="white-space:pre-wrap">{l.body}</div>}</div>)}</div></Card>}
      {internal && it.changes.length > 0 && <Card title="Changes" flush><table><tbody>{it.changes.map(c => <tr key={c.id}><td class="mono">{c.no}</td><td class="mono">{day(c.date)}</td><td>{c.title}</td><td>{c.status}</td><td class="num">{nf(c.cost)}</td></tr>)}</tbody></table></Card>}
      <Card title="Documents" tag={plural(files.length, 'current file')} flush>{files.length ? <table><tbody>{files.slice(0, 60).map(f => <tr key={f.id}><td>{catLabel(f.cat)}</td><td>{f.name}</td><td class="mono">{f.rev}</td><td class="mono">{day(f.mtime)}</td></tr>)}</tbody></table> : <div class="card-b muted small">No document to hand over yet.</div>}</Card>
    </div>
  );
}
