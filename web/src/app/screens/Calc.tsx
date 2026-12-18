// Engineering calculators, each with its formula and source, and a quick run of the Shear Cutting FEM Lab solver.

import { useEffect, useState } from 'preact/hooks';
import { CALCS, type CalcDef } from '../../core/calc';
import { femData, femRun, femStop, type FemData, type FemInput, type FemResult } from '../env';
import { db, go, rev, route } from '../state';
import { Bars, Card, Icon, Kpi, PageHead, nf, sig3 } from '../ui';

const FEM_URL = 'https://ajumenon.com/shear-cutting-fem-lab/';

function CalcView({ def }: { def: CalcDef }) {
  const init = () => Object.fromEntries(def.inputs.map(i => [i.id, i.def])) as Record<string, number | string>;
  const [v, setV] = useState(init);
  useEffect(() => { setV(init()); }, [def.id]);
  const ctx = { profile: db.profile, presses: db.meta.presses, currency: db.meta.settings.currency };
  const vals: Record<string, number | string> = {};
  for (const i of def.inputs) { const x = v[i.id] ?? i.def; vals[i.id] = i.type === 'number' ? (parseFloat(String(x).replace(',', '.')) || 0) : x; }
  let out: ReturnType<CalcDef['run']> | null = null, err = '';
  try { out = def.run(vals, ctx); } catch (e) { err = e instanceof Error ? e.message : String(e); }
  const main = out?.results.find(r => r.main) || out?.results[0];
  return (
    <div class="stack">
      <div class="card" style="display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr)">
        <div class="stack" style="padding:16px;border-right:1px solid var(--line)">
          <p class="muted small">{def.what}</p>
          {def.inputs.map(i => (
            <label key={i.id} class="f"><span>{i.label}</span>
              {i.type === 'material' ? <select value={String(v[i.id] ?? i.def)} onChange={(e: any) => setV(s => ({ ...s, [i.id]: e.target.value }))}>{db.profile.materials.map(m => <option key={m.id} value={m.id}>{m.label} · Rm {m.rm} MPa</option>)}</select>
                : i.type === 'choice' ? <select value={String(v[i.id] ?? i.def)} onChange={(e: any) => setV(s => ({ ...s, [i.id]: e.target.value }))}>{(i.choices || []).map(([id, l]) => <option key={id} value={id}>{l}</option>)}</select>
                : <div class={i.unit ? 'unitf' : ''}><input type="number" inputMode="decimal" step={i.step ?? 'any'} min={i.min} max={i.max} value={String(v[i.id] ?? i.def)} onInput={(e: any) => setV(s => ({ ...s, [i.id]: e.target.value }))} />{i.unit && <span>{i.unit}</span>}</div>}
              {i.hint && <span class="hint">{i.hint}</span>}
            </label>
          ))}
          <button class="btn ghost sm" style="justify-self:start" onClick={() => setV(init())}><Icon name="refresh" size={14} />Reset to the example</button>
        </div>
        <div class="stack" style="padding:16px">
          {err && <p class="note bad">{err}</p>}
          {main && <div><p class="lbl">{main.label}</p><div style="font:650 2.6rem/1.05 var(--head);font-variant-numeric:tabular-nums">{main.value}<small style="font:500 1rem var(--body);color:var(--ink-2);margin-left:6px">{main.unit}</small></div>{main.note && <p class="muted small" style="margin-top:4px">{main.note}</p>}</div>}
          <div class="grid g2">{out?.results.filter(r => r !== main).map(r => <div key={r.label} class="card kpi" style="padding:10px 12px"><p class="lbl">{r.label}</p><b style="font-size:1.25rem">{r.value}<small>{r.unit}</small></b>{r.note && <span>{r.note}</span>}{r.level && r.level !== 'ok' && <span class={'chip ' + r.level} style="margin-top:6px">{r.level === 'bad' ? 'not acceptable' : 'check'}</span>}</div>)}</div>
          {out?.bars && out.bars.length > 0 && <Bars rows={out.bars.map(b => ({ label: b.label, value: b.value / (b.max || 1) * 100, text: `${sig3(b.value)} ${b.unit}`, cls: b.on ? 'brass' : '' }))} max={100} />}
          {out?.notes.map((n, i) => <p key={i} class="note">{n}</p>)}
        </div>
      </div>
      <details class="fold" open><summary>Formula and source</summary><div class="stack tight">{def.formula.map((f, i) => <div key={i} class="mono small">{f}</div>)}<p class="muted small" style="margin-top:6px">{def.source}</p></div></details>
    </div>
  );
}

function Curve({ pts }: { pts: [number, number][] }) {
  if (pts.length < 2) return null;
  const W = 520, H = 180, mx = Math.max(...pts.map(p => p[0])) || 1, my = Math.max(...pts.map(p => p[1])) || 1;
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${(40 + p[0] / mx * (W - 50)).toFixed(1)} ${(H - 24 - p[1] / my * (H - 36)).toFixed(1)}`).join('');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style="width:100%" role="img" aria-label="Punch force over stroke">
      <path d={`M40 8V${H - 24}H${W - 8}`} fill="none" stroke="var(--line)" />
      <path d={d} fill="none" stroke="var(--green)" stroke-width="2" />
      <text x="40" y={H - 6} font-size="11" fill="var(--ink-3)" font-family="var(--mono)">stroke 0 to {nf(mx, 2)} mm</text>
      <text x="44" y="18" font-size="11" fill="var(--ink-3)" font-family="var(--mono)">force, peak {nf(my / 1000, 1)} kN</text>
    </svg>
  );
}

function Fem() {
  const [data, setData] = useState<FemData | null>(null);
  const [inp, setInp] = useState<FemInput>({ mat: 'dp600', t: 1.5, dp: 10, clr: 10, tool: 'd2', coat: 'none', lub: 'oil', qual: 'fast' });
  const [res, setRes] = useState<FemResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { femData().then(setData).catch(e => setErr(e instanceof Error ? e.message : String(e))); }, []);
  const run = async () => { setBusy(true); setErr(''); try { setRes(await femRun(inp)); } catch (e) { const m = e instanceof Error ? e.message : String(e); if (m !== 'Stopped.') setErr(m); } finally { setBusy(false); } };
  const set = (k: keyof FemInput, val: any) => setInp(s => ({ ...s, [k]: val }));
  const sel = (k: keyof FemInput, label: string, list: { id: string; name: string }[] | undefined) => <label class="f"><span>{label}</span><select value={String(inp[k])} onChange={(e: any) => set(k, e.target.value)}>{(list || []).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>;
  const num = (k: keyof FemInput, label: string, unit: string, step: number) => <label class="f"><span>{label}</span><div class="unitf"><input type="number" step={step} value={String(inp[k])} onInput={(e: any) => set(k, parseFloat(e.target.value) || 0)} /><span>{unit}</span></div></label>;
  const e = res?.edge;
  return (
    <div class="stack">
      <div class="card" style="display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr)">
        <div class="stack" style="padding:16px;border-right:1px solid var(--line)">
          <p class="muted small">A finite element simulation of one round punch cutting through the sheet: force, cut-edge zones, burr and punch life. It is the solver of the Shear Cutting FEM Lab, running in this page.</p>
          {sel('mat', 'Sheet material', data?.M)}
          <div class="grid g2">{num('t', 'Thickness', 'mm', 0.1)}{num('dp', 'Punch diameter', 'mm', 0.5)}</div>
          {num('clr', 'Clearance per side', '% of t', 1)}
          <div class="grid g2">{sel('tool', 'Tool steel', data?.TOOLS)}{sel('coat', 'Coating', data?.COATS)}</div>
          <div class="grid g2">{sel('lub', 'Lubrication', data?.LUB)}<label class="f"><span>Mesh</span><select value={inp.qual} onChange={(ev: any) => set('qual', ev.target.value)}><option value="fast">Fast, about 10 s</option><option value="std">Standard, about 40 s</option></select></label></div>
          <div class="row"><button class="btn" disabled={busy || !data} onClick={run}>{busy ? <span class="spin" /> : <Icon name="play" />}{busy ? 'Simulating' : 'Run the simulation'}</button>{busy && <button class="btn line" onClick={() => { femStop(); setBusy(false); }}>Stop</button>}</div>
          <a class="small" href={FEM_URL} target="_blank" rel="noopener">Open the full FEM lab for shaped punches, tool stress and life studies <Icon name="ext" size={12} /></a>
        </div>
        <div class="stack" style="padding:16px">
          {err && <p class="note bad">{err}</p>}
          {!res && !err && <div class="empty"><Icon name="sparkle" size={34} /><p>{busy ? 'Solving. The page stays usable meanwhile.' : 'Set the values and run. The example is a 10 mm hole in 1.5 mm DP600.'}</p></div>}
          {res && <>
            <div><p class="lbl">Peak punch force</p><div style="font:650 2.6rem/1.05 var(--head);font-variant-numeric:tabular-nums">{nf(res.Fmax / 1000, 1)}<small style="font:500 1rem var(--body);color:var(--ink-2);margin-left:6px">kN</small></div><p class="muted small">Handbook rule 0.8 · Rm · L · t gives {nf(res.handbook / 1000, 1)} kN. The simulation is {nf((res.Fmax / res.handbook - 1) * 100)} % {res.Fmax >= res.handbook ? 'higher' : 'lower'} because it includes friction, hardening and the edge radius.</p></div>
            <div class="grid g2">
              <Kpi label="Punch life to regrind" value={res.life ? nf(res.life.N) : '–'} unit="strokes" note={res.life ? `limited by the ${res.life.limiting}` : undefined} />
              <Kpi label="Burr height, new edge" value={e ? nf(e.burr * 1000) : '–'} unit="µm" />
              <Kpi label="Punch stress used" value={res.checks ? nf(res.checks.util * 100) : '–'} unit="%" note={res.checks ? `smallest safe punch Ø ${nf(res.checks.dmin, 1)} mm` : undefined} />
              <Kpi label="Stripping force" value={nf(res.stripEst)} unit="N" note={`cutting work ${nf(res.work, 1)} J`} />
            </div>
            {e && <div><p class="lbl" style="margin-bottom:6px">Cut edge of the hole, share of thickness</p><Bars max={100} rows={[{ label: 'Rollover', value: e.rollover * 100, text: nf(e.rollover * 100) + ' %' }, { label: 'Burnish (sheared)', value: e.burnish * 100, text: nf(e.burnish * 100) + ' %', cls: 'brass' }, { label: 'Fracture', value: e.fracture * 100, text: nf(e.fracture * 100) + ' %' }]} /></div>}
            <Curve pts={res.curve} />
            {res.warnings.map((w, i) => <p key={i} class="note">{w}</p>)}
            <p class="faint small">{res.material} · solved in {nf(res.cpu, 1)} s · {res.separated ? `separation at ${nf(res.sepStroke, 2)} mm stroke` : 'the slug did not separate within the stroke'}</p>
          </>}
        </div>
      </div>
      <details class="fold"><summary>Method and limits</summary><div class="stack tight small muted"><p>Explicit dynamic finite elements, axisymmetric, elastic-plastic with strain-rate and thermal softening, ductile fracture by a Cockcroft-Latham criterion, Archard wear for tool life. Full description and validation in the Shear Cutting FEM Lab documentation.</p><p>Valid for round punches. For other shapes the force scales with the cut length, but corners change edge quality and tool stress: use the full lab.</p></div></details>
    </div>
  );
}

export function Calculators() {
  rev.value;
  const id = route.value.id || 'cut';
  const def = CALCS.find(c => c.id === id);
  const groups = [...new Set(CALCS.map(c => c.group))];
  return (
    <div class="page">
      <PageHead title="Calculators" sub="The questions a tool designer answers many times a week, with the formula and its source beside every result. Forces come from the same code as the Sheet Metal Feasibility Checker, so the numbers agree." />
      <div class="cols" style="grid-template-columns:250px minmax(0,1fr)">
        <div class="stack">
          {groups.map(g => <div key={g} class="facet"><h4>{g}</h4>{CALCS.filter(c => c.group === g).map(c => <button key={c.id} class={c.id === id ? 'on' : ''} onClick={() => go('calc/' + c.id)}><span>{c.title}</span></button>)}</div>)}
          <div class="facet"><h4>Simulation</h4><button class={id === 'fem' ? 'on' : ''} onClick={() => go('calc/fem')}><span>Shear cutting FEM</span></button></div>
        </div>
        <div class="stack"><h2>{id === 'fem' ? 'Shear cutting simulation' : def?.title}</h2>{id === 'fem' ? <Fem /> : def ? <CalcView def={def} /> : <p class="muted">Choose a calculator.</p>}</div>
      </div>
    </div>
  );
}
