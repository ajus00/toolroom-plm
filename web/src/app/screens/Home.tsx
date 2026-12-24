// Start page: the first-run welcome, the dashboard, and the dialogs for adding and scanning a folder.

import { useEffect, useRef, useState } from 'preact/hooks';
import { deliveryState, figures, insights, maintenanceDue, openIssues, performance } from '../../core/scoring';
import { canPickFolder, db, desktop, fail, filesFromDrop, go, loadDemo, pickFolder, planDay, rev, scan, scanFiles, scanNative, storeKind } from '../state';
import { Bars, Card, Empty, Icon, Kpi, Modal, PageHead, PhaseChip, Thumb, ago, bytes, catLabel, closeModal, coverOf, day, gotoSearch, itemTitle, modal, money, nf, phaseLabel, plural, problemLabel } from '../ui';
import { DeliveryChip } from './Tools';

// ---------------------------------------------------------------- add a folder

interface DirList { path: string; parent: string | null; dirs: { name: string; path: string }[] }

function DirBrowser() {
  const [cur, setCur] = useState<DirList | null>(null);
  const [typed, setTyped] = useState('');
  const [err, setErr] = useState('');
  const load = async (path: string) => {
    try {
      const res = await fetch('/api/fs/dirs?path=' + encodeURIComponent(path));
      if (!res.ok) throw new Error((await res.text()) || 'This folder cannot be opened.');
      const j = (await res.json()) as DirList;
      setCur(j); setTyped(j.path); setErr('');
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };
  useEffect(() => { load(''); }, []);
  return (
    <Modal title="Choose the folder to scan" wide footer={<>
      <span class="muted small grow">Nothing is moved, renamed or changed. The program only reads.</span>
      <button class="btn line" onClick={closeModal}>Cancel</button>
      <button class="btn" disabled={!typed} onClick={() => { closeModal(); scanNative(typed); }}><Icon name="search" />Scan this folder</button>
    </>}>
      <label class="f"><span>Folder path</span>
        <div class="row tight"><input class="grow mono" value={typed} placeholder="for example D:\Projekt or \\server\verktyg" onInput={(e: any) => setTyped(e.target.value)} onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter') load(typed); }} /><button class="btn line" onClick={() => load(typed)}>Open</button></div>
      </label>
      {err && <p class="note bad">{err}</p>}
      <div class="card list" style="max-height:46vh;overflow:auto">
        {cur?.parent !== null && cur?.parent !== undefined && <div class="li click" onClick={() => load(cur.parent!)}><Icon name="folder" /><span class="muted">.. up one level</span></div>}
        {cur?.dirs.map(d => <div key={d.path} class="li click" onClick={() => load(d.path)}><Icon name="folder" /><span class="grow ell">{d.name}</span><Icon name="right" size={14} /></div>)}
        {cur && !cur.dirs.length && <div class="li muted">No sub-folders here.</div>}
      </div>
    </Modal>
  );
}

export function AddSource({ compact }: { compact?: boolean }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const zip = useRef<HTMLInputElement>(null);
  const onDrop = async (e: DragEvent) => {
    e.preventDefault(); setOver(false);
    if (!e.dataTransfer) return;
    try { await scanFiles(await filesFromDrop(e.dataTransfer)); } catch (err) { fail(err, 'The dropped folder could not be read'); }
  };
  const pick = () => {
    if (desktop.value) modal.value = () => <DirBrowser />;
    else if (canPickFolder()) pickFolder();
    else input.current?.click();
  };
  return (
    <div class={'drop' + (over ? ' over' : '')} onDragOver={(e: DragEvent) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
      {!compact && <Icon name="folder" size={30} />}
      <div class="row" style="justify-content:center">
        <button class="btn big" onClick={pick}><Icon name="folder" />Choose a folder to scan</button>
        <button class="btn line big" onClick={() => zip.current?.click()}><Icon name="upload" />Open a zip</button>
      </div>
      <p class="small">{desktop.value ? 'Any folder on this computer or on the network.' : 'Or drop a folder or a zip file here.'} The files are only read, never changed, and {desktop.value ? 'nothing leaves this computer.' : 'nothing is uploaded: the reading happens in this browser.'}</p>
      <input ref={input} type="file" hidden multiple {...({ webkitdirectory: '' } as any)} onChange={(e: any) => { const fs = Array.from(e.target.files as FileList).map(f => ({ path: (f as any).webkitRelativePath || f.name, file: f })); e.target.value = ''; scanFiles(fs); }} />
      <input ref={zip} type="file" hidden accept=".zip" onChange={(e: any) => { const f = e.target.files[0] as File | undefined; e.target.value = ''; if (f) scanFiles([{ path: f.name, file: f }]); }} />
    </div>
  );
}

// ---------------------------------------------------------------- scan progress and report

const STAGES: [string, string][] = [['list', 'Listing the files'], ['structure', 'Working out which folders are projects'], ['read', 'Reading names, text, tables and geometry'], ['build', 'Building tool, part and lesson records'], ['save', 'Saving']];

export function ScanOverlay() {
  const s = scan.value;
  if (!s) return null;
  if (s.error) return <Modal title="The scan stopped" onClose={() => { scan.value = null; }} footer={<button class="btn" onClick={() => { scan.value = null; }}>Close</button>}><p class="note bad">{s.error}</p><p class="muted">Nothing was changed in the folder. Records read before the error are kept.</p></Modal>;
  if (s.report) {
    const r = s.report;
    const cats = Object.entries(r.byCat).filter(([c]) => c !== 'other' && c !== 'temp').sort((a, b) => b[1] - a[1]).slice(0, 10);
    const close = () => { scan.value = null; };
    return (
      <Modal title={`Scan finished: ${s.label}`} wide onClose={close} footer={<>
        {r.review > 0 && <button class="btn line" onClick={() => { close(); go('review'); }}>Review {nf(r.review)} unclear {r.review === 1 ? 'file' : 'files'}</button>}
        <button class="btn" onClick={() => { close(); go('tools'); }}>Open the tools<Icon name="right" /></button>
      </>}>
        <div class="grid g4">
          <Kpi label="Files sorted" value={nf(r.files)} note={`${nf(r.read)} read in ${nf(r.ms / 1000, 1)} s`} />
          <Kpi label={db.profile.item.many} value={nf(r.items)} note={r.newItems ? `${nf(r.newItems)} new` : 'none new'} />
          <Kpi label="Lessons found" value={nf(r.lessons)} note="from tryouts, repairs and notes" />
          <Kpi label="Need a look" value={nf(r.review)} note={r.errors ? `${nf(r.errors)} unreadable` : 'unclear document type'} />
        </div>
        <Card title="What the files are" tag={`${nf(r.added)} new · ${nf(r.changed)} changed · ${nf(r.unchanged)} unchanged · ${nf(r.missing)} gone · ${nf(r.skipped)} skipped`}>
          <Bars rows={cats.map(([c, n]) => ({ label: catLabel(c), value: n }))} />
        </Card>
        {r.duplicates > 0 && <p class="note info">{plural(r.duplicates, 'identical copy', 'identical copies')} found. They are marked, not removed; search <code>is:duplicate</code> to see them.</p>}
      </Modal>
    );
  }
  const p = s.progress;
  const at = p ? STAGES.findIndex(x => x[0] === p.stage) : 0;
  return (
    <div class="veil">
      <div class="modal" role="dialog" aria-modal="true" aria-label="Scanning">
        <div class="modal-h"><span class="spin" /><h2 class="grow">Scanning {s.label}</h2></div>
        <div class="modal-b">
          <ol class="steps">
            {STAGES.map(([id, label], i) => (
              <li key={id} style={i > at ? 'opacity:.45' : ''}>
                <div>
                  <b>{label}</b>
                  {i === at && p && p.stage === 'list' && <div class="muted small mono">{nf(p.done)} files found</div>}
                  {i === at && p && p.total > 0 && <><div class="meter" style="margin:6px 0 4px"><i style={`width:${Math.round(p.done / p.total * 100)}%`} /></div><div class="muted small mono ell">{nf(p.done)} of {nf(p.total)}{p.current ? ' · ' + p.current : ''}</div></>}
                </div>
              </li>
            ))}
          </ol>
          <p class="muted small">Only files that are new or changed are read. Large archives take a few minutes the first time.</p>
        </div>
        <div class="modal-f"><button class="btn line" onClick={() => s.ctrl?.abort()}>Stop</button></div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- welcome

function Welcome() {
  const p = db.profile;
  return (
    <div class="page">
      <section class="hero">
        <p class="mono small" style="color:#e2b552;margin:0 0 10px">Toolroom PLM · {p.label}</p>
        <h1>Point it at your project folders. It builds the tool database for you.</h1>
        <p>A product lifecycle system for small manufacturers where the {p.item.one.toLowerCase()} is the product. It reads the folders you already have, sorts every file, and makes earlier jobs findable by part, feature, function and problem.</p>
        <div class="row" style="margin-top:22px">
          <button class="btn brass big" onClick={loadDemo}><Icon name="play" />Try it with the demo company</button>
          <a class="btn line big" href="#/guide"><Icon name="book" />How it works</a>
        </div>
      </section>
      <div class="grid g2">
        <Card title="Scan your own folder"><div class="stack"><AddSource /></div></Card>
        <Card title="What happens when you scan">
          <ol class="steps">
            <li><div><b>Every file is listed and sorted</b><div class="muted small">Quotations, part models, strip layouts, tool drawings, tryout reports, maintenance logs and 20 more types, in English, Swedish and German.</div></div></li>
            <li><div><b>Projects are recognised</b><div class="muted small">From folder names and from numbers that files share, also when the folder structure is not consistent.</div></div></li>
            <li><div><b>Facts are read and linked</b><div class="muted small">Material, thickness, stations, press force, prices, tryout loops, problems. Each value remembers the file it came from.</div></div></li>
            <li><div><b>You correct, it learns</b><div class="muted small">Unclear files go to a review list. A correction can be saved as a rule for every later scan.</div></div></li>
          </ol>
        </Card>
      </div>
      <div class="row" style="justify-content:center"><button class="btn ghost" onClick={async () => { db.meta.settings.onboarded = true; await db.saveMeta(); go('tools'); }}>Start with an empty database instead</button></div>
    </div>
  );
}

// ---------------------------------------------------------------- dashboard

export function Home() {
  rev.value;
  if (db.empty && !db.meta.settings.onboarded) return <Welcome />;
  const fg = figures(db);
  const ins = insights(db);
  const p = db.profile;
  const items = [...db.items.values()].filter(i => !i.archived);
  const recent = [...items].sort((a, b) => (b.end || b.updated) - (a.end || a.updated)).slice(0, 6);
  const due = items.map(it => ({ it, d: maintenanceDue(it) })).filter(x => x.d && x.d.over > -x.d.interval * 0.15).sort((a, b) => b.d!.over - a.d!.over).slice(0, 5);
  const weak = items.map(it => ({ it, s: performance(it) })).filter(x => x.s && x.s.value < 45).slice(0, 5);
  const levelIcon = { info: 'info', warn: 'warn', bad: 'warn' } as const;
  const t0 = planDay();
  // what a manager asks first: which tools are late, and which are due in the next two weeks
  const RUNNING = ['design', 'build', 'tryout', 'approved'];
  const plan = items.filter(it => RUNNING.includes(it.phase)).map(it => ({ it, d: deliveryState(it, t0.day) }))
    .filter(x => x.d.state === 'late' || x.d.state === 'risk' || x.d.state === 'soon').sort((a, b) => (a.d.daysLeft ?? 9999) - (b.d.daysLeft ?? 9999));
  const late = plan.filter(x => x.d.state === 'late').length;
  const noDate = items.filter(it => ['design', 'build', 'tryout'].includes(it.phase) && deliveryState(it, t0.day).state === 'none').length;
  const issues = items.reduce((n, it) => n + (RUNNING.includes(it.phase) || it.phase === 'production' ? openIssues(it).length : 0), 0);
  const WORK = /^(late|behind|ecr|action|partrev|mismatch|follow|expired|pm|life):/;
  const work = ins.filter(i => WORK.test(i.id)), tidy = ins.filter(i => !WORK.test(i.id));
  const insRow = (i: typeof ins[number]) => (
    <div key={i.id} class="li click" onClick={() => (i.id === 'review' ? go('review') : i.query ? gotoSearch(i.query) : i.item ? go('tool/' + i.item + (i.id.startsWith('ecr:') ? '/changes' : i.id.startsWith('action:') ? '/tryout' : i.id.startsWith('pm:') || i.id.startsWith('life:') ? '/maintenance' : i.id.startsWith('follow:') || i.id.startsWith('expired:') || i.id.startsWith('openq:') ? '/quotes' : '')) : undefined)}>
      <span style={`color:var(--${i.level === 'info' ? 'info' : i.level})`}><Icon name={levelIcon[i.level]} /></span>
      <div class="grow"><div class="t">{i.title}</div><div class="s">{i.detail}</div></div>
    </div>);
  return (
    <div class="page">
      <PageHead title={db.meta.name} sub={`${plural(fg.tools, p.item.one.toLowerCase())}, ${plural(fg.files, 'file')} (${bytes(fg.bytes)}) from ${plural(db.sources.size, 'folder')}. ${storeKind.value === 'desktop' ? 'Stored on this computer.' : storeKind.value === 'memory' ? 'Not saved: this browser blocks local storage.' : 'Stored in this browser only.'}`}>
        <a class="btn line" href="#/inquiry"><Icon name="sparkle" />New inquiry</a>
        <a class="btn" href="#/sources"><Icon name="folder" />Folders</a>
      </PageHead>
      {db.empty && <Card><Empty icon="folder" title="No folder scanned yet"><p>Scan a project folder, or load the demo company to look around.</p><div class="row"><a class="btn" href="#/sources">Add a folder</a><button class="btn line" onClick={loadDemo}>Load the demo company</button></div></Empty></Card>}
      <div class="grid g4">
        <Kpi label={p.item.many} value={nf(fg.tools)} note={`${nf(fg.parts)} ${p.part.many.toLowerCase()}`} onClick={() => go('tools')} />
        <Kpi label="Quotation hit rate" value={fg.quotes.hitRate === null ? '–' : nf(fg.quotes.hitRate * 100)} unit={fg.quotes.hitRate === null ? '' : '%'} note={`${fg.quotes.won} won, ${fg.quotes.lost} lost, ${fg.quotes.open} open`} onClick={() => go('quotes')} />
        <Kpi label="Tryout loops per tool" value={fg.loops.avg === null ? '–' : nf(fg.loops.avg, 1)} note={fg.loops.n ? `over ${plural(fg.loops.n, 'approved tool')}` : 'no approved tool yet'} onClick={() => go('knowledge')} />
        <Kpi label="Delivered on time" value={fg.delivered ? nf((fg.delivered - fg.deliveredLate) / fg.delivered * 100) : '–'} unit={fg.delivered ? '%' : ''} note={fg.delivered ? `${fg.delivered - fg.deliveredLate} of ${plural(fg.delivered, 'tool')} with a promised date` : 'needs a promised and a real delivery date'} onClick={() => go('board?view=delivery')} />
      </div>
      {t0.demo && !db.empty && <p class="note info">The demo company ends in December 2024. "Late" and "days left" are counted from {day(t0.day)}, the day after its newest file, not from today.</p>}
      <div class="cols">
        <div class="stack">
          {!db.empty && <Card title="Late and due in 14 days" tag={plan.length ? `${late} late · ${plan.length - late} to watch` : 'against the promised delivery date'} actions={<a class="btn ghost sm" href="#/board?view=delivery">Delivery list<Icon name="right" size={14} /></a>} flush>
            {plan.length ? <div class="scroll"><table><thead><tr><th>Tool</th><th>Customer</th><th>Phase</th><th>Promised</th><th>Status</th><th>Next step</th><th class="num">Open issues</th></tr></thead>
              <tbody>{plan.slice(0, 8).map(({ it, d }) => <tr key={it.id} class="click" onClick={() => go('tool/' + it.id)}><td><b class="mono">{it.number}</b> {it.name}</td><td>{it.customer}</td><td><PhaseChip phase={it.phase} /></td><td class="mono nowrap">{day(d.due)}</td><td><DeliveryChip d={d} /></td><td class="small">{d.behind ? <span style="color:var(--bad)">{d.behind.name}, planned {day(d.behind.due)}</span> : d.next ? `${d.next.name}${d.next.due ? ', ' + day(d.next.due) : ''}` : ''}</td><td class="num">{openIssues(it).length || ''}</td></tr>)}</tbody></table></div>
              : <div class="card-b muted">Nothing is late and nothing is due in the next 14 days.</div>}
            {(noDate > 0 || issues > 0) && <p class="card-b faint small" style="border-top:1px solid var(--line-2)">{noDate > 0 ? `${plural(noDate, 'running tool')} without a promised delivery date: an order confirmation or time plan gives it, or type it on the tool. ` : ''}{issues > 0 ? <a href="#/board?view=issues">{plural(issues, 'open tryout issue')} across the running tools</a> : null}</p>}
          </Card>}
          <Card title="Recently active" actions={<a class="btn ghost sm" href="#/tools">All {p.item.many.toLowerCase()}<Icon name="right" size={14} /></a>} flush>
            {recent.length ? <div class="grid gauto sm" style="padding:14px">
              {recent.map(it => (
                <a key={it.id} class="card click" href={`#/tool/${it.id}`} style="color:inherit;text-decoration:none">
                  <Thumb file={coverOf(it)} icon="tool" />
                  <div class="stack tight" style="padding:10px 12px"><div class="row tight between"><b class="mono">{it.number}</b><PhaseChip phase={it.phase} /></div><div class="ell">{it.name}</div><div class="faint small ell">{it.customer || ' '}</div></div>
                </a>
              ))}
            </div> : <Empty title="Nothing yet" />}
          </Card>
          <div class="grid g2">
            <Card title="Where the work is" tag="by lifecycle phase">
              <Bars rows={p.phases.filter(ph => fg.byPhase[ph.id]).map(ph => ({ label: ph.label, value: fg.byPhase[ph.id], cls: ph.id === 'lost' ? 'bad' : ph.id === 'tryout' ? 'warn' : '', onClick: () => go('tools?phase=' + ph.id) }))} />
              {!Object.keys(fg.byPhase).length && <p class="muted">No tools yet.</p>}
            </Card>
            <Card title="Problems met most often" tag="from tryout reports">
              {fg.problems.length ? <Bars cls="brass" rows={fg.problems.map(([id, n]) => ({ label: problemLabel(id), value: n, onClick: () => gotoSearch('problem:' + id) }))} /> : <p class="muted">No tryout issues recorded yet. They are read from tryout reports, or added on a tool.</p>}
            </Card>
          </div>
          {(due.length > 0 || weak.length > 0) && <div class="grid g2">
            {due.length > 0 && <Card title="Maintenance coming up" flush><div class="list">{due.map(({ it, d }) => <a key={it.id} class="li click" href={`#/tool/${it.id}/maintenance`} style="color:inherit;text-decoration:none"><Icon name="wrench" /><div class="grow"><div class="t">{itemTitle(it)}</div><div class="s">{nf(d!.since)} strokes since the last regrind, {d!.planned ? 'planned every' : 'average so far'} {nf(d!.interval)}</div></div><span class={'chip ' + (d!.over > 0 ? 'bad' : 'warn')}>{d!.over > 0 ? 'overdue' : 'soon'}</span></a>)}</div></Card>}
            {weak.length > 0 && <Card title="Tools that performed poorly" tag="do not copy without reading why" flush><div class="list">{weak.map(({ it, s }) => <a key={it.id} class="li click" href={`#/tool/${it.id}`} style="color:inherit;text-decoration:none"><Icon name="warn" /><div class="grow"><div class="t">{itemTitle(it)}</div><div class="s">{s!.lines.slice(0, 2).map(l => l.label).join(', ')}</div></div><span class="chip bad mono">{Math.round(s!.value)}</span></a>)}</div></Card>}
          </div>}
        </div>
        <div class="stack">
          <Card title="Needs a decision" tag={work.length ? plural(work.length, 'point') : 'from the plan and the records'} flush>
            {work.length ? <div class="list">{work.slice(0, 12).map(insRow)}{work.length > 12 && <div class="li muted small">and {work.length - 12} more</div>}</div> : <Empty icon="check" title="Nothing waiting" />}
          </Card>
          <Card title="Housekeeping" tag="found by the scan" flush>
            {tidy.length ? <div class="list">{tidy.slice(0, 10).map(insRow)}{tidy.length > 10 && <div class="li muted small">and {tidy.length - 10} more</div>}</div> : <Empty icon="check" title="All tidy" />}
          </Card>
          <Card title="Quotations" tag={db.meta.settings.currency}>
            <div class="stack tight">
              <div class="row between"><span class="muted">Won</span><b class="mono">{money(fg.quotes.valueWon)}</b></div>
              <div class="row between"><span class="muted">Lost</span><b class="mono">{money(fg.quotes.valueLost)}</b></div>
              {fg.quotes.valueOpen > 0 && <div class="row between"><span class="muted">Open</span><b class="mono">{money(fg.quotes.valueOpen)}</b></div>}
              {fg.quotes.hitValue !== null && <div class="row between"><span class="muted">Hit rate by value</span><b class="mono">{nf(fg.quotes.hitValue * 100)} %</b></div>}
              {fg.leadDays !== null && <div class="row between"><span class="muted">Order to approval</span><b class="mono">{nf(fg.leadDays)} days</b></div>}
              {fg.calcMargin !== null && <div class="row between"><span class="muted">Calculated margin</span><b class="mono">{nf(fg.calcMargin, 1)} %</b></div>}
              {fg.accuracy !== null && <div class="row between"><span class="muted" title="Average over the tools with a post-calculation. Above zero: the tool cost more than its price.">Actual cost against price</span><b class="mono" style={fg.accuracy > 0 ? 'color:var(--bad)' : ''}>{fg.accuracy > 0 ? '+' : ''}{nf(fg.accuracy, 1)} %</b></div>}
              {fg.hoursOver !== null && <div class="row between"><span class="muted">Hours against calculation</span><b class="mono" style={fg.hoursOver > 10 ? 'color:var(--bad)' : ''}>{fg.hoursOver > 0 ? '+' : ''}{nf(fg.hoursOver, 1)} % <span class="faint small">({plural(fg.hoursN, 'tool')})</span></b></div>}
            </div>
          </Card>
          <Card title="Latest activity" flush>
            <div class="list">{db.activity.slice(0, 7).map(a => <div key={a.id} class="li"><div class="grow"><div class="ell" title={a.text}>{a.text}</div><div class="s">{a.by ? a.by + ' · ' : ''}{a.action} · {a.entity} · {ago(a.at)}</div></div></div>)}{!db.activity.length && <div class="li muted">Nothing yet.</div>}</div>
          </Card>
        </div>
      </div>
    </div>
  );
}

export { phaseLabel };
