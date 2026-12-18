// DXF reader for strip layouts, flat patterns and wire-EDM contours. Reads the ENTITIES section
// (and blocks referenced by INSERT), measures what a toolmaker asks of a 2D contour (size, number
// and size of round holes, total cut length for the cutting force) and draws an SVG preview.

import type { DxfMeta } from '../../types';

interface Pair { c: number; v: string }
type Pt = [number, number];
interface Poly { pts: Pt[]; closed: boolean; layer: string }

export interface DxfResult { meta: DxfMeta; text: string; svg: string; polys: Poly[]; unit: 'mm' | 'inch' | 'unknown' }

const MAX_ENTITIES = 60000;

function pairs(text: string): Pair[] {
  const lines = text.split(/\r\n|\r|\n/);
  const out: Pair[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const c = parseInt(lines[i].trim(), 10);
    if (Number.isNaN(c)) { i--; continue; }      // tolerate a stray line
    out.push({ c, v: lines[i + 1] });
  }
  return out;
}

function arcPts(cx: number, cy: number, r: number, a0: number, a1: number): Pt[] {
  let sweep = a1 - a0;
  while (sweep <= 0) sweep += Math.PI * 2;
  const n = Math.max(4, Math.ceil(sweep / (Math.PI / 18)));
  const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) { const a = a0 + (sweep * i) / n; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  return pts;
}

/** Points of a polyline segment with a bulge (an arc between two vertices). */
function bulgePts(p: Pt, q: Pt, b: number): Pt[] {
  if (Math.abs(b) < 1e-9) return [q];
  const dx = q[0] - p[0], dy = q[1] - p[1];
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-12) return [q];
  const theta = 4 * Math.atan(b);
  const r = chord / (2 * Math.sin(theta / 2));
  const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
  const h = r * Math.cos(theta / 2);
  const cx = mx - (dy / chord) * h, cy = my + (dx / chord) * h;
  const a0 = Math.atan2(p[1] - cy, p[0] - cx);
  const n = Math.max(2, Math.ceil(Math.abs(theta) / (Math.PI / 18)));
  const pts: Pt[] = [];
  for (let i = 1; i <= n; i++) { const a = a0 + (theta * i) / n; pts.push([cx + Math.abs(r) * Math.cos(a), cy + Math.abs(r) * Math.sin(a)]); }
  pts[pts.length - 1] = q;
  return pts;
}

function deBoor(ctrl: Pt[], knots: number[], degree: number, samples: number): Pt[] {
  const n = ctrl.length - 1;
  if (n < 1) return ctrl.slice();
  if (knots.length !== n + degree + 2 || degree < 1) return ctrl.slice();
  const lo = knots[degree], hi = knots[n + 1];
  const out: Pt[] = [];
  for (let s = 0; s <= samples; s++) {
    const u = s === samples ? hi - 1e-9 * (hi - lo || 1) : lo + ((hi - lo) * s) / samples;
    let k = degree;
    while (k < n && knots[k + 1] <= u) k++;
    const d: Pt[] = [];
    for (let j = 0; j <= degree; j++) d.push([ctrl[j + k - degree][0], ctrl[j + k - degree][1]]);
    for (let r = 1; r <= degree; r++) {
      for (let j = degree; j >= r; j--) {
        const i = j + k - degree;
        const den = knots[i + degree - r + 1] - knots[i];
        const a = den === 0 ? 0 : (u - knots[i]) / den;
        d[j] = [(1 - a) * d[j - 1][0] + a * d[j][0], (1 - a) * d[j - 1][1] + a * d[j][1]];
      }
    }
    out.push(d[degree]);
  }
  return out;
}

function decodeText(s: string): string {
  return s.replace(/\\P/g, ' ').replace(/\\[A-Za-z][^;\\]*;/g, '').replace(/[{}]/g, '').replace(/%%[cdpCDP]/g, '').replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))).trim();
}

export function parseDxf(text: string): DxfResult {
  const ps = pairs(text);
  const polys: Poly[] = [];
  const texts: string[] = [];
  const layers = new Set<string>();
  const circles: number[] = [];
  let entities = 0;
  let unit: DxfResult['unit'] = 'unknown';
  const blocks = new Map<string, { polys: Poly[]; circles: { c: Pt; r: number }[]; base: Pt }>();

  // header: drawing units
  for (let i = 0; i < ps.length - 1 && i < 4000; i++) {
    if (ps[i].c === 9 && ps[i].v.trim() === '$INSUNITS') { const u = parseInt(ps[i + 1].v, 10); unit = u === 4 ? 'mm' : u === 1 ? 'inch' : 'unknown'; break; }
  }

  let i = 0;
  const section = (name: string): [number, number] | null => {
    for (let k = 0; k < ps.length - 1; k++) {
      if (ps[k].c === 0 && ps[k].v.trim() === 'SECTION' && ps[k + 1].c === 2 && ps[k + 1].v.trim() === name) {
        let e = k + 2;
        while (e < ps.length && !(ps[e].c === 0 && ps[e].v.trim() === 'ENDSEC')) e++;
        return [k + 2, e];
      }
    }
    return null;
  };

  interface Target { polys: Poly[]; circles: { c: Pt; r: number }[] }
  const readEntities = (from: number, to: number, target: Target, top: boolean) => {
    i = from;
    while (i < to) {
      if (ps[i].c !== 0) { i++; continue; }
      const type = ps[i].v.trim();
      let j = i + 1;
      while (j < to && ps[j].c !== 0) j++;
      const g = ps.slice(i + 1, j);
      const val = (c: number, d = 0) => { const p = g.find(x => x.c === c); return p ? parseFloat(p.v) : d; };
      const sval = (c: number) => { const p = g.find(x => x.c === c); return p ? p.v.trim() : ''; };
      const layer = sval(8) || '0';
      const paper = val(67, 0) === 1;
      if (entities > MAX_ENTITIES) break;
      if (!paper) switch (type) {
        case 'LINE':
          target.polys.push({ pts: [[val(10), val(20)], [val(11), val(21)]], closed: false, layer }); entities++; layers.add(layer); break;
        case 'CIRCLE': {
          const r = val(40);
          target.circles.push({ c: [val(10), val(20)], r });
          target.polys.push({ pts: arcPts(val(10), val(20), r, 0, Math.PI * 2), closed: true, layer }); entities++; layers.add(layer); break;
        }
        case 'ARC':
          target.polys.push({ pts: arcPts(val(10), val(20), val(40), (val(50) * Math.PI) / 180, (val(51) * Math.PI) / 180), closed: false, layer }); entities++; layers.add(layer); break;
        case 'ELLIPSE': {
          const cx = val(10), cy = val(20), mx = val(11), my = val(21), ratio = val(40, 1);
          const a0 = val(41, 0); let a1 = val(42, Math.PI * 2);
          if (a1 <= a0) a1 += Math.PI * 2;
          const major = Math.hypot(mx, my), rot = Math.atan2(my, mx);
          const n = 48; const pts: Pt[] = [];
          for (let s = 0; s <= n; s++) {
            const a = a0 + ((a1 - a0) * s) / n;
            const x = major * Math.cos(a), y = major * ratio * Math.sin(a);
            pts.push([cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot)]);
          }
          target.polys.push({ pts, closed: Math.abs(a1 - a0 - Math.PI * 2) < 1e-6, layer }); entities++; layers.add(layer); break;
        }
        case 'LWPOLYLINE': {
          const verts: { p: Pt; b: number }[] = [];
          let cur: { p: Pt; b: number } | null = null;
          for (const p of g) {
            if (p.c === 10) { cur = { p: [parseFloat(p.v), 0], b: 0 }; verts.push(cur); }
            else if (p.c === 20 && cur) cur.p[1] = parseFloat(p.v);
            else if (p.c === 42 && cur) cur.b = parseFloat(p.v);
          }
          const closed = (val(70, 0) & 1) === 1;
          if (verts.length >= 2) {
            const pts: Pt[] = [verts[0].p];
            const m = closed ? verts.length : verts.length - 1;
            for (let k = 0; k < m; k++) pts.push(...bulgePts(verts[k].p, verts[(k + 1) % verts.length].p, verts[k].b));
            target.polys.push({ pts, closed, layer }); entities++; layers.add(layer);
            // a closed two-vertex polyline with bulge 1 is a circle
            if (closed && verts.length === 2 && Math.abs(Math.abs(verts[0].b) - 1) < 1e-6 && Math.abs(Math.abs(verts[1].b) - 1) < 1e-6) {
              const r = Math.hypot(verts[1].p[0] - verts[0].p[0], verts[1].p[1] - verts[0].p[1]) / 2;
              target.circles.push({ c: [(verts[0].p[0] + verts[1].p[0]) / 2, (verts[0].p[1] + verts[1].p[1]) / 2], r });
            }
          }
          break;
        }
        case 'POLYLINE': {
          const closed = (val(70, 0) & 1) === 1;
          const verts: { p: Pt; b: number }[] = [];
          let k = j;
          while (k < to && ps[k].c === 0 && ps[k].v.trim() === 'VERTEX') {
            let e = k + 1;
            while (e < to && ps[e].c !== 0) e++;
            const vg = ps.slice(k + 1, e);
            const f = (c: number) => { const p = vg.find(x => x.c === c); return p ? parseFloat(p.v) : 0; };
            verts.push({ p: [f(10), f(20)], b: f(42) });
            k = e;
          }
          if (k < to && ps[k].c === 0 && ps[k].v.trim() === 'SEQEND') { k++; while (k < to && ps[k].c !== 0) k++; }
          j = k;
          if (verts.length >= 2) {
            const pts: Pt[] = [verts[0].p];
            const m = closed ? verts.length : verts.length - 1;
            for (let q = 0; q < m; q++) pts.push(...bulgePts(verts[q].p, verts[(q + 1) % verts.length].p, verts[q].b));
            target.polys.push({ pts, closed, layer }); entities++; layers.add(layer);
          }
          break;
        }
        case 'SPLINE': {
          const ctrl: Pt[] = []; const fit: Pt[] = []; const knots: number[] = [];
          let c: Pt | null = null, f: Pt | null = null;
          for (const p of g) {
            if (p.c === 10) { c = [parseFloat(p.v), 0]; ctrl.push(c); }
            else if (p.c === 20 && c) c[1] = parseFloat(p.v);
            else if (p.c === 11) { f = [parseFloat(p.v), 0]; fit.push(f); }
            else if (p.c === 21 && f) f[1] = parseFloat(p.v);
            else if (p.c === 40) knots.push(parseFloat(p.v));
          }
          const degree = val(71, 3);
          const pts = ctrl.length >= 2 ? deBoor(ctrl, knots, degree, Math.min(120, ctrl.length * 8)) : fit;
          if (pts.length >= 2) { target.polys.push({ pts, closed: (val(70, 0) & 1) === 1, layer }); entities++; layers.add(layer); }
          break;
        }
        case 'TEXT': case 'MTEXT': case 'ATTRIB': case 'ATTDEF': {
          let s = '';
          for (const p of g) if (p.c === 3) s += p.v;
          s += sval(1);
          const t = decodeText(s);
          if (t && top) texts.push(t);
          entities++;
          break;
        }
        case 'INSERT': {
          const b = blocks.get(sval(2));
          if (b && top) {
            const sx = val(41, 1), sy = val(42, 1), rot = (val(50, 0) * Math.PI) / 180, ox = val(10), oy = val(20);
            const cos = Math.cos(rot), sin = Math.sin(rot);
            const tr = (p: Pt): Pt => { const x = (p[0] - b.base[0]) * sx, y = (p[1] - b.base[1]) * sy; return [ox + x * cos - y * sin, oy + x * sin + y * cos]; };
            for (const poly of b.polys) { target.polys.push({ pts: poly.pts.map(tr), closed: poly.closed, layer }); entities++; }
            for (const c of b.circles) target.circles.push({ c: tr(c.c), r: c.r * Math.abs(sx) });
            layers.add(layer);
          }
          break;
        }
        default: break;
      }
      i = j;
    }
  };

  // blocks first, so INSERT can place them
  const bs = section('BLOCKS');
  if (bs) {
    let k = bs[0];
    while (k < bs[1]) {
      if (ps[k].c === 0 && ps[k].v.trim() === 'BLOCK') {
        let e = k + 1; let name = ''; const base: Pt = [0, 0];
        while (e < bs[1] && ps[e].c !== 0) { if (ps[e].c === 2) name = ps[e].v.trim(); if (ps[e].c === 10) base[0] = parseFloat(ps[e].v); if (ps[e].c === 20) base[1] = parseFloat(ps[e].v); e++; }
        let end = e;
        while (end < bs[1] && !(ps[end].c === 0 && ps[end].v.trim() === 'ENDBLK')) end++;
        const target: Target = { polys: [], circles: [] };
        if (!name.startsWith('*')) { readEntities(e, end, target, false); blocks.set(name, { ...target, base }); }
        k = end + 1;
      } else k++;
    }
  }
  const es = section('ENTITIES');
  const top: Target = { polys: [], circles: [] };
  if (es) readEntities(es[0], es[1], top, true);
  else readEntities(0, ps.length, top, true);
  polys.push(...top.polys);
  for (const c of top.circles) circles.push(c.r * 2);

  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity, cut = 0;
  for (const p of polys) {
    for (let k = 0; k < p.pts.length; k++) {
      const [x, y] = p.pts[k];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
      if (k > 0) cut += Math.hypot(x - p.pts[k - 1][0], y - p.pts[k - 1][1]);
    }
    if (p.closed && p.pts.length > 2) cut += Math.hypot(p.pts[0][0] - p.pts[p.pts.length - 1][0], p.pts[0][1] - p.pts[p.pts.length - 1][1]);
  }
  const has = Number.isFinite(minx);
  const meta: DxfMeta = {
    entities, layers: [...layers].slice(0, 40),
    bbox: has ? [round(minx), round(miny), round(maxx), round(maxy)] : undefined,
    circles: circles.length, minCircleD: circles.length ? round(Math.min(...circles)) : undefined,
    cutLength: has ? round(cut) : undefined, texts: texts.length,
  };
  return { meta, text: texts.join('\n'), svg: has ? toSvg(polys, minx, miny, maxx, maxy) : '', polys, unit };
}

function round(v: number): number { return Math.round(v * 1000) / 1000; }

/** A compact SVG of the drawing. Long drawings are thinned so a thumbnail stays small. */
export function toSvg(polys: { pts: Pt[]; closed: boolean }[], minx: number, miny: number, maxx: number, maxy: number, maxChars = 60000): string {
  const w = Math.max(maxx - minx, 1e-6), h = Math.max(maxy - miny, 1e-6);
  const pad = Math.max(w, h) * 0.03;
  const scale = 1000 / Math.max(w, h);
  const fx = (x: number) => Math.round((x - minx + pad) * scale * 10) / 10;
  const fy = (y: number) => Math.round((maxy - y + pad) * scale * 10) / 10;
  let d = '';
  const total = polys.reduce((s, p) => s + p.pts.length, 0);
  const step = total > 20000 ? Math.ceil(total / 20000) : 1;
  for (const p of polys) {
    if (p.pts.length < 2) continue;
    let seg = `M${fx(p.pts[0][0])} ${fy(p.pts[0][1])}`;
    for (let k = 1; k < p.pts.length; k++) {
      if (step > 1 && k % step !== 0 && k !== p.pts.length - 1) continue;
      seg += `L${fx(p.pts[k][0])} ${fy(p.pts[k][1])}`;
    }
    if (p.closed) seg += 'Z';
    if (d.length + seg.length > maxChars) break;
    d += seg;
  }
  const W = Math.round((w + 2 * pad) * scale), H = Math.round((h + 2 * pad) * scale);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" fill="none" stroke="currentColor" stroke-width="${Math.max(1, Math.round(Math.max(W, H) / 400))}" stroke-linejoin="round" stroke-linecap="round"><path d="${d}"/></svg>`;
}
