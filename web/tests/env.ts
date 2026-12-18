// Node versions of the browser-only readers, so the whole scan runs in the test suite.
import { readFileSync } from 'node:fs';
import type { ExtractEnv } from '../src/core/ingest/extract';
import { analyseStep, stepHeader } from '../src/engines/checker';

export const DEMO_ZIP = new URL('../public/demo/demo-company.zip', import.meta.url);
export function demoZip(): Uint8Array { return new Uint8Array(readFileSync(DEMO_ZIP)); }

export const nodeEnv: ExtractEnv = {
  async pdf(data) {
    const pdfjs: any = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = pdfjs.getDocument({ data: new Uint8Array(data), useSystemFonts: true, verbosity: 0 });
    const doc = await task.promise;
    let text = '';
    for (let p = 1; p <= Math.min(doc.numPages, 30); p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      let lastY: number | null = null;
      for (const it of tc.items as any[]) {
        const y = it.transform ? it.transform[5] : null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 2) text += '\n';
        text += it.str + ' ';
        lastY = y;
      }
      text += '\n';
    }
    const pages = doc.numPages;
    await task.destroy();
    return { text, pages };
  },
  async step(text, opts) {
    if (!opts.full) return { cad: stepHeader(text) };
    const r = analyseStep(text, { materialId: opts.materialId });
    return { cad: r.cad, sheet: r.sheet };
  },
};
