// Browser versions of the readers the scan needs: PDF text and first-page preview (pdf.js),
// image previews, and STEP analysis in a background worker so the page never freezes.

import type { ExtractEnv, StepInfo } from '../core/ingest/extract';
import type { MeshData, StepAnalysis } from '../engines/checker';

let pdfLib: Promise<any> | null = null;
/** pdf.js, loaded the first time a PDF is met. */
export function pdfjs(): Promise<any> {
  if (!pdfLib) {
    pdfLib = (async () => {
      const lib: any = await import('pdfjs-dist');
      const url = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
      lib.GlobalWorkerOptions.workerSrc = url;
      return lib;
    })();
  }
  return pdfLib;
}

export async function openPdf(data: Uint8Array): Promise<{ doc: any; close: () => Promise<void> }> {
  const lib = await pdfjs();
  // pdf.js hands the buffer to its worker, so it gets a copy
  const task = lib.getDocument({ data: data.slice(), isEvalSupported: false, verbosity: 0 });
  const doc = await task.promise;
  return { doc, close: () => task.destroy() };
}

export async function renderPdfPage(doc: any, pageNo: number, width: number): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(pageNo);
  const base = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: width / base.width });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
  return canvas;
}

const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif' };
export const mimeOf = (ext: string) => MIME[ext] || 'application/octet-stream';

// ---------------------------------------------------------------- STEP worker

interface StepJob { msg: any; resolve: (v: any) => void; reject: (e: Error) => void }
let stepWorker: Worker | null = null;
const queue: StepJob[] = [];
let busy: StepJob | null = null;
let timer = 0;
const STEP_TIMEOUT = 30000;

function pump() {
  if (busy || !queue.length) return;
  busy = queue.shift()!;
  if (!stepWorker) {
    stepWorker = new Worker(new URL('./step.worker.ts', import.meta.url), { type: 'module' });
    stepWorker.onmessage = ev => { const job = busy; busy = null; clearTimeout(timer); if (job) { if (ev.data.ok) job.resolve(ev.data); else job.reject(new Error(ev.data.error || 'The model could not be read.')); } pump(); };
    stepWorker.onerror = ev => { const job = busy; busy = null; clearTimeout(timer); stepWorker?.terminate(); stepWorker = null; if (job) job.reject(new Error(ev.message || 'The model reader stopped.')); pump(); };
  }
  timer = window.setTimeout(() => {
    // a model that takes this long is beyond a browser; give up on it and keep the scan moving
    const job = busy; busy = null;
    stepWorker?.terminate(); stepWorker = null;
    if (job) job.reject(new Error('The model took too long to analyse.'));
    pump();
  }, STEP_TIMEOUT);
  stepWorker.postMessage(busy.msg);
}

export interface StepResult extends StepAnalysis { thumb?: string }

/** Runs the sheet metal recognition of the Feasibility Checker on a STEP text. */
export function runStep(text: string, opts: { full: boolean; materialId?: string; mesh?: boolean; thumb?: boolean }): Promise<StepResult> {
  return new Promise((resolve, reject) => { queue.push({ msg: { text, ...opts }, resolve, reject }); pump(); });
}

export type { MeshData };

export const browserEnv: ExtractEnv = {
  async pdf(data, wantThumb) {
    const { doc, close } = await openPdf(data);
    try {
      let text = '';
      for (let p = 1; p <= Math.min(doc.numPages, 30); p++) {
        const page = await doc.getPage(p);
        const tc = await page.getTextContent();
        let lastY: number | null = null;
        for (const it of tc.items as any[]) {
          if (typeof it.str !== 'string') continue;
          const y = it.transform ? it.transform[5] : null;
          if (lastY !== null && y !== null && Math.abs(y - lastY) > 2) text += '\n';
          text += it.str + ' ';
          lastY = y;
        }
        text += '\n';
        if (text.length > 200000) break;
      }
      let thumb: string | undefined;
      if (wantThumb) { try { thumb = (await renderPdfPage(doc, 1, 400)).toDataURL('image/jpeg', 0.72); } catch { thumb = undefined; } }
      let title: string | undefined;
      try { const m = await doc.getMetadata(); const t = m?.info?.Title; if (typeof t === 'string' && t.trim().length > 2) title = t.trim(); } catch { /* no metadata */ }
      return { text, pages: doc.numPages, title, thumb };
    } finally { await close(); }
  },

  async image(data, ext) {
    try {
      const bmp = await createImageBitmap(new Blob([data as BlobPart], { type: mimeOf(ext) }));
      const s = Math.min(1, 400 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(bmp.width * s)); c.height = Math.max(1, Math.round(bmp.height * s));
      c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
      const out = { w: bmp.width, h: bmp.height, thumb: c.toDataURL('image/jpeg', 0.74) };
      bmp.close();
      return out;
    } catch { return { w: 0, h: 0 }; }
  },

  async step(text, opts): Promise<StepInfo> {
    try {
      const r = await runStep(text, { full: opts.full, materialId: opts.materialId, thumb: opts.full });
      return { cad: r.cad, sheet: r.sheet, thumb: r.thumb };
    } catch {
      // the header is always readable, even when the geometry is not
      if (!opts.full) return {};
      try { const r = await runStep(text.slice(0, 200000), { full: false }); return { cad: r.cad }; } catch { return {}; }
    }
  },
};

// ---------------------------------------------------------------- FEM worker (Shear Cutting FEM Lab)

export interface FemInput { mat: string; t: number; dp: number; clr: number; tool: string; coat: string; lub: string; qual: 'fast' | 'std' }
export interface FemResult {
  Fmax: number; handbook: number; ratio: number; sFmax: number; sepStroke: number; separated: boolean; work: number; Tmax: number; stripEst: number;
  edge: { rollover: number; burnish: number; fracture: number; burr: number } | null;
  life: { N: number; limiting: string } | null;
  checks: { util: number; dmin: number; sc: number; allow: number } | null;
  curve: [number, number][];
  warnings: string[]; cpu: number; material: string;
}
export interface FemData { M: { id: string; name: string; UTS: number }[]; TOOLS: { id: string; name: string }[]; COATS: { id: string; name: string }[]; LUB: { id: string; name: string }[] }

let femWorker: Worker | null = null;
let femSeq = 0;
const femWait = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
function fem(): Worker {
  if (!femWorker) {
    femWorker = new Worker(new URL('engines/scfem-worker.js', document.baseURI));
    femWorker.onmessage = ev => { const w = femWait.get(ev.data.id); if (!w) return; femWait.delete(ev.data.id); if (ev.data.ok) w.resolve(ev.data.out); else w.reject(new Error(ev.data.error || 'The simulation failed.')); };
    femWorker.onerror = ev => { for (const w of femWait.values()) w.reject(new Error(ev.message || 'The simulation could not start.')); femWait.clear(); femWorker?.terminate(); femWorker = null; };
  }
  return femWorker;
}
const femCall = <T>(cmd: string, input?: unknown): Promise<T> => new Promise((resolve, reject) => { const id = ++femSeq; femWait.set(id, { resolve, reject }); fem().postMessage({ id, cmd, input }); });
export const femData = () => femCall<FemData>('data');
export const femRun = (input: FemInput) => femCall<FemResult>('run', input);
export function femStop() { femWorker?.terminate(); femWorker = null; for (const w of femWait.values()) w.reject(new Error('Stopped.')); femWait.clear(); }
