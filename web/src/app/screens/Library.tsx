// Files: the library, the preview drawer with "why was this classified so", the review queue, and parts.

import { useEffect, useRef, useState } from 'preact/hooks';
import type { FileRec, ID, Part } from '../../core/types';
import { assignFiles, needsReview, reclassify } from '../../core/ingest/pipeline';
import { confidenceLabel } from '../../core/ingest/classify';
import { parseDxf } from '../../core/ingest/extract/dxf';
import { readXlsx, type SheetData } from '../../core/ingest/extract/ooxml';
import { decodeText } from '../../core/ingest/extract';
import { KIND_LABEL } from '../../core/ingest/kinds';
import { mimeOf, openPdf, renderPdfPage, runStep, type MeshData, type StepResult } from '../env';
import { canAskAccess, db, desktop, download, fail, go, openFile, readFile, rev, route, toast } from '../state';
import { Card, Empty, FileRow, Icon, ItemLink, KIND_ICON, PageHead, Thumb, bytes, catLabel, day, itemTitle, matLabel, nf, plural, typeLabel, useSort } from '../ui';

const CHECKER_URL = 'https://ajumenon.com/sheet-metal-feasibility-checker/';
const FR_URL = 'https://ajumenon.com/sheetmetal-fr/';

function CatSelect({ value, onChange, all }: { value: string; onChange: (v: string) => void; all?: string }) {
  const groups = new Map<string, { id: string; label: string }[]>();
  for (const c of db.profile.categories) { if (c.id === 'temp') continue; const l = groups.get(c.group); if (l) l.push(c); else groups.set(c.group, [c]); }
  return <select value={value} onChange={(e: any) => onChange(e.target.value)}>{all !== undefined && <option value="">{all}</option>}{[...groups.entries()].map(([g, cs]) => <optgroup key={g} label={g[0].toUpperCase() + g.slice(1)}>{cs.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</optgroup>)}</select>;
}

/** Change the document type of files and, if wanted, remember the rule. */
function Reclass({ files, onDone }: { files: FileRec[]; onDone?: () => void }) {
  const f = files[0];
  const [cat, setCat] = useState(f.cat === 'other' ? '' : f.cat);
  const [learn, setLearn] = useState<'none' | 'folder' | 'ext' | 'token'>('none');
  const [token, setToken] = useState('');
  const folder = f.dir.split('/').pop() || '';
  const apply = async () => {
    if (!cat) return;
    try {
      const rule = learn === 'folder' && folder ? { type: 'folder' as const, pattern: folder } : learn === 'ext' ? { type: 'ext' as const, pattern: f.ext } : learn === 'token' && token.trim() ? { type: 'token' as const, pattern: token.trim() } : undefined;
      const n = await reclassify(db, files.map(x => x.id), cat, rule);
      toast(`${plural(n, 'file')} set to ${catLabel(cat)}${rule ? '. The rule is used in every later scan.' : '.'}`, 'good');
      onDone?.();
    } catch (e) { fail(e, 'The type could not be changed'); }
  };
  return (
    <div class="stack tight">
      <div class="row tight"><div class="grow"><CatSelect value={cat} onChange={setCat} all="Choose the document type" /></div><button class="btn" disabled={!cat} onClick={apply}>Apply</button></div>
      <label class="f"><span>Remember this?</span>
        <select value={learn} onChange={(e: any) => setLearn(e.target.value)}>
          <option value="none">Only {files.length === 1 ? 'this file' : `these ${files.length} files`}</option>
          {folder && <option value="folder">Every file in a folder named "{folder}"</option>}
          {f.ext && <option value="ext">Every .{f.ext} file</option>}
          <option value="token">Every file whose name contains a word</option>
        </select>
      </label>
      {learn === 'token' && <input placeholder="the word, for example stansbild" value={token} onInput={(e: any) => setToken(e.target.value)} />}
    </div>
  );
}

// ---------------------------------------------------------------- previews

function Step3D({ mesh }: { mesh: MeshData }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let dispose = () => {};
    let dead = false;
    (async () => {
      const THREE = await import('three');
      const { OrbitControls } = await import('three/examples/jsm/controls/OrbitControls.js');
      if (dead || !host.current) return;
      const el = host.current;
      const w = el.clientWidth || 600, h = 380;
      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      renderer.setSize(w, h);
      el.appendChild(renderer.domElement);
      const scene = new THREE.Scene();
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(mesh.position, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(mesh.normal, 3));
      geo.setIndex(new THREE.BufferAttribute(mesh.index, 1));
      geo.computeBoundingSphere();
      const bs = geo.boundingSphere!;
      const solid = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xc3cfc6, metalness: 0.15, roughness: 0.6, side: THREE.DoubleSide }));
      scene.add(solid);
      scene.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 28), new THREE.LineBasicMaterial({ color: 0x1f4a3d })));
      scene.add(new THREE.HemisphereLight(0xffffff, 0x4a5a50, 1.5));
      const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(1, -1.5, 2); scene.add(key);
      const cam = new THREE.PerspectiveCamera(32, w / h, bs.radius / 50, bs.radius * 60);
      cam.up.set(0, 0, 1);
      cam.position.set(bs.center.x + bs.radius * 1.9, bs.center.y - bs.radius * 2.1, bs.center.z + bs.radius * 1.6);
      const controls = new OrbitControls(cam, renderer.domElement);
      controls.target.copy(bs.center); controls.update();
      const draw = () => renderer.render(scene, cam);
      controls.addEventListener('change', draw);
      draw();
      dispose = () => { controls.dispose(); geo.dispose(); renderer.dispose(); renderer.domElement.remove(); };
    })().catch(() => undefined);
    return () => { dead = true; dispose(); };
  }, [mesh]);
  return <div ref={host} style="width:100%;min-height:380px;cursor:grab" title="Drag to rotate, scroll to zoom" />;
}

function FlatSvg({ flat }: { flat: NonNullable<StepResult['flat']> }) {
  const pts = [...flat.outer, ...flat.inner.flat()];
  if (!pts.length) return null;
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const minx = Math.min(...xs), maxx = Math.max(...xs), miny = Math.min(...ys), maxy = Math.max(...ys);
  const pad = Math.max(maxx - minx, maxy - miny) * 0.04 + 1;
  const d = (ring: [number, number][]) => ring.map((p, i) => `${i ? 'L' : 'M'}${(p[0] - minx).toFixed(2)} ${(maxy - p[1]).toFixed(2)}`).join('') + 'Z';
  return (
    <svg viewBox={`${-pad} ${-pad} ${maxx - minx + 2 * pad} ${maxy - miny + 2 * pad}`} style="width:100%;max-height:300px" role="img" aria-label="Flat pattern">
      <path d={d(flat.outer) + flat.inner.map(d).join('')} fill="color-mix(in srgb, var(--green) 14%, transparent)" fill-rule="evenodd" stroke="var(--green)" stroke-width="1" vector-effect="non-scaling-stroke" />
      {flat.bends.map((b, i) => <line key={i} x1={b.a[0] - minx} y1={maxy - b.a[1]} x2={b.b[0] - minx} y2={maxy - b.b[1]} stroke="var(--brass-bg)" stroke-width="1.2" stroke-dasharray="5 4" vector-effect="non-scaling-stroke" />)}
    </svg>
  );
}

function PdfView({ data }: { data: Uint8Array }) {
  const host = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(0);
  const docRef = useRef<{ doc: any; close: () => Promise<void> } | null>(null);
  useEffect(() => {
    let dead = false;
    openPdf(data).then(d => { if (dead) { d.close(); return; } docRef.current = d; setPages(d.doc.numPages); setPage(1); }).catch(() => setPages(-1));
    return () => { dead = true; docRef.current?.close(); docRef.current = null; };
  }, [data]);
  useEffect(() => {
    const d = docRef.current;
    if (!d || !host.current || pages < 1) return;
    let dead = false;
    renderPdfPage(d.doc, page, Math.min(1400, (host.current.clientWidth || 700) * Math.min(2, window.devicePixelRatio || 1))).then(c => { if (dead || !host.current) return; c.style.width = '100%'; host.current.replaceChildren(c); }).catch(() => undefined);
    return () => { dead = true; };
  }, [page, pages]);
  if (pages === -1) return <div class="preview"><p class="muted">This PDF could not be shown.</p></div>;
  return (
    <div class="stack tight">
      <div class="preview" ref={host}><span class="spin" /></div>
      {pages > 1 && <div class="row" style="justify-content:center"><button class="btn line sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><span class="mono small">page {page} of {pages}</span><button class="btn line sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button></div>}
    </div>
  );
}

function SheetView({ sheets }: { sheets: SheetData[] }) {
  const [i, setI] = useState(0);
  const s = sheets[i];
  if (!s) return null;
  const rows = s.rows.slice(0, 80);
  const cols = Math.min(14, Math.max(0, ...rows.map(r => r.length)));
  return (
    <div class="stack tight">
      {sheets.length > 1 && <div class="row tight">{sheets.map((x, k) => <button key={k} class={'chip btnlike' + (k === i ? ' on' : '')} onClick={() => setI(k)}>{x.name}</button>)}</div>}
      <div class="preview" style="place-items:start"><table><tbody>{rows.map((r, k) => <tr key={k}>{Array.from({ length: cols }, (_, c) => <td key={c} class={typeof r[c] === 'number' ? 'num' : ''} style={k === 0 ? 'font-weight:600' : ''}>{r[c] === null || r[c] === undefined ? '' : typeof r[c] === 'number' ? nf(r[c] as number, 3) : String(r[c])}</td>)}</tr>)}</tbody></table></div>
      {s.rows.length > rows.length && <p class="faint small">First {rows.length} of {nf(s.rows.length)} rows.</p>}
    </div>
  );
}

type View = { k: 'wait' } | { k: 'none'; why: string } | { k: 'pdf'; data: Uint8Array } | { k: 'img'; url: string } | { k: 'svg'; svg: string } | { k: 'step'; r: StepResult } | { k: 'sheet'; sheets: SheetData[] } | { k: 'text'; text: string };

function Preview({ f }: { f: FileRec }) {
  rev.value;
  const [v, setV] = useState<View>({ k: 'wait' });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let dead = false, url = '';
    setV({ k: 'wait' });
    (async () => {
      const stored = f.hasText ? await db.text(f.id) : undefined;
      const fallback = (why: string): View => (stored ? { k: 'text', text: stored } : { k: 'none', why });
      if (f.state === 'missing') return fallback('The file is no longer in the folder.');
      let data: Uint8Array | null = null;
      try { data = await readFile(f, tick > 0); } catch { data = null; }
      if (!data) return fallback(canAskAccess(f) ? 'ask' : 'The original is not reachable from this browser session. Choose the folder again under Folders to open originals.');
      if (f.ext === 'pdf') return { k: 'pdf', data } as View;
      if (f.kind === 'image' && !['tif', 'tiff', 'heic', 'heif'].includes(f.ext)) { url = URL.createObjectURL(new Blob([data as BlobPart], { type: mimeOf(f.ext) })); return { k: 'img', url } as View; }
      if (f.ext === 'dxf') { const r = parseDxf(decodeText(data, 6_000_000)); return r.svg ? ({ k: 'svg', svg: r.svg } as View) : fallback('This drawing has no geometry that can be shown.'); }
      if ((f.ext === 'step' || f.ext === 'stp') && data.length <= db.meta.settings.geometryMaxMB * 1e6) {
        try { const part = f.part ? db.parts.get(f.part) : undefined; return { k: 'step', r: await runStep(new TextDecoder().decode(data), { full: true, mesh: true, materialId: part?.material }) } as View; } catch (e) { return fallback(e instanceof Error ? e.message : 'The model could not be shown.'); }
      }
      if (f.ext === 'xlsx' || f.ext === 'xlsm') { try { return { k: 'sheet', sheets: readXlsx(data) } as View; } catch { return fallback('The workbook could not be read.'); } }
      if (stored) return { k: 'text', text: stored } as View;
      if (f.kind === 'text' || f.kind === 'nc') return { k: 'text', text: decodeText(data, 200000) } as View;
      return { k: 'none', why: `No preview for .${f.ext || 'this'} files. The file is still indexed by name, folder and type.` } as View;
    })().then(x => { if (!dead) setV(x); else if (url) URL.revokeObjectURL(url); }).catch(e => { if (!dead) setV({ k: 'none', why: e instanceof Error ? e.message : String(e) }); });
    return () => { dead = true; if (url) URL.revokeObjectURL(url); };
  }, [f.id, tick]);
  if (v.k === 'wait') return <div class="preview"><span class="spin" /></div>;
  if (v.k === 'pdf') return <PdfView data={v.data} />;
  if (v.k === 'img') return <div class="preview"><img src={v.url} alt={f.name} /></div>;
  if (v.k === 'svg') return <div class="preview" style="padding:14px;color:var(--green)" dangerouslySetInnerHTML={{ __html: v.svg }} />;
  if (v.k === 'sheet') return <SheetView sheets={v.sheets} />;
  if (v.k === 'text') return <div class="preview"><pre>{v.text.slice(0, 20000)}</pre></div>;
  if (v.k === 'step') return (
    <div class="stack">
      {v.r.mesh ? <div class="preview"><Step3D mesh={v.r.mesh} /></div> : <div class="preview"><p class="muted">No solid body could be shown.</p></div>}
      {v.r.flat && v.r.flat.outer.length > 0 && <Card title="Flat pattern" tag="unfolded by the Feasibility Checker engine; dashed lines are bends"><FlatSvg flat={v.r.flat} /></Card>}
    </div>
  );
  return (
    <div class="preview"><div class="empty"><Thumb file={f} /><p>{v.why === 'ask' ? 'The browser needs your permission to read this folder again.' : v.why}</p>{v.why === 'ask' && <button class="btn" onClick={() => setTick(tick + 1)}>Allow reading the folder</button>}</div></div>
  );
}

// ---------------------------------------------------------------- drawer

function Facts({ f }: { f: FileRec }) {
  const m = f.meta || {};
  const rows: [string, string][] = [];
  const add = (k: string, v: unknown) => { if (v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)) rows.push([k, Array.isArray(v) ? v.join(', ') : String(v)]); };
  add('Title', m.title); add('Pages', m.pages); add('Numbers found', m.ids?.slice(0, 8)); add('Materials', m.materials?.map(matLabel)); add('Thickness (mm)', m.thickness);
  add('Amounts', m.amounts?.slice(0, 4).map(a => `${nf(a.value)} ${a.currency}`)); add('Dates', m.dates?.slice(0, 4)); add('Customer', m.customer); add('Press force (kN)', m.pressKN); add('Stations', m.stations);
  add('Strip width (mm)', m.stripW); add('Pitch (mm)', m.pitch); add('Operations', m.ops?.map(o => db.profile.ops.find(x => x.id === o)?.label || o)); add('Problems', m.problems?.map(o => db.profile.problems.find(x => x.id === o)?.label || o));
  if (m.email) { add('From', m.email.from); add('To', m.email.to); add('Subject', m.email.subject); }
  if (m.cad) { add('CAD system', m.cad.system); add('STEP schema', m.cad.schema); add('Bodies', m.cad.bodies); add('Faces', m.cad.faces); add('Size (mm)', m.cad.bbox?.join(' × ')); }
  if (m.dxf) { add('Entities', m.dxf.entities); add('Layers', m.dxf.layers.slice(0, 8)); add('Cut length (mm)', m.dxf.cutLength && Math.round(m.dxf.cutLength)); add('Circles', m.dxf.circles); }
  if (m.table) add('Table recognised', `${m.table.kind}, ${m.table.rows} rows`);
  if (m.img) add('Image size', `${m.img.w} × ${m.img.h}`);
  const s = m.sheet;
  return (
    <>
      {rows.length > 0 && <section class="card"><div class="card-h"><h3>Read from the file</h3></div><dl class="tb" style="margin:0;border-top:0">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section>}
      {s && s.isSheet && <section class="card"><div class="card-h"><h3>Sheet metal features</h3><span class="tag">Sheet Metal Feasibility Checker engine</span></div>
        <dl class="tb" style="margin:0;border-top:0">{([['Thickness', s.t, 'mm'], ['Bends', s.bends, ''], ['Smallest bend radius', s.minBendR, 'mm'], ['Holes', s.holes, ''], ['Smallest hole', s.minHole, 'mm'], ['Cutouts', s.cutouts, ''], ['Drawn shape', s.drawn ? 'yes' : 'no', ''], ['Flat blank', s.flatL && s.flatW ? `${s.flatL} × ${s.flatW}` : undefined, 'mm'], ['Cut length', s.cutLength, 'mm'], ['Press force', s.pressKN, 'kN'], ['Strip', s.stripW && s.stripPitch ? `${s.stripW} wide, pitch ${s.stripPitch}` : undefined, 'mm'], ['Utilisation', s.stripUtil, '%'], ['Cheapest route', s.route, ''], ['Manufacturability', s.score !== undefined ? `${s.score} / 100` : undefined, '']] as [string, unknown, string][]).filter(r => r[1] !== undefined && r[1] !== '').map(([k, v, u]) => <div key={k}><dt>{k}</dt><dd>{String(v)}{u ? ' ' + u : ''}</dd></div>)}</dl>
        {s.issues && s.issues.length > 0 && <div class="card-b stack tight">{s.issues.slice(0, 8).map((i, k) => <div key={k} class="row tight small"><span class={'chip ' + (i.sev === 'fail' || i.sev === 'error' ? 'bad' : i.sev === 'warn' ? 'warn' : '')}>{i.sev}</span><span>{i.title}</span></div>)}</div>}
        <div class="card-b row"><a class="btn line sm" href={CHECKER_URL} target="_blank" rel="noopener">Full check in the Feasibility Checker<Icon name="ext" size={14} /></a><a class="btn line sm" href={FR_URL} target="_blank" rel="noopener">Feature recognition<Icon name="ext" size={14} /></a></div>
      </section>}
      {s && !s.isSheet && m.cad && <p class="note info">This model was not recognised as a single sheet metal part of constant thickness, so no feature list was made. It is indexed by its name, size and STEP header.</p>}
    </>
  );
}

export function FileDrawer() {
  rev.value;
  const id = openFile.value;
  const f = id ? db.files.get(id) : undefined;
  useEffect(() => { if (!id) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') openFile.value = null; }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [id]);
  if (!f) return null;
  const src = db.sources.get(f.src);
  const item = f.item ? db.items.get(f.item) : undefined;
  const conf = confidenceLabel(f.conf);
  const ev = [...f.ev].sort((a, b) => b.w - a.w);
  const others = [...new Set(ev.map(e => e.c))].filter(c => c !== f.cat).slice(0, 2);
  const save = async () => { try { const d = await readFile(f, true); if (!d) { toast('The original is not reachable in this session.', 'bad'); return; } download(f.name, d, mimeOf(f.ext)); } catch (e) { fail(e, 'The file could not be read'); } };
  const native = desktop.value && src?.kind === 'native' && src.root;
  const sys = (what: 'open' | 'reveal') => fetch(`/api/fs/${what}?root=${encodeURIComponent(src!.root!)}&path=${encodeURIComponent(f.path)}`, { method: 'POST' }).then(r => { if (!r.ok) toast('The file could not be opened.', 'bad'); }).catch(() => toast('The file could not be opened.', 'bad'));
  const dupOf = f.dup ? db.files.get(f.dup) : undefined;
  return (
    <div class="drawer" role="dialog" aria-label={f.name}>
      <div class="modal-h"><Icon name={KIND_ICON[f.kind]} /><div class="grow"><h2 class="ell">{f.name}</h2><div class="faint small mono ell">{src?.label}/{f.path}</div></div>
        {native && <button class="btn line sm" onClick={() => sys('open')} title="Open with the program Windows uses for this file type">Open</button>}
        {native && <button class="btn line sm" onClick={() => sys('reveal')}>Show in folder</button>}
        {!native && <button class="btn line sm" onClick={save}><Icon name="download" size={14} />Save a copy</button>}
        <button class="btn ghost icon sm" onClick={() => { openFile.value = null; }} aria-label="Close"><Icon name="x" /></button></div>
      <div class="drawer-b">
        <Preview f={f} />
        <div class="row tight">
          <span class="chip green">{catLabel(f.cat)}</span><span class="chip">{KIND_LABEL[f.kind]}</span><span class="chip mono">{bytes(f.size)}</span><span class="chip mono">{day(f.mtime)}</span>
          {f.rev && <span class="chip">rev {f.rev}</span>}{f.latest === false && <span class="chip warn">superseded by a newer revision</span>}{dupOf && <button class="chip btnlike warn" onClick={() => { openFile.value = dupOf.id; }}>identical to {dupOf.name}</button>}{f.state === 'missing' && <span class="chip bad">no longer in the folder</span>}
        </div>
        {f.meta?.error && <p class="note bad">The content could not be read: {f.meta.error}. The file is indexed by name and folder only.</p>}
        <section class="card">
          <div class="card-h"><h3>Why "{catLabel(f.cat)}"</h3><span class={'chip ' + (f.locked ? 'good' : conf === 'high' ? 'good' : conf === 'medium' ? 'brass' : 'bad')}>{f.locked ? 'confirmed by you' : `${conf} confidence · ${Math.round(f.conf * 100)} %`}</span></div>
          <div class="card-b stack tight">
            {ev.filter(e => e.c === f.cat).slice(0, 6).map((e, i) => <div key={i} class="row tight small"><span class="chip mono">+{nf(e.w, 1)}</span><span class="faint mono">{e.s}</span><span>{e.t}</span></div>)}
            {others.map(c => <div key={c} class="faint small">Also considered: {catLabel(c)} ({ev.filter(e => e.c === c).slice(0, 2).map(e => e.t).join('; ')})</div>)}
            {!ev.length && <p class="muted small">No signal was found in the name, the folder or the content.</p>}
          </div>
          <div class="card-b" style="border-top:1px solid var(--line-2)"><p class="lbl" style="margin-bottom:6px">Not right? Set the type</p><Reclass key={f.id} files={[f]} /></div>
        </section>
        <section class="card">
          <div class="card-h"><h3>Belongs to</h3></div>
          <div class="card-b row"><div class="grow"><select value={f.item || ''} onChange={async (e: any) => { try { await assignFiles(db, [f.id], e.target.value || undefined); toast('Link changed. A later scan keeps it.', 'good'); } catch (x) { fail(x); } }}><option value="">No tool (general document)</option>{[...db.items.values()].sort((a, b) => itemTitle(a).localeCompare(itemTitle(b), undefined, { numeric: true })).map(i => <option key={i.id} value={i.id}>{itemTitle(i)}</option>)}</select></div>{item && <a class="btn line" href={`#/tool/${item.id}`} onClick={() => { openFile.value = null; }}>Open tool<Icon name="right" size={14} /></a>}</div>
        </section>
        <Facts f={f} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- library

export function Files() {
  rev.value;
  const q = route.value.q;
  const [cat, setCat] = useState(q.get('cat') || '');
  const [kind, setKind] = useState('');
  const [text, setText] = useState('');
  const [old, setOld] = useState(false);
  const [limit, setLimit] = useState(200);
  const [sel, setSel] = useState<Set<ID>>(new Set());
  const all = [...db.files.values()].filter(f => f.cat !== 'temp');
  const needle = text.trim().toLowerCase();
  const rows = all.filter(f => (!cat || f.cat === cat) && (!kind || f.kind === kind) && (old || (f.latest !== false && !f.dup && f.state === 'ok')) && (!needle || f.path.toLowerCase().includes(needle)));
  const { sorted, th } = useSort(rows, 'mtime', (f, k) => (k === 'item' ? (f.item ? db.items.get(f.item)?.number : '') : k === 'cat' ? catLabel(f.cat) : (f as any)[k]), true);
  const shown = sorted.slice(0, limit);
  const picked = [...sel].map(id => db.files.get(id)!).filter(Boolean);
  const kinds = [...new Set(all.map(f => f.kind))].sort();
  return (
    <div class="page">
      <PageHead title="Files" sub={`Every file the scan has seen, sorted by what it is. ${plural(rows.length, 'file')}${rows.length !== all.length ? ` of ${nf(all.length)}` : ''}. The originals stay where they are.`}><a class="btn line" href="#/review"><Icon name="inbox" />Review queue</a></PageHead>
      <div class="row">
        <input style="max-width:280px" placeholder="Filter by name or folder" value={text} onInput={(e: any) => setText(e.target.value)} />
        <div style="max-width:260px"><CatSelect value={cat} onChange={setCat} all="All document types" /></div>
        <select style="max-width:180px" value={kind} onChange={(e: any) => setKind(e.target.value)}><option value="">All formats</option>{kinds.map(k => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select>
        <label class="check" style="padding:0"><input type="checkbox" checked={old} onChange={(e: any) => setOld(e.target.checked)} /><span>Old revisions, duplicates, missing</span></label>
      </div>
      {picked.length > 0 && <Card title={`${plural(picked.length, 'file')} selected`} actions={<button class="btn ghost sm" onClick={() => setSel(new Set())}>Clear</button>}><Reclass key={picked.map(p => p.id).join()} files={picked} onDone={() => setSel(new Set())} /></Card>}
      <Card flush>
        {rows.length ? <div class="scroll"><table>
          <thead><tr><th /><th />{th('name', 'Name')}{th('cat', 'Type')}{th('item', 'Tool')}{th('dir', 'Folder')}{th('conf', 'Confidence', true)}{th('size', 'Size', true)}{th('mtime', 'Changed', true)}</tr></thead>
          <tbody>{shown.map(f => (
            <tr key={f.id} class="click" onClick={() => { openFile.value = f.id; }}>
              <td onClick={(e: Event) => e.stopPropagation()}><input type="checkbox" checked={sel.has(f.id)} onChange={() => { const s = new Set(sel); if (s.has(f.id)) s.delete(f.id); else s.add(f.id); setSel(s); }} aria-label="Select" /></td>
              <td><Thumb file={f} sq /></td><td><b>{f.name}</b>{f.latest === false && <span class="chip warn" style="margin-left:6px">old rev</span>}{f.dup && <span class="chip warn" style="margin-left:6px">copy</span>}{f.state === 'missing' && <span class="chip bad" style="margin-left:6px">missing</span>}</td>
              <td>{catLabel(f.cat)}</td><td class="mono"><ItemLink id={f.item} /></td><td class="faint small">{f.dir}</td><td class="num">{f.locked ? '✓' : Math.round(f.conf * 100) + ' %'}</td><td class="num">{bytes(f.size)}</td><td class="num">{day(f.mtime)}</td>
            </tr>))}</tbody>
        </table></div> : <Empty icon="file" title={all.length ? 'No file matches' : 'No files yet'}>{!all.length && <a class="btn" href="#/sources">Add a folder</a>}</Empty>}
        {sorted.length > limit && <div class="card-b row" style="justify-content:center"><button class="btn line" onClick={() => setLimit(limit + 400)}>Show more ({nf(sorted.length - limit)} left)</button></div>}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- review queue

export function Review() {
  rev.value;
  const [sel, setSel] = useState<Set<ID>>(new Set());
  const list = [...db.files.values()].filter(needsReview).sort((a, b) => a.path.localeCompare(b.path));
  const byDir = new Map<string, FileRec[]>();
  for (const f of list) { const l = byDir.get(f.dir); if (l) l.push(f); else byDir.set(f.dir, [f]); }
  const picked = [...sel].map(id => db.files.get(id)!).filter(Boolean);
  const confirm = async (fs: FileRec[]) => { for (const f of fs) { f.locked = true; f.conf = 1; } await db.putFiles(fs); toast(`${plural(fs.length, 'file')} confirmed.`, 'good'); };
  const toggle = (ids: ID[], on: boolean) => { const s = new Set(sel); for (const i of ids) if (on) s.add(i); else s.delete(i); setSel(s); };
  return (
    <div class="page">
      <PageHead title="Review queue" sub="Files the scan was not sure about. Set the type once and, if you like, save it as a rule: every later scan follows it. Nothing here blocks the rest of the database." />
      {!list.length && <Card><Empty icon="check" title="Nothing to review"><p>Every file has a clear type. New unclear files appear here after a scan.</p></Empty></Card>}
      {picked.length > 0 && <Card title={`${plural(picked.length, 'file')} selected`} actions={<><button class="btn line sm" onClick={() => { confirm(picked.filter(f => f.cat !== 'other')); setSel(new Set()); }}>The guess is right</button><button class="btn ghost sm" onClick={() => setSel(new Set())}>Clear</button></>}><Reclass key={picked.map(p => p.id).join()} files={picked} onDone={() => setSel(new Set())} /></Card>}
      {[...byDir.entries()].map(([dir, fs]) => (
        <Card key={dir} title={<span class="mono">{dir || '(top folder)'}</span>} tag={plural(fs.length, 'file')} actions={<label class="check" style="padding:0"><input type="checkbox" checked={fs.every(f => sel.has(f.id))} onChange={(e: any) => toggle(fs.map(f => f.id), e.target.checked)} /><span class="small">Select all</span></label>} flush>
          <div class="list">{fs.map(f => (
            <div key={f.id} class="li">
              <input type="checkbox" checked={sel.has(f.id)} onChange={(e: any) => toggle([f.id], e.target.checked)} aria-label="Select" />
              <div class="grow click" style="cursor:pointer" onClick={() => { openFile.value = f.id; }}><FileRowLite f={f} /></div>
              <span class={'chip ' + (f.cat === 'other' ? 'bad' : 'brass')}>{f.cat === 'other' ? 'no guess' : `${catLabel(f.cat)}? ${Math.round(f.conf * 100)} %`}</span>
              {f.cat !== 'other' && <button class="btn line sm" onClick={() => confirm([f])}><Icon name="check" size={14} />Right</button>}
            </div>))}</div>
        </Card>
      ))}
    </div>
  );
}
function FileRowLite({ f }: { f: FileRec }) { return <div class="row tight" style="flex-wrap:nowrap"><Thumb file={f} sq /><div><div class="t ell">{f.name}</div><div class="s">{f.meta?.error ? 'could not be read: ' + f.meta.error : [...f.ev].sort((a, b) => b.w - a.w).slice(0, 2).map(e => e.t).join('; ') || 'no signal in name, folder or content'}</div></div></div>; }

// ---------------------------------------------------------------- parts

const partFile = (p: Part) => [...db.files.values()].find(f => f.part === p.id && f.hasThumb && f.kind === 'cad3d') || [...db.files.values()].find(f => f.part === p.id && f.hasThumb);

export function Parts() {
  rev.value;
  const [text, setText] = useState('');
  const needle = text.trim().toLowerCase();
  const rows = [...db.parts.values()].filter(p => !needle || `${p.number} ${p.name} ${p.customer || ''} ${p.material || ''}`.toLowerCase().includes(needle));
  const { sorted, th } = useSort(rows, 'number', (p, k) => (k === 'bends' ? p.feat?.bends : k === 'holes' ? p.feat?.holes : k === 'dfm' ? p.feat?.score : k === 'tools' ? p.items.length : (p as any)[k]));
  return (
    <div class="page">
      <PageHead title={db.profile.part.many} sub="The customer's part is the requirement a tool has to fulfil. One part can have several tools, and a part family can share one." />
      <div class="row"><input style="max-width:280px" placeholder="Filter by number, name, material" value={text} onInput={(e: any) => setText(e.target.value)} /></div>
      <Card flush>
        {rows.length ? <div class="scroll"><table><thead><tr><th />{th('number', 'Number')}{th('name', 'Name')}{th('customer', 'Customer')}{th('material', 'Material')}{th('thickness', 't mm', true)}{th('bends', 'Bends', true)}{th('holes', 'Holes', true)}{th('dfm', 'DFM score', true)}{th('tools', 'Tools', true)}</tr></thead>
          <tbody>{sorted.map(p => <tr key={p.id} class="click" onClick={() => go('part/' + p.id)}><td><Thumb file={partFile(p)} sq icon="part" /></td><td class="mono"><b>{p.number}</b></td><td>{p.name}</td><td>{p.customer}</td><td>{matLabel(p.material)}</td><td class="num">{nf(p.thickness, 2)}</td><td class="num">{p.feat?.bends}</td><td class="num">{p.feat?.holes}</td><td class="num">{p.feat?.score}</td><td class="mono">{p.items.map(i => <span key={i} style="margin-right:6px"><ItemLink id={i} /></span>)}</td></tr>)}</tbody></table></div>
          : <Empty icon="part" title="No parts yet"><p>Parts are created from part models and part drawings found in the tool folders.</p></Empty>}
      </Card>
    </div>
  );
}

export function PartDetail() {
  rev.value;
  const p = route.value.id ? db.parts.get(route.value.id) : undefined;
  if (!p) return <div class="page"><Card><Empty icon="part" title="This part is not in the database"><a class="btn" href="#/parts">Back to the parts</a></Empty></Card></div>;
  const files = [...db.files.values()].filter(f => f.part === p.id);
  const s = p.feat;
  const tools = db.itemsOfPart(p);
  return (
    <div class="page">
      <div class="small"><a href="#/parts">{db.profile.part.many}</a> <span class="faint">/</span> <span class="mono">{p.number}</span></div>
      <PageHead title={<><span class="mono">{p.number}</span> {p.name}</>} sub={[p.customer, matLabel(p.material), p.thickness ? nf(p.thickness, 2) + ' mm' : '', p.rev ? 'revision ' + p.rev : ''].filter(Boolean).join(' · ')}>
        <a class="btn line" href={CHECKER_URL} target="_blank" rel="noopener">Feasibility Checker<Icon name="ext" size={14} /></a>
        <a class="btn line" href={FR_URL} target="_blank" rel="noopener">Feature recognition<Icon name="ext" size={14} /></a>
      </PageHead>
      <div class="cols">
        <div class="stack">
          {s && s.isSheet ? <section class="card"><div class="card-h"><h3>Features recognised in the model</h3><span class="tag">Sheet Metal Feasibility Checker engine</span></div>
            <dl class="tb" style="margin:0;border-top:0">{([['Thickness', s.t, 'mm'], ['Bends', s.bends, ''], ['Bend angles', s.bendAngles?.slice(0, 10).join('°, ') + (s.bendAngles?.length ? '°' : ''), ''], ['Smallest bend radius', s.minBendR, 'mm'], ['Holes', s.holes, ''], ['Smallest hole', s.minHole, 'mm'], ['Other cutouts', s.cutouts, ''], ['Drawn shape', s.drawn ? 'yes' : 'no', ''], ['Flat blank', s.flatL && s.flatW ? `${s.flatL} × ${s.flatW}` : undefined, 'mm'], ['Cut length', s.cutLength, 'mm'], ['Press force estimate', s.pressKN, 'kN'], ['Strip width', s.stripW, 'mm'], ['Pitch', s.stripPitch, 'mm'], ['Utilisation', s.stripUtil, '%'], ['Cheapest route at 20 000 a year', s.route, ''], ['Manufacturability score', s.score, '/ 100']] as [string, unknown, string][]).filter(r => r[1] !== undefined && r[1] !== '').map(([k, v, u]) => <div key={k}><dt>{k}</dt><dd>{String(v)}{u ? ' ' + u : ''}</dd></div>)}</dl>
          </section> : <Card><p class="muted">No sheet metal features on record. They are recognised when a STEP model of the part is scanned.</p></Card>}
          {s?.issues && s.issues.length > 0 && <Card title="Design-for-manufacture findings" tag={s.verdict} flush><div class="list">{s.issues.map((i, k) => <div key={k} class="li"><span class={'chip ' + (i.sev === 'fail' || i.sev === 'error' ? 'bad' : i.sev === 'warn' ? 'warn' : '')}>{i.sev}</span><span class="grow">{i.title}</span><span class="faint mono small">{i.code}</span></div>)}</div></Card>}
          <Card title="Files of this part" flush>{files.length ? <div class="list">{files.map(f => <FileRow key={f.id} f={f} />)}</div> : <div class="card-b muted">None.</div>}</Card>
        </div>
        <div class="stack">
          <div class="card"><Thumb file={partFile(p)} icon="part" /></div>
          <Card title={tools.length === 1 ? 'Tool that makes it' : 'Tools that make it'} flush>{tools.length ? <div class="list">{tools.map(it => <a key={it.id} class="li click" href={`#/tool/${it.id}`} style="color:inherit;text-decoration:none"><Icon name="tool" /><div class="grow"><div class="t">{itemTitle(it)}</div><div class="s">{typeLabel(it.type)}</div></div></a>)}</div> : <div class="card-b muted">No tool linked.</div>}</Card>
          {p.volume && <Card title="Annual volume"><b class="mono">{nf(p.volume)}</b> parts</Card>}
        </div>
      </div>
    </div>
  );
}
