/* ===== Post-processing models: tool life, chipping, shear angle, punch checks, advisor ===== */
var MODELS = (function () {
  const HV2MPa = 9.807;

  function solverMat(m) {
    const flow = m.table && m.table.e && m.table.e.length > 1
      ? { model: 'tab', e: m.table.e, s: m.table.s }
      : Object.assign({ model: 'sv', alpha: m.alpha == null ? 0.5 : m.alpha }, BS.fitSwiftVoce(m.YS, m.UTS, m.Ag));
    return { E: 210000, nu: 0.3, rho: 7.85e-9, flow, rateC: m.C == null ? 0.012 : m.C, rateRef: 1e-3, Tm: 1773, mT: 1.1, rhoCp: 3.611, k: 40, betaTQ: 0.9 };
  }

  /* Two-layer Archard wear life.
     wear depth per stroke w(s) = K/H * W(s)/A(s), W = Σ contact force x slip (FE), A = bin area.
     Coating (thickness th) wears at K_c/H_c until worn through, then substrate at K/H_s. */
  function wearLife(R, tool, coat, lub, opt) {
    const b = R.bins, n = b.s.length, axi = R.mode === 'axi';
    const K0 = opt.Kbase * lub.kF * (opt.kcal || 1);
    const Hs = tool.HV * HV2MPa, Hc = coat.HV > 0 ? coat.HV * HV2MPa : Hs;
    const Kc = K0 * coat.kRel, thc = (coat.th || 0) / 1000;
    const wl = opt.wlim;
    function side(Warr, rArr) {
      const wSub = new Array(n), wCo = new Array(n), life = new Array(n);
      let best = Infinity, at = 0;
      for (let i = 0; i < n; i++) {
        const A = b.hb * (axi ? rArr[i] : 1);
        const Wa = Warr[i] / A;           // N/mm per stroke
        wSub[i] = K0 / Hs * Wa; wCo[i] = coat.th ? Kc / Hc * Wa : wSub[i];
        let N;
        if (Wa <= 0) N = Infinity;
        else if (!coat.th || wl <= thc) N = wl / wCo[i];
        else N = thc / wCo[i] + (wl - thc) / wSub[i];
        life[i] = N;
        if (N < best) { best = N; at = b.s[i]; }
      }
      return { wSub, wCo, life, N: best, at };
    }
    const P = side(b.Wp, b.rP), D = side(b.Wd, b.rD);
    return { punch: P, die: D, N: Math.min(P.N, D.N), limiting: P.N <= D.N ? 'punch' : 'die', K0, Hs, Hc };
  }

  /* Edge chipping / plastic deformation screening (elastic tool FE peak stresses).
     Plastic deformation: σvM,max / Rc0.2.  Fatigue crack initiation at carbides (Kitagawa-Takahashi):
     Δσth = ΔKth / (Y √(π a)), Y = 0.73 (semi-circular surface flaw), limited to 0.6 Rc0.2. */
  function chipping(ts, tool) {
    if (!ts) return null;
    const a = tool.a * 1e-6;
    const sTh = tool.dKth / (0.73 * Math.sqrt(Math.PI * a));
    const sFat = Math.min(sTh, 0.6 * tool.Rc);
    return { plastic: ts.vmMax / tool.Rc, chip: Math.max(0, ts.s1Max) / sFat, sFat, sTh, vm: ts.vmMax, s1: ts.s1Max };
  }

  /* Shear angle by sectional superposition of the 2D force per unit cut length. */
  function shearCurve(R, kind, angDeg) {
    const s = R.hist.s, F = R.hist.F, n = s.length;
    if (!n || !kind || kind === 'none' || !(angDeg > 0)) return null;
    const axi = R.mode === 'axi';
    const Rr = axi ? R.Xp : 0;
    const per = axi ? 2 * Math.PI * R.Xp : 1;
    const f = (u) => { if (u <= 0 || u >= s[n - 1]) return 0; let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (s[m] <= u) lo = m; else hi = m; } const w = (u - s[lo]) / (s[hi] - s[lo]); return (F[lo] + w * (F[hi] - F[lo])) / per; };
    const tn = Math.tan(angDeg * Math.PI / 180);
    const segs = 360, offs = [], dl = [];
    if (axi) {
      for (let k = 0; k < segs; k++) {
        const th = (k + 0.5) / segs * 2 * Math.PI;
        offs.push(kind === 'roof' ? Rr * Math.abs(Math.cos(th)) * tn : Rr * (1 + Math.cos(th)) * tn);
        dl.push(Rr * 2 * Math.PI / segs);
      }
    } else {
      const L = 50; // per 50 mm of straight cut
      for (let k = 0; k < segs; k++) { const x = (k + 0.5) / segs * L; offs.push(kind === 'roof' ? Math.abs(x - L / 2) * tn : x * tn); dl.push(L / segs); }
    }
    const maxOff = Math.max(...offs);
    const N = 220, uMax = s[n - 1] + maxOff, us = [], Fs = [];
    for (let i = 0; i <= N; i++) {
      const u = uMax * i / N; let tot = 0;
      for (let k = 0; k < segs; k++) tot += f(u - offs[k]) * dl[k];
      us.push(u); Fs.push(tot);
    }
    const ref = axi ? R.Fmax : R.Fmax * 50;
    return { u: us, F: Fs, peak: Math.max(...Fs), ref, reduction: 1 - Math.max(...Fs) / ref, stroke: uMax };
  }

  /* Punch strength checks for a round punch. */
  function punchChecks(R, tool, t) {
    if (R.mode !== 'axi') return null;
    const r = R.Xp, d = 2 * r, A = Math.PI * r * r, F = R.Fmax;
    const sc = F / A, allow = tool.Rc / 1.5;
    const tau = F / (2 * Math.PI * r * t);
    const dmin = 4 * t * tau / allow;
    const I = Math.PI * Math.pow(d, 4) / 64, E = tool.E;
    const K = 0.7, SF = 3;
    const Lmax = (Math.PI / K) * Math.sqrt(E * I / (SF * F));
    return { sc, allow, util: sc / allow, tau, dmin, Lmax, d };
  }

  /* Simple derived quantities from a result */
  function summary(R, matRow, inp) {
    const axi = R.mode === 'axi';
    const L = axi ? 2 * Math.PI * R.Xp : 1;
    const hb = 0.8 * matRow.UTS * L * R.t;            // handbook F = 0.8 Rm L t
    let flank = 0, face = 0;
    const b = R.bins;
    for (let i = 0; i < b.s.length; i++) { if (b.s[i] > 0) flank += b.snapP.Fn[i]; else face += b.snapP.Fn[i]; }
    const sc = b.sc || 1;
    return {
      handbook: hb, ratio: R.Fmax / (matRow.UTS * L * R.t), Lcut: L,
      flankForce: flank * sc, stripEst: (inp.mu || 0.1) * flank * sc,
      pmaxP: Math.max(...b.pmaxP), pmaxD: Math.max(...b.pmaxD),
      work: R.Wcut / 1000 // J
    };
  }

  /* Literature clearance guidance (per side, % t) */
  function clearanceGuide(m) {
    const u = m.UTS;
    if (u < 450) return { lo: 5, hi: 10, txt: 'Mild and HSLA steels: about 5 % per side is the long-standing rule; engineered clearance up to about 10 % reduces burr growth and wear.', refs: ['fab'] };
    if (u < 900) return { lo: 10, hi: 15, txt: 'AHSS: start at 10–20 % (WorldAutoSteel / CPF); progressive-die trials on DP780/DP980 gave the most stable burr at 10–15 %.', refs: ['fabrd', 'fab'] };
    if (u < 1300) return { lo: 12, hi: 16, txt: 'DP980 trials: 15 % gave the best hole quality and smallest burr; 12–15 % for longest punch and die life. Up to 21 % where cut edges are later stretched.', refs: ['fab', 'ulintz'] };
    return { lo: 10, hi: 15, txt: 'MS / press-hardened: larger clearance lowers wear, but a very large clearance raises the bending stress at the punch edge and the chipping risk (Uddeholm). PHS studies tested 5–15 %.', refs: ['uddeholm', 'nothhaft'] };
  }

  /* Rule-based advisor driven by the FE result */
  function advise(ctx) {
    const { R, m, inp, tool, coat, lub, life, chip, chk, sum, shear, edgeAlt } = ctx;
    const out = [];
    const cPct = inp.clr * 100;
    const g = clearanceGuide(m);
    const e = R.edgeStrip || {};
    // 1 clearance
    if (cPct < g.lo - 0.5) out.push({ lvl: cPct < g.lo - 3 ? 'risk' : 'improve', k: 'Clearance', h: `Clearance ${cPct.toFixed(0)} % is below the ${g.lo}–${g.hi} % range for this strength level`, b: `${g.txt} Tight clearance raises lateral and stripping forces on the punch flank and risks secondary shear.`, eff: `FE here: fracture zone ${(100 * (e.fracture || 0)).toFixed(0)} %, rollover ${(100 * (e.rollover || 0)).toFixed(0)} %. Run the optimisation study to find the optimum for your tooling.`, refs: g.refs });
    else if (cPct > g.hi + 3) out.push({ lvl: 'improve', k: 'Clearance', h: `Clearance ${cPct.toFixed(0)} % is above the usual ${g.lo}–${g.hi} % range`, b: `${g.txt} Excessive clearance increases rollover and burr and bends the punch edge.`, eff: `FE here: rollover ${(100 * (e.rollover || 0)).toFixed(0)} %, burnish ${(100 * (e.burnish || 0)).toFixed(0)} % of thickness.`, refs: g.refs.concat(['uddeholm']) });
    else out.push({ lvl: 'good', k: 'Clearance', h: `Clearance ${cPct.toFixed(0)} % is inside the guided ${g.lo}–${g.hi} % range`, b: g.txt, eff: 'Fine-tune with the optimisation study (clearance × edge radius) for your tool steel and wear limit.', refs: g.refs });
    // 2 edge preparation / chipping
    if (chip) {
      const pr = chip.plastic, ci = chip.chip;
      const alt = ' Quantify the gain for this setup with the optimisation study (clearance × punch edge radius): each run re-simulates the cut with the honed edge.';
      if (pr > 1 || ci > 1) out.push({ lvl: 'risk', k: 'Edge', h: pr > 1 ? `Punch edge stress exceeds the compressive yield of ${tool.name.split(' (')[0]}` : 'Tensile stress at the punch flank exceeds the fatigue limit set by carbide size', b: `Peak von Mises ${chip.vm.toFixed(0)} MPa vs Rc0.2 ${tool.Rc} MPa (index ${pr.toFixed(2)}); peak tensile ${chip.s1.toFixed(0)} MPa vs ${chip.sFat.toFixed(0)} MPa (index ${ci.toFixed(2)}). Expect edge rounding or micro-chipping within the first strokes. Hone the edge to a small radius: punches with 0.13–0.33 mm round edges hardly chipped when punching 980 MPa steel (Mori 2020).`, eff: 'Edge radius 0.05–0.15 mm, polish the flank (Ra ≤ 0.2 µm), choose a tougher PM or ESR grade.' + alt, refs: ['mori', 'uddeholm', 'casellas'] });
      else out.push({ lvl: 'good', k: 'Edge', h: 'Punch edge stresses are below yield and fatigue limits', b: `Peak von Mises ${chip.vm.toFixed(0)} MPa (index ${pr.toFixed(2)}), peak tensile ${chip.s1.toFixed(0)} MPa (index ${ci.toFixed(2)}).`, eff: 'Keep the honed edge; re-check after regrinding (a fresh sharp edge has much higher peak stress).', refs: ['mori'] });
    }
    // 3 tool steel ranking
    if (ctx.toolRank) {
      const best = ctx.toolRank[0];
      const cur = ctx.toolRank.find(r => r.id === tool.id);
      if (best && cur && best.id !== tool.id) out.push({ lvl: 'improve', k: 'Tool steel', h: `${best.name.split(' (')[0]} scores better than the current tool steel`, b: `Ranking uses FE wear work, hardness, compressive yield and carbide-size fatigue limit. Current: life ≈ ${fmtN(cur.N)} strokes, chipping index ${cur.chip.toFixed(2)}. Best: ≈ ${fmtN(best.N)} strokes, chipping index ${best.chip.toFixed(2)}.`, eff: 'PM grades with fine carbides combine wear and chipping resistance for AHSS; ESR low-carbide grades where chipping dominates.', refs: ['uddeholm', 'mussa', 'casellas'] });
    }
    // 4 coating
    const ms = m.fam === 'MS' || m.fam === 'PHS';
    if (ms) out.push({ lvl: 'improve', k: 'Coating', h: 'Martensitic and press-hardened sheet: coatings give limited benefit', b: 'Uddeholm reports no significant benefit from coatings when blanking fully martensitic CR-MS; if coated, use a duplex treatment (plasma nitriding + PVD) against plastic deformation. Avoid nitriding the punch edge (chipping).', eff: coat.id === 'none' ? 'Current: uncoated, consistent with this guidance.' : `Current: ${coat.name}.`, refs: ['uddeholm'] });
    else if (coat.id === 'none') out.push({ lvl: 'improve', k: 'Coating', h: 'Add a PVD multilayer coating (TiAlN or AlCrN)', b: `On ${m.fam} sheet, coatings reduce galling and adhesive wear: TiAlN-coated edges showed no galling after 200 000 parts of CR800T-DP, uncoated edges galled.`, eff: ctx.coatGain ? `Model estimate: wear-limited life ×${ctx.coatGain.toFixed(1)} with ${ctx.coatBest}.` : '', refs: ['uddeholm'] });
    // 5 punch strength
    if (chk) {
      const strip = sum && sum.flankForce > 0 ? ` Radial force on the punch flank at peak ≈ ${(sum.flankForce / 1000).toFixed(1)} kN, so stripping force up to ≈ ${(sum.stripEst / 1000).toFixed(1)} kN (μ × flank force, upper bound).` : '';
      chk.strip = strip;
      if (chk.util > 1) out.push({ lvl: 'risk', k: 'Punch', h: `Punch compressive stress ${chk.sc.toFixed(0)} MPa exceeds the allowable ${chk.allow.toFixed(0)} MPa`, b: `Smallest safe hole diameter for this sheet and tool steel ≈ ${chk.dmin.toFixed(2)} mm (d_min = 4 t τ / σ_allow, σ_allow = Rc0.2/1.5).`, eff: 'Use a high-compressive-strength PM HSS, reduce the hole/thickness ratio, or pierce in two steps.', refs: ['uddeholm'] });
      else if (chk.util > 0.7) out.push({ lvl: 'improve', k: 'Punch', h: `Punch compressive stress is ${Math.round(100 * chk.util)} % of the allowable`, b: `σ = ${chk.sc.toFixed(0)} MPa, d_min ≈ ${chk.dmin.toFixed(2)} mm. Guide the punch in the stripper; maximum free length for buckling safety 3: ${chk.Lmax.toFixed(1)} mm.` + chk.strip, eff: '', refs: [] });
      else out.push({ lvl: 'good', k: 'Punch', h: 'Punch compressive and buckling loads are acceptable', b: `σ = ${chk.sc.toFixed(0)} MPa (${Math.round(100 * chk.util)} % of allowable); d_min ≈ ${chk.dmin.toFixed(2)} mm; free length ≤ ${chk.Lmax.toFixed(1)} mm for buckling safety 3.` + chk.strip, eff: '', refs: [] });
    }
    // 6 force reduction
    if (shear) out.push({ lvl: 'improve', k: 'Force', h: `${shear.kind === 'roof' ? 'Rooftop' : 'Single'} shear of ${shear.ang}° lowers the peak force by ${(100 * shear.reduction).toFixed(0)} %`, b: 'Sectional superposition of the FE force–stroke curve. Uddeholm: angles above about 1.5° add little reduction but raise edge load; trials kept shear within ±15°, 7° conical shear gave the lowest burr growth. A symmetric chamfer of 0.7 t cut force 30 % on CR1400T-MS; staggered punch lengths cut peak force for hole groups.', eff: `Peak ${(shear.peak / 1000).toFixed(1)} kN instead of ${(shear.ref / 1000).toFixed(1)} kN; the work is spread over ${shear.stroke.toFixed(2)} mm of stroke.`, refs: ['uddeholm', 'fab', 'nothhaft'] });
    // 7 snap-through
    if (m.UTS >= 1200) out.push({ lvl: 'improve', k: 'Snap-through', h: 'Expect a sharp breakthrough shock', b: `Separation at ${(100 * R.sepStroke / R.t).toFixed(0)} % of thickness releases the stored press energy suddenly; fully martensitic sheet produces a fast negative force spike that can start fatigue cracks in the tooling.`, eff: 'Use shear or staggered punches, hydraulic breakthrough dampers, minimal penetration depth, and rigid guiding.', refs: ['uddeholm'] });
    // 8 lubrication
    if (lub.id === 'dry') out.push({ lvl: 'improve', k: 'Lubrication', h: 'Dry cutting triples the assumed wear coefficient', b: 'Friction raises flank shear stresses and adhesive wear.', eff: 'Use at least mill oil; a stamping lubricant further reduces wear in the model.', refs: [] });
    // 9 edge quality for stretching
    if ((e.edgeEps || 0) > 0.6) out.push({ lvl: 'improve', k: 'Edge quality', h: `Heavily work-hardened hole edge (mean plastic strain ${(e.edgeEps || 0).toFixed(2)} within 0.1 t)`, b: 'Deformation in the shear-affected zone controls failure in sheared-edge stretching (Levy & Van Tyne). If this edge is flanged or stretched later, larger clearance, shaving, or a small-round-edge punch improve hole expansion.', eff: `Shear-affected zone with εp > 0.2 reaches ${(100 * (e.saz || 0)).toFixed(0)} % of t into the sheet.`, refs: ['levy', 'mori', 'ulintz'] });
    // 10 temperature
    if (R.Tmax > 250) out.push({ lvl: 'improve', k: 'Heat', h: `Shear zone reaches about ${R.Tmax.toFixed(0)} °C`, b: 'Adiabatic heating softens the shear band at production speeds; the punch surface stays cooler but repeated flashes can temper the edge of low-tempered tool steels.', eff: 'Prefer high-temper (≥ 500 °C) tool steels when PVD coating; check at your real punch speed.', refs: [] });
    return out;
  }

  function fmtN(N) {
    if (!isFinite(N)) return '> 10⁹';
    if (N >= 1e6) return (N / 1e6).toFixed(N >= 1e7 ? 0 : 1) + ' M';
    if (N >= 1e3) return Math.round(N / 1e3) + ' k';
    return Math.round(N).toString();
  }

  /* ===== Tool-life study (BS.lifeSim) -> strokes, life criteria and production ===== */
  function kOf(tool, coat, lub, opt) {
    const K0 = opt.Kbase * lub.kF * (opt.kcal || 1);
    const Hs = tool.HV * HV2MPa, Hc = coat.HV > 0 ? coat.HV * HV2MPa : Hs;
    return { kS: K0 / Hs, kC: coat.th ? K0 * coat.kRel / Hc : K0 / Hs, thc: (coat.th || 0) / 1000 };
  }
  /* Stroke count of each wear state for a tool steel / coating. The study advanced the leading wear point
     by dd per interval at wear-work rate w (N/mm per stroke): dN = dd / (K/H * w); the coating's K/H
     applies until the lead depth reaches the coating thickness. */
  function lifeStrokes(L, tool, coat, lub, opt) {
    const { kS, kC, thc } = kOf(tool, coat, lub, opt);
    const st = L.states.filter(s => s.ok), N = [0];
    for (let k = 0; k < st.length - 1; k++) {
      const d0 = st[k].dLead, d1 = st[k + 1].dLead, w = Math.max(1e-9, st[k].wmax);
      let dN;
      if (d1 <= thc) dN = (d1 - d0) / (kC * w);
      else if (d0 >= thc) dN = (d1 - d0) / (kS * w);
      else dN = (thc - d0) / (kC * w) + (d1 - thc) / (kS * w);
      N.push(N[k] + dN);
    }
    return N;
  }
  const cummax = (a) => { let m = -Infinity; return a.map(v => (m = Math.max(m, v))); };
  function interpN(N, y, x) {
    const n = N.length; if (!n) return 0; if (x <= N[0]) return y[0];
    for (let i = 1; i < n; i++) if (x <= N[i]) return y[i - 1] + (x - N[i - 1]) / ((N[i] - N[i - 1]) || 1) * (y[i] - y[i - 1]);
    if (n < 2) return y[n - 1];
    return y[n - 1] + (x - N[n - 1]) * (y[n - 1] - y[n - 2]) / ((N[n - 1] - N[n - 2]) || 1);
  }
  // first crossing of a growing quantity with a limit; beyond the simulated range: linear extrapolation of the last interval
  function crossing(N, y, lim) {
    if (y[0] >= lim) return { N: 0, ext: false, already: true };
    for (let i = 1; i < N.length; i++) if (y[i] >= lim) return { N: N[i - 1] + (lim - y[i - 1]) / ((y[i] - y[i - 1]) || 1e-12) * (N[i] - N[i - 1]), ext: false };
    const n = N.length; if (n < 2) return { N: Infinity, ext: true };
    const sl = (y[n - 1] - y[n - 2]) / Math.max(1e-12, N[n - 1] - N[n - 2]);
    if (!(sl > 0)) return { N: Infinity, ext: true };
    return { N: N[n - 1] + (lim - y[n - 1]) / sl, ext: true };
  }
  /* Burr model: burr height = kb x equivalent radius of the worn edge that forms it.
     The final crack runs out at the tool edge next to each burr: die edge -> burr on the hole (die side),
     punch edge -> burr on the blank/slug (punch side). */
  function lifeEval(L, N, o) {
    const st = L.states.filter(s => s.ok);
    const rP = cummax(st.map(s => s.punch.rB)), rD = cummax(st.map(s => s.die.rB));
    const burrHole = rD.map(r => o.kb * r), burrBlank = rP.map(r => o.kb * r);
    const burr = o.part === 'blank' ? burrBlank : burrHole;
    const feBurr = st.map(s => { const e = o.part === 'blank' ? s.edgeSlug : s.edgeStrip; return e ? e.burr * L.t : null; });
    const dP = cummax(st.map(s => s.punch.dmax)), dD = cummax(st.map(s => s.die.dmax)), dmx = dP.map((v, i) => Math.max(v, dD[i]));
    const cb = crossing(N, burr, o.burrLim), cw = crossing(N, dmx, o.wLim);
    const Nsim = N[N.length - 1];
    const gov = cb.N <= cw.N ? 'burr' : 'wear';
    let Ng = Math.min(cb.N, cw.N); const capped = Ng > 3 * Nsim; if (capped) Ng = 3 * Nsim;
    const at = (arr) => interpN(N, cummax(arr), Ng);
    return {
      N, Nsim, burr, burrHole, burrBlank, feBurr, rP, rD, dP, dD, dmx, cb, cw, gov, Ng, capped,
      extrap: (gov === 'burr' ? cb.ext : cw.ext) || capped,
      flankP: at(st.map(s => s.punch.flank)), flankD: at(st.map(s => s.die.flank)),
      dPg: at(st.map(s => s.punch.dmax)), dDg: at(st.map(s => s.die.dmax)), burrG: interpN(N, burr, Ng)
    };
  }
  /* Production life: face regrinding removes the flank-wear height plus a safety amount */
  function production(ev, p) {
    const Nr = ev.Ng; if (!isFinite(Nr) || Nr <= 0) return null;
    const remP = Math.max(0.01, ev.flankP + p.extra), remD = Math.max(0.01, ev.flankD + p.extra);
    const nP = Math.max(0, Math.floor(p.allowP / remP)), nD = Math.max(0, Math.floor(p.allowD / remD));
    const lifeP = Nr * (nP + 1), lifeD = Nr * (nD + 1);
    const sph = p.spm * 60 * p.oee / 100;
    const hReg = Nr / sph;
    const cost1000 = 1000 / p.pps * (p.cP / lifeP + p.cD / lifeD + (p.cR + p.down * p.cH) / Nr);
    const toolShare = 1000 / p.pps * (p.cP / lifeP + p.cD / lifeD), regShare = 1000 / p.pps * (p.cR + p.down * p.cH) / Nr;
    return { Nr, remP, remD, nP, nD, lifeP, lifeD, sph, hReg, daysReg: hReg / p.hday, partsReg: Nr * p.pps, partsP: lifeP * p.pps, partsD: lifeD * p.pps, hP: lifeP / sph, hD: lifeD / sph, daysP: lifeP / sph / p.hday, daysD: lifeD / sph / p.hday, cost1000, toolShare, regShare, avail: hReg / (hReg + p.down) };
  }
  /* equivalent edge radius of a new tool (burr model) */
  function edgeRadius(spec, t) {
    try { const s = BS.profileSamples(spec, t); return BS.edgeRounding(s.pts, t).r; } catch (e) { return null; }
  }

  return { lifeStrokes, lifeEval, production, edgeRadius, interpN, crossing, solverMat, wearLife, chipping, shearCurve, punchChecks, summary, clearanceGuide, advise, fmtN };
})();
