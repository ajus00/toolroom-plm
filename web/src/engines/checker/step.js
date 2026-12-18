// STEP (ISO 10303-21) reader: parses the DATA section, resolves units, and builds
// a light B-rep (faces, loops, oriented edges, vertices) with analytic surface data.
// Works in the browser and in Node (ES module, no dependencies).

class Ref { constructor(id) { this.id = id; } }
class En { constructor(v) { this.v = v; } }
class Typed { constructor(t, v) { this.t = t; this.v = v; } }

export function parseStepText(text) {
  const start = text.indexOf('DATA;');
  const end = text.lastIndexOf('ENDSEC;');
  if (start < 0) throw new Error('Not a STEP file (no DATA section)');
  const header = text.slice(0, start);
  let s = text.slice(start + 5, end > start ? end : text.length);
  s = s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/[\r\n]+/g, '');
  const ents = new Map();
  let i = 0; const n = s.length;
  const ws = () => { while (i < n) { const c = s.charCodeAt(i); if (c === 32 || c === 9 || c === 10 || c === 13) i++; else break; } };
  function readKeyword() { const st = i; while (i < n) { const c = s[i]; if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c === '_' || c === '!') i++; else break; } return s.slice(st, i).toUpperCase(); }
  function readValue() {
    ws(); const c = s[i];
    if (c === '#') { i++; const st = i; while (i < n && s[i] >= '0' && s[i] <= '9') i++; return new Ref(+s.slice(st, i)); }
    if (c === "'") { i++; let out = ''; while (i < n) { if (s[i] === "'") { if (s[i + 1] === "'") { out += "'"; i += 2; continue; } i++; break; } out += s[i++]; } return out; }
    if (c === '(') { i++; const arr = []; ws(); if (s[i] === ')') { i++; return arr; } for (;;) { arr.push(readValue()); ws(); if (s[i] === ',') { i++; continue; } if (s[i] === ')') { i++; break; } if (i >= n) break; i++; } return arr; }
    if (c === '.') { i++; const st = i; while (i < n && s[i] !== '.') i++; const v = s.slice(st, i); i++; return new En(v.toUpperCase()); }
    if (c === '$') { i++; return null; }
    if (c === '*') { i++; return '*'; }
    if (c === '"') { i++; const st = i; while (i < n && s[i] !== '"') i++; i++; return s.slice(st, i - 1); }
    if ((c >= '0' && c <= '9') || c === '-' || c === '+' || c === '.') { const st = i; i++; while (i < n) { const d = s[i]; if ((d >= '0' && d <= '9') || d === '.' || d === 'E' || d === 'e' || d === '-' || d === '+') i++; else break; } return parseFloat(s.slice(st, i)); }
    if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c === '_') { const kw = readKeyword(); ws(); if (s[i] === '(') { const v = readValue(); return new Typed(kw, v); } return new En(kw); }
    i++; return null;
  }
  while (i < n) {
    ws(); if (i >= n) break;
    if (s[i] !== '#') { const j = s.indexOf(';', i); if (j < 0) break; i = j + 1; continue; }
    i++; const st = i; while (i < n && s[i] >= '0' && s[i] <= '9') i++; const id = +s.slice(st, i);
    ws(); if (s[i] === '=') i++; ws();
    if (s[i] === '(') { // complex entity
      i++; const parts = {}; ws();
      while (i < n && s[i] !== ')') { const kw = readKeyword(); ws(); let args = []; if (s[i] === '(') args = readValue(); parts[kw] = args; ws(); }
      i++; ents.set(id, { type: 'COMPLEX', parts });
    } else {
      const kw = readKeyword(); ws(); let args = []; if (s[i] === '(') args = readValue();
      ents.set(id, { type: kw, args });
    }
    ws(); if (s[i] === ';') i++;
  }
  return { ents, header };
}

// ---------- small vector helpers ----------
export const V = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a, k) => [a[0] * k, a[1] * k, a[2] * k],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: a => Math.hypot(a[0], a[1], a[2]),
  norm: a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
  dist: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
  lerp: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
  perp: a => { const ax = Math.abs(a[0]), ay = Math.abs(a[1]), az = Math.abs(a[2]); const o = ax <= ay && ax <= az ? [1, 0, 0] : ay <= az ? [0, 1, 0] : [0, 0, 1]; return V.norm(V.cross(a, o)); },
};

// ---------- B-spline evaluation ----------
function expandKnots(mults, knots) { const U = []; for (let i = 0; i < knots.length; i++) for (let k = 0; k < mults[i]; k++) U.push(knots[i]); return U; }
function findSpan(nCtrl, p, u, U) {
  const n = nCtrl - 1;
  if (u >= U[n + 1]) return n;
  if (u <= U[p]) return p;
  let lo = p, hi = n + 1, mid = (lo + hi) >> 1;
  while (u < U[mid] || u >= U[mid + 1]) { if (u < U[mid]) hi = mid; else lo = mid; mid = (lo + hi) >> 1; }
  return mid;
}
function basisFuns(i, u, p, U) {
  const N = [1], left = [], right = [];
  for (let j = 1; j <= p; j++) {
    left[j] = u - U[i + 1 - j]; right[j] = U[i + j] - u; let saved = 0;
    for (let r = 0; r < j; r++) { const den = right[r + 1] + left[j - r]; const tmp = den === 0 ? 0 : N[r] / den; N[r] = saved + right[r + 1] * tmp; saved = left[j - r] * tmp; }
    N[j] = saved;
  }
  return N;
}
export function makeBSplineCurve(p, P, W, U) {
  const nC = P.length;
  return {
    t0: U[p], t1: U[nC],
    eval(u) {
      const sp = findSpan(nC, p, u, U), N = basisFuns(sp, u, p, U);
      let x = 0, y = 0, z = 0, w = 0;
      for (let j = 0; j <= p; j++) { const k = sp - p + j, wk = W ? W[k] : 1, f = N[j] * wk; x += P[k][0] * f; y += P[k][1] * f; z += P[k][2] * f; w += f; }
      return [x / w, y / w, z / w];
    },
  };
}
export function makeBSplineSurface(pu, pv, P, W, Uu, Uv) {
  const nu = P.length, nv = P[0].length;
  return {
    u0: Uu[pu], u1: Uu[nu], v0: Uv[pv], v1: Uv[nv],
    eval(u, v) {
      const su = findSpan(nu, pu, u, Uu), sv = findSpan(nv, pv, v, Uv);
      const Nu = basisFuns(su, u, pu, Uu), Nv = basisFuns(sv, v, pv, Uv);
      let x = 0, y = 0, z = 0, w = 0;
      for (let a = 0; a <= pu; a++) for (let b = 0; b <= pv; b++) {
        const i = su - pu + a, j = sv - pv + b, wk = W ? W[i][j] : 1, f = Nu[a] * Nv[b] * wk;
        x += P[i][j][0] * f; y += P[i][j][1] * f; z += P[i][j][2] * f; w += f;
      }
      return [x / w, y / w, z / w];
    },
  };
}

// ---------- model ----------
export class StepModel {
  constructor(text) {
    const { ents, header } = parseStepText(text);
    this.ents = ents; this.header = header;
    this.cache = new Map();
    this.lenScale = 1; this.angScale = 1;
    this.fileName = (header.match(/FILE_NAME\s*\(\s*'([^']*)'/) || [])[1] || '';
    this.schema = (header.match(/FILE_SCHEMA\s*\(\s*\(\s*'([^']*)'/) || [])[1] || '';
    this.originatingSystem = '';
    const fn = header.match(/FILE_NAME\s*\(([\s\S]*?)\)\s*;/);
    if (fn) { const strs = fn[1].match(/'([^']*)'/g) || []; this.originatingSystem = (strs[strs.length - 2] || strs[strs.length - 1] || '').replace(/'/g, ''); }
    this.resolveUnits();
  }
  e(r) { return r instanceof Ref ? this.ents.get(r.id) : (typeof r === 'number' ? this.ents.get(r) : null); }
  args(r, type) { const en = this.e(r); if (!en) return null; if (en.type === 'COMPLEX') return type ? en.parts[type] : null; return en.args; }
  typeOf(r) { const en = this.e(r); return en ? en.type : null; }

  resolveUnits() {
    // find a GLOBAL_UNIT_ASSIGNED_CONTEXT; prefer one used by a B-rep representation
    let ctx = null;
    for (const [id, en] of this.ents) {
      if (en.type === 'COMPLEX' && en.parts.GLOBAL_UNIT_ASSIGNED_CONTEXT) { ctx = en.parts.GLOBAL_UNIT_ASSIGNED_CONTEXT; if (en.parts.GEOMETRIC_REPRESENTATION_CONTEXT) break; }
    }
    this.unitName = 'mm';
    if (!ctx) return;
    for (const ur of ctx[0] || []) {
      const ue = this.e(ur); if (!ue) continue;
      const parts = ue.type === 'COMPLEX' ? ue.parts : { [ue.type]: ue.args };
      if (parts.LENGTH_UNIT) {
        if (parts.SI_UNIT) {
          const pre = parts.SI_UNIT[0] instanceof En ? parts.SI_UNIT[0].v : null;
          const f = { MILLI: 1, CENTI: 10, DECI: 100, KILO: 1e6, MICRO: 1e-3, NANO: 1e-6 }[pre];
          this.lenScale = pre ? (f || 1) : 1000; this.unitName = pre === 'MILLI' ? 'mm' : pre ? pre.toLowerCase() + 'metre' : 'm';
        } else if (parts.CONVERSION_BASED_UNIT) {
          const name = String(parts.CONVERSION_BASED_UNIT[0] || '').toUpperCase();
          const mwu = this.e(parts.CONVERSION_BASED_UNIT[1]);
          let factor = null;
          if (mwu) {
            const a = mwu.type === 'COMPLEX' ? (mwu.parts.LENGTH_MEASURE_WITH_UNIT || mwu.parts.MEASURE_WITH_UNIT) : mwu.args;
            if (a) { const val = a[0] instanceof Typed ? a[0].v[0] : a[0]; const base = this.e(a[1]); let bs = 1; if (base) { const bp = base.type === 'COMPLEX' ? base.parts : { [base.type]: base.args }; if (bp.SI_UNIT) { const pr = bp.SI_UNIT[0] instanceof En ? bp.SI_UNIT[0].v : null; bs = pr ? ({ MILLI: 1, CENTI: 10, MICRO: 1e-3 }[pr] || 1) : 1000; } } if (typeof val === 'number') factor = val * bs; }
          }
          if (name.includes('INCH')) factor = 25.4; else if (name.includes('FOOT')) factor = 304.8;
          if (factor) this.lenScale = factor; this.unitName = name.toLowerCase();
        }
      }
      if (parts.PLANE_ANGLE_UNIT) {
        if (parts.CONVERSION_BASED_UNIT) { const name = String(parts.CONVERSION_BASED_UNIT[0] || '').toUpperCase(); if (name.includes('DEG')) this.angScale = Math.PI / 180; }
      }
    }
  }

  // --- geometry primitives ---
  point(r) { const k = 'p' + r.id; if (this.cache.has(k)) return this.cache.get(k); const a = this.args(r); const c = a[1]; const s = this.lenScale; const p = [c[0] * s, (c[1] || 0) * s, (c[2] || 0) * s]; this.cache.set(k, p); return p; }
  dir(r) { const a = this.args(r); const c = a[1]; return V.norm([c[0], c[1] || 0, c[2] || 0]); }
  axis2(r) {
    const k = 'a' + r.id; if (this.cache.has(k)) return this.cache.get(k);
    const a = this.args(r); const o = this.point(a[1]);
    const z = a[2] ? this.dir(a[2]) : [0, 0, 1];
    let x = a[3] ? this.dir(a[3]) : V.perp(z);
    x = V.norm(V.sub(x, V.mul(z, V.dot(x, z))));
    const y = V.cross(z, x); const ax = { o, x, y, z }; this.cache.set(k, ax); return ax;
  }
  vertex(r) { const a = this.args(r); return this.point(a[1]); }

  curve(r) {
    const k = 'c' + r.id; if (this.cache.has(k)) return this.cache.get(k);
    const en = this.e(r); let c = null;
    const t = en.type;
    if (t === 'LINE') { const a = en.args; const p = this.point(a[1]); const va = this.args(a[2]); const d = this.dir(va[1]); c = { type: 'line', p, d }; }
    else if (t === 'CIRCLE') { const a = en.args; c = { type: 'circle', ax: this.axis2(a[1]), r: a[2] * this.lenScale }; }
    else if (t === 'ELLIPSE') { const a = en.args; c = { type: 'ellipse', ax: this.axis2(a[1]), r1: a[2] * this.lenScale, r2: a[3] * this.lenScale }; }
    else if (t === 'SURFACE_CURVE' || t === 'SEAM_CURVE' || t === 'INTERSECTION_CURVE' || t === 'BOUNDED_SURFACE_CURVE') { c = this.curve(en.args[1]); }
    else if (t === 'TRIMMED_CURVE') { c = this.curve(en.args[1]); }
    else if (t === 'POLYLINE') { c = { type: 'polyline', pts: en.args[1].map(q => this.point(q)) }; }
    else if (t === 'B_SPLINE_CURVE_WITH_KNOTS') { const a = en.args; const P = a[2].map(q => this.point(q)); const U = expandKnots(a[6], a[7]); c = { type: 'bspline', bs: makeBSplineCurve(a[1], P, null, U), closed: a[4] instanceof En && a[4].v === 'T' }; }
    else if (t === 'COMPLEX' && en.parts.B_SPLINE_CURVE) {
      const b = en.parts.B_SPLINE_CURVE, kn = en.parts.B_SPLINE_CURVE_WITH_KNOTS, ra = en.parts.RATIONAL_B_SPLINE_CURVE;
      const P = b[1].map(q => this.point(q));
      let U;
      if (kn) U = expandKnots(kn[0], kn[1]); else { // uniform / bezier fallback
        const p = b[0], m = P.length; U = []; for (let i = 0; i <= m + p; i++) U.push(i <= p ? 0 : i >= m ? 1 : (i - p) / (m - p));
      }
      c = { type: 'bspline', bs: makeBSplineCurve(b[0], P, ra ? ra[0] : null, U), closed: b[3] instanceof En && b[3].v === 'T' };
    }
    else c = { type: 'unknown' };
    this.cache.set(k, c); return c;
  }

  surface(r) {
    const k = 's' + r.id; if (this.cache.has(k)) return this.cache.get(k);
    const en = this.e(r); const t = en.type; let sf = { type: 'other', name: t };
    const L = this.lenScale;
    if (t === 'PLANE') sf = { type: 'plane', ax: this.axis2(en.args[1]) };
    else if (t === 'CYLINDRICAL_SURFACE') sf = { type: 'cylinder', ax: this.axis2(en.args[1]), r: en.args[2] * L };
    else if (t === 'CONICAL_SURFACE') sf = { type: 'cone', ax: this.axis2(en.args[1]), r: en.args[2] * L, semi: en.args[3] * this.angScale };
    else if (t === 'SPHERICAL_SURFACE') sf = { type: 'sphere', ax: this.axis2(en.args[1]), r: en.args[2] * L };
    else if (t === 'TOROIDAL_SURFACE' || t === 'DEGENERATE_TOROIDAL_SURFACE') sf = { type: 'torus', ax: this.axis2(en.args[1]), R: en.args[2] * L, r: en.args[3] * L };
    else if (t === 'B_SPLINE_SURFACE_WITH_KNOTS') { const a = en.args; const P = a[3].map(row => row.map(q => this.point(q))); sf = { type: 'bspline', bs: makeBSplineSurface(a[1], a[2], P, null, expandKnots(a[8], a[10]), expandKnots(a[9], a[11])) }; }
    else if (t === 'COMPLEX' && en.parts.B_SPLINE_SURFACE) {
      const b = en.parts.B_SPLINE_SURFACE, kn = en.parts.B_SPLINE_SURFACE_WITH_KNOTS, ra = en.parts.RATIONAL_B_SPLINE_SURFACE;
      const P = b[2].map(row => row.map(q => this.point(q)));
      const uni = (p, m) => { const U = []; for (let i = 0; i <= m + p; i++) U.push(i <= p ? 0 : i >= m ? 1 : (i - p) / (m - p)); return U; };
      const Uu = kn ? expandKnots(kn[0], kn[2]) : uni(b[0], P.length), Uv = kn ? expandKnots(kn[1], kn[3]) : uni(b[1], P[0].length);
      sf = { type: 'bspline', bs: makeBSplineSurface(b[0], b[1], P, ra ? ra[0] : null, Uu, Uv) };
    }
    else if (t === 'SURFACE_OF_LINEAR_EXTRUSION') { sf = { type: 'extrusion', curve: this.curve(en.args[1]), d: this.dir(this.args(en.args[2])[1]) }; }
    else if (t === 'SURFACE_OF_REVOLUTION') { const a1 = this.args(en.args[2]); sf = { type: 'revolution', curve: this.curve(en.args[1]), o: this.point(a1[1]), d: a1[2] ? this.dir(a1[2]) : [0, 0, 1] }; }
    else if (t === 'OFFSET_SURFACE') { const base = this.surface(en.args[1]); sf = { type: 'offset', base, dist: en.args[2] * L }; }
    this.cache.set(k, sf); return sf;
  }

  // sample an edge curve from vertex v0 to v1 following the curve sense
  sampleEdge(curve, p0, p1, sameSense, tolAng = 0.12) {
    const closed = V.dist(p0, p1) < 1e-6;
    if (curve.type === 'line' || curve.type === 'unknown') return [p0, p1];
    if (curve.type === 'circle' || curve.type === 'ellipse') {
      const { o, x, y } = curve.ax; const r1 = curve.r || curve.r1, r2 = curve.r || curve.r2;
      const ang = p => { const d = V.sub(p, o); return Math.atan2(V.dot(d, y) / r2, V.dot(d, x) / r1); };
      const a0 = ang(p0), a1 = ang(p1); const TP = 2 * Math.PI;
      let sw;
      if (sameSense) { sw = ((a1 - a0) % TP + TP) % TP; if (sw < 1e-9 && closed) sw = TP; }
      else { sw = -(((a0 - a1) % TP + TP) % TP); if (sw > -1e-9 && closed) sw = -TP; }
      const segs = Math.max(2, Math.ceil(Math.abs(sw) / tolAng));
      const out = [];
      for (let k = 0; k <= segs; k++) { const a = a0 + sw * k / segs; out.push(V.add(o, V.add(V.mul(x, r1 * Math.cos(a)), V.mul(y, r2 * Math.sin(a))))); }
      out[0] = p0; out[out.length - 1] = p1; return out;
    }
    if (curve.type === 'polyline') {
      const P = curve.pts; let i0 = 0, i1 = P.length - 1, d0 = 1e18, d1 = 1e18;
      P.forEach((q, i) => { const a = V.dist(q, p0), b = V.dist(q, p1); if (a < d0) { d0 = a; i0 = i; } if (b < d1) { d1 = b; i1 = i; } });
      let seg = i0 <= i1 ? P.slice(i0, i1 + 1) : P.slice(i1, i0 + 1).reverse();
      seg = [p0, ...seg.slice(1, -1), p1]; return seg;
    }
    if (curve.type === 'bspline') {
      const bs = curve.bs; const N = 160;
      const ts = [], pts = [];
      for (let k = 0; k <= N; k++) { const t = bs.t0 + (bs.t1 - bs.t0) * k / N; ts.push(t); pts.push(bs.eval(t)); }
      const nearest = p => { let bi = 0, bd = 1e18; pts.forEach((q, i) => { const d = V.dist(q, p); if (d < bd) { bd = d; bi = i; } }); return bi; };
      let i0 = nearest(p0), i1 = nearest(p1);
      if (closed || (curve.closed && i0 === i1)) { i0 = 0; i1 = N; if (V.dist(pts[0], p0) > V.dist(pts[N], p0)) { i0 = N; i1 = 0; } }
      let seg;
      if (sameSense) {
        if (i1 >= i0) seg = pts.slice(i0, i1 + 1); else seg = curve.closed ? pts.slice(i0).concat(pts.slice(1, i1 + 1)) : pts.slice(i1, i0 + 1).reverse();
      } else {
        if (i0 >= i1) seg = pts.slice(i1, i0 + 1).reverse(); else seg = curve.closed ? pts.slice(0, i0 + 1).reverse().concat(pts.slice(i1, N).reverse()) : pts.slice(i0, i1 + 1);
      }
      if (seg.length < 2) seg = [p0, p1];
      seg[0] = p0; seg[seg.length - 1] = p1;
      return seg;
    }
    return [p0, p1];
  }

  // ---- B-rep extraction ----
  bodies() {
    const out = [];
    for (const [id, en] of this.ents) {
      if (en.type === 'MANIFOLD_SOLID_BREP') out.push({ id, shells: [en.args[1]], kind: 'solid' });
      else if (en.type === 'BREP_WITH_VOIDS') out.push({ id, shells: [en.args[1], ...(en.args[2] || [])], kind: 'solid' });
      else if (en.type === 'FACETED_BREP') out.push({ id, shells: [en.args[1]], kind: 'solid' });
    }
    if (!out.length) for (const [id, en] of this.ents) if (en.type === 'SHELL_BASED_SURFACE_MODEL') out.push({ id, shells: en.args[1], kind: 'shell' });
    if (!out.length) for (const [id, en] of this.ents) if (en.type === 'CLOSED_SHELL' || en.type === 'OPEN_SHELL') out.push({ id, shells: [new Ref(id)], kind: 'shell' });
    return out;
  }

  buildBody(body) {
    const faces = [], edges = new Map(), verts = new Map();
    const getVert = r => { if (!verts.has(r.id)) verts.set(r.id, { id: r.id, p: this.vertex(r) }); return verts.get(r.id); };
    const getEdge = r => {
      if (edges.has(r.id)) return edges.get(r.id);
      const a = this.args(r); // EDGE_CURVE(name, v0, v1, curve, same_sense)
      const v0 = getVert(a[1]), v1 = getVert(a[2]);
      const curve = this.curve(a[3]);
      const same = !(a[4] instanceof En && a[4].v === 'F');
      const pts = this.sampleEdge(curve, v0.p, v1.p, same);
      const ed = { id: r.id, v0: v0.id, v1: v1.id, curve, pts, faces: [] };
      edges.set(r.id, ed); return ed;
    };
    for (const sr of body.shells) {
      const sh = this.e(sr); if (!sh) continue;
      const shellFaces = sh.args[1] || [];
      for (const fr of shellFaces) {
        let fe = this.e(fr), flip = false, fid = fr.id;
        if (fe.type === 'ORIENTED_FACE') { flip = fe.args[3] instanceof En && fe.args[3].v === 'F'; fid = fe.args[2].id; fe = this.e(fe.args[2]); }
        if (!fe || !(fe.type === 'ADVANCED_FACE' || fe.type === 'FACE_SURFACE' || fe.type === 'FACE')) continue;
        const a = fe.args;
        const sense = !(a[3] instanceof En && a[3].v === 'F');
        const surf = a[2] ? this.surface(a[2]) : { type: 'other' };
        const face = { idx: faces.length, id: fid, surf, sense: flip ? !sense : sense, loops: [] };
        for (const br of a[1]) {
          const be = this.e(br); if (!be) continue;
          const outer = be.type === 'FACE_OUTER_BOUND';
          const bori = !(be.args[2] instanceof En && be.args[2].v === 'F');
          const le = this.e(be.args[1]);
          const loop = { outer, edges: [], pts: [] };
          if (le.type === 'EDGE_LOOP') {
            for (const oer of le.args[1]) {
              const oe = this.args(oer); // ORIENTED_EDGE(name,*,*,edge,orientation)
              const ed = getEdge(oe[3]);
              let fwd = !(oe[4] instanceof En && oe[4].v === 'F');
              loop.edges.push({ e: ed, fwd });
            }
            if (!bori) { loop.edges.reverse(); loop.edges.forEach(x => (x.fwd = !x.fwd)); }
            for (const oe of loop.edges) { const p = oe.fwd ? oe.e.pts : oe.e.pts.slice().reverse(); for (let k = loop.pts.length ? 1 : 0; k < p.length; k++) loop.pts.push(p[k]); }
            if (loop.pts.length > 2 && V.dist(loop.pts[0], loop.pts[loop.pts.length - 1]) < 1e-7) loop.pts.pop();
          } else if (le.type === 'VERTEX_LOOP') { loop.pts = [this.vertex(le.args[1])]; loop.vertexOnly = true; }
          else if (le.type === 'POLY_LOOP') { loop.pts = le.args[1].map(q => this.point(q)); if (!bori) loop.pts.reverse(); }
          face.loops.push(loop);
        }
        for (const L of face.loops) for (const oe of L.edges) oe.e.faces.push({ f: face.idx, fwd: oe.fwd });
        faces.push(face);
      }
    }
    return { faces, edges, verts };
  }
}

export function loadStep(text) {
  const m = new StepModel(text);
  const bodies = m.bodies().map(b => ({ ...b, brep: m.buildBody(b) })).filter(b => b.brep.faces.length);
  return { model: m, bodies };
}
