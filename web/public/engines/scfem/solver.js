'use strict';
/* =====================================================================
   Shear-cutting FEM solver
   Explicit dynamic, updated Lagrangian, 2D axisymmetric (round punch)
   or plane strain (straight cut line).
   - Crossed-triangle mesh, linear triangles with nodally averaged
     volumetric strain rate (ANP type, Bonet & Burton 1998) -> no
     volumetric locking in plastic flow, incl. axisymmetry.
   - Hypoelastic-plastic J2, Jaumann rate, radial return with Newton.
   - Hardening: Swift-Voce mix or tabulated; Johnson-Cook strain-rate
     and thermal softening; adiabatic heating + nodal heat conduction.
   - Uncoupled ductile damage (normalised Cockcroft-Latham or
     Rice-Tracey), element deletion, node release at crack tips.
   - Rigid punch / die / stripper with rounded or chamfered edges,
     kinematic contact with Coulomb friction.
   - Archard wear work (contact force x slip) binned along tool profiles.
   Units: mm, N, s, MPa, tonne.
   ===================================================================== */

var BS = (function () {
  const PI = Math.PI;

  /* ---------- flow curve ---------- */
  function makeFlow(f) {
    if (f.model === 'tab') {
      const E = f.e, S = f.s, n = E.length;
      const k = n > 1 ? Math.max(0, (S[n - 1] - S[n - 2]) / Math.max(1e-9, E[n - 1] - E[n - 2])) : 0;
      const find = (e) => { let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (E[m] <= e) lo = m; else hi = m; } return lo; };
      return {
        s(e) { if (e <= E[0]) return S[0]; if (e >= E[n - 1]) return S[n - 1] + k * (e - E[n - 1]); const i = find(e); return S[i] + (S[i + 1] - S[i]) * (e - E[i]) / (E[i + 1] - E[i]); },
        h(e) { if (e >= E[n - 1]) return k; if (e <= E[0]) return n > 1 ? (S[1] - S[0]) / (E[1] - E[0]) : 0; const i = find(e); return Math.max(0, (S[i + 1] - S[i]) / (E[i + 1] - E[i])); }
      };
    }
    const K = f.K, e0 = f.e0, n = f.n, s0 = f.s0, Q = f.Q, b = f.b, al = f.alpha;
    return {
      s(e) { return al * K * Math.pow(e0 + e, n) + (1 - al) * (s0 + Q * (1 - Math.exp(-b * e))); },
      h(e) { return al * K * n * Math.pow(e0 + e, n - 1) + (1 - al) * Q * b * Math.exp(-b * e); }
    };
  }

  /* ---------- Swift / Voce identification from datasheet values ----------
     Considère: at true uniform strain eu, dσ/dε = σ.  Both laws are fitted
     to σ(0)=YS and to Considère at eu with engineering UTS. */
  function fitSwiftVoce(YS, UTS, Ag) {
    const eu = Math.log(1 + Ag), su = UTS * Math.exp(eu);
    // Swift: n = e0 + eu, K = su / n^n ;  YS = K e0^n
    let lo = 1e-6, hi = 5;
    const fS = (e0) => { const n = e0 + eu; return su * Math.pow(e0 / n, n) - YS; };
    for (let i = 0; i < 200; i++) { const m = 0.5 * (lo + hi); if (fS(m) > 0) hi = m; else lo = m; }
    const e0 = 0.5 * (lo + hi), n = e0 + eu, K = su / Math.pow(n, n);
    // Voce: s0=YS, Q b e^{-b eu} = su, YS + Q(1-e^{-b eu}) = su
    const target = (su - YS) / su;
    let b = 1;
    if (target > eu * 1.0001) {
      let bl = 1e-6, bh = 500;
      const g = (bb) => (Math.exp(bb * eu) - 1) / bb - target;
      for (let i = 0; i < 200; i++) { const m = 0.5 * (bl + bh); if (g(m) > 0) bh = m; else bl = m; }
      b = 0.5 * (bl + bh);
    } else { b = 1 / Math.max(eu, 1e-3); }
    const Q = su * Math.exp(b * eu) / b;
    return { K, e0, n, s0: YS, Q, b };
  }

  /* ---------- graded spacing ---------- */
  function graded(L, h0, g, hmax) {
    if (L <= 1e-9) return [];
    const s = []; let sum = 0, hh = h0;
    while (sum < L - 1e-9) { s.push(hh); sum += hh; hh = Math.min(hh * g, hmax); }
    if (s.length > 1 && s[s.length - 1] < 0.5 * s[s.length - 2]) { const l = s.pop(); s[s.length - 1] += l; }
    sum = s.reduce((a, b) => a + b, 0);
    const k = L / sum; for (let i = 0; i < s.length; i++) s[i] *= k;
    return s;
  }

  /* ---------- general tool profiles ----------
     Local frame of each tool: the tool occupies the upper-left region, nominal face line Y=0
     (X<0), nominal flank X=0 (Y>0); the cutting corner is at the origin.
     A profile is a complete polyline from far on the face to far up the flank, with the tool on
     the left of the travel direction. It is built from a spec:
       kind: 'sharp' | 'radius' | 'chamfer' | 'chamferR' | 'double' | 'custom' | 'poly'
       r (radius / chamfer-corner radius), cl & ang (chamfer length along the chamfer, angle to
       the face in deg), cl2 & ang2 (second chamfer), rc (corner radius of chamfer kinds),
       pts [[X,Y,r],..] drawn control vertices (first on the face line, last on the flank line),
       poly [[X,Y],..] explicit polyline (worn tools), face (concave face angle, deg),
       land (flank length before relief, mm), relief (flank relief / back-taper angle, deg).   */
  const D2R = Math.PI / 180, RMIN = 0.005;
  function ctrlFromSpec(sp) {
    const k = sp.kind || 'radius';
    if (k === 'sharp') return [[0, 0, RMIN]];
    if (k === 'radius') return [[0, 0, Math.max(RMIN, +sp.r || 0.02)]];
    if (k === 'chamfer' || k === 'chamferR') {
      const L = Math.max(0.005, +sp.cl || 0.1), a = Math.min(85, Math.max(5, sp.ang == null ? 45 : +sp.ang)) * D2R;
      const rr = Math.max(RMIN, sp.rc == null ? 0.02 : +sp.rc);
      return [[-L * Math.cos(a), 0, rr], [0, L * Math.sin(a), rr]];
    }
    if (k === 'double') {
      const L1 = Math.max(0.005, +sp.cl || 0.08), a1 = Math.min(85, Math.max(3, +sp.ang || 20)) * D2R;
      const L2 = Math.max(0.005, +sp.cl2 || 0.08), a2 = Math.min(88, Math.max(5, +sp.ang2 || 60)) * D2R;
      const dx = L1 * Math.cos(a1) + L2 * Math.cos(a2), rr = Math.max(RMIN, sp.rc == null ? 0.02 : +sp.rc);
      return [[-dx, 0, rr], [-dx + L1 * Math.cos(a1), L1 * Math.sin(a1), rr], [0, L1 * Math.sin(a1) + L2 * Math.sin(a2), rr]];
    }
    if (k === 'custom' && Array.isArray(sp.pts) && sp.pts.length >= 1) {
      const p = sp.pts.map(q => [Math.min(0, +q[0] || 0), Math.max(0, +q[1] || 0), Math.max(RMIN, +q[2] || RMIN)]);
      p[0][1] = 0; p[p.length - 1][0] = 0;
      if (p.length === 1) { p[0][0] = 0; p[0][1] = 0; }
      return p;
    }
    return [[0, 0, 0.02]];
  }
  // fillet the interior vertices of a control polygon [[x,y,r],..]
  function filletPolyline(ctrl) {
    const out = [[ctrl[0][0], ctrl[0][1]]];
    let rfil = Infinity;
    for (let i = 1; i < ctrl.length - 1; i++) {
      const P = ctrl[i], A = ctrl[i - 1], B = ctrl[i + 1];
      let r = P[2] || 0;
      const ux = A[0] - P[0], uy = A[1] - P[1], vx = B[0] - P[0], vy = B[1] - P[1];
      const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
      if (r <= 1e-9 || lu < 1e-12 || lv < 1e-12) { out.push([P[0], P[1]]); continue; }
      const ex = ux / lu, ey = uy / lu, fx = vx / lv, fy = vy / lv;
      const ang = Math.acos(Math.max(-1, Math.min(1, ex * fx + ey * fy)));
      if (ang < 1e-3 || Math.PI - ang < 1e-3) { out.push([P[0], P[1]]); continue; }
      let td = r / Math.tan(ang / 2);
      const tmax = 0.5 * Math.min(lu, lv) * (i === 1 || i === ctrl.length - 2 ? 1.0 : 1.0);
      if (td > tmax) { td = tmax; r = td * Math.tan(ang / 2); }
      rfil = Math.min(rfil, r);
      const T1 = [P[0] + ex * td, P[1] + ey * td], T2 = [P[0] + fx * td, P[1] + fy * td];
      const bx = ex + fx, by = ey + fy, bl = Math.hypot(bx, by), dc = r / Math.sin(ang / 2);
      const C = [P[0] + bx / bl * dc, P[1] + by / bl * dc];
      const a1 = Math.atan2(T1[1] - C[1], T1[0] - C[0]); let da = Math.atan2(T2[1] - C[1], T2[0] - C[0]) - a1;
      while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
      const n = Math.max(4, Math.ceil(Math.abs(da) / (5 * D2R)));
      for (let k = 0; k <= n; k++) { const a = a1 + da * k / n; out.push([C[0] + r * Math.cos(a), C[1] + r * Math.sin(a)]); }
    }
    out.push([ctrl[ctrl.length - 1][0], ctrl[ctrl.length - 1][1]]);
    return { pts: out, rfil: isFinite(rfil) ? rfil : 0.02 };
  }
  function buildProfile(sp, Lfar) {
    sp = sp || { kind: 'radius', r: 0.02 };
    Lfar = Lfar || 60;
    let pts, rfil = 0.02;
    if (sp.kind === 'poly' && Array.isArray(sp.poly) && sp.poly.length >= 3) {
      pts = sp.poly.map(p => [+p[0], +p[1]]);
      const a = pts[0], b = pts[1], m = pts.length;
      const dl = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
      if (a[0] > -Lfar * 0.5) pts.unshift([a[0] + (a[0] - b[0]) / dl * Lfar, a[1] + (a[1] - b[1]) / dl * Lfar]);
      const c = pts[pts.length - 1], d = pts[pts.length - 2], dl2 = Math.hypot(c[0] - d[0], c[1] - d[1]) || 1;
      if (c[1] < Lfar * 0.5) pts.push([c[0] + (c[0] - d[0]) / dl2 * Lfar, c[1] + (c[1] - d[1]) / dl2 * Lfar]);
      rfil = sp.rfil || 0.01;
    } else {
      const ctrl = ctrlFromSpec(sp);
      const g = Math.min(20, Math.max(0, +sp.face || 0)) * D2R;
      const A = ctrl[0], B = ctrl[ctrl.length - 1];
      const full = [[A[0] - Lfar * Math.cos(g), A[1] + Lfar * Math.sin(g), 0]].concat(ctrl);
      const land = +sp.land, rel = Math.min(15, Math.max(0, +sp.relief || 0)) * D2R;
      if (land > 0 && rel > 1e-6) {
        full.push([B[0], B[1] + land, Math.min(0.5, 0.3 * land)]);
        full.push([B[0] - Lfar * Math.sin(rel), B[1] + land + Lfar * Math.cos(rel), 0]);
      } else full.push([B[0], B[1] + Lfar, 0]);
      const f = filletPolyline(full); pts = f.pts; rfil = f.rfil;
      const pr = finishProfile(pts, sp, rfil);
      pr.ext = Math.max(RMIN, -A[0] + (ctrl.length > 1 ? 0 : A[2]), B[1] + (ctrl.length > 1 ? 0 : B[2]), ctrl.length > 1 ? Math.max(A[2], B[2]) : 0);
      return pr;
    }
    return finishProfile(pts, sp, rfil);
  }
  function finishProfile(pts, sp, rfil) {
    const n = pts.length, X = new Float64Array(n), Y = new Float64Array(n), cum = new Float64Array(n);
    for (let i = 0; i < n; i++) { X[i] = pts[i][0]; Y[i] = pts[i][1]; if (i) cum[i] = cum[i - 1] + Math.hypot(X[i] - X[i - 1], Y[i] - Y[i - 1]); }
    // nose (s = 0): interior point(s) furthest towards (+1,-1)
    let best = -Infinity; for (let i = 1; i < n - 1; i++) best = Math.max(best, X[i] - Y[i]);
    let ssum = 0, sc = 0; for (let i = 1; i < n - 1; i++) if (X[i] - Y[i] > best - 1e-7) { ssum += cum[i]; sc++; }
    const s0 = sc ? ssum / sc : cum[Math.floor(n / 2)];
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 1; i < n - 1; i++) { x0 = Math.min(x0, X[i]); x1 = Math.max(x1, X[i]); y0 = Math.min(y0, Y[i]); y1 = Math.max(y1, Y[i]); }
    const m = 0.01;
    // corner-modification size: points off both nominal lines (deviation > tol)
    const tol = sp && sp.kind === 'poly' ? 0.01 : 0.002;
    let ext = 0; for (let i = 1; i < n - 1; i++) if (Y[i] > tol && -X[i] > tol && X[i] > -3 && Y[i] < 3) ext = Math.max(ext, -X[i], Y[i]);
    if (sp && sp.kind === 'poly' && sp.ext > 0) ext = sp.ext;
    return { X, Y, cum, n, s0, win: { x0: x0 - m, x1: x1 + m, y0: y0 - m, y1: y1 + m }, ext: Math.max(ext, RMIN), rfil, spec: sp };
  }
  // signed distance to segment i (tool on the left); returns depth > 0 inside
  function segInfo(pr, i, x, y, o) {
    const ax = pr.X[i], ay = pr.Y[i], dx = pr.X[i + 1] - ax, dy = pr.Y[i + 1] - ay, L = Math.hypot(dx, dy) || 1e-12;
    let u = ((x - ax) * dx + (y - ay) * dy) / (L * L); const ue = u; if (u < 0) u = 0; else if (u > 1) u = 1;
    const px = ax + u * dx, py = ay + u * dy, d = Math.hypot(x - px, y - py);
    o.d = d; o.px = px; o.py = py; o.s = pr.cum[i] + u * L - pr.s0; o.ue = ue; o.sd = (dx * (y - ay) - dy * (x - ax)) / L; o.L = L; o.dx = dx; o.dy = dy;
    return o;
  }
  const _si = { d: 0, px: 0, py: 0, s: 0, ue: 0, sd: 0, L: 0, dx: 0, dy: 0 };
  function lineHit(pr, i, x, y, o) {
    segInfo(pr, i, x, y, _si);
    if (_si.sd <= 0) return false;
    o.g = _si.sd; o.nx = _si.dy / _si.L; o.ny = -_si.dx / _si.L; o.s = pr.cum[i] + _si.ue * _si.L - pr.s0; o.prim = i === 0 ? 0 : 2;
    return true;
  }
  function inPoly(pr, x, y) {
    const X = pr.X, Y = pr.Y, n = pr.n; let c = false;
    const cx = X[0], cy = Y[n - 1];
    const test = (ax, ay, bx, by) => { if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) c = !c; };
    for (let i = 0; i < n - 1; i++) test(X[i], Y[i], X[i + 1], Y[i + 1]);
    test(X[n - 1], Y[n - 1], cx, cy); test(cx, cy, X[0], Y[0]);
    return c;
  }
  // contact query: true if (x,y) penetrates the tool; o: g (depth), nx,ny (outward normal), s, prim (0 face,1 edge,2 flank)
  function hitProfile(pr, x, y, o) {
    const w = pr.win;
    if (x > w.x1 || y < w.y0) return false;
    const left = x < w.x0, up = y > w.y1;
    if (left || up) {
      if (left && up) {
        const a = { g: 0, nx: 0, ny: 0, s: 0, prim: 0 }, b = { g: 0, nx: 0, ny: 0, s: 0, prim: 0 };
        const ha = lineHit(pr, 0, x, y, a), hb2 = lineHit(pr, pr.n - 2, x, y, b);
        if (!ha && !hb2) return false;
        const r = (ha && (!hb2 || a.g <= b.g)) ? a : b; o.g = r.g; o.nx = r.nx; o.ny = r.ny; o.s = r.s; o.prim = r.prim; return true;
      }
      return lineHit(pr, left ? 0 : pr.n - 2, x, y, o);
    }
    if (!inPoly(pr, x, y)) return false;
    let bd = Infinity, bi = 0, bpx = 0, bpy = 0, bs = 0;
    for (let i = 0; i < pr.n - 1; i++) { segInfo(pr, i, x, y, _si); if (_si.d < bd) { bd = _si.d; bi = i; bpx = _si.px; bpy = _si.py; bs = _si.s; } }
    o.g = bd;
    if (bd > 1e-12) { o.nx = (bpx - x) / bd; o.ny = (bpy - y) / bd; }
    else { const dx = pr.X[bi + 1] - pr.X[bi], dy = pr.Y[bi + 1] - pr.Y[bi], L = Math.hypot(dx, dy) || 1; o.nx = dy / L; o.ny = -dx / L; }
    o.s = bs; o.prim = bs < -pr.ext ? 0 : bs > pr.ext ? 2 : 1;
    return true;
  }
  function profPoint(pr, s) {
    const u = s + pr.s0, n = pr.n, X = pr.X, Y = pr.Y, cum = pr.cum;
    if (u <= 0) { const L = cum[1] || 1; return [X[0] + (X[0] - X[1]) / L * (-u), Y[0] + (Y[0] - Y[1]) / L * (-u)]; }
    if (u >= cum[n - 1]) { const L = (cum[n - 1] - cum[n - 2]) || 1, e = u - cum[n - 1]; return [X[n - 1] + (X[n - 1] - X[n - 2]) / L * e, Y[n - 1] + (Y[n - 1] - Y[n - 2]) / L * e]; }
    let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= u) lo = m; else hi = m; }
    const w = (u - cum[lo]) / ((cum[hi] - cum[lo]) || 1);
    return [X[lo] + w * (X[hi] - X[lo]), Y[lo] + w * (Y[hi] - Y[lo])];
  }
  function nearestSP(pr, x, y) {
    let bd = Infinity, bs = 0;
    for (let i = 0; i < pr.n - 1; i++) { segInfo(pr, i, x, y, _si); if (_si.d < bd) { bd = _si.d; bs = _si.s; } }
    return bs;
  }
  function profOutline(pr, a, b, n) {
    const out = [];
    for (let i = 0; i <= n; i++) out.push(profPoint(pr, -a + (a + b) * i / n));
    return out;
  }
  // polyline vertices between s = -a and s = +b (exact vertices, for drawing / outlines)
  function profVerts(pr, a, b) {
    const out = [profPoint(pr, -a)];
    for (let i = 0; i < pr.n; i++) { const s = pr.cum[i] - pr.s0; if (s > -a && s < b) out.push([pr.X[i], pr.Y[i]]); }
    out.push(profPoint(pr, b));
    return out;
  }
  // backwards-compatible spec from the old punch/die parameters
  function specFromLegacy(P, which) {
    if (which === 'punch') {
      if (P.punch) return P.punch;
      if (P.pKind === 'chamfer') { const ca = P.ca || 0.1, cb = P.cb || ca; return { kind: 'chamfer', cl: Math.hypot(ca, cb), ang: Math.atan2(cb, ca) / D2R }; }
      return { kind: 'radius', r: Math.max(0.01, P.rp || 0.02) };
    }
    if (P.die) return P.die;
    return { kind: 'radius', r: Math.max(0.01, P.rd || 0.03) };
  }

  /* ======================================================================
     Main simulation
     ====================================================================== */
  function run(P, progress) {
    const tStart = Date.now();
    const axi = P.mode !== 'plane';
    const t = P.t, mat = P.mat;
    const E = mat.E, nu = mat.nu, rho = mat.rho || 7.85e-9;
    const G = E / (2 * (1 + nu)), lam = E * nu / ((1 + nu) * (1 - 2 * nu));
    const cd = Math.sqrt((lam + 2 * G) / rho);
    const flow = makeFlow(mat.flow);
    const rateC = mat.rateC || 0, rateRef = mat.rateRef || 1e-3;
    const T0 = 293, Tm = mat.Tm || 1773, mT = mat.mT || 1.0;
    const rhoCp = mat.rhoCp || 3.611, kCond = mat.k || 40, betaTQ = mat.betaTQ == null ? 0.9 : mat.betaTQ;
    const fracModel = (P.frac && P.frac.model) || 'CL';
    const epsF = Math.max(0.02, (P.frac && P.frac.ef) || 0.6);
    const mu = P.mu == null ? 0.1 : P.mu;
    const thermalMode = P.thermal || 'coupled';
    const vReal = Math.max(0.1, P.vReal || 100);
    const NT = Math.max(8, Math.round(P.nT || 26));
    const h = t / NT;
    const warnInit = [];

    /* --- geometry --- */
    const c = P.clr * t;
    const Xp = axi ? P.Rp : 2.0 * t;
    const Xd = Xp + c;
    let x0 = 0, inner = 'axis';
    if (axi && Xp > 3.0 * t) { x0 = Xp - 3.0 * t; inner = 'ring'; }
    if (!axi) inner = 'sym';
    const x1 = Xd + 3.0 * t;
    const specP = specFromLegacy(P, 'punch'), specD = specFromLegacy(P, 'die');
    const Lfar = Math.max(10 * t, Xp + 4 * t);
    const pEdge = buildProfile(specP, Lfar), dEdge = buildProfile(specD, Lfar);
    const sGap = Math.max(0.02, 0.01 * t);
    const Xs = Xp + sGap;
    const sEdge = buildProfile({ kind: 'radius', r: Math.min(0.1, 0.1 * t) }, Lfar);
    const mE = P.meshExt > 0 ? Math.min(0.25 * t, P.meshExt) : 0;
    const pExt = Math.max(mE, Math.min(0.25 * t, pEdge.ext)), dExt = Math.max(mE, Math.min(0.25 * t, dEdge.ext));
    if (pEdge.ext > 0.3 * t || dEdge.ext > 0.3 * t) warnInit.push('Edge modification larger than 0.3 t: the fine mesh covers only 0.25 t around the edge.');

    /* --- mesh --- */
    // gap zone (clearance + margins) with >= nGap columns, then uniform h, then graded
    const nGapMin = Math.max(4, Math.round(P.nGap || 5));
    let g0 = Xp - 0.25 * c - 0.6 * pExt, g1 = Xd + 0.25 * c + 0.6 * dExt;
    if (g0 < x0) g0 = x0;
    const ng = Math.max(nGapMin, Math.round((g1 - g0) / h)), wg = (g1 - g0) / ng;
    let xf0 = Math.max(x0, Math.min(g0, Xp - (0.3 * t + 1.2 * pExt))), xf1 = Math.max(g1, Xd + 0.3 * t + 1.2 * dExt);
    const gr = 1.22, hmax = Math.max(t / 5, h);
    const toH = (L) => { const s = graded(L, Math.min(h, wg * 1.3), 1.3, h); return s; };
    const lf = toH(g0 - xf0).reverse(), rf = toH(xf1 - g1);
    const left = graded(xf0 - x0, h * gr, gr, hmax).reverse();
    const right = graded(x1 - xf1, h * gr, gr, hmax);
    const xs = [x0]; let xx = x0;
    const push = (arr, end) => { for (const s of arr) { xx += s; xs.push(xx); } xs[xs.length - 1] = end; xx = end; };
    push(left, xf0); push(lf, g0);
    for (let i = 0; i < ng; i++) { xx += wg; xs.push(xx); } xs[xs.length - 1] = g1; xx = g1;
    push(rf, xf1); push(right, x1);
    for (let i = xs.length - 1; i > 0; i--) if (xs[i] - xs[i - 1] < 1e-9) xs.splice(i, 1);
    const nf = ng;
    const nx = xs.length - 1, ny = NT;
    const ncorner = (nx + 1) * (ny + 1), ncell = nx * ny;
    const nN0 = ncorner + ncell, capN = nN0 + Math.ceil(0.6 * (nf + 4) * (ny + 1) * 2) + 200;
    const ne = 4 * ncell, MAXE = 8;

    const X = new Float64Array(capN), Y = new Float64Array(capN), VX = new Float64Array(capN), VY = new Float64Array(capN);
    const FX = new Float64Array(capN), FY = new Float64Array(capN), M = new Float64Array(capN);
    const TN = new Float64Array(capN).fill(T0), QN = new Float64Array(capN), CAP = new Float64Array(capN);
    const NV = new Float64Array(capN), NW = new Float64Array(capN);
    const nAct = new Uint8Array(capN), fixX = new Uint8Array(capN), FL = new Uint8Array(capN);
    const NE = new Int32Array(capN * MAXE), NEC = new Uint8Array(capN);
    const X0n = new Float64Array(capN), Y0n = new Float64Array(capN);
    // flags: 1 top, 2 bottom, 4 punch-flank contact, 8 die-flank contact, 16 any punch contact, 32 any die contact
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
      const n = i + j * (nx + 1); X[n] = xs[i]; Y[n] = j * h; nAct[n] = 1;
      if (j === ny) FL[n] |= 1; if (j === 0) FL[n] |= 2;
      if (i === 0 || i === nx) fixX[n] = 1;
    }
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const n = ncorner + i + j * nx; X[n] = 0.5 * (xs[i] + xs[i + 1]); Y[n] = (j + 0.5) * h; nAct[n] = 1;
    }
    let nN = nN0;
    const CN = new Int32Array(3 * ne);
    const eAct = new Uint8Array(ne).fill(1);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const a = i + j * (nx + 1), b = a + 1, cc = a + nx + 2, d = a + nx + 1, m = ncorner + i + j * nx;
      const e = 4 * (i + j * nx);
      CN.set([a, b, m, b, cc, m, cc, d, m, d, a, m], 3 * e);
    }
    for (let n = 0; n < nN; n++) { X0n[n] = X[n]; Y0n[n] = Y[n]; }
    // horizontal node spacing (tributary length of surface nodes along the tool face)
    const DXn = new Float32Array(capN);
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) DXn[i + j * (nx + 1)] = 0.5 * (xs[Math.min(nx, i + 1)] - xs[Math.max(0, i - 1)]);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) DXn[ncorner + i + j * nx] = xs[i + 1] - xs[i];
    const SXX = new Float64Array(ne), SYY = new Float64Array(ne), S33 = new Float64Array(ne), SXY = new Float64Array(ne);
    const EPS = new Float64Array(ne), DAM = new Float64Array(ne), EDOT = new Float32Array(ne);
    const V0 = new Float64Array(ne), L0 = new Float64Array(ne), ME = new Float64Array(ne), MF = new Float64Array(ne).fill(1);
    const ED = new Float64Array(5 * ne);
    const delKind = new Uint8Array(ne);

    const TB = new Float64Array(6 * ne), TK = new Float64Array(ne);
    let Lmin0 = 1e30;
    for (let e = 0; e < ne; e++) {
      const a = CN[3 * e], b = CN[3 * e + 1], cc = CN[3 * e + 2];
      const A2 = (X[b] - X[a]) * (Y[cc] - Y[a]) - (X[cc] - X[a]) * (Y[b] - Y[a]);
      const rb = axi ? (X[a] + X[b] + X[cc]) / 3 : 1;
      V0[e] = 0.5 * A2 * rb;
      { const iA = 1 / A2; TB[6 * e] = (Y[b] - Y[cc]) * iA; TB[6 * e + 1] = (Y[cc] - Y[a]) * iA; TB[6 * e + 2] = (Y[a] - Y[b]) * iA;
        TB[6 * e + 3] = (X[cc] - X[b]) * iA; TB[6 * e + 4] = (X[a] - X[cc]) * iA; TB[6 * e + 5] = (X[b] - X[a]) * iA; TK[e] = V0[e]; }
      const l1 = Math.hypot(X[b] - X[a], Y[b] - Y[a]), l2 = Math.hypot(X[cc] - X[b], Y[cc] - Y[b]), l3 = Math.hypot(X[a] - X[cc], Y[a] - Y[cc]);
      L0[e] = A2 / Math.max(l1, l2, l3);
      if (L0[e] < Lmin0) Lmin0 = L0[e];
      for (let k = 0; k < 3; k++) { const n = CN[3 * e + k]; NE[n * MAXE + NEC[n]++] = e; }
    }

    /* --- time step & mass scaling --- */
    const CFL = 0.7;
    const Sdesign = (P.maxStroke || 1.0) * t;
    const Ntarget = Math.max(800, P.steps || 5000);
    const vSim = 1000; // mm/s inside the simulation (quasi-static via mass scaling)
    const Ttot = Sdesign / vSim;
    let dt = Ttot / Ntarget;
    const dtc0 = CFL * Lmin0 / cd;
    let MS = Math.pow(dt / dtc0, 2);
    if (MS < 1) { MS = 1; dt = dtc0; }
    const rhoS = rho * MS;
    const dtFull = dt;
    const Ltarget = Lmin0;
    const qsRatio = vSim / (cd / Math.sqrt(MS));
    const dtPhys = dt * vSim / vReal; // nominal (full speed) physical time step
    const betaD = 0.08 * dt; // stiffness-proportional damping (time constant), full-step based

    function recomputeMasses() {
      M.fill(0, 0, nN); CAP.fill(0, 0, nN);
      for (let e = 0; e < ne; e++) {
        if (!eAct[e]) continue;
        ME[e] = rhoS * V0[e] * MF[e] * phi;
        const mm = ME[e] / 3, cp = rhoCp * V0[e] / 3;
        for (let k = 0; k < 3; k++) { const n = CN[3 * e + k]; M[n] += mm; CAP[n] += cp; }
      }
    }

    /* --- initial quasi-static velocity field (slug moves with punch) --- */
    const wa = Xp - 0.5 * pExt, wb = Xd + 0.5 * dExt;
    function wRef(x) { if (x <= wa) return 1; if (x >= wb) return 0; const u = (x - wa) / (wb - wa); return 1 - u * u * (3 - 2 * u); }
    for (let n = 0; n < nN; n++) VY[n] = -vSim * wRef(X[n]);
    // variable mass scaling: light (1/16) during the elastic-plastic onset, full afterwards
    const phiLo = 1 / 16, s1 = 0.025 * t, s2 = 0.09 * t;
    const phiOf = (sk) => { if (sk <= s1) return phiLo; if (sk >= s2) return 1; const u = (sk - s1) / (s2 - s1); return Math.exp(Math.log(phiLo) * (1 - u * u * (3 - 2 * u))); };
    let phi = phiLo;
    recomputeMasses();
    // far-field damping of deviations from the quasi-static rigid-body motion
    // (slug interior translates with the punch, strip far field is at rest);
    // removes mass-scaling inertia artefacts without touching the shear zone.
    const DMP = new Float32Array(capN), VREF = new Float32Array(capN);
    const dampLo = Xp - 0.45 * t - pExt, dampHi = Xd + 0.45 * t + dExt;
    for (let n = 0; n < nN; n++) {
      const x = X[n];
      VREF[n] = -vSim * wRef(x);
      if (x < dampLo) DMP[n] = Math.min(1, (dampLo - x) / (0.3 * t));
      else if (x > dampHi) DMP[n] = Math.min(1, (x - dampHi) / (0.3 * t));
    }

    /* --- tools --- */
    const tools = [
      { name: 'punch', T: pEdge, ox: Xp, oy: t, sx: 1, sy: 1, vy: 0, Fx: 0, Fy: 0 },
      { name: 'die', T: dEdge, ox: Xd, oy: 0, sx: -1, sy: -1, vy: 0, Fx: 0, Fy: 0 },
      { name: 'stripper', T: sEdge, ox: Xs, oy: t, sx: -1, sy: 1, vy: 0, Fx: 0, Fy: 0 }
    ];
    const smax = 0.6 * t, hb = Math.max(h, 0.6 * h);
    const nb = Math.ceil(2 * smax / hb);
    function mkBins() { return { Fn: new Float64Array(nb), W: new Float64Array(nb), Fx: new Float64Array(nb), Fy: new Float64Array(nb), cnt: new Float64Array(nb) }; }
    const binP = mkBins(), binD = mkBins();
    const winP = mkBins(), winD = mkBins();
    const pmaxP = new Float64Array(nb), pmaxD = new Float64Array(nb);
    const snapP = { Fx: new Float64Array(nb), Fy: new Float64Array(nb), Fn: new Float64Array(nb) };
    const snapD = { Fx: new Float64Array(nb), Fy: new Float64Array(nb), Fn: new Float64Array(nb) };
    const lastP = new Float64Array(nb);
    const binHist = [], binHistS = [], binHistF = [];
    const binS = new Float64Array(nb), binRP = new Float64Array(nb), binRD = new Float64Array(nb);
    for (let i = 0; i < nb; i++) {
      binS[i] = -smax + (i + 0.5) * hb;
      binRP[i] = axi ? Math.max(1e-3, Xp + profPoint(pEdge, binS[i])[0]) : 1;
      binRD[i] = axi ? Math.max(1e-3, Xd - profPoint(dEdge, binS[i])[0]) : 1;
    }
    const areaP = (i) => hb * binRP[i], areaD = (i) => hb * binRD[i];
    // wear work from the net slip of each contacting node over short intervals (filters
    // high-frequency oscillation of nodes along the tool surface that would inflate force x slip)
    const cS0 = new Float64Array(capN), cS1 = new Float64Array(capN), cF = new Float64Array(capN), cNn = new Int32Array(capN), cTl = new Int8Array(capN).fill(-1);
    const cK0 = new Int32Array(capN), cK1 = new Int32Array(capN), cPr = new Int8Array(capN);
    const slipEvery = Math.max(4, Math.round(P.slipEvery || (P.steps || 4000) / 60));
    // fine wear bins (resolve the narrow wear peak at the cutting edge)
    const hbW = Math.max(0.006, Math.min(hb, h / 3)), nbW = Math.ceil(2 * smax / hbW);
    const WpF = new Float64Array(nbW), WdF = new Float64Array(nbW), sWb = new Float64Array(nbW), rPW = new Float64Array(nbW), rDW = new Float64Array(nbW);
    for (let i = 0; i < nbW; i++) { sWb[i] = -smax + (i + 0.5) * hbW; rPW[i] = axi ? Math.max(1e-3, Xp + profPoint(pEdge, sWb[i])[0]) : 1; rDW[i] = axi ? Math.max(1e-3, Xd - profPoint(dEdge, sWb[i])[0]) : 1; }
    function addWear(Warr, nB, hB, a, b, w) {
      if (b < a) { const q = a; a = b; b = q; }
      if (b - a < 1e-12) { const bi = Math.floor((a + smax) / hB); if (bi >= 0 && bi < nB) Warr[bi] += w; return; }
      const i0 = Math.max(0, Math.floor((a + smax) / hB)), i1 = Math.min(nB - 1, Math.floor((b + smax) / hB));
      for (let i = i0; i <= i1; i++) { const lo = Math.max(a, -smax + i * hB), hi = Math.min(b, -smax + (i + 1) * hB); if (hi > lo) Warr[i] += w * (hi - lo) / (b - a); }
    }
    function flushNode(n) {
      if (cNn[n] > 0 && cTl[n] >= 0) {
        const w = cF[n] / Math.max(1, cK1[n] - cK0[n] + 1) * Math.abs(cS1[n] - cS0[n]);
        // spread over the node's tributary length along the tool surface
        const l = cPr[n] === 0 ? DXn[n] : cPr[n] === 2 ? h : Math.sqrt(DXn[n] * h);
        const a = Math.min(cS0[n], cS1[n]) - 0.5 * l, b = Math.max(cS0[n], cS1[n]) + 0.5 * l;
        addWear(cTl[n] === 0 ? binP.W : binD.W, nb, hb, a, b, w);
        addWear(cTl[n] === 0 ? WpF : WdF, nbW, hbW, a, b, w);
      }
      cNn[n] = 0; cTl[n] = -1; cF[n] = 0;
    }

    /* --- outputs --- */
    const nFrames = P.nFrames == null ? 60 : P.nFrames;
    const frames = [], conns = []; let connVer = 0, connSaved = -1;
    const hist = { s: [], F: [], Fd: [], Fs: [], KE: [], IE: [], Tmax: [] };
    const warnings = warnInit;
    let stroke = 0, time = 0, step = 0;
    let Fmax = 0, sFmax = 0, IE = 0, Wcut = 0;
    let sepStroke = -1, crackP = -1, crackD = -1, crack1P = -1, crack1D = -1, ndel = 0, ndist = 0, nsplit = 0;
    let crAreaP = 0, crAreaD = 0;
    const crArea = 0.08 * t * h; // macro-crack: ~0.08 t long, one element wide
    const topRef = () => t - 0.5 * stroke; // mid-plane of the remaining ligament (moves with the cut)
    let stopAt = -1;
    let accF = 0, accFd = 0, accFs = 0, accN = 0;
    const H = { g: 0, nx: 0, ny: 0, prim: 0, s: 0 };
    const pending = [];
    const thermalOn = thermalMode !== 'isothermal';
    const conduct = thermalMode === 'coupled';
    const alpha = kCond / rhoCp;
    const dtTh = 0.2 * Lmin0 * Lmin0 / alpha;
    const thEvery = 4;
    let thSub = conduct ? Math.ceil(thEvery * dtPhys / dtTh) : 0;
    let conductOn = conduct;
    if (conduct && thSub > 40) { conductOn = false; warnings.push('Low punch speed: heat conduction is fast compared with the cut, temperature rise treated as negligible (isothermal).'); }
    const heatOn = thermalOn && !(conduct && !conductOn);

    // seeds for piece detection
    const midJ = Math.floor(ny / 2);
    const seedStrip = 4 * ((nx - 1) + midJ * nx), seedSlug = 4 * (0 + midJ * nx);

    function nodeRemoveElem(n, e) {
      const base = n * MAXE, cnt = NEC[n];
      for (let k = 0; k < cnt; k++) if (NE[base + k] === e) { NE[base + k] = NE[base + cnt - 1]; NEC[n] = cnt - 1; return; }
    }
    function nodeMass(n) {
      let m = 0, cp = 0; const base = n * MAXE;
      for (let k = 0; k < NEC[n]; k++) { const e = NE[base + k]; m += ME[e] / 3; cp += rhoCp * V0[e] / 3; }
      M[n] = m; CAP[n] = cp;
    }
    const ufPar = new Int32Array(MAXE);
    function ufFind(i) { while (ufPar[i] !== i) { ufPar[i] = ufPar[ufPar[i]]; i = ufPar[i]; } return i; }
    function splitNode(n) {
      const cnt = NEC[n]; if (cnt <= 1) return;
      const base = n * MAXE; const el = [];
      for (let k = 0; k < cnt; k++) { el.push(NE[base + k]); ufPar[k] = k; }
      for (let i = 0; i < cnt; i++) for (let j = i + 1; j < cnt; j++) {
        const ei = el[i], ej = el[j]; let share = false;
        for (let p = 0; p < 3 && !share; p++) { const a = CN[3 * ei + p]; if (a === n) continue; for (let q = 0; q < 3; q++) if (CN[3 * ej + q] === a) { share = true; break; } }
        if (share) { const ri = ufFind(i), rj = ufFind(j); if (ri !== rj) ufPar[ri] = rj; }
      }
      const groups = new Map();
      for (let k = 0; k < cnt; k++) { const r = ufFind(k); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(el[k]); }
      if (groups.size < 2) return;
      let first = true;
      for (const g of groups.values()) {
        if (first) { first = false; continue; }
        if (nN >= capN) { if (!warnings.includes('node-cap')) warnings.push('node-cap'); return; }
        const nn = nN++;
        X[nn] = X[n]; Y[nn] = Y[n]; VX[nn] = VX[n]; VY[nn] = VY[n]; TN[nn] = TN[n]; FL[nn] = FL[n]; fixX[nn] = fixX[n];
        X0n[nn] = X0n[n]; Y0n[nn] = Y0n[n]; DXn[nn] = DXn[n]; nAct[nn] = 1; NEC[nn] = 0; DMP[nn] = DMP[n]; VREF[nn] = VREF[n];
        for (const e of g) {
          for (let p = 0; p < 3; p++) if (CN[3 * e + p] === n) CN[3 * e + p] = nn;
          nodeRemoveElem(n, e); NE[nn * MAXE + NEC[nn]++] = e;
        }
        nodeMass(nn); nsplit++;
      }
      nodeMass(n); connVer++;
    }
    function deleteElem(e, kind) {
      if (!eAct[e]) return;
      eAct[e] = 0; delKind[e] = kind; ndel++; if (kind === 2) ndist++; connVer++;
      const a = CN[3 * e], b = CN[3 * e + 1], cc = CN[3 * e + 2];
      const xc = (X[a] + X[b] + X[cc]) / 3, yc = (Y[a] + Y[b] + Y[cc]) / 3;
      if (kind === 1) {
        // macro-crack onset: fracture-deleted volume on each side exceeds a crack of ~crackLen x h
        const vA = Math.abs((X[b] - X[a]) * (Y[cc] - Y[a]) - (X[cc] - X[a]) * (Y[b] - Y[a])) * 0.5;
        if (yc > 0.5 * (topRef()) && xc < Xd + 0.1 * t && xc > Xp - 0.2 * t) { crAreaP += vA; if (crack1P < 0) crack1P = stroke; if (crackP < 0 && crAreaP >= crArea) crackP = stroke; }
        if (yc <= 0.5 * (topRef()) && xc > Xp - 0.1 * t && xc < Xd + 0.2 * t) { crAreaD += vA; if (crack1D < 0) crack1D = stroke; if (crackD < 0 && crAreaD >= crArea) crackD = stroke; }
      }
      for (let k = 0; k < 3; k++) {
        const n = CN[3 * e + k]; nodeRemoveElem(n, e); if (kind === 1) FL[n] |= 64;
        if (NEC[n] === 0) { nAct[n] = 0; VX[n] = 0; VY[n] = 0; M[n] = 0; } else nodeMass(n);
      }
      for (let k = 0; k < 3; k++) { const n = CN[3 * e + k]; if (nAct[n]) splitNode(n); }
    }
    // connectivity check between strip and slug seeds
    const visit = new Int32Array(ne); let visitStamp = 0;
    function reach(seed, target, mark) {
      if (!eAct[seed]) return false;
      visitStamp++; const st = [seed]; visit[seed] = visitStamp; if (mark) mark[seed] = 1;
      while (st.length) {
        const e = st.pop(); if (e === target) return true;
        for (let k = 0; k < 3; k++) {
          const n = CN[3 * e + k], base = n * MAXE;
          for (let q = 0; q < NEC[n]; q++) { const f = NE[base + q]; if (visit[f] !== visitStamp && eAct[f]) { visit[f] = visitStamp; if (mark) mark[f] = 1; st.push(f); } }
        }
      }
      return false;
    }

    function principal(sxx, syy, s33, sxy) {
      const cxy = 0.5 * (sxx + syy), rr = Math.sqrt(0.25 * (sxx - syy) * (sxx - syy) + sxy * sxy);
      return Math.max(cxy + rr, s33);
    }

    function saveFrame(final) {
      if (connVer !== connSaved) { conns.push(CN.slice()); connSaved = connVer; }
      const fr = {
        stroke, punchY: tools[0].oy, F: Fcur * (axi ? 2 * PI : 1), conn: conns.length - 1, nN,
        X: new Float32Array(nN), Y: new Float32Array(nN), T: new Float32Array(nN),
        act: eAct.slice(), eps: new Float32Array(ne), vm: new Float32Array(ne), s1: new Float32Array(ne),
        tri: new Float32Array(ne), dam: new Float32Array(ne), p: new Float32Array(ne), final: !!final
      };
      for (let n = 0; n < nN; n++) { fr.X[n] = X[n]; fr.Y[n] = Y[n]; fr.T[n] = TN[n] - 273.15; }
      for (let e = 0; e < ne; e++) {
        const sxx = SXX[e], syy = SYY[e], s33 = S33[e], sxy = SXY[e];
        const p = (sxx + syy + s33) / 3, dx = sxx - p, dy = syy - p, d3 = s33 - p;
        const vm = Math.sqrt(1.5 * (dx * dx + dy * dy + d3 * d3 + 2 * sxy * sxy));
        fr.eps[e] = EPS[e]; fr.vm[e] = vm; fr.s1[e] = principal(sxx, syy, s33, sxy);
        fr.tri[e] = vm > 1 ? Math.max(-2, Math.min(2, p / vm)) : 0; fr.dam[e] = Math.min(1, DAM[e]); fr.p[e] = -p;
      }
      frames.push(fr);
    }

    /* ======================= time loop ======================= */
    const Tramp = 0.04 * Ttot;
    let nextFrame = 0, Fcur = 0;
    const frameDs = nFrames > 0 ? Sdesign / nFrames : 1e9;
    const histEvery = Math.max(2, Math.round(Ntarget / 700));
    const maxSteps = Math.round(Ntarget * 1.35) + 1200;
    let sepChecked = 0, done = false, separated = false;
    const sepEvery = 30;
    let lastProg = 0;
    if (nFrames > 0) saveFrame(false);

    while (!done) {
      step++;
      // punch velocity (smooth ramp)
      const phiN = phiOf(stroke);
      if (phiN !== phi) { const k = phiN / phi; for (let n = 0; n < nN; n++) M[n] *= k; phi = phiN; }
      dt = dtFull * Math.sqrt(phi);
      const vpm = vSim, vp = -vpm, vfr = 1;
      const rateScale = vReal / vpm, dtPhysNow = dt * vpm / vReal;
      tools[0].vy = vp;
      for (const T of tools) { T.Fx = 0; T.Fy = 0; }

      // 1. velocities
      const cdt = (separated ? 0.004 : stroke < 0.04 * t ? 0.06 : 0.025);
      for (let n = 0; n < nN; n++) {
        if (!nAct[n]) continue;
        const im = dt / M[n];
        VX[n] -= FX[n] * im; VY[n] -= FY[n] * im;
        const dmp = DMP[n];
        if (dmp > 0) { const k = cdt * dmp; VX[n] -= k * VX[n]; VY[n] -= k * (VY[n] - VREF[n] * vfr); }
        if (fixX[n]) VX[n] = 0;
      }
      // 2. contact (kinematic, predicted positions at n+1)
      for (let ti = 0; ti < 3; ti++) {
        const TL = tools[ti];
        const oyN = TL.oy + TL.vy * dt, sx = TL.sx, sy = TL.sy;
        const bins = ti === 0 ? winP : ti === 1 ? winD : null;
        const flankFlag = ti === 0 ? 4 : 8, anyFlag = ti === 0 ? 16 : 32;
        for (let n = 0; n < nN; n++) {
          if (!nAct[n]) continue;
          const xn = X[n] + VX[n] * dt, yn = Y[n] + VY[n] * dt;
          const Xl = sx * (xn - TL.ox), Yl = sy * (yn - oyN);
          if (!hitProfile(TL.T, Xl, Yl, H)) continue;
          const nxg = sx * H.nx, nyg = sy * H.ny, m = M[n];
          const dvn = H.g / dt;
          let vx = VX[n] + nxg * dvn, vy = VY[n] + nyg * dvn;
          const fN = m * dvn / dt;
          const tx = -nyg, ty = nxg;
          const vrel = vx * tx + (vy - TL.vy) * ty;
          const dvmax = mu * dvn;
          let slip = 0;
          if (Math.abs(vrel) <= dvmax) { vx -= vrel * tx; vy -= vrel * ty; }
          else { const sg = vrel > 0 ? 1 : -1; vx -= sg * dvmax * tx; vy -= sg * dvmax * ty; slip = (Math.abs(vrel) - dvmax) * dt; }
          if (fixX[n]) vx = 0;
          const fx = m * (vx - VX[n]) / dt, fy = m * (vy - VY[n]) / dt;
          VX[n] = vx; VY[n] = vy;
          TL.Fx -= fx; TL.Fy -= fy;
          if (bins) {
            const bi = Math.floor((H.s + smax) / hb);
            if (bi >= 0 && bi < nb) { bins.Fn[bi] += fN; bins.Fx[bi] -= fx; bins.Fy[bi] -= fy; bins.cnt[bi] += 1; }
            if (cNn[n] > 0 && cTl[n] !== ti) flushNode(n);
            if (cNn[n] === 0) { cTl[n] = ti; cS0[n] = H.s; cF[n] = 0; cK0[n] = step; }
            cS1[n] = H.s; cF[n] += fN; cNn[n]++; cK1[n] = step; cPr[n] = H.prim;
            FL[n] |= anyFlag; if (H.prim === 2) FL[n] |= flankFlag;
          }
        }
      }
      // 3. positions
      for (let n = 0; n < nN; n++) { if (!nAct[n]) continue; X[n] += VX[n] * dt; Y[n] += VY[n] * dt; FX[n] = 0; FY[n] = 0; NV[n] = 0; NW[n] = 0; }
      for (const T of tools) T.oy += T.vy * dt;
      time += dt; stroke = t - tools[0].oy;
      if (step % slipEvery === 0) for (let n = 0; n < nN; n++) if (cNn[n] > 0) flushNode(n);

      // 4. element pass 1: midpoint kinematics
      const hdt = 0.5 * dt;
      for (let e = 0; e < ne; e++) {
        if (!eAct[e]) continue;
        const a = CN[3 * e], b = CN[3 * e + 1], cc = CN[3 * e + 2];
        const xa = X[a] - hdt * VX[a], ya = Y[a] - hdt * VY[a], xb = X[b] - hdt * VX[b], yb = Y[b] - hdt * VY[b], xc = X[cc] - hdt * VX[cc], yc = Y[cc] - hdt * VY[cc];
        const A2 = (xb - xa) * (yc - ya) - (xc - xa) * (yb - ya);
        if (!(A2 > 1e-14)) { pending.push(e, 2); ED[5 * e] = ED[5 * e + 1] = ED[5 * e + 2] = ED[5 * e + 3] = ED[5 * e + 4] = 0; continue; }
        const iA = 1 / A2;
        const bA = (yb - yc) * iA, bB = (yc - ya) * iA, bC = (ya - yb) * iA;
        const cA = (xc - xb) * iA, cB = (xa - xc) * iA, cC = (xb - xa) * iA;
        const vxa = VX[a], vxb = VX[b], vxc = VX[cc], vya = VY[a], vyb = VY[b], vyc = VY[cc];
        const Lxx = vxa * bA + vxb * bB + vxc * bC, Lxy = vxa * cA + vxb * cB + vxc * cC;
        const Lyx = vya * bA + vyb * bB + vyc * bC, Lyy = vya * cA + vyb * cB + vyc * cC;
        let D33 = 0, rb = 1;
        if (axi) { rb = (xa + xb + xc) / 3; D33 = rb > 1e-9 ? (vxa + vxb + vxc) / (3 * rb) : 0; }
        const dv = Lxx + Lyy + D33, V = 0.5 * A2 * rb;
        const o = 5 * e; ED[o] = Lxx; ED[o + 1] = Lyy; ED[o + 2] = D33; ED[o + 3] = 0.5 * (Lxy + Lyx); ED[o + 4] = 0.5 * (Lxy - Lyx);
        const vdv = V * dv;
        NV[a] += vdv; NV[b] += vdv; NV[cc] += vdv; NW[a] += V; NW[b] += V; NW[cc] += V;
      }
      // 5. element pass 2: stress update + internal force
      let dIE = 0;
      for (let e = 0; e < ne; e++) {
        if (!eAct[e]) continue;
        const a = CN[3 * e], b = CN[3 * e + 1], cc = CN[3 * e + 2];
        const o = 5 * e;
        let Dxx = ED[o], Dyy = ED[o + 1], D33 = ED[o + 2];
        const Dxy = ED[o + 3], w = ED[o + 4];
        const na = NW[a] > 0 ? NV[a] / NW[a] : 0, nbv = NW[b] > 0 ? NV[b] / NW[b] : 0, nc = NW[cc] > 0 ? NV[cc] / NW[cc] : 0;
        const dvbar = (na + nbv + nc) / 3, corr = (dvbar - (Dxx + Dyy + D33)) / 3;
        Dxx += corr; Dyy += corr; D33 += corr;
        let sxx = SXX[e], syy = SYY[e], s33 = S33[e], sxy = SXY[e];
        const wd = w * dt;
        const rxx = sxx + 2 * wd * sxy, ryy = syy - 2 * wd * sxy, rxy = sxy + wd * (syy - sxx);
        sxx = rxx; syy = ryy; sxy = rxy;
        const exx = Dxx * dt, eyy = Dyy * dt, e33 = D33 * dt, exy = Dxy * dt, tr = exx + eyy + e33;
        sxx += lam * tr + 2 * G * exx; syy += lam * tr + 2 * G * eyy; s33 += lam * tr + 2 * G * e33; sxy += 2 * G * exy;
        const p = (sxx + syy + s33) / 3;
        let dxx = sxx - p, dyy = syy - p, d33 = s33 - p;
        const seq = Math.sqrt(1.5 * (dxx * dxx + dyy * dyy + d33 * d33 + 2 * sxy * sxy));
        const dm = (Dxx + Dyy + D33) / 3, ax = Dxx - dm, ay = Dyy - dm, a3 = D33 - dm;
        const edot = Math.sqrt((2 / 3) * (ax * ax + ay * ay + a3 * a3 + 2 * Dxy * Dxy)) * rateScale;
        EDOT[e] = edot;
        const ep = EPS[e];
        let fac = 1;
        if (rateC > 0 && edot > rateRef) fac *= 1 + rateC * Math.log(edot / rateRef);
        if (heatOn) {
          const Te = (TN[a] + TN[b] + TN[cc]) / 3;
          if (Te > T0) { const th = Math.min(0.95, Math.pow((Te - T0) / (Tm - T0), mT)); fac *= 1 - th; }
        }
        const sy0 = flow.s(ep) * fac;
        if (seq > sy0) {
          let dep = (seq - sy0) / (3 * G + flow.h(ep) * fac);
          for (let it = 0; it < 8; it++) {
            const gk = seq - 3 * G * dep - flow.s(ep + dep) * fac;
            const dd = gk / (3 * G + flow.h(ep + dep) * fac);
            dep += dd; if (Math.abs(dd) < 1e-12 + 1e-9 * dep) break;
          }
          if (dep < 0) dep = 0;
          const seqN = Math.max(1e-6, seq - 3 * G * dep);
          const ratio = seqN / seq;
          dxx *= ratio; dyy *= ratio; d33 *= ratio; sxy *= ratio;
          sxx = dxx + p; syy = dyy + p; s33 = d33 + p;
          EPS[e] = ep + dep;
          if (heatOn) {
            const q = betaTQ * 0.5 * (sy0 + seqN) * dep * V0[e] / 3; // plastic work -> heat (N mm per rad)
            QN[a] += q; QN[b] += q; QN[cc] += q;
          }
          // damage
          let dD;
          if (fracModel === 'RT') { const eta = p / seqN; dD = eta < -1 / 3 ? 0 : Math.exp(1.5 * (eta - 1 / 3)) * dep / epsF; }
          else { const s1 = principal(sxx, syy, s33, sxy); dD = s1 > 0 ? (s1 / seqN) * dep / epsF : 0; }
          DAM[e] += dD;
          if (DAM[e] >= 1) pending.push(e, 1);
        }
        SXX[e] = sxx; SYY[e] = syy; S33[e] = s33; SXY[e] = sxy;
        // internal forces at n+1
        const xa = X[a], ya = Y[a], xb = X[b], yb = Y[b], xc = X[cc], yc = Y[cc];
        const A2 = (xb - xa) * (yc - ya) - (xc - xa) * (yb - ya);
        if (!(A2 > 1e-14)) { pending.push(e, 2); continue; }
        const iA = 1 / A2;
        const bA = (yb - yc) * iA, bB = (yc - ya) * iA, bC = (ya - yb) * iA;
        const cA = (xc - xb) * iA, cB = (xa - xc) * iA, cC = (xb - xa) * iA;
        const rb = axi ? (xa + xb + xc) / 3 : 1;
        const V = 0.5 * A2 * rb;
        const vtr = Dxx + Dyy + D33;
        const Sxx = sxx + betaD * (lam * vtr + 2 * G * Dxx), Syy = syy + betaD * (lam * vtr + 2 * G * Dyy);
        const Sxy = sxy + betaD * 2 * G * Dxy, Szz = s33 + betaD * (lam * vtr + 2 * G * D33);
        dIE += V * (sxx * Dxx + syy * Dyy + s33 * D33 + 2 * sxy * Dxy) * dt;
        FX[a] += V * (Sxx * bA + Sxy * cA); FY[a] += V * (Sxy * bA + Syy * cA);
        FX[b] += V * (Sxx * bB + Sxy * cB); FY[b] += V * (Sxy * bB + Syy * cB);
        FX[cc] += V * (Sxx * bC + Sxy * cC); FY[cc] += V * (Sxy * bC + Syy * cC);
        if (axi) { const hp = 0.5 * A2 * Szz / 3; FX[a] += hp; FX[b] += hp; FX[cc] += hp; }
        // distortion guard (selective mass scaling handled below)
        if ((step & 15) === 0) {
          const l1 = (xb - xa) * (xb - xa) + (yb - ya) * (yb - ya), l2 = (xc - xb) * (xc - xb) + (yc - yb) * (yc - yb), l3 = (xa - xc) * (xa - xc) + (ya - yc) * (ya - yc);
          const Le = A2 / Math.sqrt(Math.max(l1, l2, l3));
          const f = Le < Ltarget ? Math.min(60, (Ltarget / Le) * (Ltarget / Le)) : 1;
          if (Le < Ltarget / 7.5) pending.push(e, 2);
          else if (f !== MF[e]) { MF[e] = f; MF[e] = f; }
        }
      }
      IE += dIE;
      if ((step & 15) === 0) recomputeMasses();
      // 6. deletions
      if (pending.length) {
        for (let i = 0; i < pending.length; i += 2) deleteElem(pending[i], pending[i + 1]);
        pending.length = 0;
      }
      // 7. heat
      if (heatOn && step % thEvery === 0) {
        const dtp = thEvery * dtPhysNow;
        if (conductOn) {
          const ns = Math.max(1, thSub), dts = dtp / ns;
          for (let n = 0; n < nN; n++) if (nAct[n] && CAP[n] > 0) { TN[n] += QN[n] / CAP[n]; QN[n] = 0; }
          for (let s = 0; s < ns; s++) {
            NV.fill(0, 0, nN);
            for (let e = 0; e < ne; e++) {
              if (!eAct[e]) continue;
              const a = CN[3 * e], b = CN[3 * e + 1], cc = CN[3 * e + 2], o6 = 6 * e;
              const bA = TB[o6], bB = TB[o6 + 1], bC = TB[o6 + 2], cA = TB[o6 + 3], cB = TB[o6 + 4], cC = TB[o6 + 5];
              const gx = TN[a] * bA + TN[b] * bB + TN[cc] * bC, gy = TN[a] * cA + TN[b] * cB + TN[cc] * cC;
              const kV = kCond * TK[e] * dts;
              NV[a] -= kV * (bA * gx + cA * gy); NV[b] -= kV * (bB * gx + cB * gy); NV[cc] -= kV * (bC * gx + cC * gy);
            }
            for (let n = 0; n < nN; n++) if (nAct[n] && CAP[n] > 0) TN[n] += NV[n] / CAP[n];
          }
        } else {
          for (let n = 0; n < nN; n++) if (nAct[n] && CAP[n] > 0) { TN[n] += QN[n] / CAP[n]; QN[n] = 0; }
        }
      }

      // 8. bookkeeping
      const Fp = tools[0].Fy, Fdie = tools[1].Fy, Fst = tools[2].Fy;
      accF += Fp; accFd += Fdie; accFs += Fst; accN++;
      if (step % histEvery === 0) {
        Fcur = accF / accN;
        const sc = axi ? 2 * PI : 1;
        let KE = 0; for (let n = 0; n < nN; n++) if (nAct[n]) { const dvy = VY[n] + vpm * wRef(X0n[n]); KE += 0.5 * M[n] * (VX[n] * VX[n] + dvy * dvy); }
        let Tmx = T0; for (let n = 0; n < nN; n++) if (nAct[n] && TN[n] > Tmx) Tmx = TN[n];
        if (hist.s.length) Wcut += 0.5 * (Fcur * sc + hist.F[hist.F.length - 1]) * (stroke - hist.s[hist.s.length - 1]);
        hist.s.push(stroke); hist.F.push(Fcur * sc); hist.Fd.push(-accFd / accN * sc); hist.Fs.push(accFs / accN * sc);
        hist.KE.push(KE * sc); hist.IE.push(IE * sc); hist.Tmax.push(Tmx - 273.15);
        // window bins -> pressure peaks & snapshots
        for (let i = 0; i < nb; i++) {
          const pp = winP.Fn[i] / accN / areaP(i), pd = winD.Fn[i] / accN / areaD(i);
          if (pp > pmaxP[i]) pmaxP[i] = pp; if (pd > pmaxD[i]) pmaxD[i] = pd;
          lastP[i] = winP.Fn[i] / accN;
        }
        { const ax = new Float32Array(4 * nb); for (let i = 0; i < nb; i++) { ax[i] = winP.Fx[i] / accN; ax[nb + i] = winP.Fy[i] / accN; ax[2 * nb + i] = winD.Fx[i] / accN; ax[3 * nb + i] = winD.Fy[i] / accN; } binHist.push(ax); binHistS.push(stroke); binHistF.push(Fcur); }
        if (Fcur > Fmax) {
          Fmax = Fcur; sFmax = stroke;
          for (let i = 0; i < nb; i++) {
            snapP.Fx[i] = winP.Fx[i] / accN; snapP.Fy[i] = winP.Fy[i] / accN; snapP.Fn[i] = winP.Fn[i] / accN;
            snapD.Fx[i] = winD.Fx[i] / accN; snapD.Fy[i] = winD.Fy[i] / accN; snapD.Fn[i] = winD.Fn[i] / accN;
          }
        }
        for (const B of [winP, winD]) { B.Fn.fill(0); B.Fx.fill(0); B.Fy.fill(0); B.W.fill(0); B.cnt.fill(0); }
        accF = accFd = accFs = 0; accN = 0;
      }
      if (nFrames > 0 && stroke >= nextFrame + frameDs) { nextFrame += frameDs; saveFrame(false); }
      // separation check
      if (ndel > 0 && !separated && step - sepChecked >= sepEvery) {
        sepChecked = step;
        if (!reach(seedStrip, seedSlug, null)) { separated = true; sepStroke = stroke; stopAt = stroke + 0.04 * t; }
      }
      if (separated && stroke >= stopAt) done = true;
      if (!separated && Fmax > 0 && stroke > 0.25 * t && Fcur < 0.004 * Fmax && hist.F.length > 5) { done = true; warnings.push('Force dropped to ~0 before full separation was detected (ligament of single nodes).'); separated = true; sepStroke = stroke; }
      if (step >= maxSteps || stroke >= Sdesign * 1.15) { done = true; if (!separated) warnings.push('No complete separation within the simulated stroke.'); }
      if (progress && step - lastProg >= 200) { lastProg = step; progress(Math.min(0.99, stroke / (separated ? stopAt : Sdesign * 0.8)), stroke); }
    }
    if (nFrames >= 0) saveFrame(true);

    // tool loads for the stress analysis: average of intervals near the force peak
    {
      const win = 0.04 * t; let cnt = 0;
      const acc = new Float64Array(4 * nb);
      for (let k = 0; k < binHist.length; k++) {
        if (Math.abs(binHistS[k] - sFmax) > win || binHistF[k] < 0.95 * Fmax) continue;
        const a = binHist[k]; for (let i = 0; i < 4 * nb; i++) acc[i] += a[i]; cnt++;
      }
      if (cnt > 0) for (let i = 0; i < nb; i++) { snapP.Fx[i] = acc[i] / cnt; snapP.Fy[i] = acc[nb + i] / cnt; snapD.Fx[i] = acc[2 * nb + i] / cnt; snapD.Fy[i] = acc[3 * nb + i] / cnt; }
    }
    /* ---------- edge morphology ---------- */
    const mStrip = new Uint8Array(ne), mSlug = new Uint8Array(ne);
    reach(seedStrip, -1, mStrip); reach(seedSlug, -1, mSlug);
    function boundaryNodes(mask) {
      const cnt = new Map();
      for (let e = 0; e < ne; e++) {
        if (!mask[e] || !eAct[e]) continue;
        for (let k = 0; k < 3; k++) {
          const a = CN[3 * e + k], b = CN[3 * e + (k + 1) % 3];
          const key = a < b ? a * capN + b : b * capN + a;
          cnt.set(key, (cnt.get(key) || 0) + 1);
        }
      }
      const set = new Set();
      for (const [key, v] of cnt) if (v === 1) { set.add(Math.floor(key / capN)); set.add(key % capN); }
      return set;
    }
    function nodesOf(mask) { const s = new Set(); for (let e = 0; e < ne; e++) if (mask[e] && eAct[e]) for (let k = 0; k < 3; k++) s.add(CN[3 * e + k]); return s; }
    const zoneLo = Xp - 0.6 * t, zoneHi = Xd + 0.6 * t;
    function bands(ys, gap) { if (!ys.length) return 0; ys.sort((a, b) => a - b); let nbd = 1; for (let i = 1; i < ys.length; i++) if (ys[i] - ys[i - 1] > gap) nbd++; return nbd; }
    // ordered boundary walk along the cut edge of one piece. Strip: from the top surface far from
    // the edge, towards the edge, down the hole wall, round the burr and out along the bottom.
    // Slug: same in a frame reflected through the edge (x' = -x, y' = -y), so that the code below
    // treats both pieces alike. Returns points in that strip-like frame.
    function edgePath(mask, side) {
      const cnt = new Map();
      for (let e = 0; e < ne; e++) {
        if (!mask[e] || !eAct[e]) continue;
        for (let k = 0; k < 3; k++) { const a = CN[3 * e + k], b = CN[3 * e + (k + 1) % 3]; const key = a < b ? a * capN + b : b * capN + a; cnt.set(key, (cnt.get(key) || 0) + 1); }
      }
      const adj = new Map();
      const add = (a, b) => { let l = adj.get(a); if (!l) { l = []; adj.set(a, l); } l.push(b); };
      for (const [key, v] of cnt) if (v === 1) { const a = Math.floor(key / capN), b = key % capN; add(a, b); add(b, a); }
      const isStrip = side === 'strip';
      const flagStart = isStrip ? 1 : 2, flagOpp = isStrip ? 2 : 1;
      const dEdge = (n) => isStrip ? X0n[n] - Xd : Xp - X0n[n];
      const target = isStrip ? 1.4 * t : Math.min(1.2 * t, 0.6 * (Xp - x0));
      let start = -1, bd = Infinity;
      for (const n of adj.keys()) { if (!(FL[n] & flagStart) || !nAct[n]) continue; const d = Math.abs(dEdge(n) - target); if (d < bd) { bd = d; start = n; } }
      if (start < 0) return null;
      const fx = (n) => isStrip ? X[n] : -X[n], fy = (n) => isStrip ? Y[n] : -Y[n];
      const path = [start], seen = new Set([start]);
      let cur = start, prev = -1, wentDown = false;
      for (let it = 0; it < 5000; it++) {
        const cand = (adj.get(cur) || []).filter(q => !seen.has(q));
        if (!cand.length) break;
        let nx = cand[0];
        if (prev < 0) nx = cand.reduce((a, b) => (fx(b) < fx(a) ? b : a));
        else if (cand.length > 1) {
          const dx0 = fx(cur) - fx(prev), dy0 = fy(cur) - fy(prev);
          const turn = (q) => { const dx = fx(q) - fx(cur), dy = fy(q) - fy(cur); return Math.atan2(dx0 * dy - dy0 * dx, dx0 * dx + dy0 * dy); };
          nx = cand.reduce((a, b) => (turn(b) < turn(a) ? b : a)); // material on the left, void on the right: take the right-most turn (stays on the outer boundary at pinch nodes)
        }
        prev = cur; cur = nx; path.push(cur); seen.add(cur);
        if (fy(cur) < (isStrip ? 0.5 * t : -0.5 * t)) wentDown = true;
        if (wentDown && (FL[cur] & flagOpp) && dEdge(cur) > 1.35 * t) break;
      }
      return path.map(n => [fx(n), fy(n), (FL[n] & flagOpp) ? 2 : (FL[n] & flagStart) ? 1 : 0]);
    }
    function fitLine(pts, i0, i1, xa, xb, flag) {
      let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (let i = Math.max(0, i0); i <= Math.min(pts.length - 1, i1); i++) {
        const p = pts[i]; if (p[0] < xa || p[0] > xb || (flag && p[2] !== flag)) continue;
        n++; sx += p[0]; sy += p[1]; sxx += p[0] * p[0]; sxy += p[0] * p[1];
      }
      if (n < 3) return null;
      const den = n * sxx - sx * sx; if (Math.abs(den) < 1e-14) return null;
      let b = (n * sxy - sx * sy) / den; b = Math.max(-0.35, Math.min(0.35, b));
      const a = (sy - b * sx) / n;
      return x => a + b * x;
    }
    // zone geometry from an ordered edge path (strip-like frame): rollover ends where the edge
    // first turns steeper than 60 deg; burr = protrusion beyond the lower surface.
    function analysePath(pts, yT, yB) {
      if (!pts || pts.length < 4) return null;
      const L = [0]; for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      const span = 0.6 * h;
      let iW = -1;
      for (let i = 0, j = 0; i < pts.length - 1; i++) {
        while (j < pts.length - 1 && L[j] - L[i] < span) j++;
        const dx = pts[j][0] - pts[i][0], dy = pts[j][1] - pts[i][1];
        if (dy < 0 && -dy > 1.73 * Math.abs(dx) && pts[i][1] < yT - 0.0005) { iW = i; break; }
      }
      if (iW < 0) return null;
      const xW = pts[iW][0];
      // local reference line of the entry-side surface beyond the rollover (sheet may be bent / dished)
      const lineT = fitLine(pts, 0, iW, xW + 0.35 * t, xW + 1.15 * t, 0) || (() => yT);
      const hR = Math.max(0, lineT(xW) - pts[iW][1]);
      const dev = Math.max(0.002, 0.1 * hR);
      let iR = iW; for (let i = 0; i <= iW; i++) if (lineT(pts[i][0]) - pts[i][1] > dev) { iR = i; break; }
      const rollW = Math.max(0, pts[iR][0] - xW);
      // exit-side surface line and burr = largest protrusion beyond it (single-node spikes removed)
      const lineB = fitLine(pts, iW, pts.length - 1, xW + 0.35 * t, xW + 1.4 * t, 2) || (() => yB);
      const pr = [];
      for (let i = iW; i < pts.length; i++) { if (pts[i][0] > xW + 0.35 * t && pts[i][2] === 2) break; pr.push(lineB(pts[i][0]) - pts[i][1]); }
      let burr = 0, iB = iW;
      for (let k = 0; k < pr.length; k++) {
        let v = pr[k];
        const lo = k > 0 ? pr[k - 1] : v, hi = k < pr.length - 1 ? pr[k + 1] : v;
        if (v - Math.max(lo, hi) > 0.7 * h) v = Math.max(lo, hi);
        if (v > burr) { burr = v; iB = iW + k; }
      }
      let ymin = Infinity, iMin = iW; for (let i = iW; i < iW + pr.length; i++) if (pts[i][1] < ymin) { ymin = pts[i][1]; iMin = i; }
      return { hR, rollW, burr, iW, iMin, iB, xW, lineT, lineB };
    }
    function measure(mask, side) {
      const all = nodesOf(mask); if (!all.size) return null;
      const bnd = boundaryNodes(mask);
      let topS = 0, topN = 0, botS = 0, botN = 0;
      const farTest = side === 'strip' ? (x0n) => x0n > Xd + 1.6 * t : (x0n) => x0n < Xp - Math.min(1.2 * t, 0.5 * (Xp - x0));
      for (const n of all) { if (!farTest(X0n[n])) continue; if (FL[n] & 1) { topS += Y[n]; topN++; } if (FL[n] & 2) { botS += Y[n]; botN++; } }
      if (!topN || !botN) return null;
      const yT = topS / topN, yB = botS / botN, th = yT - yB;
      let rollY = side === 'strip' ? 1e9 : -1e9, burrY = side === 'strip' ? 1e9 : -1e9; const by = [];
      const flank = side === 'strip' ? 4 : 8;
      let ok = 0;
      for (const n of bnd) {
        if (!nAct[n] || X0n[n] < zoneLo || X0n[n] > zoneHi) continue;
        ok++;
        if (side === 'strip') {
          if (FL[n] & 1) rollY = Math.min(rollY, Y[n]);
          burrY = Math.min(burrY, Y[n]);
        } else {
          if (FL[n] & 2) rollY = Math.max(rollY, Y[n]);
          burrY = Math.max(burrY, Y[n]);
        }
        if (FL[n] & flank) by.push(Y[n]);
      }
      if (!ok) return null;
      let hR = side === 'strip' ? yT - rollY : rollY - yB;
      let hBurr = side === 'strip' ? Math.max(0, yB - burrY) : Math.max(0, burrY - yT);
      // geometric measurement on the ordered edge path (preferred)
      const isStrip = side === 'strip';
      const path = edgePath(mask, side);
      const yTf = isStrip ? yT : -yB, yBf = isStrip ? yB : -yT;
      const A = analysePath(path, yTf, yBf);
      let rollW = 0, src = 'flags';
      if (A) { hR = A.hR; hBurr = A.burr; rollW = A.rollW; src = 'path'; }
      hR = Math.max(0, Math.min(hR, th));
      // burnish ~ penetration at macro-crack onset from this side's tool edge minus rollover
      const sCr = side === 'strip' ? crackP : crackD;
      let hB = sCr > 0 ? sCr - hR : (sepStroke > 0 ? sepStroke - hR : 0);
      let nBand = bands(by.slice(), 2.6 * h);
      hB = Math.max(0, Math.min(hB, th - hR));
      const hF = Math.max(0, th - hR - hB);
      // shear-affected zone at mid thickness
      let xe = side === 'strip' ? 1e9 : -1e9;
      for (const n of bnd) { if (!nAct[n] || X0n[n] < zoneLo || X0n[n] > zoneHi) continue; if (Y[n] > yB + 0.3 * th && Y[n] < yT - 0.3 * th) xe = side === 'strip' ? Math.min(xe, X[n]) : Math.max(xe, X[n]); }
      let saz = 0, eSum = 0, aSum = 0;
      for (let e = 0; e < ne; e++) {
        if (!mask[e] || !eAct[e]) continue;
        const a = CN[3 * e], b = CN[3 * e + 1], cc = CN[3 * e + 2];
        const xc = (X[a] + X[b] + X[cc]) / 3, yc = (Y[a] + Y[b] + Y[cc]) / 3;
        if (yc < yB + 0.25 * th || yc > yT - 0.25 * th) continue;
        const d = side === 'strip' ? xc - xe : xe - xc;
        if (d < 0) continue;
        if (EPS[e] > 0.2 && d > saz) saz = d;
        if (d < 0.1 * t) { const A = Math.abs((X[b] - X[a]) * (Y[cc] - Y[a]) - (X[cc] - X[a]) * (Y[b] - Y[a])); eSum += EPS[e] * A; aSum += A; }
      }
      // fracture-surface angle and the edge profile for plotting (global coordinates, x relative to the punch edge)
      let fracAng = null, wall = null;
      if (A && path) {
        const yTop = yTf - hR - hB, yBot = yBf + 0.05 * th;
        let sx = 0, sy = 0, sxy = 0, syy = 0, nn2 = 0;
        for (let i = A.iW; i <= A.iMin; i++) { const p = path[i]; if (p[1] < yTop && p[1] > yBot) { sx += p[0]; sy += p[1]; sxy += p[0] * p[1]; syy += p[1] * p[1]; nn2++; } }
        if (nn2 >= 3) { const b = (nn2 * sxy - sx * sy) / Math.max(1e-12, nn2 * syy - sy * sy); fracAng = Math.atan(-b) / D2R; }
        const keep = path.filter(p => Math.abs((isStrip ? p[0] : -p[0]) - (isStrip ? Xd : Xp)) < 1.3 * t || p === path[A.iW]);
        const step = Math.max(1, Math.ceil(keep.length / 220));
        wall = keep.filter((p, i) => i % step === 0).map(p => isStrip ? [+(p[0] - Xp).toFixed(5), +p[1].toFixed(5)] : [+(-p[0] - Xp).toFixed(5), +(-p[1]).toFixed(5)]);
      }
      return { rollover: hR / t, burnish: hB / t, fracture: hF / t, burr: hBurr / t, rollW: rollW / t, fracAng, bands: nBand, saz: saz / t, edgeEps: aSum > 0 ? eSum / aSum : 0, thickness: th, src, wall, yT, yB };
    }
    const edgeStrip = measure(mStrip, 'strip');
    const edgeSlug = measure(mSlug, 'slug');

    for (let n = 0; n < nN; n++) if (cNn[n] > 0) flushNode(n);
    // residual clamp on punch flank (stripping)
    let clamp = 0; for (let i = 0; i < nb; i++) if (binS[i] > 0) clamp += lastP[i];
    const sc = axi ? 2 * PI : 1;

    const res = {
      ok: true, version: 1, mode: axi ? 'axi' : 'plane', t, Xp, Xd, x0, x1, c, inner, h,
      mesh: { nx, ny, ne, nN, nNmax: capN, xs, Lmin: Lmin0 },
      numerics: { steps: step, dt, massScale: MS, qsRatio, cpu: (Date.now() - tStart) / 1000, deleted: ndel, distDeleted: ndist, splits: nsplit, thSub, conductOn, heatOn },
      tools: {
        punch: { spec: specP, ox: Xp, y0: t, ext: pEdge.ext, rfil: pEdge.rfil },
        die: { spec: specD, ox: Xd, ext: dEdge.ext, rfil: dEdge.rfil },
        stripper: { ox: Xs, r: Math.min(0.1, 0.1 * t) }
      },
      Fmax: Fmax * sc, sFmax, sepStroke, separated, crackP, crackD, crack1P, crack1D, Wcut,
      KEratio: hist.IE.length ? Math.max(...hist.KE) / Math.max(1e-9, hist.IE[hist.IE.length - 1]) : 0,
      Tmax: hist.Tmax.length ? Math.max(...hist.Tmax) : 20,
      hist, edgeStrip, edgeSlug,
      bins: {
        s: Array.from(binS), hb, rP: Array.from(binRP), rD: Array.from(binRD), sc,
        Wp: Array.from(binP.W), Wd: Array.from(binD.W), pmaxP: Array.from(pmaxP), pmaxD: Array.from(pmaxD),
        sW: Array.from(sWb), hbW, WpF: Array.from(WpF), WdF: Array.from(WdF), rPW: Array.from(rPW), rDW: Array.from(rDW),
        snapP: { Fx: Array.from(snapP.Fx), Fy: Array.from(snapP.Fy), Fn: Array.from(snapP.Fn) },
        snapD: { Fx: Array.from(snapD.Fx), Fy: Array.from(snapD.Fy), Fn: Array.from(snapD.Fn) },
        clampPerRad: clamp, lastP: Array.from(lastP)
      },
      warnings: warnings.filter(w => w !== 'node-cap'),
      frames, conns
    };
    res.stripForce = mu * clamp * sc;
    return res;
  }

  /* ======================================================================
     Linear-elastic stress analysis of the tool tip (punch or die),
     loaded by the contact tractions at peak punch force.
     ====================================================================== */
  function toolStress(R, which, Etool, nuTool) {
    const axi = R.mode === 'axi', t = R.t;
    const isP = which === 'punch';
    const tl = isP ? R.tools.punch : R.tools.die;
    const T = buildProfile(tl.spec, Math.max(10 * t, R.Xp + 4 * t));
    const ox = isP ? R.Xp : R.Xd, oy = isP ? (R.t - R.sFmax) : 0, sx = isP ? 1 : -1, sy = isP ? 1 : -1;
    const Ht = 2.0 * t;
    let Wt = 2.0 * t, innerFix = false;
    if (isP && axi && ox <= Wt) { Wt = ox; }
    else innerFix = true;
    // uniform fine mesh over the whole modified edge zone (chamfer corners, drawn points), graded outside
    const extZ = Math.min(0.45 * t, Math.max(T.ext, T.rfil)) * 1.3 + 0.01;
    const h0 = Math.max(0.0015, Math.min(T.rfil / 4, t / 80), extZ / 90);
    const hM = t / 7, g = 1.16;
    function axis(L) {
      const Lu = Math.min(L * 0.5, extZ), nu = Math.max(1, Math.round(Lu / h0)), v = [0];
      for (let i = 1; i <= nu; i++) v.push(Lu * i / nu);
      const s = graded(L - Lu, Lu / nu, g, hM); let a = Lu; for (const d of s) { a += d; v.push(a); } v[v.length - 1] = L; return v;
    }
    const xv = axis(Wt).map(v => -v).reverse(); // -Wt..0
    const yv = axis(Ht);                         // 0..Ht
    const nxT = xv.length - 1, nyT = yv.length - 1;
    const nodeId = (i, j) => i + j * (nxT + 1);
    const nnT = (nxT + 1) * (nyT + 1);
    const LX = new Float64Array(nnT), LY = new Float64Array(nnT);
    for (let j = 0; j <= nyT; j++) for (let i = 0; i <= nxT; i++) { LX[nodeId(i, j)] = xv[i]; LY[nodeId(i, j)] = yv[j]; }
    // inside test of the tool region with corner treatment
    const o = { g: 0, nx: 0, ny: 0, prim: 0, s: 0 };
    const inside = (Xl, Yl) => hitProfile(T, Xl, Yl, o);
    const tris = [];
    for (let j = 0; j < nyT; j++) for (let i = 0; i < nxT; i++) {
      const a = nodeId(i, j), b = nodeId(i + 1, j), c = nodeId(i + 1, j + 1), d = nodeId(i, j + 1);
      const cand = [[a, b, c], [a, c, d]];
      for (const tr of cand) {
        const cx = (LX[tr[0]] + LX[tr[1]] + LX[tr[2]]) / 3, cy = (LY[tr[0]] + LY[tr[1]] + LY[tr[2]]) / 3;
        if (inside(cx, cy)) tris.push(tr);
      }
    }
    // snap outside nodes of kept triangles onto the profile
    const used = new Uint8Array(nnT);
    for (const tr of tris) for (const n of tr) used[n] = 1;
    for (let n = 0; n < nnT; n++) {
      if (!used[n]) continue;
      const Xl = LX[n], Yl = LY[n];
      if (!inside(Xl, Yl)) { const s = nearestSP(T, Xl, Yl); const pp = profPoint(T, s); LX[n] = pp[0]; LY[n] = pp[1]; }
    }
    // drop degenerate triangles
    const keep = [];
    for (const tr of tris) {
      const [a, b, c] = tr;
      const A2 = (LX[b] - LX[a]) * (LY[c] - LY[a]) - (LX[c] - LX[a]) * (LY[b] - LY[a]);
      if (A2 > 1e-10 * h0 * h0) keep.push(tr);
    }
    // renumber
    const map = new Int32Array(nnT).fill(-1); let nn = 0;
    for (const tr of keep) for (const n of tr) if (map[n] < 0) map[n] = nn++;
    const GX = new Float64Array(nn), GY = new Float64Array(nn), Ls = new Float64Array(nn), LYs = new Float64Array(nn), LXs = new Float64Array(nn);
    for (let n = 0; n < nnT; n++) if (map[n] >= 0) { const m = map[n]; LXs[m] = LX[n]; LYs[m] = LY[n]; GX[m] = ox + sx * LX[n]; GY[m] = oy + sy * LY[n]; }
    const ntri = keep.length, CNt = new Int32Array(3 * ntri);
    keep.forEach((tr, k) => { CNt[3 * k] = map[tr[0]]; CNt[3 * k + 1] = map[tr[1]]; CNt[3 * k + 2] = map[tr[2]]; });
    // stiffness (element storage)
    const Et = Etool || 210000, nt = nuTool || 0.3;
    const lam = Et * nt / ((1 + nt) * (1 - 2 * nt)), G = Et / (2 * (1 + nt));
    const Ke = new Float64Array(36 * ntri), Bst = new Float64Array(ntri * 24), Vol = new Float64Array(ntri);
    const ndof = 2 * nn, diag = new Float64Array(ndof);
    for (let k = 0; k < ntri; k++) {
      const a = CNt[3 * k], b = CNt[3 * k + 1], c = CNt[3 * k + 2];
      const xa = GX[a], ya = GY[a], xb = GX[b], yb = GY[b], xc = GX[c], yc = GY[c];
      let A2 = (xb - xa) * (yc - ya) - (xc - xa) * (yb - ya);
      const sg = A2 < 0 ? -1 : 1; A2 = Math.abs(A2);
      const bb = [(yb - yc) * sg / A2, (yc - ya) * sg / A2, (ya - yb) * sg / A2];
      const cc = [(xc - xb) * sg / A2, (xa - xc) * sg / A2, (xb - xa) * sg / A2];
      const rb = axi ? (xa + xb + xc) / 3 : 1;
      const V = 0.5 * A2 * rb; Vol[k] = V;
      // B: rows rr, zz, tt, rz (4x6)
      const B = new Float64Array(24);
      for (let q = 0; q < 3; q++) {
        B[0 * 6 + 2 * q] = bb[q];
        B[1 * 6 + 2 * q + 1] = cc[q];
        B[2 * 6 + 2 * q] = axi ? 1 / (3 * rb) : 0;
        B[3 * 6 + 2 * q] = cc[q]; B[3 * 6 + 2 * q + 1] = bb[q];
      }
      Bst.set(B, 24 * k);
      const D = [lam + 2 * G, lam, lam, 0, lam, lam + 2 * G, lam, 0, lam, lam, lam + 2 * G, 0, 0, 0, 0, G];
      for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
        let s = 0;
        for (let p = 0; p < 4; p++) { let db = 0; for (let q = 0; q < 4; q++) db += D[p * 4 + q] * B[q * 6 + j]; s += B[p * 6 + i] * db; }
        Ke[36 * k + 6 * i + j] = s * V;
      }
      const dofs = [2 * a, 2 * a + 1, 2 * b, 2 * b + 1, 2 * c, 2 * c + 1];
      for (let i = 0; i < 6; i++) diag[dofs[i]] += Ke[36 * k + 7 * i];
    }
    // boundary conditions
    const fixed = new Uint8Array(ndof);
    for (let n = 0; n < nn; n++) {
      if (LYs[n] >= Ht - 1e-9) { fixed[2 * n] = 1; fixed[2 * n + 1] = 1; }
      if (LXs[n] <= -Wt + 1e-9) { if (innerFix || (isP && axi)) fixed[2 * n] = 1; }
    }
    // loads: distribute bin forces over boundary edges on the active profile
    const bins = R.bins, snap = isP ? bins.snapP : bins.snapD;
    const F = new Float64Array(ndof);
    const ecount = new Map();
    for (let k = 0; k < ntri; k++) for (let q = 0; q < 3; q++) {
      const a = CNt[3 * k + q], b = CNt[3 * k + (q + 1) % 3];
      const key = a < b ? a * nn + b : b * nn + a; ecount.set(key, (ecount.get(key) || 0) + 1);
    }
    const bEdges = [];
    for (const [key, v] of ecount) {
      if (v !== 1) continue;
      const a = Math.floor(key / nn), b = key % nn;
      const mx = 0.5 * (LXs[a] + LXs[b]), my = 0.5 * (LYs[a] + LYs[b]);
      if (my >= Ht - 1e-9 || mx <= -Wt + 1e-9) continue;
      const s = nearestSP(T, mx, my);
      const len = Math.hypot(GX[b] - GX[a], GY[b] - GY[a]);
      const rr = axi ? 0.5 * (GX[a] + GX[b]) : 1;
      bEdges.push({ a, b, s, A: len * rr });
    }
    // traction per bin (force / bin area), lightly smoothed, linearly interpolated along s;
    // total force rescaled to the FE contact resultant
    const nbins = bins.s.length, rB = isP ? bins.rP : bins.rD;
    const tx0 = new Float64Array(nbins), ty0 = new Float64Array(nbins);
    for (let i = 0; i < nbins; i++) { const A = bins.hb * (axi ? rB[i] : 1); tx0[i] = snap.Fx[i] / A; ty0[i] = snap.Fy[i] / A; }
    const sm = (a) => a.map((v, i) => 0.25 * (i > 0 ? a[i - 1] : v) + 0.5 * v + 0.25 * (i < a.length - 1 ? a[i + 1] : v));
    const tx = sm(tx0), ty = sm(ty0);
    const s0b = bins.s[0], hbb = bins.hb;
    const trac = (s) => { const u = (s - s0b) / hbb; if (u <= 0) return [tx[0], ty[0]]; if (u >= nbins - 1) return [tx[nbins - 1], ty[nbins - 1]]; const i = Math.floor(u), w = u - i; return [tx[i] + w * (tx[i + 1] - tx[i]), ty[i] + w * (ty[i + 1] - ty[i])]; };
    const smin = s0b - 0.5 * hbb, smax2 = s0b + (nbins - 0.5) * hbb;
    let FxT = 0, FyT = 0; for (let i = 0; i < nbins; i++) { FxT += snap.Fx[i]; FyT += snap.Fy[i]; }
    let ax = 0, ay = 0; const ef = [];
    for (const ed of bEdges) { if (ed.s < smin || ed.s > smax2) continue; const tr = trac(ed.s); const fx = tr[0] * ed.A, fy = tr[1] * ed.A; ef.push([ed, fx, fy]); ax += fx; ay += fy; }
    const kx = Math.abs(ax) > 1e-12 ? FxT / ax : 1, ky = Math.abs(ay) > 1e-12 ? FyT / ay : 1;
    let Fapp = 0;
    for (const [ed, fx0, fy0] of ef) {
      const fx = fx0 * kx, fy = fy0 * ky;
      F[2 * ed.a] += 0.5 * fx; F[2 * ed.a + 1] += 0.5 * fy; F[2 * ed.b] += 0.5 * fx; F[2 * ed.b + 1] += 0.5 * fy;
      Fapp += fy;
    }
    for (let d = 0; d < ndof; d++) if (fixed[d]) F[d] = 0;
    // PCG
    const u = new Float64Array(ndof), r = F.slice(), z = new Float64Array(ndof), pv = new Float64Array(ndof), Ap = new Float64Array(ndof);
    const inv = new Float64Array(ndof); for (let d = 0; d < ndof; d++) inv[d] = fixed[d] ? 0 : 1 / Math.max(1e-30, diag[d]);
    const matvec = (x, y) => {
      y.fill(0);
      for (let k = 0; k < ntri; k++) {
        const a = CNt[3 * k], b = CNt[3 * k + 1], c = CNt[3 * k + 2];
        const ds = [2 * a, 2 * a + 1, 2 * b, 2 * b + 1, 2 * c, 2 * c + 1];
        const o = 36 * k;
        for (let i = 0; i < 6; i++) { let s = 0; for (let j = 0; j < 6; j++) s += Ke[o + 6 * i + j] * x[ds[j]]; y[ds[i]] += s; }
      }
      for (let d = 0; d < ndof; d++) if (fixed[d]) y[d] = 0;
    };
    for (let d = 0; d < ndof; d++) { z[d] = inv[d] * r[d]; pv[d] = z[d]; }
    let rz = 0; for (let d = 0; d < ndof; d++) rz += r[d] * z[d];
    const r0n = Math.sqrt(F.reduce((s, v) => s + v * v, 0)) || 1;
    let it = 0;
    for (; it < 6000; it++) {
      matvec(pv, Ap);
      let pAp = 0; for (let d = 0; d < ndof; d++) pAp += pv[d] * Ap[d];
      if (!(pAp > 0)) break;
      const al = rz / pAp;
      let rn = 0;
      for (let d = 0; d < ndof; d++) { u[d] += al * pv[d]; r[d] -= al * Ap[d]; rn += r[d] * r[d]; }
      if (Math.sqrt(rn) < 1e-9 * r0n) break;
      let rzN = 0; for (let d = 0; d < ndof; d++) { z[d] = inv[d] * r[d]; rzN += r[d] * z[d]; }
      const be = rzN / rz; rz = rzN;
      for (let d = 0; d < ndof; d++) pv[d] = z[d] + be * pv[d];
    }
    // stresses
    const vm = new Float32Array(ntri), s1 = new Float32Array(ntri), s3 = new Float32Array(ntri), sz = new Float32Array(ntri);
    const D = [lam + 2 * G, lam, lam, 0, lam, lam + 2 * G, lam, 0, lam, lam, lam + 2 * G, 0, 0, 0, 0, G];
    let vmMax = 0, s1Max = -1e9, s3Min = 1e9, vmS = 0, s1S = 0;
    const edgeZone = 0.35 * t;
    const nVm = new Float64Array(nn), nS1 = new Float64Array(nn), nS3 = new Float64Array(nn), nA = new Float64Array(nn);
    for (let k = 0; k < ntri; k++) {
      const a = CNt[3 * k], b = CNt[3 * k + 1], c = CNt[3 * k + 2];
      const ue = [u[2 * a], u[2 * a + 1], u[2 * b], u[2 * b + 1], u[2 * c], u[2 * c + 1]];
      const eps = [0, 0, 0, 0];
      for (let p = 0; p < 4; p++) for (let j = 0; j < 6; j++) eps[p] += Bst[24 * k + p * 6 + j] * ue[j];
      const sg = [0, 0, 0, 0];
      for (let p = 0; p < 4; p++) for (let q = 0; q < 4; q++) sg[p] += D[p * 4 + q] * eps[q];
      if (!axi) sg[2] = nt * (sg[0] + sg[1]);
      const [sr, szz, st, srz] = sg;
      const p = (sr + szz + st) / 3;
      const v = Math.sqrt(1.5 * ((sr - p) ** 2 + (szz - p) ** 2 + (st - p) ** 2 + 2 * srz * srz));
      const cxy = 0.5 * (sr + szz), rr = Math.sqrt(0.25 * (sr - szz) ** 2 + srz * srz);
      const p1 = Math.max(cxy + rr, st), p3 = Math.min(cxy - rr, st);
      vm[k] = v; s1[k] = p1; s3[k] = p3; sz[k] = szz;
      const Ae = Vol[k];
      for (const q of [a, b, c]) { nVm[q] += v * Ae; nS1[q] += p1 * Ae; nS3[q] += p3 * Ae; nA[q] += Ae; }
    }
    for (let q = 0; q < nn; q++) {
      if (!(nA[q] > 0)) continue;
      const lx = LXs[q], ly = LYs[q];
      if (ly > Ht - 0.15 * t || -lx > Wt - 0.1 * t || Math.hypot(lx, ly) > edgeZone) continue;
      const v = nVm[q] / nA[q], p1 = nS1[q] / nA[q], p3 = nS3[q] / nA[q];
      if (v > vmMax) { vmMax = v; vmS = Math.hypot(lx, ly); }
      if (p1 > s1Max) { s1Max = p1; s1S = Math.hypot(lx, ly); }
      if (p3 < s3Min) s3Min = p3;
    }
    return {
      which, nn, ntri, X: Array.from(GX), Y: Array.from(GY), LX: Array.from(LXs), LY: Array.from(LYs), conn: Array.from(CNt),
      vm: Array.from(vm), s1: Array.from(s1), s3: Array.from(s3), szz: Array.from(sz),
      vmMax, s1Max, s3Min, vmLoc: vmS, s1Loc: s1S, iters: it, Fapplied: Fapp * (axi ? 2 * PI : 1), edgeR: T.rfil, Wt, Ht
    };
  }
  /* ======================================================================
     Wear evolution. Archard wear is applied to both tool profiles with the
     wear-work density from the FE (contact force x slip per unit area, plus
     an estimate of punch-flank wear during stripping), and the cut is
     re-simulated at a sequence of worn states. The worn shape depends on
     the distribution of wear work only; the stroke axis is mapped to any
     tool steel / coating afterwards (N = depth / (K/H * w)).
     ====================================================================== */
  function smooth3(a, n) {
    let b = a.slice();
    for (let k = 0; k < n; k++) { const c = b.slice(); for (let i = 1; i < b.length - 1; i++) c[i] = 0.25 * b[i - 1] + 0.5 * b[i] + 0.25 * b[i + 1]; b = c; }
    return b;
  }
  // dense polyline of a tool profile in its local frame, face end -> flank end
  function profileSamples(sp, t) {
    const pr = buildProfile(sp, Math.max(20, 12 * t));
    const sA = 1.6 * t, sIn = 0.75 * t, dF = t / 160, dC = 0.05 * t;
    const S = [];
    for (let s = -sA; s < -sIn - 1e-9; s += dC) S.push(s);
    for (let s = -sIn; s < sIn - 1e-9; s += dF) S.push(s);
    for (let s = sIn; s < sA + 1e-9; s += dC) S.push(s);
    S.push(sA);
    for (let i = 1; i < pr.n - 1; i++) { const s = pr.cum[i] - pr.s0; if (s > -sIn && s < sIn) S.push(s); }
    S.sort((a, b) => a - b);
    const out = [];
    let last = -Infinity;
    for (const s of S) { if (s - last < 0.2 * dF) continue; last = s; out.push(profPoint(pr, s)); }
    return { pts: out, pr };
  }
  function polyProfile(poly, t, extra) {
    return buildProfile(Object.assign({ kind: 'poly', poly, rfil: 0.01, ext: 0.01 }, extra || {}), Math.max(20, 12 * t));
  }
  function polyS(poly, t) {
    const pr = polyProfile(poly, t);
    const o = pr.n - poly.length === 2 ? 1 : (Math.abs(pr.X[0] - poly[0][0]) < 1e-12 && Math.abs(pr.Y[0] - poly[0][1]) < 1e-12 ? 0 : 1);
    return poly.map((p, i) => pr.cum[i + o] - pr.s0);
  }
  // inner envelope of a (possibly self-intersecting) polyline seen from an interior centre C
  function envelope(pts, C) {
    const n = pts.length, th = new Float64Array(n);
    let prev = Math.atan2(pts[0][1] - C[1], pts[0][0] - C[0]); th[0] = prev;
    for (let i = 1; i < n; i++) {
      const a = Math.atan2(pts[i][1] - C[1], pts[i][0] - C[0]); let d = a - prev;
      while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      th[i] = th[i - 1] + d; prev = a;
    }
    const t0 = th[0], t1 = th[n - 1];
    const grid = Array.from(th).filter(v => v >= t0 && v <= t1).sort((a, b) => a - b);
    const out = []; let lastA = -Infinity;
    for (const a of grid) {
      if (a - lastA < 1e-7) continue; lastA = a;
      const ux = Math.cos(a), uy = Math.sin(a);
      let rho = Infinity;
      for (let i = 0; i < n - 1; i++) {
        const lo = Math.min(th[i], th[i + 1]), hi = Math.max(th[i], th[i + 1]);
        if (a < lo - 1e-12 || a > hi + 1e-12) continue;
        const px = pts[i][0] - C[0], py = pts[i][1] - C[1], ex = pts[i + 1][0] - pts[i][0], ey = pts[i + 1][1] - pts[i][1];
        const den = ux * ey - uy * ex;
        let r;
        if (Math.abs(den) < 1e-15) r = Math.min(Math.hypot(px, py), Math.hypot(px + ex, py + ey));
        else r = (px * ey - py * ex) / den;
        if (r > 0 && r < rho) rho = r;
      }
      if (isFinite(rho)) out.push([C[0] + rho * ux, C[1] + rho * uy]);
    }
    return out;
  }
  // arc-length resampling: fine within +-sIn of the nose, coarse outside; end segments kept straight
  function resamplePoly(pts, t) {
    const n = pts.length, cum = [0];
    for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    let bi = 0, bv = -Infinity; for (let i = 0; i < n; i++) { const v = pts[i][0] - pts[i][1]; if (v > bv) { bv = v; bi = i; } }
    const s0 = cum[bi], Lt = cum[n - 1], sIn = 0.75 * t, dF = t / 160, dC = 0.05 * t;
    const U = [];
    const a = Math.max(0, s0 - sIn), b = Math.min(Lt, s0 + sIn);
    for (let u = 0; u < a - 1e-9; u += dC) U.push(u);
    for (let u = a; u < b - 1e-9; u += dF) U.push(u);
    for (let u = b; u < Lt - 1e-9; u += dC) U.push(u);
    U.push(Lt);
    let j = 0;
    const out = U.map(u => { while (j < n - 2 && cum[j + 1] < u) j++; const w = (u - cum[j]) / ((cum[j + 1] - cum[j]) || 1); return [pts[j][0] + w * (pts[j + 1][0] - pts[j][0]), pts[j][1] + w * (pts[j + 1][1] - pts[j][1])]; });
    // keep the original end directions (first two / last two input points)
    out[0] = pts[0].slice(); out[out.length - 1] = pts[n - 1].slice();
    if (out.length > 3) { out[1] = pts[1].slice(); out[out.length - 2] = pts[n - 2].slice(); }
    return out;
  }
  function wearPoly(poly, sB, dB, t, C) {
    const n = poly.length, S = polyS(poly, t);
    const hb = sB.length > 1 ? sB[1] - sB[0] : 1, sLim = Math.abs(sB[0]) + 0.5 * hb;
    const dAt = (s) => {
      const u = (s - sB[0]) / hb; if (u < -0.5 || u > sB.length - 0.5) return 0;
      const i = Math.max(0, Math.min(sB.length - 2, Math.floor(u))), w = Math.max(0, Math.min(1, u - i));
      let d = Math.max(0, dB[i] + w * (dB[i + 1] - dB[i]));
      const as = Math.abs(s); if (as > 0.8 * sLim) { const q = Math.min(1, (as - 0.8 * sLim) / (0.2 * sLim)); d *= 0.5 * (1 + Math.cos(Math.PI * q)); }
      return d;
    };
    const mv = [];
    for (let i = 0; i < n; i++) {
      const d = dAt(S[i]);
      const a = poly[Math.max(0, i - 1)], b = poly[Math.min(n - 1, i + 1)];
      let tx = b[0] - a[0], ty = b[1] - a[1]; const L = Math.hypot(tx, ty) || 1; tx /= L; ty /= L;
      mv.push([poly[i][0] - ty * d, poly[i][1] + tx * d]);
    }
    let out = resamplePoly(envelope(mv, C), t);
    // light smoothing of the worn zone (keeps the straight end segments)
    for (let pass = 0; pass < 2; pass++) {
      const c = out.map(p => p.slice());
      for (let i = 2; i < out.length - 2; i++) { c[i][0] = 0.25 * out[i - 1][0] + 0.5 * out[i][0] + 0.25 * out[i + 1][0]; c[i][1] = 0.25 * out[i - 1][1] + 0.5 * out[i][1] + 0.25 * out[i + 1][1]; }
      out = c;
    }
    return out;
  }
  function distToPoly(base, x, y) {
    let bd = Infinity;
    for (let i = 0; i < base.length - 1; i++) {
      const ax = base[i][0], ay = base[i][1], dx = base[i + 1][0] - ax, dy = base[i + 1][1] - ay, L2 = dx * dx + dy * dy || 1e-18;
      let u = ((x - ax) * dx + (y - ay) * dy) / L2; u = u < 0 ? 0 : u > 1 ? 1 : u;
      const d = Math.hypot(x - ax - u * dx, y - ay - u * dy); if (d < bd) bd = d;
    }
    return bd;
  }
  // wear of a profile relative to the new tool: max normal depth, face land, flank height, worn area, nose recession, edge radius
  function wearMeasure(poly, base, t) {
    const dep = poly.map(p => distToPoly(base, p[0], p[1]));
    const dmax = Math.max(0, ...dep);
    const thr = Math.max(0.003, 0.15 * dmax);
    let face = 0, flank = 0, area = 0, ext = 0;
    for (let i = 0; i < poly.length; i++) {
      if (i) area += 0.5 * (dep[i] + dep[i - 1]) * Math.hypot(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]);
      if (dep[i] > 0.002) ext = Math.max(ext, -poly[i][0], poly[i][1]);
      if (dep[i] > thr) { face = Math.max(face, -poly[i][0]); flank = Math.max(flank, poly[i][1]); }
    }
    // nose recession along the inward bisector from the original nose
    let bi = 0, bv = -Infinity; for (let i = 0; i < base.length; i++) { const v = base[i][0] - base[i][1]; if (v > bv) { bv = v; bi = i; } }
    const nx0 = base[bi][0], ny0 = base[bi][1], ux = -Math.SQRT1_2, uy = Math.SQRT1_2;
    let rec = 0;
    for (let i = 0; i < poly.length - 1; i++) {
      const px = poly[i][0] - nx0, py = poly[i][1] - ny0, ex = poly[i + 1][0] - poly[i][0], ey = poly[i + 1][1] - poly[i][1];
      const den = ux * ey - uy * ex; if (Math.abs(den) < 1e-15) continue;
      const r = (px * ey - py * ex) / den, lam = (px * uy - py * ux) / den;
      if (lam >= -1e-9 && lam <= 1 + 1e-9 && r > rec) rec = r;
    }
    // equivalent edge radius: smallest circumradius over chords of about 0.03 mm near the nose
    let rmin = Infinity;
    for (let i = 0; i < poly.length; i++) {
      if (Math.hypot(poly[i][0] - nx0, poly[i][1] - ny0) > Math.max(0.1, 3 * dmax + 0.05)) continue;
      let j = i, k = i;
      while (j > 0 && Math.hypot(poly[j][0] - poly[i][0], poly[j][1] - poly[i][1]) < 0.015) j--;
      while (k < poly.length - 1 && Math.hypot(poly[k][0] - poly[i][0], poly[k][1] - poly[i][1]) < 0.015) k++;
      if (j === i || k === i) continue;
      const a = Math.hypot(poly[i][0] - poly[j][0], poly[i][1] - poly[j][1]), b = Math.hypot(poly[k][0] - poly[i][0], poly[k][1] - poly[i][1]), c = Math.hypot(poly[k][0] - poly[j][0], poly[k][1] - poly[j][1]);
      const A2 = Math.abs((poly[i][0] - poly[j][0]) * (poly[k][1] - poly[j][1]) - (poly[k][0] - poly[j][0]) * (poly[i][1] - poly[j][1]));
      if (A2 > 1e-14) rmin = Math.min(rmin, a * b * c / (2 * A2));
    }
    const fitR = edgeRadiusEq(poly), er = edgeRounding(poly, t);
    return { dmax, face, flank, area, rec, ext, rEq: isFinite(rmin) ? rmin : null, rFit: fitR.r, rB: er.r, sF: er.sF, sK: er.sK };
  }
  function median(a) { if (!a.length) return 0; const b = a.slice().sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : 0.5 * (b[m - 1] + b[m]); }
  // equivalent edge radius: least-squares circle through the rounded part of the edge, i.e. the
  // points whose tangent turns between face and flank direction (exact for a radius edge)
  function edgeRadiusEq(poly) {
    const n = poly.length; if (n < 7) return { r: RMIN, pts: 0 };
    let P = poly.map(p => p.slice());
    for (let pass = 0; pass < 2; pass++) { const c = P.map(p => p.slice()); for (let i = 1; i < n - 1; i++) { c[i][0] = 0.25 * P[i - 1][0] + 0.5 * P[i][0] + 0.25 * P[i + 1][0]; c[i][1] = 0.25 * P[i - 1][1] + 0.5 * P[i][1] + 0.25 * P[i + 1][1]; } P = c; }
    const ang = new Float64Array(n);
    for (let i = 0; i < n; i++) { const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)]; ang[i] = Math.atan2(b[1] - a[1], b[0] - a[0]); }
    for (let i = 1; i < n; i++) { while (ang[i] - ang[i - 1] > Math.PI) ang[i] -= 2 * Math.PI; while (ang[i] - ang[i - 1] < -Math.PI) ang[i] += 2 * Math.PI; }
    const thF = median(Array.from(ang.slice(1, Math.max(2, Math.floor(0.12 * n))))), thK = median(Array.from(ang.slice(Math.floor(0.88 * n), n - 1)));
    const lo = thF + 0.12 * (thK - thF), hi = thK - 0.12 * (thK - thF);
    let bi = 0, bv = -Infinity; for (let i = 0; i < n; i++) { const v = P[i][0] - P[i][1]; if (v > bv) { bv = v; bi = i; } }
    let a = bi, b = bi;
    while (a > 1 && ang[a - 1] > lo) a--;
    while (b < n - 2 && ang[b + 1] < hi) b++;
    const sel = []; for (let i = a; i <= b; i++) if (ang[i] >= lo && ang[i] <= hi) sel.push(P[i]);
    if (sel.length < 3) return { r: RMIN, pts: sel.length };
    // Kasa fit: x^2 + y^2 + D x + E y + F = 0
    let Sxx = 0, Sxy = 0, Syy = 0, Sx = 0, Sy = 0, Sz = 0, Sxz = 0, Syz = 0; const m = sel.length;
    const ox = sel[0][0], oy = sel[0][1];
    for (const p of sel) { const x = p[0] - ox, y = p[1] - oy, z = x * x + y * y; Sxx += x * x; Sxy += x * y; Syy += y * y; Sx += x; Sy += y; Sz += z; Sxz += x * z; Syz += y * z; }
    const A = [[Sxx, Sxy, Sx], [Sxy, Syy, Sy], [Sx, Sy, m]], B = [-Sxz, -Syz, -Sz];
    const det3 = (M) => M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
    const dA = det3(A);
    const chord = Math.hypot(sel[m - 1][0] - sel[0][0], sel[m - 1][1] - sel[0][1]);
    if (Math.abs(dA) < 1e-30) return { r: 5 * chord, pts: m };
    const col = (k) => A.map((row, i) => row.map((v, j) => j === k ? B[i] : v));
    const D = det3(col(0)) / dA, E = det3(col(1)) / dA, F = det3(col(2)) / dA;
    const r2 = 0.25 * (D * D + E * E) - F;
    const r = r2 > 0 ? Math.sqrt(r2) : 5 * chord;
    return { r: Math.max(RMIN, Math.min(r, 5 * chord + RMIN)), pts: m };
  }
  /* Edge rounding by the form-factor method used for prepared cutting edges: straight lines are fitted
     to the face and the flank beyond the edge, and S_face, S_flank are the distances from their
     intersection to the points where the profile leaves them. Mean rounding (S_face + S_flank) / 2
     equals r for a round edge and the leg length for a chamfer; a pure offset of face and flank
     (uniform wear) leaves it unchanged. */
  function edgeRounding(poly, t) {
    const n = poly.length; if (n < 8) return { r: RMIN, sF: RMIN, sK: RMIN };
    const cum = [0]; for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]));
    let bi = 0, bv = -Infinity; for (let i = 0; i < n; i++) { const v = poly[i][0] - poly[i][1]; if (v > bv) { bv = v; bi = i; } }
    const S = cum.map(c => c - cum[bi]);
    const fit = (a, b) => { // total least squares line through points with s in [a, b]
      let m = 0, sx = 0, sy = 0; for (let i = 0; i < n; i++) if (S[i] >= a && S[i] <= b) { m++; sx += poly[i][0]; sy += poly[i][1]; }
      if (m < 3) return null; const mx = sx / m, my = sy / m; let xx = 0, xy = 0, yy = 0;
      for (let i = 0; i < n; i++) if (S[i] >= a && S[i] <= b) { const dx = poly[i][0] - mx, dy = poly[i][1] - my; xx += dx * dx; xy += dx * dy; yy += dy * dy; }
      const th = 0.5 * Math.atan2(2 * xy, xx - yy); return { px: mx, py: my, ux: Math.cos(th), uy: Math.sin(th) };
    };
    const F = fit(-0.55 * t, -0.3 * t), K = fit(0.3 * t, 0.55 * t);
    if (!F || !K) return { r: RMIN, sF: RMIN, sK: RMIN };
    const den = F.ux * K.uy - F.uy * K.ux; if (Math.abs(den) < 1e-9) return { r: RMIN, sF: RMIN, sK: RMIN };
    const lam = ((K.px - F.px) * K.uy - (K.py - F.py) * K.ux) / den, Vx = F.px + lam * F.ux, Vy = F.py + lam * F.uy;
    const dist = (L, p) => Math.abs((p[0] - L.px) * L.uy - (p[1] - L.py) * L.ux);
    // recession of the profile from V along the bisector sets the deviation threshold
    let rec = 0; for (let i = 0; i < n; i++) if (Math.abs(S[i]) < 0.2 * t) rec = Math.max(rec, Math.min(Math.hypot(poly[i][0] - Vx, poly[i][1] - Vy), 0.2 * t));
    let recB = Infinity; for (let i = 0; i < n; i++) if (Math.abs(S[i]) < 0.2 * t) recB = Math.min(recB, Math.hypot(poly[i][0] - Vx, poly[i][1] - Vy));
    const thr = Math.max(0.0015, 0.06 * recB);
    let iF = bi, iK = bi;
    for (let i = bi; i >= 0 && S[i] > -0.2 * t; i--) if (dist(F, poly[i]) <= thr) { iF = i; break; }
    for (let i = bi; i < n && S[i] < 0.2 * t; i++) if (dist(K, poly[i]) <= thr) { iK = i; break; }
    const sF = Math.hypot(poly[iF][0] - Vx, poly[iF][1] - Vy), sK = Math.hypot(poly[iK][0] - Vx, poly[iK][1] - Vy);
    // equivalent radius: round edge with the same set-back of the cutting edge from the face/flank corner
    return { r: Math.max(RMIN, recB / (Math.SQRT2 - 1)), sF: Math.max(RMIN, sF), sK: Math.max(RMIN, sK), rec: recB };
  }
  function downPoly(poly, t) {
    const out = [];
    for (let i = 0; i < poly.length; i++) { const p = poly[i]; if (p[0] < -0.9 * t || p[1] > 0.9 * t) continue; if (i % 2 && i !== poly.length - 1) continue; out.push([+p[0].toFixed(5), +p[1].toFixed(5)]); }
    return out;
  }
  function lifeSim(P, opt, progress) {
    opt = opt || {};
    const t = P.t, prog = progress || (() => {});
    const specP0 = specFromLegacy(P, 'punch'), specD0 = specFromLegacy(P, 'die');
    const fr = opt.fracs || [0.12, 0.28, 0.48, 0.72, 1.0];
    const dMax = opt.dMax > 0 ? opt.dMax : Math.min(0.3, Math.max(0.04, 0.06 * t));
    const b0P = profileSamples(specP0, t), b0D = profileSamples(specD0, t);
    const ext0 = Math.max(b0P.pr.ext, b0D.pr.ext);
    const meshExt = Math.min(0.25 * t, Math.max(ext0, 2.5 * dMax));
    const cP = Math.max(0.4 * t, 1.5 * b0P.pr.ext, 4 * dMax), cD = Math.max(0.4 * t, 1.5 * b0D.pr.ext, 4 * dMax);
    let polyP = b0P.pts, polyD = b0D.pts, specP = specP0, specD = specD0;
    const mu = P.mu == null ? 0.1 : P.mu;
    const states = [], nS = fr.length + 1;
    let dLead = 0, prevP = null, prevD = null;
    for (let k = 0; k < nS; k++) {
      const Pk = Object.assign({}, P, { punch: specP, die: specD, nFrames: 0, meshExt });
      const R = run(Pk, (f) => prog((k + f) / nS, k));
      if (!R.ok) { states.push({ k, ok: false, err: R.err || 'run failed' }); break; }
      const b = R.bins, nb = b.sW.length, axi = R.mode === 'axi';
      const wp = [], wd = [], ws = [];
      for (let i = 0; i < nb; i++) {
        const Ap = b.hbW * (axi ? b.rPW[i] : 1), Ad = b.hbW * (axi ? b.rDW[i] : 1);
        const st = opt.strip !== false && b.sW[i] > 0 && b.sW[i] < 0.5 * t ? mu * b.clampPerRad / (axi ? b.rPW[i] : 1) : 0;
        wp.push(b.WpF[i] / Ap + st); wd.push(b.WdF[i] / Ad); ws.push(st);
      }
      let wpS = smooth3(wp, 1), wdS = smooth3(wd, 1);
      // lagged average with the previous state's distribution: damps single-state FE spikes
      // (trapezoid-like integration of the wear rate over the wear interval)
      if (prevP && prevP.length === wpS.length) { wpS = wpS.map((v, i) => 0.6 * v + 0.4 * prevP[i]); wdS = wdS.map((v, i) => 0.6 * v + 0.4 * prevD[i]); }
      prevP = wpS; prevD = wdS;
      const wmaxP = Math.max(...wpS), wmaxD = Math.max(...wdS), wmax = Math.max(wmaxP, wmaxD, 1e-12);
      const mP = wearMeasure(polyP, b0P.pts, t), mD = wearMeasure(polyD, b0D.pts, t);
      const slim = (e) => e ? { rollover: e.rollover, burnish: e.burnish, fracture: e.fracture, burr: e.burr, rollW: e.rollW, fracAng: e.fracAng, bands: e.bands, edgeEps: e.edgeEps, src: e.src, wall: e.wall } : null;
      states.push({
        k, ok: true, dLead, wmax, wmaxP, wmaxD, sBins: b.sW, wP: wpS.map(v => +v.toPrecision(4)), wD: wdS.map(v => +v.toPrecision(4)), wStrip: ws.map(v => +v.toPrecision(4)),
        Fmax: R.Fmax, sFmax: R.sFmax, sep: R.sepStroke, crackP: R.crackP, crackD: R.crackD, stripForce: R.stripForce, Wcut: R.Wcut, KEratio: R.KEratio,
        edgeStrip: slim(R.edgeStrip), edgeSlug: slim(R.edgeSlug),
        punch: Object.assign({ poly: downPoly(polyP, t), rfil: R.tools.punch.rfil }, mP),
        die: Object.assign({ poly: downPoly(polyD, t), rfil: R.tools.die.rfil }, mD),
        warnings: R.warnings, cpu: R.numerics.cpu
      });
      if (k === nS - 1) break;
      const dNext = fr[k] * dMax, dd = dNext - dLead;
      polyP = wearPoly(polyP, b.sW, wpS.map(w => dd * w / wmax), t, [-cP, cP]);
      polyD = wearPoly(polyD, b.sW, wdS.map(w => dd * w / wmax), t, [-cD, cD]);
      const nP = wearMeasure(polyP, b0P.pts, t), nD = wearMeasure(polyD, b0D.pts, t);
      specP = { kind: 'poly', poly: polyP, rfil: Math.max(RMIN, Math.min(nP.rEq || 1, 1)), ext: Math.max(b0P.pr.ext, nP.ext) };
      specD = { kind: 'poly', poly: polyD, rfil: Math.max(RMIN, Math.min(nD.rEq || 1, 1)), ext: Math.max(b0D.pr.ext, nD.ext) };
      dLead = dNext;
    }
    return { ok: states.length > 0 && states[0].ok, t, dMax, fracs: fr, states, mu, meshExt, strip: opt.strip !== false, input: { mode: P.mode, t: P.t, clr: P.clr, Rp: P.Rp, punch: specP0, die: specD0 } };
  }

  return { run, toolStress, fitSwiftVoce, makeFlow, graded, buildProfile, ctrlFromSpec, profPoint, profOutline, profVerts, nearestSP, hitProfile, specFromLegacy, lifeSim, wearMeasure, profileSamples, edgeRadiusEq, edgeRounding };
})();

if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof window === 'undefined') {
  self.onmessage = function (ev) {
    const msg = ev.data;
    try {
      if (msg.cmd === 'run') {
        const R = BS.run(msg.P, (p, s) => self.postMessage({ type: 'progress', id: msg.id, p, s }));
        if (msg.toolStress) {
          try { R.toolP = BS.toolStress(R, 'punch', msg.Etool, msg.nuTool); } catch (e) { R.toolP = null; R.warnings.push('Punch stress analysis failed: ' + e.message); }
          if (!msg.lite) { try { R.toolD = BS.toolStress(R, 'die', msg.Etool, msg.nuTool); } catch (e) { R.toolD = null; } }
        }
        if (msg.lite) { R.frames = R.frames.slice(-1); R.conns = [R.conns[R.frames[0].conn]]; R.frames[0].conn = 0; }
        self.postMessage({ type: 'done', id: msg.id, R });
      } else if (msg.cmd === 'life') {
        const L = BS.lifeSim(msg.P, msg.opt, (p, k) => self.postMessage({ type: 'progress', id: msg.id, p, s: k }));
        self.postMessage({ type: 'done', id: msg.id, R: L });
      } else if (msg.cmd === 'tool') {
        const out = BS.toolStress(msg.R, msg.which, msg.Etool, msg.nuTool);
        self.postMessage({ type: 'tool', id: msg.id, out });
      }
    } catch (e) {
      self.postMessage({ type: 'error', id: msg.id, message: e.message + '\n' + (e.stack || '') });
    }
  };
}
if (typeof module !== 'undefined') module.exports = BS;
