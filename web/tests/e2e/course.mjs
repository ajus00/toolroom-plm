// Checks the expected results printed in docs/TEACHING.md against the real app, in a real browser,
// so the course cannot drift away from the program.
//   npm run build && node tests/e2e/course.mjs
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';

const PORT = 4181;
const BASE = `http://localhost:${PORT}/`;
const CHROME = process.env.CHROME_PATH || [
  join(homedir(), '.cache/chrome/chrome-headless-shell/linux-160.0.8195.19/chrome-headless-shell-linux64/chrome-headless-shell'),
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find(existsSync);
if (!CHROME) { console.error('No Chrome found. Set CHROME_PATH.'); process.exit(2); }

// started with node itself, not through npx, so that kill() reaches the server and none is left behind
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const checks = [];
const ok = (name, cond, detail = '') => { checks.push({ name, ok: !!cond }); if (!cond) console.error('FAIL', name, '|', String(detail).slice(0, 400)); };
const flat = s => s.replace(/[\s\u00a0\u202f]+/g, ' ');
let browser;
try {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(BASE); if (r.ok) break; } catch { /* not up yet */ } await sleep(250); }
  browser = await puppeteer.launch({ executablePath: CHROME, headless: 'shell', args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const nav = async hash => { await page.evaluate(h => { location.hash = h; }, hash); await sleep(450); };
  const text = async sel => flat(await page.$eval(sel, e => e.textContent || '').catch(() => ''));
  const clickText = (sel, t) => page.evaluate((s, tt) => { const el = [...document.querySelectorAll(s)].find(e => (e.textContent || '').includes(tt)); if (el) { el.click(); return true; } return false; }, sel, t);
  const toolHash = async no => {
    await nav('#/tools');
    await page.waitForSelector('.gauto > a.card');
    await clickText('.gauto > a.card', no);
    await page.waitForSelector('.tabs');
    await sleep(500);
    return page.evaluate(() => location.hash.split('/').slice(0, 3).join('/'));
  };

  // exercise 1: the scan report
  await page.goto(BASE, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.hero', { timeout: 20000 });
  await clickText('button', 'Try it with the demo company');
  await page.waitForFunction(() => [...document.querySelectorAll('.modal h2')].some(h => (h.textContent || '').startsWith('Scan finished')), { timeout: 180000 });
  const report = await text('.modal');
  const kpis = await page.$$eval('.modal .kpi', els => els.map(e => (e.textContent || '').replace(/\s+/g, ' ').trim()));
  ok('ex1: 308 files', kpis.some(k => k.includes('308')), kpis.join(' | '));
  ok('ex1: 13 tools', kpis.some(k => /^Tools\s*13/.test(k)), kpis.join(' | '));
  ok('ex1: 27 lessons, nothing left to review', kpis.some(k => /^Lessons found\s*27/.test(k)) && kpis.some(k => /^Need a look\s*0/.test(k)), kpis.join(' | '));
  ok('ex1: 2 skipped, 1 identical copy', report.includes('2 skipped') && report.includes('1 identical copy'), report.slice(0, 600));
  await clickText('.modal button', 'Open the tools');
  await page.waitForSelector('.gauto .card');
  await sleep(800);

  // exercise 2: the record of V-2305
  const h2305 = await toolHash('V-2305');
  const over = await text('.page');
  for (const must of ['DP600', '1.5 mm', '980 kN', '166 mm', '104 mm', '585', '170 h', '560 h', '60 h']) ok('ex2: overview shows ' + must, over.includes(must), over.slice(0, 300));
  ok('ex2: 46 files, 8 stations, 4 loops, 13 BOM lines, 5 maintenance events, 9 lessons', /Files\s*46/.test(over) && /Stations\s*8/.test(over) && /Bill of materials\s*13/.test(over) && /Tryout\s*4/.test(over) && /Maintenance\s*5/.test(over) && /Lessons\s*9/.test(over), over.slice(0, 500));
  ok('ex6: performance of V-2305 is 7, poor', /Performance\s*Poor\s*7\D/.test(over), over.match(/Performance.{0,40}/)?.[0]);
  ok('ex9: plan and progress of V-2305', over.includes('Plan and progress') && over.includes('delivery promised 2023-07-07') && over.includes('2023-08-07') && over.includes('31 d late'), over.match(/Plan and progress.{0,200}/)?.[0]);
  ok('ex9: economy of V-2305', over.includes('790') && over.includes('1 064') && over.includes('524 600') && over.includes('688 760') && /margin -17\.7 %, actual/.test(over) && over.includes('-103 760'), over.match(/Economy.{0,400}/)?.[0]);
  await nav(h2305 + '/stations');
  const stn = await text('.page');
  ok('ex2: the stations tab shows the strip layout, and the proposal of the part model beside it', stn.includes('from Bandlayout_V-2305_revB') && stn.includes('Proposal from the part model') && /5 stations · for comparison/.test(stn), stn.slice(0, 500));
  await nav(h2305 + '/maintenance');
  ok('ex2: 131 000 strokes', (await text('.page')).replace(/ /g, '').includes('131000'));

  // exercise 3: why a file was classified
  await nav('#/files');
  await page.waitForSelector('table tbody tr');
  const openFile = async needle => {
    await page.$eval('.page input[placeholder^="Filter"]', (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, needle);
    await sleep(350);
    await page.click('table tbody tr td:nth-child(3)');
    await page.waitForSelector('.drawer');
    await sleep(900);
    const t = await text('.drawer');
    await page.keyboard.press('Escape');
    await sleep(200);
    return t;
  };
  const q = await openFile('Offert_V-2305_Beta');
  ok('ex3: quotation at 90 %', q.includes('Why "Quotation"') && q.includes('90 %') && q.includes('name contains "offert"') && q.includes('folder "02 Offert"') && q.includes('text contains "offertnummer"'), q.slice(0, 600));
  const d = await openFile('1187 ritning final_ny');
  ok('ex3: uncertain drawing at 47 %', d.includes('Why "Part drawing"') && d.includes('47 %') && d.includes('name contains "ritning"'), d.slice(0, 600));
  ok('ex3: a type can be set and remembered', d.includes('Not right? Set the type') && d.includes('Remember this?'), d.slice(-300));

  // exercise 4: search
  const total = async query => { await nav('#/search?q=' + encodeURIComponent(query)); await sleep(350); const t = await text('.page'); return { n: +(t.match(/([\d ]+) results? in/)?.[1] || '-1').replace(/ /g, ''), t }; };
  for (const [query, n, must] of [['springback dp600', 8, 'V-2305'], ['återfjädring', 17, 'Återfjädring'], ['type:tool bends:>=2', 6, 'V-2312'], ['cat:quote customer:alfa', 3, 'Offert_V-2411_Alfa.pdf'], ['is:superseded', 10, 'revA'], ['burr', 13, 'grad'], ['op:hem customer:alfa t:0.8..1.2', -2, 'V-2411']]) {
    const r = await total(query);
    ok(`ex4: "${query}" gives ${n < 0 ? 'the hemmed bracket' : n + ' results'}`, (n < 0 || r.n === n) && r.t.includes(must), `${r.n} | ${r.t.slice(0, 300)}`);
  }
  ok('ex4: the result names the extra words searched', (await total('springback dp600')).t.includes('Also searched: springback → aterfjadring'));

  // exercise 5: similar tools and estimates of Q24-044
  const h044 = await toolHash('Q24-044');
  await nav(h044 + '/similar');
  const sim = await text('.page');
  ok('ex5: nearest tools of Q24-044', /82\s*V-2301/.test(sim) && /81\s*V-2312/.test(sim) && /80\s*V-2411/.test(sim) && sim.includes('compared on 16 attributes (93 % of the weight)'), sim.slice(0, 900));
  ok('ex5: estimates without lost quotations', sim.includes('412 000') && sim.includes('245 000') && sim.includes('585 000') && sim.includes('Hours used against calculated'), sim.slice(0, 1500));
  

  // exercise 6: difficulty of V-2415
  await toolHash('V-2415');
  const o2415 = await text('.page');
  ok('ex6: difficulty of V-2415 is 67, difficult', /Difficulty of the part\s*Difficult\s*67/.test(o2415), o2415.match(/Difficulty.{0,60}/)?.[0]);

  // exercise 7: a new inquiry from three facts
  await nav('#/inquiry');
  await sleep(300);
  await page.evaluate(() => { const set = (label, v) => { const l = [...document.querySelectorAll('label.f')].find(x => (x.querySelector('span')?.textContent || '').startsWith(label)); const el = l.querySelector('input,select'); el.value = v; el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); }; set('Sheet material', 'dp600'); set('Sheet thickness', '1.5'); set('Bends', '2'); });
  await sleep(700);
  const inq = await text('.page');
  ok('ex7: V-2305 is the nearest tool at 100 %', /100\s*V-2305/.test(inq), inq.slice(-1500));
  ok('ex7: estimates', inq.includes('538 000') && inq.includes('298 000') && inq.includes('742 000'), inq.slice(0, 1500));
  ok('ex7: lessons are shown', inq.includes('Återfjädring 4° på båda flänsar') && inq.includes('Spricka i radie'), inq.slice(-900));
  ok('ex7: the record can be created', inq.includes('Create the tool record in phase Inquiry'));
  ok('ex7: loops and hours against calculation', /Tryout loops\s*2\s*range 1 to 4/.test(inq) && /Hours used against calculated\s*\+3\s*%/.test(inq), inq.match(/Hours used.{0,80}/)?.[0]);
  ok('ex7: only 4 attributes compared, 31 % of the weight', inq.includes('compared on 4 attributes (31 % of the weight)'));

  // exercise 8 and the optional part
  await nav('#/maintenance');
  const maint = await text('.page');
  ok('ex8: no regrind overdue; V-2301 is nearest with 13 333 strokes left', /Regrind overdue\s*0/.test(maint) && maint.includes('13 333 left') && maint.includes('29 000 left'), maint.slice(0, 700));
  // exercise 9: what is late, what waits for a decision, what did it earn
  await nav('#/');
  const start = await text('.page');
  ok('ex9: the start page names the late tool', /Late and due in 14 days\s*1 late/.test(start) && start.includes('V-2407') && start.includes('11 d late') && start.includes('Tryout, planned 2024-12-01'), start.match(/Late and due.{0,300}/)?.[0]);
  ok('ex9: decisions waiting', start.includes('change ECR-031 has waited 258 days for a decision') && start.includes('part model is revision B, the newest drawing is revision A'), start.match(/Needs a decision.{0,400}/)?.[0]);
  ok('ex9: delivered on time 40 %', /Delivered on time\s*40\s*%\s*2 of 5 tools/.test(start), start.match(/Delivered on time.{0,60}/)?.[0]);
  await nav('#/board?view=delivery');
  const dl = await text('.page');
  ok('ex9: delivery list', /Late\s*1/.test(dl) && /No promised date\s*2/.test(dl) && dl.includes('45 d left') && dl.includes('52 d left'), dl.slice(0, 700));
  await nav('#/board?view=issues');
  const oi = await text('.page');
  ok('ex9: one open issue, nobody named', /Open issues\s*1\s*on 1 tool/.test(oi) && /Nobody named\s*1/.test(oi) && oi.includes('V-2407'), oi.slice(0, 600));
  await nav('#/quotes');
  const qp = await text('.page');
  ok('ex9: quotation figures', /Hit rate\s*83\s*%/.test(qp) && qp.includes('79 % by value') && qp.includes('calculated margin 11.3 %') && /\+7\.5 %/.test(qp) && qp.includes('5 tools'), qp.slice(0, 600) + ' … ' + (qp.match(/Hours against calculation.{0,120}/)?.[0] || ''));
  await nav('#/calc/cut');
  await sleep(300);
  await page.evaluate(() => { const set = (label, v) => { const l = [...document.querySelectorAll('label.f')].find(x => (x.querySelector('span')?.textContent || '').startsWith(label)); const el = l.querySelector('input,select'); el.value = v; el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); }; set('Sheet material', 'dp600'); set('Sheet thickness', '1.5'); set('Cut length', '240'); });
  await sleep(400);
  const calc = await text('.page');
  ok('optional: cutting force 167 kN, clearance 0.165 mm, smallest punch 1.55 mm', /Cutting force\s*167\s*kN/.test(calc) && calc.includes('0.165 mm') && /Smallest safe punch\s*1\.55/.test(calc), calc.slice(calc.indexOf('Reset to the example')).slice(0, 400));
} finally {
  if (browser) await browser.close();
  server.kill();
}
const failed = checks.filter(c => !c.ok);
console.log(JSON.stringify({ checks: checks.length, failed: failed.map(f => f.name) }, null, 1));
process.exit(failed.length ? 1 : 0);
