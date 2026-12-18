import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { analyseStep, stepHeader } from '../src/engines/checker';

// Sample parts kept in the repository, so the test runs anywhere.
const S = fileURLToPath(new URL('../../tools/demo-parts/', import.meta.url));
const expected: Record<string, number> = { 'l-bracket': 97, 'u-channel': 80, 'z-bracket': 100, 'flat-plate': 90, 'drawn-cup': 91, tray: 55 };

describe('feasibility checker bridge', () => {
  for (const [name, score] of Object.entries(expected)) {
    it(`${name} scores ${score}`, () => {
      const text = readFileSync(S + name + '.step', 'utf8');
      const r = analyseStep(text, { mesh: true, materialId: name === 'drawn-cup' ? 'dc04' : 'dc01' });
      expect(r.sheet?.score).toBe(score);
      expect(r.mesh!.index.length).toBeGreaterThan(30);
      expect(r.flat!.outer.length).toBeGreaterThan(3);
      expect(r.sheet!.pressKN).toBeGreaterThan(1);
    });
  }
  it('reads the header', () => {
    const text = readFileSync(S + 'tray.step', 'utf8');
    const h = stepHeader(text);
    expect(h).toBeTruthy();
  });
});
