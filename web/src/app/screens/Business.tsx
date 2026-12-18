// Running the business side: the lifecycle board, quotations with a new-inquiry assistant, and maintenance.

import { useState } from 'preact/hooks';
import type { Item } from '../../core/types';
import { difficulty, figures, maintenanceDue, performance } from '../../core/scoring';
import type { SimProfile } from '../../core/similarity';
import { pressFit } from '../../core/calc';
import { runStep } from '../env';
import { blankItem, db, fail, go, rev, saveItem, similarity, toast } from '../state';
import { Bars, Card, Dial, Empty, Fields, Icon, Kpi, PageHead, PhaseChip, cleanForm, day, itemTitle, matLabel, money, nf, phaseLabel, plural, typeLabel, useSort, type FieldDef } from '../ui';
import { Estimates, LessonRow, SimilarList } from './Tools';

// ---------------------------------------------------------------- board

export function Board() {
  rev.value;
  const p = db.profile;
  const [over, setOver] = useState('');
  const [closed, setClosed] = useState(false);
  const items = [...db.items.values()].filter(i => !i.archived);
  const phases = p.phases.filter(ph => closed || !ph.terminal);
  const move = async (id: string, phase: string) => {
    const it = db.items.get(id);
    if (!it || it.phase === phase) return;
    it.phase = phase;
    await saveItem(it, ['phase'], `${it.number}: moved to ${phaseLabel(phase)}`);
  };
  return (
    <div class="page" style="max-width:none">
      <PageHead title="Lifecycle board" sub="Every tool by the phase it is in. Drag a card to move it. The scan sets the phase from the documents it finds; a phase you set by hand is kept.">
        <label class="check" style="padding:0"><input type="checkbox" checked={closed} onChange={(e: any) => setClosed(e.target.checked)} /><span>Show retired and lost</span></label>
      </PageHead>
      {!items.length ? <Card><Empty icon="board" title="No tools yet"><a class="btn" href="#/sources">Add a folder</a></Empty></Card> : (
        <div class="kanban">
          {phases.map(ph => {
            const list = items.filter(i => i.phase === ph.id).sort((a, b) => (b.end || b.updated) - (a.end || a.updated));
            return (
              <div key={ph.id} class={'lane' + (over === ph.id ? ' over' : '')} title={ph.desc}
                onDragOver={(e: DragEvent) => { e.preventDefault(); setOver(ph.id); }} onDragLeave={() => setOver('')}
                onDrop={(e: DragEvent) => { e.preventDefault(); setOver(''); const id = e.dataTransfer?.getData('text/plain'); if (id) move(id, ph.id); }}>
                <h3><span>{ph.label}</span><span class="mono faint">{list.length}</span></h3>
                {list.map(it => {
                  const late = it.milestones.find(m => !m.done && m.due && m.due < new Date().toISOString().slice(0, 10));
                  const open = it.tryouts.reduce((n, t) => n + t.issues.filter(i => i.solved === false).length, 0);
                  return (
                    <div key={it.id} class="kcard" draggable onDragStart={(e: DragEvent) => e.dataTransfer?.setData('text/plain', it.id)} onClick={() => go('tool/' + it.id)}>
                      <div class="row tight between"><b class="mono">{it.number}</b>{it.pinned && <span style="color:var(--brass)"><Icon name="pin" size={14} /></span>}</div>
                      <div class="ell">{it.name}</div><div class="faint small ell">{it.customer}</div>
                      <div class="row tight">{it.tryouts.length > 0 && <span class="chip">{plural(it.tryouts.length, 'loop')}</span>}{open > 0 && <span class="chip bad">{open} open</span>}{late && <span class="chip bad">{late.name} late</span>}</div>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- quotations

export function QuotesPage() {
  rev.value;
  const fg = figures(db);
  const rows = [...db.items.values()].flatMap(it => it.quotes.map(q => ({ it, q })));
  const { sorted, th } = useSort(rows, 'date', (r, k) => (k === 'tool' ? r.it.number : k === 'customer' ? r.it.customer : k === 'dev' ? (r.q.price && r.q.actualCost ? (r.q.actualCost - r.q.price) / r.q.price : undefined) : (r.q as any)[k]), true);
  const byCustomer = new Map<string, { won: number; lost: number }>();
  for (const { it, q } of rows) { const c = it.customer || 'Unknown'; const e = byCustomer.get(c) || { won: 0, lost: 0 }; if (q.outcome === 'won') e.won++; else if (q.outcome === 'lost') e.lost++; byCustomer.set(c, e); }
  return (
    <div class="page">
      <PageHead title="Quotations" sub="Every quotation with its outcome. Lost quotations are kept on purpose: the estimate behind them is still knowledge, and the reasons show where work is lost.">
        <a class="btn" href="#/inquiry"><Icon name="sparkle" />New inquiry</a>
      </PageHead>
      <div class="grid g4">
        <Kpi label="Hit rate" value={fg.quotes.hitRate === null ? '–' : nf(fg.quotes.hitRate * 100)} unit={fg.quotes.hitRate === null ? '' : '%'} note={`${fg.quotes.won} won of ${fg.quotes.won + fg.quotes.lost} decided`} />
        <Kpi label="Value won" value={nf(fg.quotes.valueWon)} unit={db.meta.settings.currency} />
        <Kpi label="Value lost" value={nf(fg.quotes.valueLost)} unit={db.meta.settings.currency} note={`${fg.quotes.open} still open`} />
        <Kpi label="Cost against quotation" value={fg.accuracy === null ? '–' : (fg.accuracy > 0 ? '+' : '') + nf(fg.accuracy, 1)} unit={fg.accuracy === null ? '' : '%'} note={fg.accuracy === null ? 'enter actual costs on finished jobs' : 'average deviation of finished jobs'} />
      </div>
      <div class="cols">
        <Card flush title="All quotations">
          {rows.length ? <div class="scroll"><table><thead><tr>{th('date', 'Date')}{th('no', 'No')}{th('tool', 'Tool')}{th('customer', 'Customer')}{th('price', 'Price', true)}{th('outcome', 'Outcome')}{th('reason', 'Reason')}{th('dev', 'Deviation', true)}</tr></thead>
            <tbody>{sorted.map(({ it, q }) => <tr key={q.id} class="click" onClick={() => go(`tool/${it.id}/quotes`)}><td class="mono">{day(q.date)}</td><td class="mono">{q.no}</td><td><b class="mono">{it.number}</b> {it.name}</td><td>{it.customer}</td><td class="num">{money(q.price, q.currency)}</td><td><span class={'chip ' + (q.outcome === 'won' ? 'good' : q.outcome === 'lost' ? 'bad' : 'brass')}>{q.outcome}</span></td><td>{q.reason}</td><td class="num">{q.price && q.actualCost ? `${q.actualCost > q.price ? '+' : ''}${nf((q.actualCost - q.price) / q.price * 100, 1)} %` : ''}</td></tr>)}</tbody></table></div>
            : <Empty icon="quote" title="No quotation found yet"><p>Quotations are read from PDF and Word files in folders such as Offert, Quote or Angebot. Prices, dates and the customer are picked up.</p></Empty>}
        </Card>
        <div class="stack">
          <Card title="By customer" tag="won and lost">{byCustomer.size ? <div class="stack tight">{[...byCustomer.entries()].sort((a, b) => b[1].won + b[1].lost - a[1].won - a[1].lost).slice(0, 8).map(([c, e]) => <div key={c} class="row between"><span class="ell">{c}</span><span class="row tight"><span class="chip good">{e.won} won</span><span class="chip bad">{e.lost} lost</span></span></div>)}</div> : <p class="muted small">Nothing yet.</p>}</Card>
          <Card title="Why quotations were lost">{fg.lostReasons.length ? <Bars cls="bad" rows={fg.lostReasons.map(([r, n]) => ({ label: r, value: n }))} /> : <p class="muted small">Write the reason on a lost quotation and the pattern shows here.</p>}</Card>
        </div>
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

export function Inquiry() {
  rev.value;
  const p = db.profile;
  const fields = inquiryFields();
  const [v, setV] = useState<Record<string, any>>({ material: 'dc01', thickness: 1.5, ops: [] });
  const [head, setHead] = useState<Record<string, any>>({ number: '', name: '', customer: '' });
  const [busy, setBusy] = useState(false);
  const [from, setFrom] = useState('');
  const c = cleanForm(fields, v);
  const prof: SimProfile = {};
  for (const k of Object.keys(c)) { const x = c[k]; if (k === 'ops') { if (x.length) prof.ops = x; } else if (x !== undefined && x !== '') prof[k] = x; }
  const mat = p.materials.find(m => m.id === c.material);
  if (mat) prof.rm = mat.rm;
  const enough = Object.keys(prof).length >= 3;
  const res = enough ? similarity().similar(prof, { limit: 6 }) : [];
  const temp: Item = { ...blankItem(), attrs: { ...c, rm: mat?.rm, ops: undefined }, ops: c.ops || [], type: c.type };
  const diff = difficulty(temp, p);
  const lessons = res.filter(r => r.score > 0.55).flatMap(r => db.lessonsOf(r.item.id).map(l => ({ l, r }))).slice(0, 10);
  const fits = typeof c.pressKN === 'number' && db.meta.presses.length ? pressFit(c.pressKN, db.meta.presses) : [];
  const loadStep = async (file: File) => {
    setBusy(true);
    try {
      const r = await runStep(await file.text(), { full: true, materialId: c.material });
      const s = r.sheet;
      if (!s || !s.isSheet) { toast('The model was read, but it is not a single sheet metal part of constant thickness. Fill in the values by hand.', 'bad'); return; }
      const ops = new Set<string>(v.ops || []);
      for (const st of s.stations || []) if (p.ops.some(o => o.id === st.op)) ops.add(st.op);
      if (s.bends) ops.add('bend'); if (s.holes) ops.add('pierce'); if (s.drawn) ops.add('draw');
      setV(x => ({ ...x, thickness: s.t, partL: s.flatL, partW: s.flatW, bends: s.bends, holes: s.holes, minHole: s.minHole, drawn: s.drawn ? 'yes' : 'no', stations: s.stations?.length || x.stations, pressKN: s.pressKN && s.pressKN < 20000 ? s.pressKN : x.pressKN, ops: [...ops] }));
      setFrom(file.name);
      if (!head.name) setHead(h => ({ ...h, name: (r.cad.products?.[0] || file.name.replace(/\.[^.]+$/, '')).slice(0, 60) }));
      toast('Features read from the model.', 'good');
    } catch (e) { fail(e, 'The model could not be read'); } finally { setBusy(false); }
  };
  const create = async () => {
    if (!head.number && !head.name) { toast('Give the inquiry a number or a name first.', 'bad'); return; }
    const it = blankItem({ number: head.number || '', name: head.name || '', customer: head.customer || undefined, type: c.type, ops: c.ops || [], phase: 'inquiry' });
    const keys: string[] = [];
    for (const f of fields) if (f.key !== 'ops' && f.key !== 'type' && c[f.key] !== undefined) { it.attrs[f.key] = c[f.key]; keys.push(f.key); }
    if (mat) it.attrs.rm = mat.rm;
    await saveItem(it, keys, `Inquiry ${it.number} ${it.name} created`);
    go('tool/' + it.id);
  };
  return (
    <div class="page">
      <PageHead title="New inquiry" sub="Describe the part, or drop its STEP model. The most similar earlier tools are found, with what they cost, how many tryout loops they took and what went wrong. That is the base for a quotation in minutes instead of a search through old folders." />
      <div class="cols" style="grid-template-columns:400px minmax(0,1fr)">
        <div class="stack">
          <Card title="The part" tag={from ? 'read from ' + from : undefined}>
            <div class="stack">
              <label class="btn line" style="cursor:pointer">{busy ? <span class="spin" /> : <Icon name="cube" />}Read the features from a STEP model<input type="file" hidden accept=".step,.stp" onChange={(e: any) => { const f = e.target.files[0]; e.target.value = ''; if (f) loadStep(f); }} /></label>
              <Fields fields={fields} v={v} set={(k, val) => setV(s => ({ ...s, [k]: val }))} />
            </div>
          </Card>
          <Card title="Keep it">
            <div class="stack">
              <Fields fields={[{ key: 'number', label: 'Inquiry or tool number' }, { key: 'customer', label: 'Customer' }, { key: 'name', label: 'Name', wide: true }]} v={head} set={(k, val) => setHead(s => ({ ...s, [k]: val }))} />
              <button class="btn" onClick={create}><Icon name="plus" />Create the tool record in phase Inquiry</button>
            </div>
          </Card>
        </div>
        <div class="stack">
          {!enough ? <Card><Empty icon="sparkle" title="Give at least three facts"><p>Material, thickness and one feature are enough to start. More facts make the comparison sharper.</p></Empty></Card> : <>
            <div class="grid g2">
              <Card title="Difficulty of this part" tag={diff.label}><div class="row start"><Dial value={diff.value} color={diff.label === 'Easy' ? 'var(--good)' : diff.label === 'Moderate' ? 'var(--brass-bg)' : 'var(--bad)'} /><div class="stack tight grow">{diff.lines.slice(0, 5).map((l, i) => <div key={i} class="row between small"><span>{l.label}</span><b class="mono">+{l.points}</b></div>)}{!diff.lines.length && <p class="muted small">No difficulty driver in the values given.</p>}</div></div></Card>
              <Card title="Presses that fit" tag={typeof c.pressKN === 'number' ? nf(c.pressKN) + ' kN needed' : undefined}>{fits.length ? <div class="stack tight">{fits.slice(0, 4).map(f => <div key={f.press.id} class="row between small"><span><b>{f.press.name}</b> <span class="faint">{nf(f.press.forceKN)} kN</span></span><span class={'chip ' + (f.ok ? 'good' : 'bad')}>{f.why}</span></div>)}</div> : <p class="muted small">{db.meta.presses.length ? 'Enter a press force to check it against your presses.' : 'No press list yet. Add presses in Settings, or scan a press list.'}</p>}</Card>
            </div>
            <Card title="What similar tools cost and how they went" tag="weighted median of the nearest tools"><Estimates results={res} />{!res.length && <p class="muted">No comparable tool in the database yet.</p>}<p class="faint small" style="margin-top:10px">A base for the estimate, not the estimate: check each neighbour before using its numbers. Method: case-based reasoning (retrieve, reuse, revise, retain).</p></Card>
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
  const rows = items.map(it => ({ it, due: maintenanceDue(it), down: it.maint.reduce((s, m) => s + (m.downtimeH || 0), 0), cost: it.maint.reduce((s, m) => s + (m.cost || 0), 0), breaks: it.maint.filter(m => m.type === 'breakdown').length, last: it.maint[it.maint.length - 1]?.date }));
  const { sorted, th } = useSort(rows, 'over', (r, k) => (k === 'tool' ? r.it.number : k === 'strokes' ? r.it.strokes : k === 'over' ? r.due?.over : k === 'perf' ? performance(r.it)?.value : (r as any)[k]), true);
  const comp = new Map<string, number>();
  for (const it of items) for (const m of it.maint) if ((m.type === 'breakdown' || m.type === 'repair') && m.component) comp.set(m.component, (comp.get(m.component) || 0) + 1);
  const totalDown = rows.reduce((s, r) => s + r.down, 0), totalCost = rows.reduce((s, r) => s + r.cost, 0);
  return (
    <div class="page">
      <PageHead title="Maintenance" sub="Stroke counters, regrind intervals and the repair history of the tools in production. A tool's behaviour in the press is the proof of its design, so it is kept with the tool." />
      <div class="grid g4">
        <Kpi label="Tools followed" value={nf(rows.length)} />
        <Kpi label="Regrind overdue" value={nf(rows.filter(r => r.due && r.due.over > 0).length)} note="by stroke count" />
        <Kpi label="Downtime on record" value={nf(totalDown, 1)} unit="h" />
        <Kpi label="Maintenance cost" value={nf(totalCost)} unit={db.meta.settings.currency} />
      </div>
      <div class="cols">
        <Card flush title="Tools">
          {rows.length ? <div class="scroll"><table><thead><tr>{th('tool', 'Tool')}{th('strokes', 'Strokes', true)}{th('over', 'Regrind', true)}{th('breaks', 'Breakdowns', true)}{th('down', 'Down h', true)}{th('cost', 'Cost', true)}{th('perf', 'Perf.', true)}{th('last', 'Last event', true)}</tr></thead>
            <tbody>{sorted.map(r => { const pf = performance(r.it); return <tr key={r.it.id} class="click" onClick={() => go(`tool/${r.it.id}/maintenance`)}><td><b class="mono">{r.it.number}</b> {r.it.name} <PhaseChip phase={r.it.phase} /></td><td class="num">{nf(r.it.strokes)}</td><td class="num">{r.due ? <span class={'chip ' + (r.due.over > 0 ? 'bad' : r.due.over > -r.due.interval * 0.15 ? 'warn' : 'good')}>{r.due.over > 0 ? `${nf(r.due.over)} over` : `${nf(-r.due.over)} left`}</span> : ''}</td><td class="num">{r.breaks || ''}</td><td class="num">{nf(r.down, 1)}</td><td class="num">{nf(r.cost)}</td><td class="num">{pf ? Math.round(pf.value) : ''}</td><td class="num">{day(r.last)}</td></tr>; })}</tbody></table></div>
            : <Empty icon="wrench" title="No tool in production yet"><p>Tools appear here when they have a maintenance log, a stroke counter, or the phase In production.</p></Empty>}
        </Card>
        <Card title="Components that fail most" tag="repairs and breakdowns">{comp.size ? <Bars cls="bad" rows={[...comp.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([c, n]) => ({ label: c, value: n }))} /> : <p class="muted small">Name the component on each repair and the weak points show here.</p>}</Card>
      </div>
    </div>
  );
}

export { itemTitle, matLabel, typeLabel };
