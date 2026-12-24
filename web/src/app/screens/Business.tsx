// Running the business side: the lifecycle board with its delivery list, quotations with a new-inquiry assistant, and maintenance.

import { useState } from 'preact/hooks';
import type { Item, Quote } from '../../core/types';
import { deliveryState, difficulty, downtime, economy, figures, forceFactor, maintenanceDue, openIssues, performance, type Period } from '../../core/scoring';
import { estimate, type SimProfile } from '../../core/similarity';
import { pressFit } from '../../core/calc';
import { newId } from '../../core/types';
import { runStep } from '../env';
import { blankItem, db, download, fail, go, planDay, rev, route, saveItem, similarity, toast, userName } from '../state';
import { Bars, Card, Dial, Empty, Fields, Icon, Kpi, PageHead, PhaseChip, Seg, cleanForm, day, daysBetween, itemTitle, matLabel, money, nf, phaseLabel, plural, problemLabel, toCsv, today, typeLabel, useSort, type FieldDef } from '../ui';
import { DeliveryChip, Estimates, LessonRow, SimilarList, movePhase, stationCount } from './Tools';

// ---------------------------------------------------------------- board

const RUNNING = ['design', 'build', 'tryout', 'approved'];
type BoardView = 'board' | 'delivery' | 'issues';

export function Board() {
  rev.value;
  const p = db.profile;
  const [over, setOver] = useState('');
  const [closed, setClosed] = useState(false);
  const [all, setAll] = useState(false);
  const view = (route.value.q.get('view') as BoardView) || 'board';
  const t0 = planDay();
  const items = [...db.items.values()].filter(i => !i.archived);
  const phases = p.phases.filter(ph => closed || !ph.terminal);
  const designer = (it: Item) => (typeof it.attrs.designer === 'string' ? it.attrs.designer : '');
  const waiting = (it: Item) => it.changes.filter(c => c.status === 'requested').length;
  const head = (
    <PageHead title="Lifecycle board" sub={view === 'board' ? 'Every tool by the phase it is in. Drag a card to move it. The scan sets the phase from the documents it finds; a phase you set by hand is kept.' : view === 'delivery' ? 'The running tools in the order they are promised. Planned dates come from the order confirmation and the time plan; a date you type on the tool is kept.' : 'Every tryout issue that is not solved, across all tools, with who has it and for when.'}>
      <Seg value={view} options={[['board', 'Board'], ['delivery', 'Delivery list'], ['issues', 'Open issues']]} onChange={v => go(v === 'board' ? 'board' : 'board?view=' + v)} />
      {view === 'board' && <label class="check" style="padding:0"><input type="checkbox" checked={closed} onChange={(e: any) => setClosed(e.target.checked)} /><span>Show retired and lost</span></label>}
      {view === 'delivery' && <label class="check" style="padding:0"><input type="checkbox" checked={all} onChange={(e: any) => setAll(e.target.checked)} /><span>Also delivered tools</span></label>}
    </PageHead>
  );
  const demoNote = t0.demo ? <p class="note info">The demo company ends in December 2024. Days are counted from {day(t0.day)}, the day after its newest file, not from today.</p> : null;
  if (!items.length) return <div class="page">{head}<Card><Empty icon="board" title="No tools yet"><a class="btn" href="#/sources">Add a folder</a></Empty></Card></div>;

  if (view === 'delivery') {
    const rows = items.filter(it => (all ? !['inquiry', 'quoted', 'lost'].includes(it.phase) : RUNNING.includes(it.phase))).map(it => ({ it, d: deliveryState(it, t0.day) })).filter(x => all || x.d.state !== 'done')
      .sort((a, b) => (a.d.due || '9999').localeCompare(b.d.due || '9999'));
    const late = rows.filter(r => r.d.state === 'late').length, risk = rows.filter(r => r.d.state === 'risk').length, soon = rows.filter(r => r.d.state === 'soon').length, none = rows.filter(r => r.d.state === 'none').length;
    const exp = () => download('delivery-list.csv', toCsv([['Tool', 'Name', 'Customer', 'Phase', 'Designer', 'Promised', 'Days left', 'Status', 'Ready', 'Step behind', 'Planned for', 'Next step', 'Open tryout issues', 'Changes to decide'],
      ...rows.map(({ it, d }) => [it.number, it.name, it.customer, phaseLabel(it.phase), designer(it), d.due, d.state === 'done' ? '' : d.daysLeft, d.state, d.done, d.behind?.name, d.behind?.due, d.next ? `${d.next.name}${d.next.due ? ' ' + d.next.due : ''}` : '', openIssues(it).length || '', waiting(it) || ''])]), 'text/csv');
    return (
      <div class="page">
        {head}
        {demoNote}
        <div class="grid g4">
          <Kpi label="Late" value={nf(late)} note="past the promised delivery date" />
          <Kpi label="At risk" value={nf(risk)} note="an earlier step is behind its plan" />
          <Kpi label="Due in 14 days" value={nf(soon)} />
          <Kpi label="No promised date" value={nf(none)} note={none ? 'file the order confirmation, or type the date' : 'every running tool has one'} />
        </div>
        <Card title="Delivery list" tag={`${plural(rows.length, 'tool')} · as of ${day(t0.day)}`} actions={<><button class="btn line sm noprint" onClick={() => window.print()}><Icon name="print" size={14} />Print</button><button class="btn line sm noprint" onClick={exp}><Icon name="download" size={14} />CSV</button></>} flush>
          {rows.length ? <div class="scroll"><table><thead><tr><th>Tool</th><th>Customer</th><th>Phase</th><th>Designer</th><th>Promised</th><th class="num">Days left</th><th>Status</th><th>Next step</th><th class="num">Open issues</th><th class="num">Changes to decide</th></tr></thead>
            <tbody>{rows.map(({ it, d }) => <tr key={it.id} class="click" onClick={() => go('tool/' + it.id)}><td><b class="mono">{it.number}</b> {it.name}</td><td>{it.customer}</td><td><PhaseChip phase={it.phase} /></td><td>{designer(it)}</td><td class="mono nowrap">{day(d.due)}</td>
              <td class="num" style={d.state === 'late' ? 'color:var(--bad);font-weight:600' : ''}>{d.state === 'done' || d.daysLeft === undefined ? '' : d.daysLeft}</td><td>{d.state === 'none' ? <span class="faint small">no date</span> : <DeliveryChip d={d} />}</td>
              <td class="small">{d.behind ? <span style="color:var(--bad)">{d.behind.name}, planned {day(d.behind.due)}</span> : d.next ? `${d.next.name}${d.next.due ? ', ' + day(d.next.due) : ''}` : ''}</td><td class="num">{openIssues(it).length || ''}</td><td class="num">{waiting(it) || ''}</td></tr>)}</tbody></table></div>
            : <Empty icon="check" title="No running tool"><p>Tools in design, manufacture, tryout or approved and not yet delivered are listed here.</p></Empty>}
        </Card>
      </div>
    );
  }

  if (view === 'issues') {
    const rows = items.filter(it => !['lost', 'retired'].includes(it.phase)).flatMap(it => openIssues(it).map(x => ({ it, ...x }))).sort((a, b) => (a.issue.due || '9999').localeCompare(b.issue.due || '9999') || a.it.number.localeCompare(b.it.number));
    const past = rows.filter(r => r.issue.due && r.issue.due < t0.day).length, noOwner = rows.filter(r => !r.issue.owner).length;
    const exp = () => download('open-tryout-issues.csv', toCsv([['Tool', 'Name', 'Customer', 'Loop', 'Loop date', 'Problem', 'Station', 'What was seen', 'Cause', 'Action', 'Who', 'Promised for'], ...rows.map(({ it, loop, issue }) => [it.number, it.name, it.customer, loop.loop, loop.date, problemLabel(issue.problem), issue.station, issue.desc, issue.cause, issue.action, issue.owner, issue.due])]), 'text/csv');
    return (
      <div class="page">
        {head}
        {demoNote}
        <div class="grid g4">
          <Kpi label="Open issues" value={nf(rows.length)} note={`on ${plural(new Set(rows.map(r => r.it.id)).size, 'tool')}`} />
          <Kpi label="Past the promised date" value={nf(past)} />
          <Kpi label="Nobody named" value={nf(noOwner)} note={noOwner ? 'open the issue and say who has it' : 'every issue has a name'} />
          <Kpi label="No date" value={nf(rows.filter(r => !r.issue.due).length)} />
        </div>
        <Card title="Open tryout issues" tag="oldest promise first" actions={<><button class="btn line sm noprint" onClick={() => window.print()}><Icon name="print" size={14} />Print</button><button class="btn line sm noprint" onClick={exp}><Icon name="download" size={14} />CSV</button></>} flush>
          {rows.length ? <div class="scroll"><table><thead><tr><th>Tool</th><th>Loop</th><th>Problem</th><th class="num">St</th><th>What was seen</th><th>Action</th><th>Who</th><th>By</th></tr></thead>
            <tbody>{rows.map(({ it, loop, issue }) => <tr key={issue.id} class="click" onClick={() => go(`tool/${it.id}/tryout`)}><td><b class="mono">{it.number}</b><div class="faint small ell">{it.customer}</div></td><td class="nowrap">{loop.loop}<div class="faint small mono">{day(loop.date)}</div></td><td><span class="chip brass">{problemLabel(issue.problem)}</span></td><td class="num">{issue.station}</td><td>{issue.desc}</td><td>{issue.action || <span class="faint">none written</span>}</td><td>{issue.owner || <span class="faint">nobody</span>}</td><td class="mono nowrap" style={issue.due && issue.due < t0.day ? 'color:var(--bad);font-weight:600' : ''}>{day(issue.due)}</td></tr>)}</tbody></table></div>
            : <Empty icon="check" title="No open tryout issue"><p>An issue is open when its loop was not approved and it is not marked solved. Issues of a loop before an approved one count as closed.</p></Empty>}
        </Card>
      </div>
    );
  }

  return (
    <div class="page" style="max-width:none">
      {head}
      {demoNote}
      <div class="kanban">
        {phases.map(ph => {
          const list = items.filter(i => i.phase === ph.id).map(it => ({ it, d: deliveryState(it, t0.day) })).sort((a, b) => (RUNNING.includes(ph.id) ? (a.d.due || '9999').localeCompare(b.d.due || '9999') : 0) || ((b.it.end || b.it.updated) - (a.it.end || a.it.updated)));
          return (
            <div key={ph.id} class={'lane' + (over === ph.id ? ' over' : '')} title={ph.desc}
              onDragOver={(e: DragEvent) => { e.preventDefault(); setOver(ph.id); }} onDragLeave={() => setOver('')}
              onDrop={(e: DragEvent) => { e.preventDefault(); setOver(''); const it = db.items.get(e.dataTransfer?.getData('text/plain') || ''); if (it) movePhase(it, ph.id); }}>
              <h3><span>{ph.label}</span><span class="mono faint">{list.length}</span></h3>
              {list.map(({ it, d }) => {
                const open = openIssues(it).length, ecr = waiting(it), n = stationCount(it);
                const live = RUNNING.includes(it.phase);
                return (
                  <div key={it.id} class="kcard" draggable onDragStart={(e: DragEvent) => e.dataTransfer?.setData('text/plain', it.id)} onClick={() => go('tool/' + it.id)}>
                    <div class="row tight between"><b class="mono">{it.number}</b>{it.pinned && <span style="color:var(--brass)"><Icon name="pin" size={14} /></span>}</div>
                    <div class="ell">{it.name}</div><div class="faint small ell">{[it.customer, designer(it)].filter(Boolean).join(' · ')}</div>
                    {live && d.due && d.state !== 'done' && <div class="small faint">delivery <span class="mono">{day(d.due)}</span></div>}
                    <div class="row tight">{n > 0 && <span class="chip">{n} st</span>}{it.tryouts.length > 0 && <span class="chip">{plural(it.tryouts.length, 'loop')}</span>}{open > 0 && <span class="chip bad">{open} open</span>}{ecr > 0 && <span class="chip warn">{ecr} ECR open</span>}<DeliveryChip d={d} short /></div>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- quotations

export function QuotesPage() {
  rev.value;
  const t0 = planDay();
  const set = db.meta.settings;
  const [per, setPer] = useState('all');
  const yearsAll = figures(db).years;
  const period: Period = per === 'all' ? {} : per === '12m' ? { from: new Date(t0.ms - 365 * 86400000).toISOString().slice(0, 10), to: t0.day } : { from: per + '-01-01', to: per + '-12-31' };
  const fg = figures(db, period);
  const inP = (d?: string) => (!period.from || (!!d && d >= period.from)) && (!period.to || (!!d && d <= period.to));
  const rows = [...db.items.values()].filter(it => !it.archived).flatMap(it => it.quotes.map(q => ({ it, q, e: economy(it, set, q) }))).filter(r => inP(r.q.date));
  const cm = (r: typeof rows[number]) => (r.q.price && r.e.calc.cost ? (r.q.price - r.e.calc.cost) / r.q.price * 100 : undefined);
  const dev = (r: typeof rows[number]) => (r.q.price && r.e.actual.cost ? (r.e.actual.cost - r.q.price) / r.q.price * 100 : undefined);
  const { sorted, th } = useSort(rows, 'date', (r, k) => (k === 'tool' ? r.it.number : k === 'customer' ? r.it.customer : k === 'dev' ? dev(r) : k === 'calc' ? r.e.calc.cost : k === 'margin' ? cm(r) : (r.q as any)[k]), true);
  const decided = fg.quotes.won + fg.quotes.lost;
  const toFollow = rows.filter(r => r.q.outcome === 'open' && ((r.q.followUp && r.q.followUp <= t0.day) || (r.q.validUntil && r.q.validUntil < t0.day) || (r.q.date && !r.q.followUp && daysBetween(r.q.date, t0.day) > 30))).sort((a, b) => (a.q.date || '').localeCompare(b.q.date || ''));
  const exp = () => download('quotations.csv', toCsv([['Date', 'No', 'Tool', 'Name', 'Customer', 'Price', 'Currency', 'Calculated cost', 'Calculated margin %', 'Outcome', 'Reason', 'Valid until', 'Follow up', 'Responsible', 'Lead weeks', 'Actual cost', 'Actual cost against price %'],
    ...sorted.map(r => [r.q.date, r.q.no, r.it.number, r.it.name, r.it.customer, r.q.price, r.q.currency || set.currency, r.e.calc.cost, cm(r) !== undefined ? Math.round(cm(r)! * 10) / 10 : undefined, r.q.outcome, r.q.reason, r.q.validUntil, r.q.followUp, r.q.responsible, r.q.leadWeeks, r.e.actual.cost, dev(r) !== undefined ? Math.round(dev(r)! * 10) / 10 : undefined])]), 'text/csv');
  return (
    <div class="page">
      <PageHead title="Quotations" sub="Every quotation with its outcome. Lost quotations are kept on purpose: the estimate behind them is still knowledge, and the reasons show where work is lost.">
        <a class="btn" href="#/inquiry"><Icon name="sparkle" />New inquiry</a>
      </PageHead>
      <div class="row tight" role="group" aria-label="Period">
        {([['all', 'All years'], ['12m', 'Last 12 months'], ...yearsAll.slice(0, 6).map(y => [String(y), String(y)])] as [string, string][]).map(([id, label]) => <button key={id} class={'chip' + (per === id ? ' green' : '')} style="cursor:pointer" aria-pressed={per === id} onClick={() => setPer(id)}>{label}</button>)}
        {per === '12m' && <span class="faint small">counted back from {day(t0.day)}</span>}
      </div>
      <div class="grid g4">
        <Kpi label="Hit rate" value={fg.quotes.hitRate === null ? '–' : nf(fg.quotes.hitRate * 100)} unit={fg.quotes.hitRate === null ? '' : '%'} note={`${fg.quotes.won} won of ${decided} decided${fg.quotes.hitValue !== null ? ` · ${nf(fg.quotes.hitValue * 100)} % by value` : ''}`} />
        <Kpi label="Value won" value={nf(fg.quotes.valueWon)} unit={set.currency} note={`lost ${money(fg.quotes.valueLost)}`} />
        <Kpi label="Open quotations" value={nf(fg.quotes.valueOpen)} unit={set.currency} note={`${plural(fg.quotes.open, 'quotation')} waiting for an answer`} />
        <Kpi label="Actual cost against price" value={fg.accuracy === null ? '–' : (fg.accuracy > 0 ? '+' : '') + nf(fg.accuracy, 1)} unit={fg.accuracy === null ? '' : '%'} note={fg.accuracy === null ? 'needs a post-calculation or typed actual cost' : `${fg.calcMargin !== null ? `calculated margin ${nf(fg.calcMargin, 1)} % · ` : ''}above zero is a loss`} />
      </div>
      {toFollow.length > 0 && <Card title="To follow up" tag={plural(toFollow.length, 'open quotation')} flush><div class="list">{toFollow.slice(0, 8).map(({ it, q }) => <a key={q.id} class="li click" href={`#/tool/${it.id}/quotes`} style="color:inherit;text-decoration:none"><Icon name="quote" /><div class="grow"><div class="t"><span class="mono">{it.number}</span> {it.name} · {it.customer}</div><div class="s">{money(q.price, q.currency)} · sent {day(q.date)}{q.date ? `, ${daysBetween(q.date, t0.day)} days ago` : ''}{q.responsible ? ' · ' + q.responsible : ''}</div></div><span class={'chip ' + (q.validUntil && q.validUntil < t0.day ? 'bad' : 'warn')}>{q.validUntil && q.validUntil < t0.day ? 'no longer valid' : q.followUp ? 'follow-up ' + day(q.followUp) : 'no follow-up set'}</span></a>)}</div></Card>}
      <Card flush title="All quotations" tag={plural(rows.length, 'quotation')} actions={rows.length ? <button class="btn line sm" onClick={exp}><Icon name="download" size={14} />CSV</button> : undefined}>
          {rows.length ? <div class="scroll"><table><thead><tr>{th('date', 'Date')}{th('no', 'No')}{th('tool', 'Tool')}{th('customer', 'Customer')}{th('price', 'Price', true)}{th('calc', 'Calc. cost', true)}{th('margin', 'Margin', true)}{th('outcome', 'Outcome')}{th('reason', 'Reason')}{th('followUp', 'Follow up')}{th('dev', 'Actual against price', true)}</tr></thead>
            <tbody>{sorted.map(r => { const { it, q } = r; const m = cm(r), d = dev(r); return <tr key={q.id} class="click" onClick={() => go(`tool/${it.id}/quotes`)}><td class="mono nowrap">{day(q.date)}</td><td class="mono nowrap">{q.no}</td><td><b class="mono">{it.number}</b> {it.name}</td><td>{it.customer}</td><td class="num">{money(q.price, q.currency)}</td><td class="num">{nf(r.e.calc.cost)}</td><td class="num nowrap" style={m !== undefined && m < 0 ? 'color:var(--bad)' : ''}>{m !== undefined ? nf(m, 1) + '\u00a0%' : ''}</td><td><span class={'chip ' + (q.outcome === 'won' ? 'good' : q.outcome === 'lost' ? 'bad' : 'brass')}>{q.outcome}</span></td><td>{q.reason}</td><td class="mono nowrap" style={q.outcome === 'open' && q.followUp && q.followUp <= t0.day ? 'color:var(--bad)' : ''}>{q.outcome === 'open' ? day(q.followUp) : ''}</td><td class="num nowrap" style={d !== undefined && d > 0 ? 'color:var(--bad)' : ''}>{d !== undefined ? `${d > 0 ? '+' : ''}${nf(d, 1)}\u00a0%` : ''}</td></tr>; })}</tbody></table></div>
            : <Empty icon="quote" title={per === 'all' ? 'No quotation found yet' : 'No quotation in this period'}><p>Quotations are read from PDF and Word files in folders such as Offert, Quote or Angebot. Prices, dates and the customer are picked up.</p></Empty>}
      </Card>
      <div class="grid g3">
          <Card title="By customer" tag="latest quotation of each tool" flush>{fg.customers.length ? <div class="scroll"><table><thead><tr><th>Customer</th><th class="num">Won</th><th class="num">Lost</th><th class="num">Open</th><th class="num">Hit rate</th><th class="num">Value won</th></tr></thead><tbody>{fg.customers.slice(0, 10).map(c => <tr key={c.name}><td class="ell">{c.name}</td><td class="num">{c.won || ''}</td><td class="num">{c.lost || ''}</td><td class="num">{c.open || ''}</td><td class="num">{c.hitRate === null ? '' : nf(c.hitRate * 100) + ' %'}</td><td class="num">{nf(c.valueWon)}</td></tr>)}</tbody></table></div> : <p class="card-b muted small">Nothing in this period.</p>}</Card>
          <Card title="Why quotations were lost">{fg.lostReasons.length ? <Bars cls="bad" rows={fg.lostReasons.map(([r, n]) => ({ label: r, value: n }))} /> : <p class="muted small">Write the reason on a lost quotation and the pattern shows here.</p>}</Card>
          {fg.hoursOver !== null && <Card title="Hours against calculation"><p><b class="mono" style={`font-size:1.4rem;${fg.hoursOver > 10 ? 'color:var(--bad)' : ''}`}>{fg.hoursOver > 0 ? '+' : ''}{nf(fg.hoursOver, 1)} %</b></p><p class="muted small">Average over {plural(fg.hoursN, 'tool')} with a cost calculation and a post-calculation. This is the correction to put on the next calculation of a similar tool.</p></Card>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- new inquiry assistant

function inquiryFields(): FieldDef[] {
  const p = db.profile;
  return [
    { key: 'material', label: 'Sheet material', type: 'select', options: p.materials.map(m => [m.id, m.label]) },
    { key: 'thickness', label: 'Sheet thickness', type: 'number', unit: 'mm', step: 0.05 },
    { key: 'partL', label: 'Flat length', type: 'number', unit: 'mm' }, { key: 'partW', label: 'Flat width', type: 'number', unit: 'mm' },
    { key: 'bends', label: 'Bends', type: 'number', step: 1 }, { key: 'holes', label: 'Holes', type: 'number', step: 1 },
    { key: 'minHole', label: 'Smallest hole', type: 'number', unit: 'mm' }, { key: 'drawn', label: 'Drawn shape', type: 'select', options: [['yes', 'Yes'], ['no', 'No']] },
    { key: 'volume', label: 'Annual volume', type: 'number', unit: 'parts', step: 1000 }, { key: 'type', label: 'Tool type, if known', type: 'select', options: p.types.map(t => [t.id, t.label]) },
    { key: 'stations', label: 'Stations, if known', type: 'number', step: 1 }, { key: 'pressKN', label: 'Press force, if known', type: 'number', unit: 'kN' },
    { key: 'ops', label: 'Operations expected', type: 'multi', options: p.ops.filter(o => o.group !== 'auxiliary').map(o => [o.id, o.label]) },
  ];
}

const fold = (s: string | undefined) => (s || '').toLowerCase().replace(/[^a-z0-9åäöü]+/g, '');

export function Inquiry() {
  rev.value;
  const p = db.profile;
  const fields = inquiryFields();
  const [v, setV] = useState<Record<string, any>>({ ops: [] });
  const [head, setHead] = useState<Record<string, any>>({ number: '', name: '', customer: '', partNo: '' });
  const [busy, setBusy] = useState(false);
  const [from, setFrom] = useState('');
  const [lost, setLost] = useState(false);
  // the press force a part model gave, and the material it was computed for
  const [model, setModel] = useState<{ pressKN: number; mat: string } | null>(null);
  const c = cleanForm(fields, v);
  const prof: SimProfile = {};
  // facts the person gave; the strength that follows from the material is not a fact of its own
  let facts = 0;
  for (const k of Object.keys(c)) { const x = c[k]; if (k === 'ops') { if (x.length) { prof.ops = x; facts++; } } else if (x !== undefined && x !== '') { prof[k] = x; facts++; } }
  const mat = p.materials.find(m => m.id === c.material);
  if (mat) prof.rm = mat.rm;
  const enough = facts >= 3;
  const all = enough ? similarity().similar(prof, { limit: 12 }) : [];
  // a neighbour counts when at least half of what was asked could be compared with it
  const W = new Map(similarity().weights.map(w => [w.id, w.w]));
  const given = Object.keys(prof).reduce((s, k) => s + (W.get(k) || 0), 0);
  const covered = (r: typeof all[number]) => (given ? r.parts.reduce((s, x) => s + x.weight, 0) / given : 0);
  const res = all.filter(r => covered(r) >= 0.5).slice(0, 6);
  const thin = all.length - all.filter(r => covered(r) >= 0.5).length;
  const temp: Item = { ...blankItem(), attrs: { ...c, rm: mat?.rm, ops: undefined }, ops: c.ops || [], type: c.type };
  const diff = difficulty(temp, p);
  const lessons = res.filter(r => r.score > 0.55).flatMap(r => db.lessonsOf(r.item.id).map(l => ({ l, r }))).slice(0, 10);
  const fits = typeof c.pressKN === 'number' && db.meta.presses.length ? pressFit(c.pressKN, db.meta.presses) : [];
  // has this part, or this job, been quoted before?
  const key = [fold(head.partNo), fold(head.number)].filter(k => k.length >= 4);
  const before = [...db.items.values()].filter(it => !it.archived && ((key.length && (key.includes(fold(it.number)) || db.partsOf(it).some(pt => key.includes(fold(pt.number))))) || (fold(head.name).length >= 6 && fold(it.name) === fold(head.name) && (!head.customer || fold(it.customer) === fold(head.customer))))).slice(0, 4);
  const setField = (k: string, val: any) => setV(s => {
    const n = { ...s, [k]: val };
    // a force read from a model follows the material: the model was computed for the material chosen then
    if (k === 'material' && model && typeof s.pressKN === 'number' && Math.abs(s.pressKN - model.pressKN * forceFactor(p, s.material, model.mat)) < 1) n.pressKN = Math.round(model.pressKN * forceFactor(p, val || model.mat, model.mat));
    return n;
  });
  const loadStep = async (file: File) => {
    setBusy(true);
    try {
      const r = await runStep(await file.text(), { full: true, materialId: c.material });
      const s = r.sheet;
      if (!s || !s.isSheet) { toast('The model was read, but it is not a single sheet metal part of constant thickness. Fill in the values by hand.', 'bad'); return; }
      const ops = new Set<string>(v.ops || []);
      for (const st of s.stations || []) if (p.ops.some(o => o.id === st.op)) ops.add(st.op);
      if (s.bends) ops.add('bend'); if (s.holes) ops.add('pierce'); if (s.drawn) ops.add('draw');
      const force = s.pressKN && s.pressKN < 20000 ? Math.round(s.pressKN) : undefined;
      if (force) setModel({ pressKN: force, mat: c.material || 'dc01' });
      setV(x => ({ ...x, thickness: s.t, partL: s.flatL, partW: s.flatW, bends: s.bends, holes: s.holes, minHole: s.minHole, drawn: s.drawn ? 'yes' : 'no', stations: s.stations?.length || x.stations, pressKN: force ?? x.pressKN, ops: [...ops] }));
      setFrom(file.name);
      if (!head.name) setHead(h => ({ ...h, name: (r.cad.products?.[0] || file.name.replace(/\.[^.]+$/, '')).slice(0, 60) }));
      toast(c.material ? 'Features read from the model.' : 'Features read from the model. Choose the sheet material: the press force is an estimate for mild steel until you do.', 'good');
    } catch (e) { fail(e, 'The model could not be read'); } finally { setBusy(false); }
  };
  const create = async () => {
    if (!head.number && !head.name) { toast('Give the inquiry a number or a name first.', 'bad'); return; }
    const it = blankItem({ number: head.number || '', name: head.name || '', customer: head.customer || undefined, type: c.type, ops: c.ops || [], phase: 'inquiry' });
    const keys: string[] = [];
    for (const f of fields) if (f.key !== 'ops' && f.key !== 'type' && c[f.key] !== undefined) { it.attrs[f.key] = c[f.key]; keys.push(f.key); }
    if (mat) it.attrs.rm = mat.rm;
    // keep what the comparison said: as a draft quotation to work from, and as a note that names the tools behind it
    const est = estimate(res, db.meta.settings.currency, { includeLost: lost });
    const val = (k: string) => { const e = est.find(x => x.key === k); return e ? Math.round(e.value) : undefined; };
    if (est.length) {
      const q: Quote = { id: newId('q'), date: today(), outcome: 'open', currency: db.meta.settings.currency, price: val('price'), hoursDesign: val('hoursDesign'), hoursMake: val('hoursMake'), hoursTryout: val('hoursTryout'), responsible: userName() || undefined, reason: 'Draft from similar tools, not sent' };
      q.userKeys = Object.keys(q).filter(k => k !== 'id' && (q as any)[k] !== undefined);
      it.quotes.push(q);
      const over = est.find(x => x.key === 'overrun');
      it.notes = [`Estimate at the inquiry, ${today()}${userName() ? ', ' + userName() : ''}.`,
        `Compared with ${res.slice(0, 5).map(r => `${r.item.number} (${Math.round(r.score * 100)} %)`).join(', ')}.`,
        ...est.filter(e => e.key !== 'perf' && e.key !== 'overrun').map(e => `${e.label}: ${nf(e.value, e.value < 20 ? 1 : 0)} ${e.unit}${e.n > 1 ? `, range ${nf(e.low)} to ${nf(e.high)} over ${e.n} tools` : ', from 1 tool only'}.`),
        over ? `Those tools used ${over.value > 0 ? '+' : ''}${nf(over.value)} % hours against their calculation.` : '',
        `Difficulty of the part: ${Math.round(diff.value)} (${diff.label}).`, lost ? 'Lost quotations were included in the price.' : 'Prices of lost quotations were left out.'].filter(Boolean).join('\n');
    }
    if (head.partNo) it.tags.push('part ' + head.partNo);
    await saveItem(it, keys, `Inquiry ${it.number} ${it.name} created${est.length ? ' with a draft quotation from similar tools' : ''}`);
    go('tool/' + it.id + (est.length ? '/quotes' : ''));
  };
  return (
    <div class="page">
      <PageHead title="New inquiry" sub="Describe the part, or drop its STEP model. The most similar earlier tools are found, with what they cost, how many tryout loops they took and what went wrong. That is the base for a quotation in minutes instead of a search through old folders." />
      <div class="cols" style="grid-template-columns:400px minmax(0,1fr)">
        <div class="stack">
          <Card title="The part" tag={from ? 'read from ' + from : undefined}>
            <div class="stack">
              <label class="btn line" style="cursor:pointer">{busy ? <span class="spin" /> : <Icon name="cube" />}Read the features from a STEP model<input type="file" hidden accept=".step,.stp" onChange={(e: any) => { const f = e.target.files[0]; e.target.value = ''; if (f) loadStep(f); }} /></label>
              <Fields fields={fields} v={v} set={setField} />
              {model && <p class="faint small">Press force from the part model: an estimate for {matLabel(c.material) || 'mild steel (no material chosen)'}. It follows the material until you type another value.</p>}
            </div>
          </Card>
          <Card title="Keep it">
            <div class="stack">
              <Fields fields={[{ key: 'number', label: 'Inquiry or tool number' }, { key: 'customer', label: 'Customer' }, { key: 'partNo', label: 'Part number of the customer' }, { key: 'name', label: 'Name', wide: true }]} v={head} set={(k, val) => setHead(s => ({ ...s, [k]: val }))} />
              <button class="btn" onClick={create}><Icon name="plus" />Create the tool record in phase Inquiry</button>
              <p class="faint small">The estimate is kept with the record: as a draft quotation you can correct, and as a note that names the tools it came from.</p>
            </div>
          </Card>
        </div>
        <div class="stack">
          {before.length > 0 && <div class="note warn"><b>This looks like a job you have seen before.</b>{before.map(it => { const q = it.quotes[it.quotes.length - 1]; return <div key={it.id}><a href={`#/tool/${it.id}`}><span class="mono">{it.number}</span> {it.name}</a>, {it.customer || 'no customer'}, {phaseLabel(it.phase).toLowerCase()}{q ? <>: quoted {day(q.date)} at {money(q.price, q.currency)}, {q.outcome}{q.reason ? ` (${q.reason})` : ''}</> : ''}</div>; })}</div>}
          {!enough ? <Card><Empty icon="sparkle" title="Give at least three facts"><p>Material, thickness and one feature are enough to start. More facts make the comparison sharper. {facts > 0 ? `${plural(facts, 'fact')} so far.` : ''}</p></Empty></Card> : <>
            <div class="grid g2">
              <Card title="Difficulty of this part" tag={diff.label}><div class="row start"><Dial value={diff.value} color={diff.label === 'Easy' ? 'var(--good)' : diff.label === 'Moderate' ? 'var(--brass-bg)' : 'var(--bad)'} /><div class="stack tight grow">{diff.lines.slice(0, 5).map((l, i) => <div key={i} class="row between small"><span>{l.label}</span><b class="mono">+{l.points}</b></div>)}{!diff.lines.length && <p class="muted small">No difficulty driver in the values given.</p>}</div></div></Card>
              <Card title="Presses that fit" tag={typeof c.pressKN === 'number' ? nf(c.pressKN) + ' kN needed' : undefined}>{fits.length ? <div class="stack tight">{fits.slice(0, 4).map(f => <div key={f.press.id} class="row between small"><span><b>{f.press.name}</b> <span class="faint">{nf(f.press.forceKN)} kN</span></span><span class={'chip ' + (f.ok ? 'good' : 'bad')}>{f.why}</span></div>)}</div> : <p class="muted small">{db.meta.presses.length ? 'Enter a press force to check it against your presses.' : 'No press list yet. Add presses in Settings, or scan a press list.'}</p>}</Card>
            </div>
            <Card title="What similar tools cost and how they went" tag="weighted median of the nearest tools" actions={<label class="check" style="padding:0"><input type="checkbox" checked={lost} onChange={(e: any) => setLost(e.target.checked)} /><span class="small">Count lost quotations too</span></label>}>
              <Estimates results={res} includeLost={lost} />
              {!res.length && <p class="muted">No comparable tool in the database yet.</p>}
              <p class="faint small" style="margin-top:10px">A base for the estimate, not the estimate: check each neighbour before using its numbers. {lost ? 'Prices and hours of lost quotations are counted: no customer accepted them.' : 'Prices and hours of lost quotations are left out, because no customer accepted them.'} "Hours used against calculated" is what these tools really took compared with their own calculation; add it to yours.{thin > 0 ? ` ${plural(thin, 'tool')} left out because less than half of the facts you gave could be compared with ${thin === 1 ? 'it' : 'them'}.` : ''} Method: case-based reasoning (retrieve, reuse, revise, retain).</p>
            </Card>
            <Card title="Most similar earlier tools" flush><SimilarList results={res} /></Card>
            {lessons.length > 0 && <Card title="Lessons from those tools" tag="risks to price in" flush><div class="list">{lessons.map(({ l, r }) => <LessonRow key={l.id} l={l} extra={<span class="chip green">{r.item.number}</span>} />)}</div></Card>}
          </>}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- maintenance

export function MaintenancePage() {
  rev.value;
  const items = [...db.items.values()].filter(i => !i.archived && (i.maint.length || i.strokes || i.phase === 'production'));
  const rows = items.map(it => { const dt = downtime(it); return { it, due: maintenanceDue(it), down: dt.total, unplanned: dt.unplanned, cost: it.maint.reduce((s, m) => s + (m.cost || 0), 0), breaks: it.maint.filter(m => m.type === 'breakdown').length, last: it.maint[it.maint.length - 1]?.date }; });
  const { sorted, th } = useSort(rows, 'over', (r, k) => (k === 'tool' ? r.it.number : k === 'strokes' ? r.it.strokes : k === 'over' ? r.due?.over : k === 'perf' ? performance(r.it)?.value : (r as any)[k]), true);
  const comp = new Map<string, number>();
  for (const it of items) for (const m of it.maint) if ((m.type === 'breakdown' || m.type === 'repair') && m.component) comp.set(m.component, (comp.get(m.component) || 0) + 1);
  const totalDown = rows.reduce((s, r) => s + r.down, 0), totalUnplanned = rows.reduce((s, r) => s + r.unplanned, 0), totalCost = rows.reduce((s, r) => s + r.cost, 0);
  const dueList = rows.filter(r => r.due && r.due.over > -r.due.interval * 0.15).sort((a, b) => b.due!.over - a.due!.over);
  const noPlan = rows.filter(r => r.due && !r.due.planned).length;
  const exp = () => download('regrind-list.csv', toCsv([['Tool', 'Name', 'Customer', 'Strokes', 'Counter read on', 'Since last regrind', 'Interval', 'Interval is', 'Strokes over (minus: left)', 'Breakdowns', 'Downtime h', 'Unplanned h', 'Cost', 'Last event'],
    ...sorted.map(r => [r.it.number, r.it.name, r.it.customer, r.it.strokes, r.it.strokesAt, r.due?.since, r.due?.interval, r.due ? (r.due.planned ? 'planned' : 'average so far') : '', r.due?.over, r.breaks, r.down, r.unplanned, r.cost, r.last])]), 'text/csv');
  return (
    <div class="page">
      <PageHead title="Maintenance" sub="Stroke counters, regrind intervals and the repair history of the tools in production. A tool's behaviour in the press is the proof of its design, so it is kept with the tool.">
        {rows.length > 0 && <><button class="btn line noprint" onClick={() => window.print()}><Icon name="print" />Print</button><button class="btn line noprint" onClick={exp}><Icon name="download" />CSV</button></>}
      </PageHead>
      <div class="grid g4">
        <Kpi label="Tools followed" value={nf(rows.length)} />
        <Kpi label="Regrind overdue" value={nf(rows.filter(r => r.due && r.due.over > 0).length)} note={`${dueList.length} due or within 15 % of the interval`} />
        <Kpi label="Downtime on record" value={nf(totalDown, 1)} unit="h" note={`${nf(totalUnplanned, 1)} h unplanned (repairs and breakdowns)`} />
        <Kpi label="Maintenance cost" value={nf(totalCost)} unit={db.meta.settings.currency} />
      </div>
      {noPlan > 0 && <p class="note info">{plural(noPlan, 'tool')} {noPlan === 1 ? 'is' : 'are'} judged against the average of past regrinds, because no planned interval is set. Set the planned interval on the stroke counter of the tool; a tool that is always ground late otherwise looks on time.</p>}
      <div class="cols">
        <Card flush title="Tools">
          {rows.length ? <div class="scroll"><table><thead><tr>{th('tool', 'Tool')}{th('strokes', 'Strokes', true)}{th('over', 'Regrind', true)}<th>Interval</th>{th('breaks', 'Breakdowns', true)}{th('down', 'Down h', true)}{th('unplanned', 'Unplanned h', true)}{th('cost', 'Cost', true)}{th('perf', 'Perf.', true)}{th('last', 'Last event', true)}</tr></thead>
            <tbody>{sorted.map(r => { const pf = performance(r.it); return <tr key={r.it.id} class="click" onClick={() => go(`tool/${r.it.id}/maintenance`)}><td><b class="mono">{r.it.number}</b> {r.it.name} <PhaseChip phase={r.it.phase} /></td><td class="num">{nf(r.it.strokes)}{r.it.strokesAt ? <div class="faint small mono">{day(r.it.strokesAt)}</div> : null}</td><td class="num">{r.due ? <span class={'chip ' + (r.due.over > 0 ? 'bad' : r.due.over > -r.due.interval * 0.15 ? 'warn' : 'good')}>{r.due.over > 0 ? `${nf(r.due.over)} over` : `${nf(-r.due.over)} left`}</span> : ''}</td><td class="small nowrap">{r.due ? <>{nf(r.due.interval)}<div class="faint">{r.due.planned ? 'planned' : 'average so far'}</div></> : ''}</td><td class="num">{r.breaks || ''}</td><td class="num">{nf(r.down, 1)}</td><td class="num" style={r.unplanned > 0 ? 'color:var(--bad)' : ''}>{r.unplanned ? nf(r.unplanned, 1) : ''}</td><td class="num">{nf(r.cost)}</td><td class="num">{pf ? Math.round(pf.value) : ''}</td><td class="num">{day(r.last)}</td></tr>; })}</tbody></table></div>
            : <Empty icon="wrench" title="No tool in production yet"><p>Tools appear here when they have a maintenance log, a stroke counter, or the phase In production.</p></Empty>}
        </Card>
        <Card title="Components that fail most" tag="repairs and breakdowns">{comp.size ? <Bars cls="bad" rows={[...comp.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([c, n]) => ({ label: c, value: n }))} /> : <p class="muted small">Name the component on each repair and the weak points show here.</p>}</Card>
      </div>
    </div>
  );
}

export { itemTitle, matLabel, typeLabel };
