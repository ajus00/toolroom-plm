// The tool is the product: list of tools and the record of one tool with everything that hangs on it.

import { useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { BomLine, Change, ID, Item, Lesson, MaintEvent, Milestone, Quote, Station, Tryout, TryoutIssue } from '../../core/types';
import { newId } from '../../core/types';
import type { AttrDef } from '../../core/profile';
import { completeness, difficulty, filesByPhase, maintenanceDue, performance, type Score } from '../../core/scoring';
import { estimate, type SimResult } from '../../core/similarity';
import { blankItem, db, download, go, openFile, rev, route, saveItem, similarity, toast } from '../state';
import { Bars, Card, Dial, Empty, FileRow, Icon, Kpi, PageHead, PhaseChip, ProvDot, Seg, Tabs, Thumb, ask, catLabel, coverOf, day, gotoSearch, itemTitle, matLabel, money, nf, opLabel, openForm, phaseLabel, plural, problemLabel, today, typeLabel, useSort, type FieldDef } from '../ui';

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

export function csv(rows: (string | number | boolean | undefined | null)[][]): string {
  const cell = (v: unknown) => { const s = v === undefined || v === null ? '' : String(v); return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return '\ufeffsep=;\n' + rows.map(r => r.map(cell).join(';')).join('\n');
}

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
  const { sorted, th } = useSort(rows, 'date', (i, k) => (k === 'date' ? i.end || i.updated : k === 'perf' ? perf(i) : k === 'diff' ? difficulty(i, p).value : k === 'loops' ? i.tryouts.length || undefined : k === 'files' ? db.filesOf(i.id).length : k in i ? (i as any)[k] : (i.attrs[k] as any)), true);
  const exportCsv = () => {
    const attrs = p.attrs;
    download('tools.csv', csv([['Number', 'Name', 'Customer', 'Type', 'Phase', ...attrs.map(a => a.label + (a.unit ? ` (${a.unit})` : '')), 'Tryout loops', 'Performance', 'Difficulty'],
      ...sorted.map(i => [i.number, i.name, i.customer, typeLabel(i.type), phaseLabel(i.phase), ...attrs.map(a => (a.id === 'material' ? matLabel(i.attrs[a.id]) : i.attrs[a.id])), i.tryouts.length || '', perf(i) ?? '', difficulty(i, p).value])]), 'text/csv');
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
                    {typeof it.attrs.stations === 'number' && <span class="chip">{it.attrs.stations} st</span>}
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
          <thead><tr>{th('number', 'Number')}{th('name', 'Name')}{th('customer', 'Customer')}{th('type', 'Type')}{th('phase', 'Phase')}{th('material', 'Material')}{th('thickness', 't mm', true)}{th('stations', 'Stations', true)}{th('pressKN', 'kN', true)}{th('loops', 'Loops', true)}{th('perf', 'Perf.', true)}{th('diff', 'Diff.', true)}{th('files', 'Files', true)}{th('date', 'Last file', true)}</tr></thead>
          <tbody>{sorted.map(i => { const pf = performance(i); return (
            <tr key={i.id} class="click" onClick={() => go('tool/' + i.id)}>
              <td class="mono"><b>{i.number}</b></td><td>{i.name}</td><td>{i.customer}</td><td>{typeLabel(i.type)}</td><td><PhaseChip phase={i.phase} /></td><td>{matLabel(i.attrs.material)}</td>
              <td class="num">{nf(i.attrs.thickness as number, 2)}</td><td class="num">{nf(i.attrs.stations as number)}</td><td class="num">{nf(i.attrs.pressKN as number)}</td><td class="num">{i.tryouts.length || ''}</td>
              <td class="num">{pf ? Math.round(pf.value) : ''}</td><td class="num">{Math.round(difficulty(i, p).value)}</td><td class="num">{db.filesOf(i.id).length}</td><td class="num">{day(i.end)}</td>
            </tr>); })}</tbody>
        </table></div></Card>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- record editing helpers

type ListKey = 'bom' | 'tryouts' | 'changes' | 'maint' | 'quotes' | 'stations' | 'milestones';
function editRow(it: Item, key: ListKey, what: string, fields: FieldDef[], row?: any, defaults: Record<string, any> = {}) {
  openForm({
    title: `${row ? 'Edit' : 'Add'} ${what}`, fields, wide: fields.length > 6, value: row ? { ...row } : defaults,
    onSave: async v => {
      if (row) Object.assign(row, v); else (it[key] as any[]).push({ id: newId(key[0]), ...v });
      if (key === 'stations') it.stations.sort((a, b) => a.no - b.no);
      if (key === 'tryouts') it.tryouts.sort((a, b) => a.loop - b.loop);
      await saveItem(it, key === 'stations' ? ['stations'] : [], `${it.number}: ${what} ${row ? 'changed' : 'added'}`);
    },
    onDelete: row ? async () => { (it as any)[key] = (it[key] as any[]).filter(x => x !== row); await saveItem(it, [], `${it.number}: ${what} removed`); } : undefined,
  });
}

const F = {
  station: (): FieldDef[] => [{ key: 'no', label: 'Station', type: 'number', step: 1, required: true }, { key: 'op', label: 'Operation', type: 'select', options: db.profile.ops.map(o => [o.id, o.label]), required: true }, { key: 'desc', label: 'What happens here', wide: true }, { key: 'forceKN', label: 'Force', type: 'number', unit: 'kN' }, { key: 'note', label: 'Note' }],
  bom: (): FieldDef[] => [{ key: 'pos', label: 'Position' }, { key: 'name', label: 'Name', required: true }, { key: 'qty', label: 'Quantity', type: 'number', step: 1 }, { key: 'kind', label: 'Kind', type: 'select', options: [['make', 'Made in house'], ['buy', 'Bought to drawing'], ['standard', 'Standard part']] }, { key: 'material', label: 'Material' }, { key: 'hardness', label: 'Hardness' }, { key: 'coating', label: 'Coating' }, { key: 'supplier', label: 'Supplier' }, { key: 'article', label: 'Article number' }, { key: 'cost', label: 'Cost', type: 'number', unit: db.meta.settings.currency }, { key: 'lifeStrokes', label: 'Strokes per regrind', type: 'number', step: 1000 }, { key: 'wear', label: 'Wear part', type: 'check', hint: 'tracked in maintenance' }, { key: 'note', label: 'Note', wide: true }],
  tryout: (): FieldDef[] => [{ key: 'loop', label: 'Loop number', type: 'number', step: 1, required: true }, { key: 'date', label: 'Date', type: 'date' }, { key: 'press', label: 'Press', list: db.meta.presses.map(p => p.name) }, { key: 'result', label: 'Result', type: 'select', options: [['rework', 'Rework needed'], ['approved', 'Approved'], ['open', 'Not judged yet']], required: true }, { key: 'hours', label: 'Hours spent', type: 'number', unit: 'h' }, { key: 'note', label: 'Note', type: 'textarea' }],
  issue: (): FieldDef[] => [{ key: 'problem', label: 'Problem', type: 'select', options: db.profile.problems.map(o => [o.id, o.label]), required: true }, { key: 'station', label: 'Station', type: 'number', step: 1 }, { key: 'desc', label: 'What was seen', required: true, wide: true }, { key: 'cause', label: 'Cause', wide: true }, { key: 'action', label: 'What was done', wide: true }, { key: 'solved', label: 'Solved', type: 'check' }],
  change: (): FieldDef[] => [{ key: 'no', label: 'Number' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'title', label: 'Title', required: true, wide: true }, { key: 'origin', label: 'Came from', type: 'select', options: [['customer', 'Customer'], ['internal', 'Internal'], ['tryout', 'Tryout'], ['production', 'Production']], required: true }, { key: 'status', label: 'Status', type: 'select', options: [['requested', 'Requested'], ['approved', 'Approved'], ['implemented', 'Implemented'], ['rejected', 'Rejected']], required: true }, { key: 'cost', label: 'Cost', type: 'number', unit: db.meta.settings.currency }, { key: 'days', label: 'Delay', type: 'number', unit: 'days' }, { key: 'desc', label: 'Description', type: 'textarea' }],
  maint: (): FieldDef[] => [{ key: 'date', label: 'Date', type: 'date' }, { key: 'type', label: 'Type', type: 'select', options: [['preventive', 'Preventive service'], ['regrind', 'Regrind'], ['repair', 'Repair'], ['breakdown', 'Breakdown'], ['inspection', 'Inspection'], ['modification', 'Modification']], required: true }, { key: 'strokes', label: 'Stroke counter', type: 'number', step: 1000 }, { key: 'component', label: 'Component' }, { key: 'cause', label: 'Cause', wide: true }, { key: 'action', label: 'What was done', wide: true }, { key: 'downtimeH', label: 'Downtime', type: 'number', unit: 'h' }, { key: 'cost', label: 'Cost', type: 'number', unit: db.meta.settings.currency }],
  quote: (): FieldDef[] => [{ key: 'no', label: 'Quotation number' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'price', label: 'Price', type: 'number', unit: db.meta.settings.currency }, { key: 'leadWeeks', label: 'Lead time', type: 'number', unit: 'weeks' }, { key: 'hoursDesign', label: 'Design hours', type: 'number', unit: 'h' }, { key: 'hoursMake', label: 'Manufacturing hours', type: 'number', unit: 'h' }, { key: 'hoursTryout', label: 'Tryout hours', type: 'number', unit: 'h' }, { key: 'material', label: 'Material and bought parts', type: 'number', unit: db.meta.settings.currency }, { key: 'outcome', label: 'Outcome', type: 'select', options: [['open', 'Open'], ['won', 'Won'], ['lost', 'Lost'], ['withdrawn', 'Withdrawn']], required: true }, { key: 'reason', label: 'Why won or lost', list: ['Price', 'Lead time', 'Capacity', 'Technical solution', 'Customer chose another supplier', 'Project cancelled'] }, { key: 'actualCost', label: 'Actual cost afterwards', type: 'number', unit: db.meta.settings.currency }, { key: 'actualHours', label: 'Actual hours afterwards', type: 'number', unit: 'h' }],
  milestone: (): FieldDef[] => [{ key: 'name', label: 'Milestone', required: true, list: ['Order', 'Design review', 'Design freeze', 'First tryout', 'Approval', 'Delivery'] }, { key: 'due', label: 'Planned', type: 'date' }, { key: 'done', label: 'Done', type: 'date' }],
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

export function Estimates({ results }: { results: SimResult[] }) {
  const est = estimate(results, db.meta.settings.currency);
  if (!est.length) return null;
  return (
    <div class="grid g4">
      {est.map(e => <div key={e.key} class="card kpi" title={e.cases.map(c => `${c.item.number}: ${nf(c.value, 1)} (${Math.round(c.sim * 100)} % similar)`).join('\n')}>
        <p class="lbl">{e.label}</p><b>{nf(e.value, e.value < 20 ? 1 : 0)}<small>{e.unit}</small></b><span>{e.n > 1 ? `range ${nf(e.low, e.low < 20 ? 1 : 0)} to ${nf(e.high, e.high < 20 ? 1 : 0)} over ${e.n} tools` : 'from 1 tool only'}</span>
      </div>)}
    </div>
  );
}

// ---------------------------------------------------------------- detail

function ScoreCard({ title, score, what, tone }: { title: string; score: Score | null; what: string; tone?: string }) {
  return (
    <Card title={title} tag={score ? score.label : 'not enough data'}>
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

function Overview({ it }: { it: Item }) {
  const p = db.profile;
  const diff = difficulty(it, p), perf = performance(it), comp = completeness(db, it);
  const parts = db.partsOf(it);
  const editGroup = (g: AttrDef['group'], label: string) => {
    const attrs = p.attrs.filter(a => a.group === g);
    const fields: FieldDef[] = attrs.map(a => ({ key: a.id, label: a.label, unit: a.unit, step: a.step, type: a.type === 'number' ? 'number' : a.type === 'date' ? 'date' : a.type === 'choice' ? 'select' : 'text', options: a.id === 'material' ? p.materials.map(m => [m.id, m.label] as [string, string]) : (a.choices || []).map(c => [c, c] as [string, string]) }));
    openForm({ title: `${label}: ${itemTitle(it)}`, fields, wide: true, value: { ...it.attrs }, intro: 'A value you type replaces what the scan read, and the scan will not change it again.',
      onSave: async v => { const keys: string[] = []; for (const a of attrs) if (it.attrs[a.id] !== v[a.id]) { it.attrs[a.id] = v[a.id]; keys.push(a.id); } await saveItem(it, keys); } });
  };
  return (
    <div class="cols">
      <div class="stack">
        {GROUPS.map(([g, label]) => {
          const attrs = p.attrs.filter(a => a.group === g);
          const filled = attrs.filter(a => it.attrs[a.id] !== undefined && it.attrs[a.id] !== '');
          return (
            <section key={g} class="card">
              <div class="card-h"><h3>{label}</h3><span class="tag">{filled.length} of {attrs.length}</span><span class="grow" /><button class="btn ghost sm" onClick={() => editGroup(g, label)}><Icon name="edit" size={14} />Edit</button></div>
              {filled.length ? <dl class="tb" style="margin:0;border-top:0">{filled.map(a => <div key={a.id}><dt>{a.label}</dt><dd>{attrText(a, it.attrs[a.id])}<ProvDot p={it.prov[a.id]} /></dd></div>)}</dl> : <div class="card-b muted small">Nothing recorded. Use Edit to fill in.</div>}
            </section>
          );
        })}
        <Card title="Operations" tag="what the tool does to the sheet" actions={<button class="btn ghost sm" onClick={() => editCore(it)}><Icon name="edit" size={14} />Edit</button>}>
          {it.ops.length ? <div class="row tight">{it.ops.map(o => <button key={o} class="chip btnlike" onClick={() => gotoSearch('op:' + o)}>{opLabel(o)}</button>)}<ProvDot p={it.prov.ops} /></div> : <p class="muted small">No operations recorded.</p>}
        </Card>
        <Card title="Milestones" actions={<button class="btn ghost sm" onClick={() => editRow(it, 'milestones', 'milestone', F.milestone())}><Icon name="plus" size={14} />Add</button>} flush>
          {it.milestones.length ? <table><tbody>{it.milestones.map((m: Milestone) => <tr key={m.id} class="click" onClick={() => editRow(it, 'milestones', 'milestone', F.milestone(), m)}><td>{m.name}</td><td class="mono">{m.due ? 'planned ' + day(m.due) : ''}</td><td class="mono">{m.done ? 'done ' + day(m.done) : ''}</td><td class="right">{m.done ? <span class="chip good">done</span> : m.due && m.due < today() ? <span class="chip bad">late</span> : <span class="chip">open</span>}</td></tr>)}</tbody></table> : <div class="card-b muted small">Dates are read from order and approval documents when the scan finds them.</div>}
        </Card>
        {it.notes && <Card title="Notes"><p style="white-space:pre-wrap">{it.notes}</p></Card>}
      </div>
      <div class="stack">
        <div class="card"><Thumb file={coverOf(it)} icon="tool" /></div>
        <ScoreCard title="Performance" score={perf} what="How the tool behaved: tryout loops, open issues, breakdowns and downtime. Reuse concepts from tools that score well." />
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

function Stations({ it }: { it: Item }) {
  const total = it.stations.reduce((s, x) => s + (x.forceKN || 0), 0);
  return (
    <Card title="Station plan" tag={it.prov.stationPlan?.by === 'engine' ? 'first proposal from the part geometry' : undefined} actions={<button class="btn sm" onClick={() => editRow(it, 'stations', 'station', F.station(), undefined, { no: it.stations.length + 1 })}><Icon name="plus" size={14} />Add station</button>} flush>
      {it.stations.length ? <>
        <div class="row tight" style="padding:14px;overflow-x:auto;flex-wrap:nowrap">{it.stations.map((s: Station) => <div key={s.no} class="card" style="flex:none;width:118px;padding:8px 10px;cursor:pointer" onClick={() => editRow(it, 'stations', 'station', F.station(), s)}><div class="mono faint small">St {s.no}</div><div style="font-weight:600;font-size:.8125rem">{opLabel(s.op)}</div>{s.forceKN ? <div class="mono small">{nf(s.forceKN, 1)} kN</div> : null}</div>)}</div>
        <div class="scroll"><table><thead><tr><th>Station</th><th>Operation</th><th>Description</th><th class="num">Force kN</th><th>Note</th></tr></thead>
          <tbody>{it.stations.map((s: Station) => <tr key={s.no} class="click" onClick={() => editRow(it, 'stations', 'station', F.station(), s)}><td class="mono">{s.no}</td><td>{opLabel(s.op)}</td><td>{s.desc}</td><td class="num">{nf(s.forceKN, 1)}</td><td>{s.note}</td></tr>)}
            {total > 0 && <tr><td colSpan={3} class="muted">Sum of station forces</td><td class="num"><b>{nf(total, 0)}</b></td><td /></tr>}</tbody></table></div>
        {it.prov.stationPlan?.by === 'engine' && <p class="note" style="margin:14px">This plan was proposed by the Sheet Metal Feasibility Checker from the part model. It is a starting point for a quotation, not the designed strip. Edit any station and the plan becomes yours.</p>}
      </> : <Empty icon="layers" title="No station plan"><p>Add the stations by hand, or scan a part model and a first plan is proposed from the geometry.</p></Empty>}
    </Card>
  );
}

function Bom({ it }: { it: Item }) {
  const cost = it.bom.reduce((s, b) => s + (b.cost || 0) * (b.qty || 1), 0);
  const exp = () => download(`${it.number || 'tool'}-bom.csv`, csv([['Pos', 'Name', 'Qty', 'Kind', 'Material', 'Hardness', 'Coating', 'Supplier', 'Article', 'Wear part', 'Cost'], ...it.bom.map(b => [b.pos, b.name, b.qty, b.kind, b.material, b.hardness, b.coating, b.supplier, b.article, b.wear ? 'yes' : '', b.cost])]), 'text/csv');
  return (
    <Card title="Bill of materials" tag={`${plural(it.bom.length, 'line')}${cost ? ' · ' + money(cost) : ''}`} actions={<>{it.bom.length > 0 && <button class="btn line sm" onClick={exp}><Icon name="download" size={14} />CSV</button>}<button class="btn sm" onClick={() => editRow(it, 'bom', 'component', F.bom(), undefined, { qty: 1, kind: 'make' })}><Icon name="plus" size={14} />Add</button></>} flush>
      {it.bom.length ? <div class="scroll"><table><thead><tr><th>Pos</th><th>Name</th><th class="num">Qty</th><th>Kind</th><th>Material</th><th>Hardness</th><th>Coating</th><th>Supplier</th><th>Article</th><th class="num">Cost</th></tr></thead>
        <tbody>{it.bom.map((b: BomLine) => <tr key={b.id} class="click" onClick={() => editRow(it, 'bom', 'component', F.bom(), b)}><td class="mono">{b.pos}</td><td>{b.name} {b.wear && <span class="chip brass">wear part</span>}</td><td class="num">{b.qty}</td><td>{b.kind}</td><td>{b.material}</td><td>{b.hardness}</td><td>{b.coating}</td><td>{b.supplier}</td><td class="mono">{b.article}</td><td class="num">{nf(b.cost)}</td></tr>)}</tbody></table></div>
        : <Empty icon="table" title="No bill of materials"><p>It is read from a spreadsheet with columns such as position, name, quantity and material, or entered here.</p></Empty>}
    </Card>
  );
}

function Tryouts({ it }: { it: Item }) {
  const toLesson = (t: Tryout, i: TryoutIssue) => editLesson(null, { title: `${problemLabel(i.problem)}: ${i.desc}`.slice(0, 140), body: [i.cause && 'Cause: ' + i.cause, i.action && 'Action: ' + i.action].filter(Boolean).join('\n'), kind: i.solved ? 'solution' : 'problem', origin: 'tryout', problems: [i.problem], ops: it.stations.filter(s => s.no === i.station).map(s => s.op), materials: typeof it.attrs.material === 'string' ? [it.attrs.material] : [], item: it.id, station: i.station });
  const addIssue = (t: Tryout, row?: TryoutIssue) => openForm({ title: `${row ? 'Edit' : 'Add'} issue, loop ${t.loop}`, fields: F.issue(), wide: true, value: row ? { ...row } : {},
    onSave: async v => { if (row) Object.assign(row, v); else t.issues.push({ id: newId('i'), ...(v as any) }); await saveItem(it, [], `${it.number}: tryout issue ${row ? 'changed' : 'added'}`); },
    onDelete: row ? async () => { t.issues = t.issues.filter(x => x !== row); await saveItem(it, [], `${it.number}: tryout issue removed`); } : undefined });
  return (
    <div class="stack">
      <div class="row between"><p class="muted" style="max-width:70ch">Each test loop with what was seen, why, and what was done. This is the knowledge that usually stays in a designer's head; here it becomes searchable and shows up on similar tools.</p><button class="btn" onClick={() => editRow(it, 'tryouts', 'tryout loop', F.tryout(), undefined, { loop: (it.tryouts[it.tryouts.length - 1]?.loop || 0) + 1, date: today(), result: 'rework', issues: [] })}><Icon name="plus" />Add loop</button></div>
      {!it.tryouts.length && <Card><Empty icon="refresh" title="No tryout loop recorded" /></Card>}
      {it.tryouts.map((t: Tryout) => (
        <Card key={t.id} title={`Loop ${t.loop}`} tag={[day(t.date), t.press, t.hours ? t.hours + ' h' : ''].filter(Boolean).join(' · ')} actions={<><span class={'chip ' + (t.result === 'approved' ? 'good' : t.result === 'rework' ? 'warn' : '')}>{t.result === 'approved' ? 'Approved' : t.result === 'rework' ? 'Rework' : 'Open'}</span><button class="btn ghost sm" onClick={() => addIssue(t)}><Icon name="plus" size={14} />Issue</button><button class="btn ghost sm" onClick={() => editRow(it, 'tryouts', 'tryout loop', F.tryout(), t)}><Icon name="edit" size={14} /></button></>} flush>
          {t.issues.length ? <div class="scroll"><table><thead><tr><th>Problem</th><th class="num">St</th><th>What was seen</th><th>Cause</th><th>Action</th><th /><th /></tr></thead>
            <tbody>{t.issues.map(i => <tr key={i.id} class="click" onClick={() => addIssue(t, i)}><td><span class="chip brass">{problemLabel(i.problem)}</span></td><td class="num">{i.station}</td><td>{i.desc}</td><td>{i.cause}</td><td>{i.action}</td><td>{i.solved === true ? <span class="chip good">solved</span> : i.solved === false ? <span class="chip bad">open</span> : null}</td><td><button class="btn ghost sm" title="Save as a lesson" onClick={(e: Event) => { e.stopPropagation(); toLesson(t, i); }}><Icon name="bulb" size={14} /></button></td></tr>)}</tbody></table></div>
            : <div class="card-b muted small">No issues written down for this loop.</div>}
          {t.note && <p class="card-b muted">{t.note}</p>}
          {t.files && t.files.length > 0 && <div class="list" style="border-top:1px solid var(--line-2)">{t.files.map(id => db.files.get(id)).filter(Boolean).map(f => <FileRow key={f!.id} f={f!} />)}</div>}
        </Card>
      ))}
    </div>
  );
}

function Changes({ it }: { it: Item }) {
  const cost = it.changes.reduce((s, c) => s + (c.cost || 0), 0);
  return (
    <Card title="Engineering changes" tag={`${plural(it.changes.length, 'change')}${cost ? ' · ' + money(cost) : ''}`} actions={<button class="btn sm" onClick={() => editRow(it, 'changes', 'change', F.change(), undefined, { date: today(), origin: 'customer', status: 'requested' })}><Icon name="plus" size={14} />Add</button>} flush>
      {it.changes.length ? <div class="scroll"><table><thead><tr><th>No</th><th>Date</th><th>Title</th><th>From</th><th>Status</th><th class="num">Cost</th><th class="num">Days</th></tr></thead>
        <tbody>{it.changes.map((c: Change) => <tr key={c.id} class="click" onClick={() => editRow(it, 'changes', 'change', F.change(), c)}><td class="mono">{c.no}</td><td class="mono">{day(c.date)}</td><td>{c.title}</td><td>{c.origin}</td><td><span class={'chip ' + (c.status === 'implemented' ? 'good' : c.status === 'rejected' ? 'bad' : 'warn')}>{c.status}</span></td><td class="num">{nf(c.cost)}</td><td class="num">{c.days}</td></tr>)}</tbody></table></div>
        : <Empty icon="edit" title="No change recorded"><p>Late changes are the most common reason a tool project overruns. Log them with cost and delay so the next quotation can price the risk.</p></Empty>}
    </Card>
  );
}

function Maintenance({ it }: { it: Item }) {
  const due = maintenanceDue(it);
  const downtime = it.maint.reduce((s, m) => s + (m.downtimeH || 0), 0);
  const cost = it.maint.reduce((s, m) => s + (m.cost || 0), 0);
  const setStrokes = () => openForm({ title: 'Stroke counter', fields: [{ key: 'strokes', label: 'Strokes made so far', type: 'number', step: 1000 }, { key: 'regrindEvery', label: 'Planned regrind interval', type: 'number', unit: 'strokes', step: 1000, hint: 'leave empty to use the average of past regrinds' }], value: { strokes: it.strokes, regrindEvery: it.attrs.regrindEvery },
    onSave: async v => { it.strokes = v.strokes; it.attrs.regrindEvery = v.regrindEvery; await saveItem(it, ['regrindEvery'], `${it.number}: stroke counter ${nf(v.strokes)}`); } });
  return (
    <div class="stack">
      <div class="grid g4">
        <Kpi label="Stroke counter" value={it.strokes ? nf(it.strokes) : '–'} note="click to update" onClick={setStrokes} />
        <Kpi label="Since last regrind" value={due ? nf(due.since) : '–'} note={due ? `planned every ${nf(due.interval)}` : 'needs a regrind with a stroke count'} />
        <Kpi label="Downtime" value={nf(downtime, 1)} unit="h" note={`${it.maint.filter(m => m.type === 'breakdown').length} breakdowns`} />
        <Kpi label="Maintenance cost" value={nf(cost)} unit={db.meta.settings.currency} note={plural(it.maint.length, 'event')} />
      </div>
      {due && <div class={'note ' + (due.over > 0 ? 'bad' : 'good')}>{due.over > 0 ? `Regrind is overdue by ${nf(due.over)} strokes.` : `${nf(-due.over)} strokes left until the next planned regrind.`}<div class="meter" style="margin-top:8px"><i style={`width:${Math.min(100, due.since / due.interval * 100)}%;background:var(--${due.over > 0 ? 'bad' : 'good'})`} /></div></div>}
      <Card title="Maintenance log" actions={<button class="btn sm" onClick={() => editRow(it, 'maint', 'maintenance event', F.maint(), undefined, { date: today(), type: 'preventive', strokes: it.strokes })}><Icon name="plus" size={14} />Add event</button>} flush>
        {it.maint.length ? <div class="scroll"><table><thead><tr><th>Date</th><th>Type</th><th class="num">Strokes</th><th>Component</th><th>Cause</th><th>Action</th><th class="num">Down h</th><th class="num">Cost</th></tr></thead>
          <tbody>{[...it.maint].reverse().map((m: MaintEvent) => <tr key={m.id} class="click" onClick={() => editRow(it, 'maint', 'maintenance event', F.maint(), m)}><td class="mono">{day(m.date)}</td><td><span class={'chip ' + (m.type === 'breakdown' ? 'bad' : m.type === 'repair' ? 'warn' : '')}>{m.type}</span></td><td class="num">{nf(m.strokes)}</td><td>{m.component}</td><td>{m.cause}</td><td>{m.action}</td><td class="num">{nf(m.downtimeH, 1)}</td><td class="num">{nf(m.cost)}</td></tr>)}</tbody></table></div>
          : <Empty icon="wrench" title="No maintenance recorded"><p>Read from a maintenance log spreadsheet when one is found, or entered here after each service.</p></Empty>}
      </Card>
    </div>
  );
}

function Quotes({ it }: { it: Item }) {
  return (
    <Card title="Quotations" actions={<button class="btn sm" onClick={() => editRow(it, 'quotes', 'quotation', F.quote(), undefined, { date: today(), outcome: 'open', currency: db.meta.settings.currency })}><Icon name="plus" size={14} />Add</button>} flush>
      {it.quotes.length ? <div class="scroll"><table><thead><tr><th>No</th><th>Date</th><th class="num">Price</th><th class="num">Design h</th><th class="num">Make h</th><th class="num">Tryout h</th><th>Outcome</th><th>Reason</th><th class="num">Actual cost</th><th class="num">Deviation</th><th /></tr></thead>
        <tbody>{it.quotes.map((q: Quote) => <tr key={q.id} class="click" onClick={() => editRow(it, 'quotes', 'quotation', F.quote(), q)}><td class="mono">{q.no}</td><td class="mono">{day(q.date)}</td><td class="num">{money(q.price, q.currency)}</td><td class="num">{nf(q.hoursDesign)}</td><td class="num">{nf(q.hoursMake)}</td><td class="num">{nf(q.hoursTryout)}</td>
          <td><span class={'chip ' + (q.outcome === 'won' ? 'good' : q.outcome === 'lost' ? 'bad' : 'brass')}>{q.outcome}</span></td><td>{q.reason}</td><td class="num">{nf(q.actualCost)}</td><td class="num">{q.price && q.actualCost ? `${q.actualCost > q.price ? '+' : ''}${nf((q.actualCost - q.price) / q.price * 100, 1)} %` : ''}</td>
          <td>{q.file && <button class="btn ghost sm" onClick={(e: Event) => { e.stopPropagation(); openFile.value = q.file!; }}><Icon name="file" size={14} /></button>}</td></tr>)}</tbody></table></div>
        : <Empty icon="quote" title="No quotation recorded" />}
      <p class="card-b muted small">Fill in the actual cost when the job is finished. The difference to the quoted price is the feedback that makes the next estimate better.</p>
    </Card>
  );
}

function Checklists({ it }: { it: Item }) {
  const lists = db.profile.checklists;
  const toggle = async (listId: string, id: string) => {
    const cur = it.checks[listId] || [];
    const st = cur.find(c => c.id === id);
    if (st) { st.done = !st.done; st.at = Date.now(); } else cur.push({ id, done: true, at: Date.now() });
    it.checks[listId] = cur;
    await saveItem(it, [], '');
  };
  return (
    <div class="grid g2">
      {lists.map(l => {
        const st = it.checks[l.id] || [];
        const done = l.items.filter(i => st.find(s => s.id === i.id)?.done).length;
        return (
          <Card key={l.id} title={l.label} tag={`${done} of ${l.items.length} · ${phaseLabel(l.phase)}`}>
            <div class="meter" style="margin-bottom:8px"><i style={`width:${done / l.items.length * 100}%`} /></div>
            {l.items.map(i => { const on = !!st.find(s => s.id === i.id)?.done; return <label key={i.id} class={'check' + (on ? ' done' : '')}><input type="checkbox" checked={on} onChange={() => toggle(l.id, i.id)} /><div><span>{i.text}</span>{i.why && <div class="hint">{i.why}</div>}</div></label>; })}
            <p class="faint small" style="margin-top:8px">Source: {l.source}</p>
          </Card>
        );
      })}
    </div>
  );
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
  const res = similarity().similar(it.id, { limit: 8 });
  return (
    <div class="stack">
      <p class="muted" style="max-width:76ch">Tools ranked by how alike the job is: material, thickness, part size, bends, holes, drawn shape, stations, press force, type and operations. Each attribute counts with a weight you can change in Settings. Open a row to see what matched.</p>
      {res.length > 0 && <Estimates results={res} />}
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
  const tabs = [{ id: 'overview', label: 'Overview' }, { id: 'files', label: 'Files', n: nFiles }, { id: 'stations', label: 'Stations', n: it.stations.length }, { id: 'bom', label: 'Bill of materials', n: it.bom.length }, { id: 'tryout', label: 'Tryout', n: it.tryouts.length }, { id: 'changes', label: 'Changes', n: it.changes.length }, { id: 'maintenance', label: 'Maintenance', n: it.maint.length }, { id: 'quotes', label: 'Quotations', n: it.quotes.length }, { id: 'similar', label: 'Similar tools' }, { id: 'lessons', label: 'Lessons', n: db.lessonsOf(it.id).length }, { id: 'checklists', label: 'Checklists' }];
  const src = it.src ? db.sources.get(it.src) : undefined;
  return (
    <div class="page">
      <div class="small"><a href="#/tools">{db.profile.item.many}</a> <span class="faint">/</span> <span class="mono">{it.number}</span></div>
      <PageHead title={<><span class="mono">{it.number}</span>{it.number && it.name ? ' · ' : ''}{it.name}</>} sub={<>{[it.customer, typeLabel(it.type)].filter(Boolean).join(' · ')}{src && <span class="faint"> · from {src.label}{it.dir ? '/' + it.dir : ''}</span>}{it.by === 'user' && <span class="faint"> · created by hand</span>}</>}>
        <select style="width:auto" value={it.phase} onChange={async (e: any) => { it.phase = e.target.value; await saveItem(it, ['phase'], `${it.number}: phase set to ${phaseLabel(it.phase)}`); }} aria-label="Lifecycle phase">{db.profile.phases.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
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

export function Passport() {
  rev.value;
  const it = route.value.id ? db.items.get(route.value.id) : undefined;
  if (!it) return <div class="page"><Empty title="Tool not found" /></div>;
  const p = db.profile;
  const perf = performance(it), diff = difficulty(it, p);
  const files = db.filesOf(it.id).filter(f => f.latest !== false && !f.dup && f.state === 'ok' && f.cat !== 'temp');
  const lessons = db.lessonsOf(it.id);
  const due = maintenanceDue(it);
  return (
    <div class="page" style="max-width:900px">
      <div class="row noprint"><a class="btn line" href={`#/tool/${it.id}`}>Back</a><button class="btn" onClick={() => window.print()}><Icon name="print" />Print or save as PDF</button><span class="muted small">One page that travels with the tool: to the press shop, the customer or the next owner.</span></div>
      <section class="card">
        <div class="card-h"><h3>Tool passport</h3><span class="tag">{db.meta.settings.company || db.meta.name} · {today()}</span></div>
        <div class="row start" style="padding:14px;gap:18px"><div style="width:200px;flex:none"><Thumb file={coverOf(it)} icon="tool" /></div><div class="grow"><h1><span class="mono">{it.number}</span> {it.name}</h1><p class="muted">{[it.customer, typeLabel(it.type), phaseLabel(it.phase)].filter(Boolean).join(' · ')}</p><div class="row tight" style="margin-top:8px">{it.ops.map(o => <span key={o} class="chip">{opLabel(o)}</span>)}</div></div></div>
        <dl class="tb" style="margin:0">{p.attrs.filter(a => it.attrs[a.id] !== undefined && it.attrs[a.id] !== '').map(a => <div key={a.id}><dt>{a.label}</dt><dd>{attrText(a, it.attrs[a.id])}</dd></div>)}
          <div><dt>Strokes made</dt><dd>{it.strokes ? nf(it.strokes) : '–'}</dd></div><div><dt>Next regrind</dt><dd>{due ? (due.over > 0 ? 'overdue' : `in ${nf(-due.over)} strokes`) : '–'}</dd></div>
          <div><dt>Tryout loops</dt><dd>{it.tryouts.length || '–'}</dd></div><div><dt>Performance</dt><dd>{perf ? `${Math.round(perf.value)} (${perf.label})` : '–'}</dd></div><div><dt>Part difficulty</dt><dd>{Math.round(diff.value)} ({diff.label})</dd></div></dl>
      </section>
      {it.stations.length > 0 && <Card title="Stations" flush><table><tbody>{it.stations.map(s => <tr key={s.no}><td class="mono">{s.no}</td><td>{opLabel(s.op)}</td><td>{s.desc}</td><td class="num">{s.forceKN ? nf(s.forceKN, 1) + ' kN' : ''}</td></tr>)}</tbody></table></Card>}
      {it.bom.filter(b => b.wear).length > 0 && <Card title="Wear parts" flush><table><tbody>{it.bom.filter(b => b.wear).map(b => <tr key={b.id}><td class="mono">{b.pos}</td><td>{b.name}</td><td>{b.material}</td><td>{b.hardness}</td><td>{b.coating}</td><td class="num">{b.lifeStrokes ? nf(b.lifeStrokes) + ' strokes' : ''}</td></tr>)}</tbody></table></Card>}
      {it.maint.length > 0 && <Card title="Maintenance history" flush><table><tbody>{it.maint.slice(-12).map(m => <tr key={m.id}><td class="mono">{day(m.date)}</td><td>{m.type}</td><td class="num">{nf(m.strokes)}</td><td>{m.component}</td><td>{m.action || m.cause}</td></tr>)}</tbody></table></Card>}
      {lessons.length > 0 && <Card title="Known behaviour and lessons"><div class="stack tight">{lessons.slice(0, 12).map(l => <div key={l.id}><b>{l.title}</b>{l.body && <div class="muted small" style="white-space:pre-wrap">{l.body}</div>}</div>)}</div></Card>}
      <Card title="Documents" tag={plural(files.length, 'current file')} flush><table><tbody>{files.slice(0, 60).map(f => <tr key={f.id}><td>{catLabel(f.cat)}</td><td>{f.name}</td><td class="mono">{f.rev}</td><td class="mono">{day(f.mtime)}</td></tr>)}</tbody></table></Card>
    </div>
  );
}
