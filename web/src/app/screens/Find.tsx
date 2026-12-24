// Finding things: the search page with facets and an explained query, and the knowledge base of lessons.

import { useEffect, useState } from 'preact/hooks';
import { QUERY_HELP, type DocType, type Hit } from '../../core/search';
import { newId } from '../../core/types';
import { db, go, index, openFile, rev, route, toast } from '../state';
import { Bars, Card, Empty, Icon, PageHead, Tabs, Thumb, coverOf, matLabel, nf, opLabel, plural, problemLabel } from '../ui';
import { LessonRow, editLesson } from './Tools';

const FACETS = ['type', 'phase', 'customer', 'designer', 'material', 'tooltype', 'op', 'problem', 'press', 'cat', 'year', 'kind'];
const FACET_LABEL: Record<string, string> = { type: 'Record', phase: 'Lifecycle phase', customer: 'Customer', designer: 'Designer', press: 'Press', material: 'Material', tooltype: 'Tool type', op: 'Operation', problem: 'Problem', cat: 'Document type', year: 'Year', kind: 'File format' };
const TYPE_ICON: Record<DocType, string> = { item: 'tool', part: 'part', file: 'file', lesson: 'bulb' };
const TYPE_LABEL: Record<string, string> = { item: 'Tool', part: 'Part', file: 'File', lesson: 'Lesson' };

const clause = (field: string, value: string) => `${field}:${/\s/.test(value) ? `"${value}"` : value}`;

function open(h: Hit) {
  const d = h.doc;
  if (d.type === 'item') go('tool/' + d.id);
  else if (d.type === 'part') go('part/' + d.id);
  else if (d.type === 'file') openFile.value = d.id;
  else { const l = db.lessons.get(d.id); if (l) editLesson(l); }
}

export function Search() {
  rev.value;
  const q = route.value.q.get('q') || '';
  const tab = (route.value.q.get('in') || '') as DocType | '';
  const [text, setText] = useState(q);
  const [limit, setLimit] = useState(60);
  useEffect(() => { setText(q); setLimit(60); }, [q]);
  const run = (s: string, t = tab) => go('search?q=' + encodeURIComponent(s.trim()) + (t ? '&in=' + t : ''));
  const res = index.search(q, { types: tab ? [tab] : undefined, limit, facets: FACETS });
  const active = res.clauses.filter(c => (c.kind === 'facet' || c.kind === 'num') && !c.bad);
  const has = (f: string, v: string) => res.clauses.some(c => c.kind === 'facet' && !c.neg && c.field === f && c.text.toLowerCase() === v.toLowerCase());
  const toggle = (f: string, v: string) => {
    if (has(f, v)) run(q.replace(new RegExp(`(^|\\s)[A-Za-z]+:"?${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"?(?=\\s|$)`, 'i'), ' ').replace(/\s+/g, ' '));
    else run(`${q} ${clause(f, v)}`);
  };
  const saved = db.meta.searches;
  const save = async () => { db.meta.searches = [...saved.filter(s => s.q !== q), { id: newId('q'), name: q, q, made: Date.now() }]; await db.saveMeta(); toast('Search saved.', 'good'); };
  const tabs = [{ id: '', label: 'All', n: res.byType.item + res.byType.part + res.byType.file + res.byType.lesson }, { id: 'item', label: db.profile.item.many, n: res.byType.item }, { id: 'part', label: db.profile.part.many, n: res.byType.part }, { id: 'file', label: 'Files', n: res.byType.file }, { id: 'lesson', label: 'Lessons', n: res.byType.lesson }];
  return (
    <div class="page">
      <PageHead title="Search" sub="By part, feature, function, problem, customer or any word inside a document. English, Swedish and German terms find each other." />
      <form class="row" onSubmit={(e: Event) => { e.preventDefault(); run(text); }}>
        <input class="grow" style="height:46px;font-size:1.05rem" placeholder='Try: springback dp600   ·   type:tool bends:>=2 t:1..2   ·   "blank holder"' value={text} onInput={(e: any) => setText(e.target.value)} autofocus />
        <button class="btn big" type="submit"><Icon name="search" />Search</button>
        {q && <button class="btn line big" type="button" onClick={save}><Icon name="star" />Save</button>}
      </form>
      {(saved.length > 0 || !q) && <div class="row tight">{saved.map(s => <span key={s.id} class="chip btnlike" onClick={() => run(s.q)}><Icon name="star" size={12} />{s.name}<button aria-label="Remove" onClick={async (e: Event) => { e.stopPropagation(); db.meta.searches = saved.filter(x => x.id !== s.id); await db.saveMeta(); }}><Icon name="x" size={12} /></button></span>)}
        {!q && ['springback', 'type:tool mat:dp600', 'op:hem', 'problem:crack', 'cat:quote year:2024', 'is:superseded', 'bends:>=2 stations:<8', 'has:tryout perf:poor', 'is:late', 'has:openissue'].map(e => <button key={e} class="chip btnlike mono" onClick={() => run(e)}>{e}</button>)}</div>}
      {active.length > 0 && <div class="row tight"><span class="lbl">Filters</span>{active.map((c, i) => <span key={i} class="chip green">{c.neg ? 'not ' : ''}{FACET_LABEL[c.field!] || c.field}: {c.kind === 'num' ? c.text : index.label(c.field!, c.text)}<button aria-label="Remove filter" onClick={() => run(q.split(/\s+/).filter(w => !w.toLowerCase().endsWith(':' + c.text.toLowerCase()) && !w.toLowerCase().endsWith(':"' + c.text.toLowerCase() + '"')).join(' '))}><Icon name="x" size={12} /></button></span>)}</div>}
      {res.expanded.length > 0 && <p class="small muted">Also searched: {res.expanded.map(e => `${e.term} → ${e.also.slice(0, 5).join(', ')} (${e.how})`).join(' · ')}</p>}
      {res.relaxed && <p class="note">No record contains all the words, so records with most of them are shown.</p>}
      {res.unknown.length > 0 && <p class="note">No record contains: {res.unknown.join(', ')}. {res.total ? 'The results rest on the other words.' : 'Check the spelling, or try another word for it.'}</p>}
      {res.ignored.length > 0 && <p class="note bad">Not understood as a filter, and left out: {res.ignored.join(', ')}. A number filter looks like <span class="mono">bends:&gt;=2</span> or <span class="mono">t:1..2</span>; see the query help on the left.</p>}
      <Tabs tabs={tabs} value={tab} onChange={t => run(q, t as DocType | '')} />
      <div class="cols" style="grid-template-columns:240px minmax(0,1fr)">
        <div class="facets">
          {FACETS.filter(f => (res.facets[f] || []).length > (f === 'type' ? 1 : 0)).map(f => (
            <div key={f} class="facet"><h4>{FACET_LABEL[f]}</h4>{res.facets[f].slice(0, 9).map(([v, n]) => <button key={v} class={has(f, v) ? 'on' : ''} onClick={() => toggle(f, v)}><span class="ell">{f === 'type' ? TYPE_LABEL[v] || v : index.label(f, v)}</span><span>{n}</span></button>)}</div>
          ))}
          <details class="fold"><summary>Query help</summary><div class="stack tight">{QUERY_HELP.map(h => <div key={h.ex} class="small"><button class="chip btnlike mono" onClick={() => run(h.ex)}>{h.ex}</button><div class="muted" style="margin-top:2px">{h.what}</div></div>)}</div></details>
        </div>
        <Card flush tag={`${nf(res.total)} results in ${nf(res.ms, 1)} ms`} title={q ? 'Results' : 'Everything, newest first'}>
          {res.hits.length ? <div class="list">{res.hits.map(h => {
            const d = h.doc;
            const file = d.type === 'file' ? db.files.get(d.id) : d.type === 'item' ? (db.items.get(d.id) ? coverOf(db.items.get(d.id)!) : undefined) : undefined;
            return (
              <div key={d.type + d.id} class="li click" onClick={() => open(h)}>
                <Thumb file={file} sq icon={TYPE_ICON[d.type]} />
                <div class="grow"><div class="t ell">{d.title}</div><div class="s ell">{d.sub}</div>{h.why.length > 0 && <div class="row tight" style="margin-top:4px">{h.why.slice(0, 4).map((w, i) => <span key={i} class="chip">{w}</span>)}</div>}</div>
                <span class="chip">{TYPE_LABEL[d.type]}</span>
              </div>
            );
          })}</div> : <Empty icon="search" title="Nothing found"><p>Check the spelling, drop a filter, or try a broader word. Search looks in names, folders, document text, tables and recognised features.</p></Empty>}
          {res.total > res.hits.length && <div class="card-b row" style="justify-content:center"><button class="btn line" onClick={() => setLimit(limit + 100)}>Show more</button></div>}
        </Card>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- knowledge

export function Knowledge() {
  rev.value;
  const [problem, setProblem] = useState('');
  const [op, setOp] = useState('');
  const [mat, setMat] = useState('');
  const [text, setText] = useState('');
  const all = [...db.lessons.values()].sort((a, b) => b.updated - a.updated);
  const needle = text.trim().toLowerCase();
  const rows = all.filter(l => (!problem || l.problems.includes(problem)) && (!op || l.ops.includes(op)) && (!mat || l.materials.includes(mat)) && (!needle || (l.title + ' ' + l.body).toLowerCase().includes(needle)));
  const count = (get: (l: typeof all[number]) => string[]) => { const m = new Map<string, number>(); for (const l of all) for (const v of get(l)) m.set(v, (m.get(v) || 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]); };
  const problems = count(l => l.problems), ops = count(l => l.ops), mats = count(l => l.materials);
  return (
    <div class="page">
      <PageHead title="Knowledge" sub="Problems met and how they were solved, drawn from tryout reports, repairs and lesson documents, and written down by hand. Each lesson is tied to the tool, the operation and the material, so it comes up where it matters.">
        <button class="btn" onClick={() => editLesson(null)}><Icon name="plus" />Write down a lesson</button>
      </PageHead>
      {!all.length ? <Card><Empty icon="bulb" title="No lessons yet"><p>Lessons are extracted automatically when a scan finds tryout reports with issue tables, maintenance logs with breakdowns, or lessons-learned documents.</p></Empty></Card> : (
        <div class="cols" style="grid-template-columns:minmax(0,1fr) 320px">
          <div class="stack">
            <div class="row"><input style="max-width:260px" placeholder="Filter the lessons" value={text} onInput={(e: any) => setText(e.target.value)} />
              {(problem || op || mat) && <button class="btn ghost sm" onClick={() => { setProblem(''); setOp(''); setMat(''); }}><Icon name="x" size={14} />Clear filters</button>}
              {problem && <span class="chip brass">{problemLabel(problem)}</span>}{op && <span class="chip">{opLabel(op)}</span>}{mat && <span class="chip">{matLabel(mat)}</span>}<span class="grow" /><span class="muted small">{plural(rows.length, 'lesson')}</span></div>
            <Card flush>{rows.length ? <div class="list">{rows.slice(0, 200).map(l => <LessonRow key={l.id} l={l} showItem />)}</div> : <Empty title="No lesson matches" />}</Card>
          </div>
          <div class="stack">
            <Card title="By problem"><Bars cls="brass" rows={problems.slice(0, 10).map(([id, n]) => ({ label: problemLabel(id), value: n, onClick: () => setProblem(problem === id ? '' : id) }))} /></Card>
            <Card title="By operation"><Bars rows={ops.slice(0, 10).map(([id, n]) => ({ label: opLabel(id), value: n, onClick: () => setOp(op === id ? '' : id) }))} />{!ops.length && <p class="muted small">No lesson is tied to an operation yet.</p>}</Card>
            <Card title="By material"><Bars rows={mats.slice(0, 8).map(([id, n]) => ({ label: matLabel(id), value: n, onClick: () => setMat(mat === id ? '' : id) }))} />{!mats.length && <p class="muted small">No lesson is tied to a material yet.</p>}</Card>
          </div>
        </div>
      )}
    </div>
  );
}
