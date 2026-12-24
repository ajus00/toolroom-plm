// Version 1.1: what a department manager needs from the records. Planned against actual dates,
// the economy of a tool, and above all that nothing a person typed is lost by a later scan.
import { describe, it, expect, beforeAll } from 'vitest';
import { Db } from '../src/core/db';
import { MemoryKV } from '../src/core/store/kv';
import { ZipSource } from '../src/core/ingest/source';
import { scanSource, mergeRow, removedKey } from '../src/core/ingest/pipeline';
import { SearchIndex } from '../src/core/search';
import { Similarity, estimate } from '../src/core/similarity';
import { asOf, deliveryState, downtime, economy, figures, forceFactor, insights, maintenanceDue, openIssues } from '../src/core/scoring';
import { SCAN_VERSION, newId } from '../src/core/types';
import { demoZip, nodeEnv } from './env';

let db: Db;
const tool = (no: string) => [...db.items.values()].find(i => i.number === no)!;
const scan = (force = false) => scanSource(db, new ZipSource(demoZip(), 'Demo Verktyg AB', 'demo'), nodeEnv, { thumbs: false, force });
const step = (no: string, kind: string) => tool(no).milestones.find(m => m.kind === kind)!;

beforeAll(async () => {
  db = await Db.open(new MemoryKV());
  await scan();
}, 120000);

describe('facts a manager asks for are read from the documents', () => {
  it('takes the promised delivery from the order confirmation and the plan from the time plan', () => {
    expect(step('V-2305', 'delivery').due).toBe('2023-07-07');
    expect(step('V-2305', 'delivery').done).toBe('2023-08-07');
    expect(step('V-2305', 'design')).toMatchObject({ start: '2023-04-02', due: '2023-05-21' });
    expect(db.files.get(step('V-2305', 'delivery').dueFile!)!.name).toMatch(/^Orderbekr/);
    expect(tool('V-2305').attrs.delivery).toBe('2023-07-07');
    // an old job with three files gets no invented steps
    expect(tool('1203').milestones.some(m => m.kind === 'design' || m.kind === 'delivery')).toBe(false);
  });
  it('reads the quotation number, the calculation and the post-calculation', () => {
    const q = tool('V-2305').quotes[0];
    expect(q.no).toBe('Q-V-2305');
    expect(q).toMatchObject({ hoursDesign: 170, hoursMake: 560, hoursTryout: 60, rate: 590, calcCost: 524600 });
    expect(q).toMatchObject({ actualDesign: 214, actualMake: 702, actualTryout: 148, actualCost: 688760 });
    expect(db.files.get(q.postFile!)!.name).toBe('Efterkalkyl_V-2305.xlsx');
    // a quotation is never numbered with the part number
    for (const i of db.items.values()) for (const x of i.quotes) expect(x.no || '').not.toMatch(/^(BA|AO|GL|DA|EF)-\d/);
  });
  it('takes the stations from the strip layout, not from the part model', () => {
    const t = tool('V-2305');
    expect(t.prov.stationPlan.by).toBe('scan');
    expect(t.stations.map(s => s.op)).toEqual(['pilot', 'pierce', 'notch', 'bend', 'bend', 'restrike', 'idle', 'cutoff']);
    expect(t.attrs.stations).toBe(8);
    expect(t.attrs).toMatchObject({ designer: 'M. Exempel', press: 'P2 Excenter 250 t', shutH: 412, spm: 45, lifeStrokes: 1000000, util: 71 });
  });
  it('reads a change request with its cost, delay and revision', () => {
    const c = tool('V-2305').changes[0];
    expect(c).toMatchObject({ no: 'ECR-031', cost: 38000, days: 21, revTo: 'B', origin: 'customer', status: 'requested' });
    expect(c.title).toBe('Kunden ändrar hålbild, artikel BA-5512 rev B');
  });
  it('scales a press force estimate with the strength of the material', () => {
    expect(forceFactor(db.profile, 'dc01')).toBe(1);
    expect(forceFactor(db.profile, 'dp600')).toBeGreaterThan(1.5);
    expect(forceFactor(db.profile, undefined)).toBe(1);
  });
  it('marks the scan with the version of the reader', () => {
    expect([...db.sources.values()][0].scanVersion).toBe(SCAN_VERSION);
  });
});

describe('late, due and economy', () => {
  it('counts days from the day after the newest file while only the demo is loaded', () => {
    expect(asOf(db)).toMatchObject({ day: '2024-12-17', demo: true });
  });
  it('knows which tool is late and by how much', () => {
    const d = deliveryState(tool('V-2407'), asOf(db).day);
    expect(d).toMatchObject({ state: 'late', due: '2024-12-06', daysLeft: -11 });
    expect(d.behind!.kind).toBe('tryout');
    expect(deliveryState(tool('V-2415'), asOf(db).day)).toMatchObject({ state: 'ok', daysLeft: 45 });
    expect(deliveryState(tool('V-2305'), asOf(db).day)).toMatchObject({ state: 'done', lateBy: 31 });
    expect(deliveryState(tool('1203'), asOf(db).day).state).toBe('none');
    // the same tool seen two weeks earlier was not late yet, but its tryout was close to its plan
    expect(deliveryState(tool('V-2407'), '2024-11-25').state).toBe('soon');
  });
  it('gives the margin of a tool on the actual cost when there is a post-calculation', () => {
    const e = economy(tool('V-2305'), db.meta.settings);
    expect(e.basis).toBe('actual');
    expect(e.calc).toMatchObject({ hours: 790, cost: 524600 });
    expect(e.actual).toMatchObject({ hours: 1064, cost: 688760 });
    expect(e.margin).toBe(585000 - 688760);
    expect(economy(tool('V-2407'), db.meta.settings)).toMatchObject({ basis: 'calculated', margin: 268000 - 233300 });
    // a change the customer pays for adds to the income, one we carry does not
    const t = structuredClone(tool('V-2305'));
    t.changes[0].status = 'approved'; t.changes[0].chargeable = true; t.changes[0].price = 45000;
    expect(economy(t, db.meta.settings).margin).toBe(585000 + 45000 - 688760);
    t.changes[0].chargeable = false;
    expect(economy(t, db.meta.settings).margin).toBe(585000 - 688760);
  });
  it('reports delivery reliability, hit rate by value and hours against calculation', () => {
    const f = figures(db);
    expect(f.delivered).toBe(5);
    expect(f.deliveredLate).toBe(3);
    expect(f.quotes.hitValue).toBeCloseTo(4039000 / (4039000 + 1060000), 5);
    expect(f.quotes.valueOpen).toBe(334000);
    expect(f.hoursN).toBe(5);
    expect(f.hoursOver).toBeGreaterThan(0);
    expect(f.customers.find(c => c.name === 'Beta Automotive AB')).toMatchObject({ won: 2, lost: 1 });
    expect(figures(db, { from: '2023-01-01', to: '2023-12-31' }).quotes.won).toBe(3);
  });
  it('lists what needs a decision before the housekeeping', () => {
    const ins = insights(db);
    expect(ins[0].id).toBe('late:' + tool('V-2407').id);
    expect(ins.some(i => i.id.startsWith('ecr:' + tool('V-2305').id))).toBe(true);
    expect(ins.some(i => i.id === 'partrev:' + tool('V-2305').id)).toBe(true);
    expect(ins.some(i => i.id === 'stale:' + tool('1203').id)).toBe(true);
  });
  it('counts an issue as open only while its loop is the last one and not approved', () => {
    expect(openIssues(tool('V-2305')).length).toBe(0);
    expect(openIssues(tool('V-2407')).length).toBe(1);
  });
  it('separates planned from unplanned downtime and says what the regrind interval rests on', () => {
    const d = downtime(tool('V-2305'));
    expect(d).toMatchObject({ total: 36, unplanned: 32, ground: 0.3 });
    expect(maintenanceDue(tool('V-2305'))).toMatchObject({ planned: false, since: 51000 });
    const t = structuredClone(tool('V-2305'));
    t.attrs.regrindEvery = 40000;
    expect(maintenanceDue(t)).toMatchObject({ planned: true, interval: 40000, over: 11000 });
  });
  it('leaves lost quotations out of an estimate unless asked', () => {
    const nb = new Similarity(db).similar({ material: 'dp980', thickness: 2, bends: 2, holes: 4 }, { limit: 6 });
    const withLost = estimate(nb, 'SEK', { includeLost: true }).find(e => e.key === 'price')!;
    const without = estimate(nb, 'SEK', { includeLost: false }).find(e => e.key === 'price')!;
    expect(withLost.cases.some(c => c.item.phase === 'lost')).toBe(true);
    expect(without.cases.some(c => c.item.phase === 'lost')).toBe(false);
    expect(estimate(nb, 'SEK').find(e => e.key === 'overrun')!.unit).toBe('%');
  });
});

describe('search for the questions of the week', () => {
  it('finds the late tools, the open issues and the work of one designer', () => {
    const ix = new SearchIndex(db);
    expect(ix.search('is:late').hits.map(h => h.doc.title).join(' ')).toContain('V-2407');
    expect(ix.search('is:late').hits.filter(h => h.doc.type === 'item').length).toBe(1);
    expect(ix.search('has:openissue type:tool').hits.length).toBe(1);
    expect(ix.search('has:postcalc type:tool').hits.length).toBe(5);
    expect(ix.search('designer:demosson type:tool').hits.length).toBeGreaterThanOrEqual(2);
    expect(ix.search('press:p2 type:tool').hits.length).toBeGreaterThanOrEqual(1);
  });
  it('names a filter it could not read instead of dropping it silently', () => {
    const ix = new SearchIndex(db);
    const r = ix.search('type:tool bends:two');
    expect(r.ignored).toEqual(['bends:two']);
    expect(r.hits.length).toBe(13);
  });
});

describe('nothing a person typed is lost by a scan', () => {
  it('keeps typed fields of scanned rows through a scan and a full rescan', async () => {
    const t = tool('V-2305');
    const mark = (row: any, v: Record<string, unknown>) => { Object.assign(row, v); row.userKeys = [...new Set([...(row.userKeys || []), ...Object.keys(v)])]; row.editedBy = 'Test'; };
    mark(step('V-2305', 'delivery'), { due: '2023-07-21' });                 // a renegotiated date
    mark(t.tryouts[0], { result: 'approved', hours: 6 });                    // a result corrected by hand
    mark(t.tryouts[0].issues[0], { solved: true, owner: 'L. Demosson', due: '2023-06-20' });
    mark(t.maint[0], { cost: 9999 });
    mark(t.bom[0], { stock: 2 });
    mark(t.changes[0], { status: 'approved', chargeable: true, price: 45000 });
    mark(t.quotes[0], { reason: 'Best lead time', actualCost: 700000 });
    t.stations[3].forceKN = 77; t.prov.stationPlan = { by: 'user', user: 'Test', at: Date.now() };
    // rows a person added
    t.bom.push({ id: newId('b'), pos: '99', name: 'Extra gas spring', qty: 2, kind: 'buy', userKeys: ['pos', 'name', 'qty', 'kind'] });
    t.maint.push({ id: newId('m'), date: '2024-10-01', type: 'preventive', component: 'Lifters', userKeys: ['date', 'type', 'component'] } as any);
    t.milestones.push({ id: newId('ms'), name: 'Customer visit', due: '2023-06-01', userKeys: ['name', 'due'] });
    await db.putItem(t);

    for (const force of [false, true]) {
      await scan(force);
      const x = tool('V-2305');
      expect(step('V-2305', 'delivery').due).toBe('2023-07-21');
      expect(step('V-2305', 'delivery').done).toBe('2023-08-07');               // the file's side still follows the file
      expect(x.attrs.delivery).toBe('2023-07-21');
      expect(x.tryouts[0]).toMatchObject({ result: 'approved', hours: 6, loop: 1 });
      expect(x.tryouts[0].issues[0]).toMatchObject({ solved: true, owner: 'L. Demosson', due: '2023-06-20' });
      expect(x.tryouts[0].issues.length).toBe(1);
      expect(x.maint.find(m => m.date === '2023-11-05')!.cost).toBe(9999);
      expect(x.maint.length).toBe(6);
      expect(x.bom.length).toBe(14);
      expect(x.bom.find(b => b.stock === 2)).toBeTruthy();
      expect(x.changes[0]).toMatchObject({ status: 'approved', chargeable: true, price: 45000, cost: 38000 });
      expect(x.changes.length).toBe(1);
      expect(x.quotes[0]).toMatchObject({ reason: 'Best lead time', actualCost: 700000, calcCost: 524600 });
      expect(x.quotes.length).toBe(1);
      expect(x.stations[3].forceKN).toBe(77);
      expect(x.stations.length).toBe(8);
      expect(x.milestones.some(m => m.name === 'Customer visit' && m.due === '2023-06-01')).toBe(true);
    }
  }, 240000);
  it('keeps a removed row removed', async () => {
    const t = tool('V-2312');
    const before = { bom: t.bom.length, maint: t.maint.length };
    const b = t.bom[1], m = t.maint[0];
    expect(removedKey('bom', b)).not.toBe('');
    t.removed = [removedKey('bom', b), removedKey('maint', m)];
    t.bom = t.bom.filter(x => x !== b); t.maint = t.maint.filter(x => x !== m);
    await db.putItem(t);
    await scan(true);
    expect(tool('V-2312').bom.length).toBe(before.bom - 1);
    expect(tool('V-2312').maint.length).toBe(before.maint - 1);
    expect(tool('V-2312').bom.some(x => x.name === b.name && x.pos === b.pos)).toBe(false);
    // a row a person added has nothing to remember
    expect(removedKey('bom', { id: 'x', name: 'by hand' })).toBe('');
  }, 120000);
  it('lays a file row around the typed fields and never erases with an empty value', () => {
    const old = { id: 'a', date: '2024-01-01', cost: 500, cause: 'typed cause', userKeys: ['cost'] } as any;
    const out = mergeRow(old, { id: 'b', date: '2024-02-02', cost: 100, cause: '' } as any) as any;
    expect(out).toMatchObject({ id: 'a', date: '2024-02-02', cost: 500, cause: 'typed cause' });
  });
});
