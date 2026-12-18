/* Python bridge: builds solver input exactly as the web app does, runs the solver and
   returns plain JSON. Loaded after solver.js, data.js and models.js. */
var SCFEM_PY = (function () {
  const QUAL = { fast: { nT: 16, steps: 3000 }, std: { nT: 22, steps: 4500 }, fine: { nT: 30, steps: 6500 } };
  const TDEF = { kind: 'radius', r: 0.02, cl: 0.15, ang: 45, rc: 0.02, cl2: 0.08, ang2: 60, pts: null, land: 0, relief: 0, face: 0 };
  const DEF = {
    mat: 'dp980', custom: null, t: 2.0, dp: 10, mode: 'axi', clr: 10, lub: 'oil', vel: 100, tool: 'd2', coat: 'none', qual: 'std',
    kBase: 2e-5, wLim: 0.03, kcal: 1, kb: 1, punch: TDEF, die: Object.assign({}, TDEF, { r: 0.03 }), frames: 1, toolStress: true
  };
  const byId = (arr, id, fb) => arr.find(x => x.id === id) || arr.find(x => x.id === fb);
  function specOf(T) { // identical to the tool designer of the web app
    const k = T.kind || 'radius', o = { kind: k };
    if (k === 'radius') o.r = +T.r || 0.02;
    if (k === 'chamfer') { o.cl = +T.cl || 0.1; o.ang = +T.ang || 45; o.rc = T.rc == null ? 0.02 : +T.rc; }
    if (k === 'double') { o.cl = +T.cl || 0.08; o.ang = +T.ang || 20; o.cl2 = +T.cl2 || 0.08; o.ang2 = +T.ang2 || 60; o.rc = T.rc == null ? 0.02 : +T.rc; }
    if (k === 'custom') o.pts = (T.pts && T.pts.length ? T.pts : [[0, 0, 0.02]]).map(p => [+p[0], +p[1], +p[2]]);
    if (+T.land > 0 && +T.relief > 0) { o.land = +T.land; o.relief = +T.relief; }
    if (+T.face > 0) o.face = +T.face;
    return o;
  }
  function state(json) {
    const s = Object.assign({}, DEF, JSON.parse(json || '{}'));
    s.punch = Object.assign({}, TDEF, s.punch || {}); s.die = Object.assign({}, TDEF, { r: 0.03 }, s.die || {});
    return s;
  }
  function parts(s) {
    const m = s.custom ? s.custom : byId(DATA.M, s.mat, 'dp980');
    return { m, lub: byId(DATA.LUB, s.lub, 'oil'), coat: byId(DATA.COATS, s.coat, 'none'), tool: byId(DATA.TOOLS, s.tool, 'd2') };
  }
  function buildP(s) {
    const { m, lub, coat } = parts(s), q = QUAL[s.qual] || QUAL.std;
    return {
      mode: s.mode, t: s.t, clr: s.clr / 100, Rp: s.dp / 2, punch: specOf(s.punch), die: specOf(s.die),
      mat: MODELS.solverMat(m), frac: { model: 'CL', ef: m.TFS }, mu: lub.mu * coat.muF, thermal: 'coupled', vReal: s.vel,
      nT: q.nT, steps: q.steps, nFrames: Math.max(1, s.frames | 0)
    };
  }
  const arr = (a, d) => Array.from(a, v => +v.toFixed(d));
  function frameOut(R, fr) {
    const C = R.conns[fr.conn], tri = [], cells = [];
    for (let e = 0; e < fr.act.length; e++) if (fr.act[e]) { tri.push(C[3 * e], C[3 * e + 1], C[3 * e + 2]); cells.push(e); }
    const pick = (a) => cells.map(e => +a[e].toPrecision(5));
    return {
      stroke: fr.stroke, punchY: fr.punchY, F: fr.F, final: fr.final,
      X: arr(fr.X.subarray(0, fr.nN), 6), Y: arr(fr.Y.subarray(0, fr.nN), 6), T: arr(fr.T.subarray(0, fr.nN), 2), tri,
      eps: pick(fr.eps), vm: pick(fr.vm), s1: pick(fr.s1), p: pick(fr.p), triax: pick(fr.tri), damage: pick(fr.dam)
    };
  }
  function toolOut(T) {
    if (!T) return null;
    return { which: T.which, X: T.X, Y: T.Y, LX: T.LX, LY: T.LY, conn: T.conn, vm: T.vm, s1: T.s1, s3: T.s3, vmMax: T.vmMax, s1Max: T.s1Max, s3Min: T.s3Min, vmLoc: T.vmLoc, s1Loc: T.s1Loc, Fapplied: T.Fapplied, edgeR: T.edgeR };
  }
  function simulate(json) {
    const s = state(json), P = buildP(s), { m, lub, coat, tool } = parts(s);
    const R = BS.run(P, null);
    if (!R.ok) return JSON.stringify({ ok: false, error: R.err || 'run failed' });
    if (s.toolStress) {
      try { R.toolP = BS.toolStress(R, 'punch', tool.E, tool.nu); } catch (e) { R.toolP = null; }
      try { R.toolD = BS.toolStress(R, 'die', tool.E, tool.nu); } catch (e) { R.toolD = null; }
    }
    const life = MODELS.wearLife(R, tool, coat, lub, { Kbase: s.kBase, wlim: s.wLim, kcal: s.kcal });
    const chip = R.toolP ? MODELS.chipping(R.toolP, tool) : null;
    const sum = MODELS.summary(R, m, { mu: lub.mu * coat.muF });
    const chk = MODELS.punchChecks(R, tool, s.t);
    const rP = MODELS.edgeRadius(R.tools.punch.spec, R.t) || 0.005, rD = MODELS.edgeRadius(R.tools.die.spec, R.t) || 0.005;
    const out = {
      ok: true, input: s, material: m, tool, coating: coat, lubricant: lub,
      mode: R.mode, t: R.t, Xp: R.Xp, Xd: R.Xd, c: R.c, mesh: { nx: R.mesh.nx, ny: R.mesh.ny, ne: R.mesh.ne, nN: R.mesh.nN },
      numerics: R.numerics, tools: R.tools, Fmax: R.Fmax, sFmax: R.sFmax, sepStroke: R.sepStroke, separated: R.separated,
      crackP: R.crackP, crackD: R.crackD, Wcut: R.Wcut, KEratio: R.KEratio, Tmax: R.Tmax, stripForce: R.stripForce,
      hist: R.hist, edgeStrip: R.edgeStrip, edgeSlug: R.edgeSlug, bins: R.bins, warnings: R.warnings,
      life, chip, summary: sum, checks: chk, burr: { hole: s.kb * rD, blank: s.kb * rP, rEqPunch: rP, rEqDie: rD, kb: s.kb },
      toolP: toolOut(R.toolP), toolD: toolOut(R.toolD),
      frames: R.frames.map(fr => frameOut(R, fr))
    };
    return JSON.stringify(out);
  }
  function lifeStudy(json, optJson) {
    const s = state(json), opt = JSON.parse(optJson || '{}'), P = buildP(Object.assign({}, s, { frames: 1 }));
    P.nFrames = 0;
    const dMax = opt.dMax > 0 ? opt.dMax : Math.round(Math.min(0.3, Math.max(0.04, 0.06 * s.t)) * 200) / 200;
    const L = BS.lifeSim(P, { dMax }, null);
    return JSON.stringify(Object.assign(L, { stateIn: s }));
  }
  // map a study onto strokes and production for any tool steel / coating
  function lifeEval(lJson, oJson) {
    const L = JSON.parse(lJson), o = JSON.parse(oJson), s = L.stateIn;
    const tool = byId(DATA.TOOLS, o.tool || s.tool, 'd2'), coat = byId(DATA.COATS, o.coat || s.coat, 'none'), lub = byId(DATA.LUB, s.lub, 'oil');
    const N = MODELS.lifeStrokes(L, tool, coat, lub, { Kbase: o.kBase || s.kBase, kcal: o.kcal || s.kcal });
    const burrLim = o.burrLim > 0 ? o.burrLim : Math.round(0.1 * s.t * 1000) / 1000;
    const ev = MODELS.lifeEval(L, N, { part: o.part || 'hole', burrLim, wLim: o.wLim || s.wLim, kb: o.kb || s.kb });
    const prod = MODELS.production(ev, Object.assign({ spm: 30, oee: 70, pps: 1, hday: 16, allowP: 3, allowD: 2, extra: 0.05, down: 0.5, cP: 250, cD: 400, cR: 80, cH: 200 }, o.prod || {}));
    return JSON.stringify({ N, ev, prod, burrLim, tool: tool.id, coat: coat.id });
  }
  function outline(specJson, t, a, b) {
    const pr = BS.buildProfile(specOf(JSON.parse(specJson)), Math.max(20, 12 * t));
    return JSON.stringify({ pts: BS.profVerts(pr, a, b), ext: pr.ext, rfil: pr.rfil, rEq: MODELS.edgeRadius(specOf(JSON.parse(specJson)), t) });
  }
  /* 3D shaped punch (solver3d.js): same inputs plus shape = {kind: 'rect'|'square'|'slot'|'round', a, b, r} */
  const Q3 = { fast: { nT: 8, dsF: 2.0, msMax: 20000 }, std: { nT: 10, dsF: 1.6, msMax: 15000 }, fine: { nT: 14, dsF: 1.3, msMax: 12000 } };
  function simulate3d(json) {
    const s = state(json), P = buildP(s), q = Q3[s.qual] || Q3.std, { m } = parts(s);
    Object.assign(P, { shape: s.shape || { kind: 'rect', a: 20, b: 10, r: 2 }, nT: q.nT, dsF: q.dsF, msMax: q.msMax, steps: 2000, nFrames: 0 });
    let R;
    try { R = BS3.run(P, null); } catch (e) { return JSON.stringify({ ok: false, error: e.message }); }
    const L = R.shape.perim, t = R.t, pct = (v) => v == null ? null : +(100 * v).toFixed(1);
    const es = R.edgeStraight, ec = R.edgeCorner;
    const summary = {
      shape: R.shape.kind, perimeter_mm: +L.toFixed(2), peak_force_kN: +(R.Fmax / 1000).toFixed(2),
      handbook_force_kN: +(0.8 * m.UTS * L * t / 1000).toFixed(2), force_coefficient: +(R.Fmax / (m.UTS * L * t)).toFixed(3),
      force_per_mm_straight_N: R.fStraight == null ? null : Math.round(R.fStraight), force_per_mm_corner_N: R.fCorner == null ? null : Math.round(R.fCorner),
      separation_stroke_mm: R.separated ? +R.sepStroke.toFixed(4) : null, separation_pct_t: R.separated ? pct(R.sepStroke / t) : null,
      cutting_work_J: +(R.Wcut / 1000).toFixed(2),
      rollover_straight_pct: es ? pct(es.rollover) : null, burnish_straight_pct: es ? pct(es.burnish) : null, fracture_straight_pct: es ? pct(es.fracture) : null,
      rollover_corner_pct: ec ? pct(ec.rollover) : null, burnish_corner_pct: ec ? pct(ec.burnish) : null, fracture_corner_pct: ec ? pct(ec.fracture) : null,
      tetrahedra: R.mesh.ne, cpu_s: +R.numerics.cpu.toFixed(1), ke_ratio: +R.numerics.keRatio.toFixed(4)
    };
    return JSON.stringify({ ok: true, input: s, material: m, shape: R.shape, geo: R.geo, t, c: R.c, Fmax: R.Fmax, sFmax: R.sFmax,
      sepStroke: R.sepStroke, separated: R.separated, crackP: R.crackP, Wcut: R.Wcut, hist: R.hist, edges: R.edges,
      edgeStraight: es, edgeCorner: ec, fStraight: R.fStraight, fCorner: R.fCorner, mesh: R.mesh, numerics: R.numerics, warnings: R.warnings, summary });
  }
  function data() { return JSON.stringify({ M: DATA.M, TOOLS: DATA.TOOLS, COATS: DATA.COATS, LUB: DATA.LUB, REFS: DATA.REFS }); }
  return { simulate, simulate3d, lifeStudy, lifeEval, outline, data };
})();
