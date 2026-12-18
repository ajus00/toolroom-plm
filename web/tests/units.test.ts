import { describe, it, expect } from 'vitest';
import { findIds, splitNumberName, parseRevision, revRank, findThickness, findAmounts, pickTotal, findPressForce, findStations, findStrip, findTerms, findMaterials } from '../src/core/ingest/entities';
import { Classifier } from '../src/core/ingest/classify';
import { inferStructure, type ScanEntry } from '../src/core/ingest/structure';
import { parseDxf } from '../src/core/ingest/extract/dxf';
import { readEml } from '../src/core/ingest/extract/email';
import { readCsv } from '../src/core/ingest/extract/ooxml';
import { findTable, toBom } from '../src/core/ingest/extract/tables';
import { getProfile } from '../src/core/profile';
import { kindOf } from '../src/core/ingest/kinds';
import { extOf } from '../src/core/text';

const P = getProfile('sheet-metal-tooling');

describe('identifiers', () => {
  it('finds tool and part numbers', () => {
    expect(findIds('V-2301 Fästvinkel Alfa')[0].id).toBe('V-2301');
    expect(findIds('Offert_Q24-044_Epsilon_Stag')[0].id).toBe('Q24-044');
    expect(splitNumberName('T-2041 Bracket LH')).toMatchObject({ number: 'T-2041', name: 'Bracket LH' });
    expect(splitNumberName('verktyg 1187 konsol').number).toBe('1187');
  });
  it('does not mistake grades, measures, dates and prices for numbers', () => {
    for (const s of ['S355', 'DP600 1.5 mm', '2024-03-12', 'M12', 'rev 12', '412 000 SEK', '1.2379', '250 kN', '2023']) expect(findIds(s), s).toEqual([]);
  });
});

describe('revisions', () => {
  it('reads revision markers and orders them', () => {
    expect(parseRevision('Bandlayout_V-2301_revB')).toMatchObject({ rev: 'B' });
    expect(parseRevision('Strip layout 24-112 rev A').key).toBe(parseRevision('Strip layout 24-112 rev B').key);
    expect(parseRevision('1187 ritning final_ny').informal).toBeTruthy();
    expect(revRank('B')).toBeGreaterThan(revRank('A'));
    expect(revRank('AA')).toBeGreaterThan(revRank('Z'));
    expect(revRank('10')).toBeGreaterThan(revRank('9'));
  });
});

describe('facts in text', () => {
  it('reads thickness, force, stations and strip data in three languages', () => {
    expect(findThickness('Plåttjocklek: 1,5 mm')).toContain(1.5);
    expect(findThickness('Sheet thickness 2.0 mm')).toContain(2);
    expect(findPressForce('Presskraft: 980 kN')).toBe(980);
    expect(Math.abs(findPressForce('press 250 ton')! - 2452) < 5).toBe(true);
    expect(findStations('Antal steg: 8')).toBe(8);
    expect(findStations('Number of stations: 6')).toBe(6);
    expect(findStrip('Bandbredd 118 mm, matning 45 mm')).toMatchObject({ stripW: 118, pitch: 45 });
    expect(findStrip('Strip width 140 mm, pitch 84 mm')).toMatchObject({ stripW: 140, pitch: 84 });
  });
  it('reads prices written the Swedish and the English way', () => {
    expect(pickTotal(findAmounts('Pris: 412 000 SEK exkl. moms'))!.value).toBe(412000);
    expect(pickTotal(findAmounts('Total price EUR 38,500.00'))!.value).toBe(38500);
  });
  it('knows materials and the two meanings of "grad"', () => {
    expect(findMaterials('Material: DP600 (CR330Y590T-DP)', P.materials)).toContain('dp600');
    expect(findMaterials('rostfritt 1.4301', P.materials)).toContain('ss304');
    expect(findTerms('Grad på avklippskant', P.problems)).toContain('burr');
    expect(findTerms('3 till 6 grader vid 90 graders bockning', P.problems)).not.toContain('burr');
  });
});

describe('classification', () => {
  const c = new Classifier(P);
  const cat = (name: string, dirs: string[] = [], text?: string) => c.classify({ name, ext: extOf(name), kind: kindOf(extOf(name)), dirs, text }).cat;
  it('names in Swedish, English and German', () => {
    expect(cat('Offert_V-2301_Alfa.pdf')).toBe('quote');
    expect(cat('Quotation 24-112 Gamma.pdf')).toBe('quote');
    expect(cat('Angebot 4711.pdf')).toBe('quote');
    expect(cat('Stycklista_V-2301.xlsx')).toBe('bom');
    expect(cat('Stückliste 4711.xlsx')).toBe('bom');
    expect(cat('Bandlayout_V-2301_revB.dxf')).toBe('strip');
    expect(cat('Streifenbild 4711.pdf')).toBe('strip');
    expect(cat('Provningsprotokoll_V-2305_T3.docx')).toBe('tryout');
    expect(cat('Underhållslogg_V-2301.xlsx')).toBe('maintenance');
  });
  it('folders decide when the name says nothing', () => {
    expect(cat('scan0012.pdf', ['Projekt', 'V-2301', '02 Offert'])).toBe('quote');
    expect(cat('IMG_2311.jpg', ['V-2301', '06 Provning'])).toBe('photo');
    expect(c.classify({ name: 'IMG_2311.jpg', ext: 'jpg', kind: 'image', dirs: ['V-2301', '06 Provning'] }).ctx).toContain('tryout');
  });
  it('content decides when name and folder say nothing', () => {
    expect(cat('document1.pdf', [], 'Offertnummer: Q-1\nPris: 100 000 SEK\nLeveranstid: 14 veckor\nBetalningsvillkor 30 dagar')).toBe('quote');
  });
  it('keeps the evidence', () => {
    const r = c.classify({ name: 'Offert_V-2301.pdf', ext: 'pdf', kind: 'pdf', dirs: ['02 Offert'] });
    expect(r.ev.length).toBeGreaterThanOrEqual(2);
    expect(r.conf).toBeGreaterThan(0.6);
  });
});

describe('folder structure', () => {
  const mk = (paths: string[]): ScanEntry[] => paths.map(p => { const name = p.split('/').pop()!; const ext = extOf(name); return { path: p, name, ext, kind: kindOf(ext), size: 1000, mtime: 0 }; });
  it('a customer folder groups, a numbered folder is a tool', () => {
    const e = mk(['Kunder/Alfa/T-100 Bracket/Offert/o.pdf', 'Kunder/Alfa/T-100 Bracket/CAD/a.step', 'Kunder/Alfa/T-101 Clip/Offert/o.pdf', 'Kunder/Alfa/T-101 Clip/CAD/b.step', 'Kunder/Beta/T-200 Cup/Offert/o.pdf', 'Kunder/Beta/T-200 Cup/Ritningar/c.pdf']);
    const s = inferStructure(e, P, new Classifier(P));
    expect(s.projects.map(p => p.number).sort()).toEqual(['T-100', 'T-101', 'T-200']);
    expect(s.projects.find(p => p.number === 'T-200')!.customer).toBe('Beta');
  });
  it('loose files that share a number form a tool', () => {
    const e = mk(['Offerter/Offert_Q24-044_Stag.pdf', 'Offerter/Kalkyl Q24-044.xlsx', 'Offerter/Q24-044_EF-2290.step', 'Offerter/annat.txt']);
    const s = inferStructure(e, P, new Classifier(P));
    expect(s.projects.length).toBe(1);
    expect(s.projects[0].virtual).toBe(true);
    expect(s.projects[0].files.length).toBe(3);
  });
});

describe('readers', () => {
  it('DXF: entities, size and cut length', () => {
    const dxf = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES',
      '0', 'LINE', '8', 'A', '10', '0', '20', '0', '11', '100', '21', '0', '0', 'CIRCLE', '8', 'B', '10', '50', '20', '20', '40', '5', '0', 'TEXT', '8', 'T', '10', '0', '20', '30', '40', '3', '1', 'Bandbredd 100', '0', 'ENDSEC', '0', 'EOF'].join('\n');
    const r = parseDxf(dxf);
    expect(r.meta.entities).toBe(3);
    expect(r.meta.circles).toBe(1);
    expect(r.meta.minCircleD).toBe(10);
    expect(r.meta.cutLength).toBeCloseTo(100 + Math.PI * 10, 1);
    expect(r.text).toContain('Bandbredd 100');
    expect(r.svg.startsWith('<svg')).toBe(true);
  });
  it('e-mail: headers and body', () => {
    const m = readEml(new TextEncoder().encode('From: a@b.example\r\nSubject: =?utf-8?B?RsO2cmZyw6VnYW4=?=\r\nDate: Mon, 16 Jan 2023 10:30:00 +0100\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nHej, vi ber om offert.\r\n'));
    expect(m.subject).toBe('Förfrågan');
    expect(m.date).toBe('2023-01-16');
    expect(m.text).toContain('offert');
  });
  it('tables: a bill of materials is recognised by its columns', () => {
    const t = findTable(readCsv('Pos;Benämning;Antal;Material;Leverantör\n1;Dynplatta;1;1.2379;\n2;Hålstämpel Ø5;4;HSS;Normteknik\n'))!;
    expect(t.kind).toBe('bom');
    const bom = toBom(t);
    expect(bom.length).toBe(2);
    expect(bom[1].qty).toBe(4);
    expect(bom[1].wear).toBe(true);
  });
});
