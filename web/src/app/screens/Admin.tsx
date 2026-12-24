// Folders (sources), settings and the in-app guide.

import { useRef } from 'preact/hooks';
import type { Press, Source } from '../../core/types';
import { SCAN_VERSION, newId } from '../../core/types';
import { PROFILES } from '../../core/profile';
import { DIFFICULTY_BANDS, PERFORMANCE_BANDS } from '../../core/scoring';
import { QUERY_HELP } from '../../core/search';
import { REFS } from '../refs';
import { applyTheme, db, desktop, download, fail, loadDemo, rescan, rev, similarity, storeKind, toast } from '../state';
import { Card, Empty, Icon, PageHead, ask, bytes, catLabel, day, nf, openForm, plural, today, type FieldDef } from '../ui';
import { AddSource } from './Home';

declare const __APP_VERSION__: string;
const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
const KIND_TEXT: Record<Source['kind'], string> = { native: 'Folder on this computer', handle: 'Folder opened in this browser', upload: 'Folder or zip read once', demo: 'Demo data' };

export function Sources() {
  rev.value;
  const list = [...db.sources.values()].sort((a, b) => a.added - b.added);
  const rules = db.meta.rules;
  const exclude = (s: Source) => openForm({ title: `Folders to skip in ${s.label}`, fields: [{ key: 'ex', label: 'Folder names, separated by commas', wide: true, hint: 'for example Backup, Old, Privat. Any folder with one of these names is skipped, at every depth.' }], value: { ex: (s.exclude || []).join(', ') },
    onSave: async v => { s.exclude = String(v.ex || '').split(',').map(x => x.trim()).filter(Boolean); await db.putSource(s); toast('Saved. It applies from the next scan.', 'good'); } });
  const full = (s: Source) => ask({ title: `Read every file of ${s.label} again?`, yes: 'Full rescan',
    text: <div class="stack tight"><p>Every file is read again, not only the new and changed ones. Use it after a program update or after changing the industry profile.</p><p><b>What you typed is kept:</b> phases, dates, tryout results and actions, costs, who pays for a change, station edits, corrected file types. What the documents state is refreshed around it.</p><p class="muted small">Nothing in the folder is changed. It takes about as long as the first scan.</p></div>,
    run: () => rescan(s.id, true) });
  return (
    <div class="page">
      <PageHead title="Folders" sub="The folders the database is built from. A scan only reads. Run it again whenever you like: only new and changed files are read, and values you set by hand are kept." />
      <Card title="Add a folder"><AddSource compact /><div class="row" style="justify-content:center;margin-top:10px"><button class="btn ghost sm" onClick={loadDemo}><Icon name="play" size={14} />Load the demo company (310 invented files)</button></div></Card>
      {!list.length && <Card><Empty icon="folder" title="No folder yet"><p>Start with one customer folder or one year of projects. More can be added at any time.</p></Empty></Card>}
      {list.map(s => (
        <Card key={s.id} title={s.label} tag={KIND_TEXT[s.kind]} actions={<>
          <button class="btn sm" onClick={() => rescan(s.id)} title="Reads only files that are new or changed"><Icon name="refresh" size={14} />Scan again</button>
          <button class="btn line sm" onClick={() => full(s)} title="Reads every file again, for example after a program update. What you typed is kept.">Full rescan</button>
          <button class="btn line sm" onClick={() => exclude(s)}>Skip folders</button>
          <button class="btn danger sm" onClick={() => ask({ title: `Remove ${s.label}?`, text: 'The file records from this folder are removed from the database, together with tools the scan made from them. Tools you edited by hand are kept. The folder itself is not touched.', yes: 'Remove from the database', danger: true, run: async () => { await db.delSource(s.id); toast('Removed.'); } })}><Icon name="trash" size={14} /></button>
        </>}>
          <dl class="tb" style="margin:-14px;border-top:0">
            {s.root && <div style="grid-column:1/-1"><dt>Path</dt><dd class="mono">{s.root}</dd></div>}
            <div><dt>Last scan</dt><dd>{s.lastScan ? day(s.lastScan) : 'never'}</dd></div>
            <div><dt>Files</dt><dd>{s.stats ? nf(s.stats.files) : '–'}</dd></div><div><dt>Size</dt><dd>{s.stats ? bytes(s.stats.bytes) : '–'}</dd></div>
            <div><dt>Tools found</dt><dd>{s.stats ? nf(s.stats.items) : '–'}</dd></div><div><dt>Scan time</dt><dd>{s.stats ? nf(s.stats.ms / 1000, 1) + ' s' : '–'}</dd></div>
            {s.exclude && s.exclude.length > 0 && <div><dt>Skipped folders</dt><dd>{s.exclude.join(', ')}</dd></div>}
          </dl>
          {s.lastScan && (s.scanVersion || 1) < SCAN_VERSION && s.kind !== 'upload' && <div class="note warn" style="margin-top:22px">This folder was last read by an earlier version of the program. A full rescan picks up what this version reads in addition: promised delivery dates, time plans, post-calculations, change requests, set-up sheets and the stations of the strip layout. What you typed is kept. <button class="btn sm" style="margin-left:8px" onClick={() => full(s)}>Full rescan</button></div>}
          {s.lastScan && (s.scanVersion || 1) < SCAN_VERSION && s.kind === 'upload' && <div class="note warn" style="margin-top:22px">This folder was read by an earlier version of the program. Choose it again above to read what this version picks up in addition: promised delivery dates, time plans, post-calculations, change requests and set-up sheets. What you typed is kept.</div>}
          {s.kind === 'upload' && <p class="muted small" style="margin-top:22px">This folder was read once. To scan it again or open originals, choose it again above: it is recognised by its name and updated, not duplicated.</p>}
        </Card>
      ))}
      <Card title="Rules you taught" tag="used in every scan" flush>
        {rules.length ? <table><thead><tr><th>When</th><th>Then the file is</th><th class="num">Files matched</th><th /></tr></thead><tbody>{rules.map(r => <tr key={r.id}><td>{r.type === 'folder' ? 'folder is named' : r.type === 'ext' ? 'extension is' : r.type === 'token' ? 'file name contains' : r.type} <b class="mono">{r.pattern}</b></td><td>{r.cat ? catLabel(r.cat) : ''}</td><td class="num">{r.hits ?? ''}</td><td class="right"><button class="btn ghost sm" aria-label="Delete rule" onClick={async () => { db.meta.rules = rules.filter(x => x.id !== r.id); await db.saveMeta(); }}><Icon name="trash" size={14} /></button></td></tr>)}</tbody></table>
          : <div class="card-b muted small">None yet. When you correct a file's type in the review queue you can save the correction as a rule, for example "everything in a folder named Stansbild is a strip layout".</div>}
      </Card>
    </div>
  );
}

const PRESS_FIELDS: FieldDef[] = [{ key: 'name', label: 'Name', required: true }, { key: 'forceKN', label: 'Nominal force', type: 'number', unit: 'kN', required: true }, { key: 'bedL', label: 'Bed length (feed direction)', type: 'number', unit: 'mm' }, { key: 'bedW', label: 'Bed width', type: 'number', unit: 'mm' }, { key: 'shutMin', label: 'Shut height, min', type: 'number', unit: 'mm' }, { key: 'shutMax', label: 'Shut height, max', type: 'number', unit: 'mm' }, { key: 'stroke', label: 'Stroke', type: 'number', unit: 'mm' }, { key: 'spm', label: 'Strokes per minute', type: 'number' }, { key: 'feedW', label: 'Widest strip', type: 'number', unit: 'mm' }, { key: 'note', label: 'Note' }];

export function Settings() {
  rev.value;
  const s = db.meta.settings;
  const file = useRef<HTMLInputElement>(null);
  const save = async (fn: () => void) => { fn(); await db.saveMeta(); applyTheme(); };
  const editPress = (p?: Press) => openForm({ title: p ? `Edit ${p.name}` : 'Add a press', fields: PRESS_FIELDS, wide: true, value: p ? { ...p } : {},
    onSave: async v => { if (p) Object.assign(p, v); else db.meta.presses.push({ id: newId('p'), ...(v as any) }); db.meta.presses.sort((a, b) => a.forceKN - b.forceKN); await db.saveMeta(); },
    onDelete: p ? async () => { db.meta.presses = db.meta.presses.filter(x => x !== p); await db.saveMeta(); } : undefined });
  const backup = async () => { try { download(`toolroom-plm-backup-${today()}.zip`, await db.exportBackup(), 'application/zip'); toast('Backup saved to your downloads.', 'good'); } catch (e) { fail(e, 'The backup could not be made'); } };
  const restore = (f: File) => ask({ title: 'Restore this backup?', text: 'Everything in the database is replaced by the content of the backup. The folders on disk are not touched.', yes: 'Replace the database', danger: true, run: async () => { try { const r = await db.importBackup(new Uint8Array(await f.arrayBuffer())); applyTheme(); toast(`Restored: ${plural(r.items, 'tool')}, ${plural(r.files, 'file')}.`, 'good'); } catch (e) { fail(e, 'The backup could not be restored'); } } });
  const weights = similarity().weights;
  return (
    <div class="page">
      <PageHead title="Settings" />
      <div class="grid g2">
        <Card title="Company">
          <div class="stack">
            <label class="f"><span>Name shown on the start page and on tool passports</span><input value={db.meta.name} onChange={(e: any) => save(() => { db.meta.name = e.target.value || 'My toolroom'; s.company = e.target.value; })} /></label>
            <label class="f"><span>Your name</span><input value={s.user || ''} placeholder="for example A. Menon" onChange={(e: any) => save(() => { s.user = e.target.value.trim() || undefined; })} /><span class="hint">Written next to every change you make: who moved a phase, ticked a checklist, changed a date. On a shared computer, change it when you sit down.</span></label>
            <div class="grid g2">
              <label class="f"><span>Currency</span><select value={s.currency} onChange={(e: any) => save(() => { s.currency = e.target.value; })}>{['SEK', 'EUR', 'USD', 'GBP', 'NOK', 'DKK', 'CHF', 'INR'].map(c => <option key={c}>{c}</option>)}</select></label>
              <label class="f"><span>Appearance</span><select value={s.theme} onChange={(e: any) => save(() => { s.theme = e.target.value; })}><option value="auto">Follow the system</option><option value="light">Light</option><option value="dark">Dark</option></select></label>
            </div>
          </div>
        </Card>
        <Card title="Cost per hour" tag="used where a calculation sheet states none">
          <div class="stack">
            <div class="grid g3">
              {([['design', 'Design'], ['make', 'Manufacturing'], ['tryout', 'Tryout']] as const).map(([k, label]) => <label key={k} class="f"><span>{label}</span><div class="unitf"><input type="number" min="0" step="10" value={s.rates?.[k] ?? ''} onChange={(e: any) => save(() => { const x = parseFloat(e.target.value); s.rates = { ...(s.rates || {}), [k]: Number.isFinite(x) && x > 0 ? x : undefined }; })} /><span>{s.currency}/h</span></div></label>)}
            </div>
            <p class="faint small">The cost of a tool is hours times cost per hour, plus material. A calculation sheet that states its own rate wins. Without a rate anywhere, hours are shown but no cost and no margin.</p>
            <label class="check" style="padding:0"><input type="checkbox" checked={!!s.decimalComma} onChange={(e: any) => save(() => { s.decimalComma = e.target.checked; })} /><span>CSV exports with a decimal comma, as Excel expects in Sweden and Germany</span></label>
          </div>
        </Card>
        <Card title="Industry profile" tag="vocabulary, lifecycle and checklists">
          <div class="stack">
            <select value={s.profile} onChange={(e: any) => save(() => { s.profile = e.target.value; })}>{PROFILES.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
            <p class="muted small">{db.profile.desc}</p>
            <p class="faint small">A profile holds what the product is called, the document types and the words that name them in English, Swedish and German, the operations, the problems, the attributes and the checklists. Changing it affects the next scan; run a full rescan afterwards. A full rescan keeps what you typed.</p>
          </div>
        </Card>
        <Card title="Presses" tag="used by the press check" actions={<button class="btn sm" onClick={() => editPress()}><Icon name="plus" size={14} />Add</button>} flush>
          {db.meta.presses.length ? <table><thead><tr><th>Name</th><th class="num">Force kN</th><th class="num">Bed mm</th><th class="num">Shut height mm</th><th class="num">1/min</th></tr></thead><tbody>{db.meta.presses.map(p => <tr key={p.id} class="click" onClick={() => editPress(p)}><td><b>{p.name}</b></td><td class="num">{nf(p.forceKN)}</td><td class="num">{p.bedL && p.bedW ? `${nf(p.bedL)} × ${nf(p.bedW)}` : ''}</td><td class="num">{p.shutMin || p.shutMax ? `${nf(p.shutMin) || '?'} to ${nf(p.shutMax) || '?'}` : ''}</td><td class="num">{nf(p.spm)}</td></tr>)}</tbody></table>
            : <div class="card-b muted small">No presses yet. They are read from a press list spreadsheet when a scan finds one, or added here.</div>}
        </Card>
        <Card title="What makes two tools similar" tag="weights of the similarity measure" actions={<button class="btn ghost sm" onClick={() => save(() => { s.simWeights = undefined; })}>Reset</button>}>
          <div class="stack tight">
            {weights.map(w => <label key={w.id} class="row tight small" style="flex-wrap:nowrap"><span style="width:11rem" class="ell">{w.label}</span><input type="range" min="0" max="3" step="0.5" value={w.w} onChange={(e: any) => save(() => { s.simWeights = { ...(s.simWeights || {}), [w.id]: parseFloat(e.target.value) }; })} /><b class="mono" style="width:2rem;text-align:right">{nf(w.w, 1)}</b></label>)}
            <p class="faint small">0 leaves an attribute out. The defaults stress what drives the method of making the part: material, thickness, bends, drawn shape, stations and operations.</p>
          </div>
        </Card>
        <Card title="Scan limits">
          <div class="grid g2">
            <label class="f"><span>Read content of files up to</span><div class="unitf"><input type="number" min="1" value={s.contentMaxMB} onChange={(e: any) => save(() => { s.contentMaxMB = Math.max(1, parseFloat(e.target.value) || 40); })} /><span>MB</span></div><span class="hint">larger files are indexed by name and folder only</span></label>
            <label class="f"><span>Analyse STEP geometry up to</span><div class="unitf"><input type="number" min="1" value={s.geometryMaxMB} onChange={(e: any) => save(() => { s.geometryMaxMB = Math.max(1, parseFloat(e.target.value) || 12); })} /><span>MB</span></div><span class="hint">part models are small; tool assemblies are read by header only</span></label>
            <label class="check" style="grid-column:1/-1"><input type="checkbox" checked={s.ignoreTemp} onChange={(e: any) => save(() => { s.ignoreTemp = e.target.checked; })} /><span>Skip temporary and lock files (~$..., .tmp, .bak, Thumbs.db)</span></label>
          </div>
        </Card>
        <Card title="Backup" tag={storeKind.value === 'desktop' ? 'database file on this computer' : 'database in this browser'}>
          <div class="stack">
            <p class="muted small">{desktop.value ? <>The database is the file <span class="mono">{desktop.value.data}</span>. Copy it, or save a backup here.</> : 'The database lives in this browser on this computer. Clearing the browser data removes it, so save a backup now and then. The same backup opens in the desktop program.'}</p>
            <div class="row"><button class="btn" onClick={backup}><Icon name="download" />Save a backup</button><button class="btn line" onClick={() => file.current?.click()}><Icon name="upload" />Restore a backup</button><input ref={file} type="file" hidden accept=".zip" onChange={(e: any) => { const f = e.target.files[0]; e.target.value = ''; if (f) restore(f); }} /></div>
            <button class="btn danger sm" style="justify-self:start" onClick={() => ask({ title: 'Empty the database?', text: 'All tools, parts, lessons, file records and settings are removed. The folders on disk are not touched. Save a backup first if you may want this back.', yes: 'Empty the database', danger: true, run: async () => { await db.wipe(); applyTheme(); toast('The database is empty.'); location.hash = '#/'; } })}><Icon name="trash" size={14} />Empty the database</button>
          </div>
        </Card>
      </div>
      <p class="faint small">Toolroom PLM {VERSION} · MIT licence · {storeKind.value === 'desktop' ? `desktop program on ${desktop.value?.os}` : 'running in the browser'} · <a href="https://github.com/ajus00/toolroom-plm" target="_blank" rel="noopener">source code</a></p>
    </div>
  );
}

export function Guide() {
  const p = db.profile;
  return (
    <div class="page">
      <PageHead title="How it works" sub="The working principle in ten minutes. The full document, the presentation and the exercises are linked from the project page." />
      <div class="grid g2">
        <Card title="1 · The tool is the product">
          <div class="prose"><p>Most product lifecycle systems are built for the company that sells the sheet metal part. For a tool maker the part is a requirement; the product is the {p.item.one.toLowerCase()}. So the record at the centre is the tool, with its own lifecycle:</p>
            <div class="row tight">{p.phases.map(ph => <span key={ph.id} class={`chip ph-${ph.id}`} title={ph.desc}>{ph.label}</span>)}</div>
            <p>Everything else hangs on it: the part it makes, the station plan, the bill of materials, quotations, tryout loops, changes, maintenance and lessons.</p></div>
        </Card>
        <Card title="2 · The database fills itself">
          <ol class="steps">
            <li><div><b>List</b><div class="muted small">every file under the folder you chose; temporary and system files are skipped</div></div></li>
            <li><div><b>Find the projects</b><div class="muted small">folders that carry a number, and loose files that share one</div></div></li>
            <li><div><b>Read</b><div class="muted small">text of PDF, Word, Excel, e-mail; geometry of STEP and DXF; tables for parts lists, tryout issues, maintenance logs and cost sheets</div></div></li>
            <li><div><b>Classify with evidence</b><div class="muted small">folder words, file name words, extension, phrases in the text, table headers. Every vote is kept, so you can see why</div></div></li>
            <li><div><b>Link and build</b><div class="muted small">revision chains, identical copies, the tool record with a source for every value, lessons from problems met</div></div></li>
            <li><div><b>Ask about the rest</b><div class="muted small">unclear files wait in the review queue; a correction can become a rule</div></div></li>
          </ol>
        </Card>
        <Card title="3 · Find by part, feature, function and problem">
          <div class="prose"><p>One search box over tools, parts, files and lessons. Words are matched across English, Swedish and German, with tolerance for spelling. Filters narrow by any indexed aspect:</p>
            <ul><li><b>Part</b>: material, thickness, size, customer</li><li><b>Feature</b>: bends, holes, smallest hole, drawn shape (recognised in the STEP model)</li><li><b>Function</b>: the operations the tool performs, in the vocabulary of DIN 8580</li><li><b>Problem</b>: springback, burr, cracks, wear and others, as met in tryout and production</li><li><b>Situation</b>: lifecycle phase, tool type, press force, stations, year, performance</li></ul>
            <table><tbody>{QUERY_HELP.map(h => <tr key={h.ex}><td class="mono nowrap">{h.ex}</td><td class="muted">{h.what}</td></tr>)}</tbody></table></div>
        </Card>
        <Card title="4 · Three numbers, all explained">
          <div class="prose">
            <p><b>Difficulty of the part</b> (0 to 100): points for material strength, bends, drawn shape, small holes, stations and special operations. Under {DIFFICULTY_BANDS.moderate} is easy, from {DIFFICULTY_BANDS.difficult} difficult.</p>
            <p><b>Similarity</b> (0 to 100 %): a weighted comparison of two jobs over the attributes both have (Gower's coefficient). The share of weight that could be compared is shown beside it.</p>
            <p><b>Performance of the tool</b> (0 to 100): starts at 100 and loses points for tryout loops, unsolved issues, breakdowns, downtime and cost overrun. From {PERFORMANCE_BANDS.good} good, under {PERFORMANCE_BANDS.acceptable} poor.</p>
            <p>No number is a black box: every score opens into the list of rules that produced it, and every scanned value shows the file it came from. Blue dot: read from a file. Brass dot: computed from geometry. Green dot: entered by a person, and never overwritten by a scan.</p>
          </div>
        </Card>
        <Card title="5 · The engineering tools inside">
          <div class="prose"><ul>
            <li><b>Sheet Metal Feasibility Checker</b>: its engine reads each STEP part model, recognises thickness, bends, holes and drawn walls, unfolds the flat pattern, and proposes stations, strip and press force.</li>
            <li><b>Shear Cutting FEM Lab</b>: its solver runs under Calculators for a quick check of cutting force, edge quality, burr and punch life.</li>
            <li><b>Feature recognition</b>: opens from any part model for a face-by-face view.</li>
            <li><b>Calculators</b> with formula and source: cutting, bending, flat length, springback, deep drawing, press selection, strip utilisation, regrind plan, tool cost per part.</li>
          </ul></div>
        </Card>
        <Card title="6 · Your data stays yours">
          <div class="prose"><p>{desktop.value ? 'The desktop program reads your folders directly and keeps its database in one file on this computer. It makes no connection to the internet.' : 'This page runs entirely in your browser. Files are read on your computer and nothing is uploaded; the database is kept in the browser\'s own storage.'}</p><p>The scan never writes, moves or renames anything in your folders. A backup is one zip file of plain JSON that opens in both the browser version and the desktop program.</p></div>
        </Card>
      </div>
      <Card title="What the design rests on" tag="research and standards" flush>
        <div class="list">{REFS.map(r => <div key={r.id} class="li" style="align-items:flex-start"><Icon name="book" /><div class="grow"><div>{r.cite} {r.url && <a href={r.url} target="_blank" rel="noopener">link</a>}</div><div class="s">{r.used}</div></div></div>)}</div>
      </Card>
    </div>
  );
}
