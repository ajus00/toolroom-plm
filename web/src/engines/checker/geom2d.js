// 2D polygon / polyline helpers (points are [x, y])
export const G = {
  area(P) { let a = 0; for (let i = 0, n = P.length; i < n; i++) { const p = P[i], q = P[(i + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; },
  centroid(P) { let a = 0, cx = 0, cy = 0; for (let i = 0, n = P.length; i < n; i++) { const p = P[i], q = P[(i + 1) % n]; const c = p[0] * q[1] - q[0] * p[1]; a += c; cx += (p[0] + q[0]) * c; cy += (p[1] + q[1]) * c; } if (Math.abs(a) < 1e-12) { let x = 0, y = 0; P.forEach(p => { x += p[0]; y += p[1]; }); return [x / P.length, y / P.length]; } return [cx / (3 * a), cy / (3 * a)]; },
  perimeter(P, closed = true) { let s = 0; const n = P.length; for (let i = 0; i < (closed ? n : n - 1); i++) { const p = P[i], q = P[(i + 1) % n]; s += Math.hypot(q[0] - p[0], q[1] - p[1]); } return s; },
  bbox(P) { let x0 = 1e18, y0 = 1e18, x1 = -1e18, y1 = -1e18; for (const p of P) { if (p[0] < x0) x0 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[0] > x1) x1 = p[0]; if (p[1] > y1) y1 = p[1]; } return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 }; },
  inside(pt, P) { let c = false; const x = pt[0], y = pt[1]; for (let i = 0, n = P.length, j = n - 1; i < n; j = i++) { const a = P[i], b = P[j]; if (((a[1] > y) !== (b[1] > y)) && (x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0])) c = !c; } return c; },
  // shape = {outer:[...], holes:[[...]]}
  insideShape(pt, sh) { if (!G.inside(pt, sh.outer)) return false; for (const h of sh.holes || []) if (G.inside(pt, h)) return false; return true; },
  segDist(p, a, b) { const dx = b[0] - a[0], dy = b[1] - a[1]; const L2 = dx * dx + dy * dy; let t = L2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t)); const x = a[0] + t * dx, y = a[1] + t * dy; return Math.hypot(p[0] - x, p[1] - y); },
  segClosest(p, a, b) { const dx = b[0] - a[0], dy = b[1] - a[1]; const L2 = dx * dx + dy * dy; let t = L2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t)); return [a[0] + t * dx, a[1] + t * dy]; },
  distToPoly(p, P, closed = true) { let d = 1e18; const n = P.length; for (let i = 0; i < (closed ? n : n - 1); i++) { const v = G.segDist(p, P[i], P[(i + 1) % n]); if (v < d) d = v; } return d; },
  closestOnPoly(p, P, closed = true) { let d = 1e18, best = null; const n = P.length; for (let i = 0; i < (closed ? n : n - 1); i++) { const q = G.segClosest(p, P[i], P[(i + 1) % n]); const v = Math.hypot(p[0] - q[0], p[1] - q[1]); if (v < d) { d = v; best = q; } } return { d, p: best }; },
  // minimum distance between two closed polygons (assumes non-intersecting) + the two closest points
  polyPolyDist(A, B, closedA = true, closedB = true) {
    let best = { d: 1e18, a: null, b: null };
    const nA = A.length, nB = B.length;
    for (let i = 0; i < nA; i++) { const r = G.closestOnPoly(A[i], B, closedB); if (r.d < best.d) best = { d: r.d, a: A[i], b: r.p }; }
    for (let j = 0; j < nB; j++) { const r = G.closestOnPoly(B[j], A, closedA); if (r.d < best.d) best = { d: r.d, a: r.p, b: B[j] }; }
    return best;
  },
  // ray from p in direction d (unit): first hit distance on polygon P edges (excluding t<eps)
  rayHit(p, d, P, closed = true, eps = 1e-7) {
    let best = Infinity; const n = P.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const a = P[i], b = P[(i + 1) % n];
      const ex = b[0] - a[0], ey = b[1] - a[1];
      const den = d[0] * ey - d[1] * ex; if (Math.abs(den) < 1e-14) continue;
      const wx = a[0] - p[0], wy = a[1] - p[1];
      const t = (wx * ey - wy * ex) / den, u = (wx * d[1] - wy * d[0]) / den;
      if (t > eps && u >= -1e-9 && u <= 1 + 1e-9 && t < best) best = t;
    }
    return best;
  },
  fitCircle(P) { // Kasa algebraic fit
    let sx = 0, sy = 0; const n = P.length; P.forEach(p => { sx += p[0]; sy += p[1]; }); const mx = sx / n, my = sy / n;
    let suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
    for (const p of P) { const u = p[0] - mx, v = p[1] - my; suu += u * u; svv += v * v; suv += u * v; suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u; }
    const det = suu * svv - suv * suv; if (Math.abs(det) < 1e-18) return null;
    const b1 = 0.5 * (suuu + suvv), b2 = 0.5 * (svvv + svuu);
    const uc = (b1 * svv - b2 * suv) / det, vc = (suu * b2 - suv * b1) / det;
    const r = Math.sqrt(uc * uc + vc * vc + (suu + svv) / n);
    const c = [uc + mx, vc + my]; let err = 0; for (const p of P) err = Math.max(err, Math.abs(Math.hypot(p[0] - c[0], p[1] - c[1]) - r));
    return { c, r, err };
  },
  hull(P) { const pts = P.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]); if (pts.length < 3) return pts; const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); const lo = [], up = []; for (const p of pts) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); } for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); } up.pop(); lo.pop(); return lo.concat(up); },
  // minimum-area bounding rectangle via hull edges
  minRect(P) {
    const H = G.hull(P); let best = null;
    for (let i = 0; i < H.length; i++) {
      const a = H[i], b = H[(i + 1) % H.length]; const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 1e-9) continue;
      const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
      let u0 = 1e18, u1 = -1e18, v0 = 1e18, v1 = -1e18;
      for (const p of H) { const u = p[0] * ux + p[1] * uy, v = -p[0] * uy + p[1] * ux; if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v; }
      const A = (u1 - u0) * (v1 - v0);
      if (!best || A < best.A) best = { A, ang: Math.atan2(uy, ux), w: u1 - u0, h: v1 - v0 };
    }
    return best || { A: 0, ang: 0, w: 0, h: 0 };
  },
  rotate(P, ang, c = [0, 0]) { const co = Math.cos(ang), si = Math.sin(ang); return P.map(p => { const x = p[0] - c[0], y = p[1] - c[1]; return [c[0] + x * co - y * si, c[1] + x * si + y * co]; }); },
  translate(P, dx, dy) { return P.map(p => [p[0] + dx, p[1] + dy]); },
  // resample a closed polygon at roughly 'step' spacing; returns {p, n(outward-left normal), seg}
  resample(P, step) {
    const out = []; const n = P.length;
    for (let i = 0; i < n; i++) {
      const a = P[i], b = P[(i + 1) % n]; const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 1e-9) continue;
      const k = Math.max(1, Math.ceil(L / step)); const tx = (b[0] - a[0]) / L, ty = (b[1] - a[1]) / L;
      for (let j = 0; j < k; j++) { const t = (j + 0.5) / k; out.push({ p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], t: [tx, ty], seg: i }); }
    }
    return out;
  },
  simplify(P, tol = 1e-6) { // drop duplicate / collinear points
    const out = [];
    for (const p of P) { const q = out[out.length - 1]; if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > tol) out.push(p); }
    if (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= tol) out.pop();
    return out;
  },
};

// 3x3 symmetric eigen decomposition (Jacobi). Returns {values:[l0,l1,l2] ascending, vectors:[v0,v1,v2]}
export function eigSym3(A) {
  const a = [A[0].slice(), A[1].slice(), A[2].slice()];
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = Math.abs(a[0][1]) + Math.abs(a[0][2]) + Math.abs(a[1][2]); if (off < 1e-15) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(a[p][q]) < 1e-18) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
      for (let k = 0; k < 3; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
      for (let k = 0; k < 3; k++) { const vkp = v[k][p], vkq = v[k][q]; v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq; }
    }
  }
  const idx = [0, 1, 2].sort((i, j) => a[i][i] - a[j][j]);
  return { values: idx.map(i => a[i][i]), vectors: idx.map(i => [v[0][i], v[1][i], v[2][i]]) };
}
