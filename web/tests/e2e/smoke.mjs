// End-to-end check in a real browser: load the demo company, walk through every screen, fail on any
// console error. Also takes the screenshots used in the documentation.
//   npm run build && node tests/e2e/smoke.mjs [--shots ../docs/img]
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import puppeteer from 'puppeteer-core';

const PORT = 4179;
const BASE = `http://localhost:${PORT}/`;
const shotsArg = process.argv.indexOf('--shots');
const SHOTS = shotsArg > 0 ? resolve(process.argv[shotsArg + 1]) : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const CHROME = process.env.CHROME_PATH || [
  join(homedir(), '.cache/chrome/chrome-headless-shell/linux-160.0.8195.19/chrome-headless-shell-linux64/chrome-headless-shell'),
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find(existsSync);
if (!CHROME) { console.error('No Chrome found. Set CHROME_PATH.'); process.exit(2); }

// started with node itself, not through npx, so that kill() reaches the server and none is left behind
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errors = [];
const checks = [];
const ok = (name, cond, detail = '') => { checks.push({ name, ok: !!cond, detail: String(detail) }); if (!cond) console.error('FAIL', name, detail); };
let browser;
try {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(BASE); if (r.ok) break; } catch { /* not up yet */ } await sleep(250); }
  browser = await puppeteer.launch({ executablePath: CHROME, headless: 'shell', args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  const shot = async (name, opts = {}) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, name + '.png'), ...opts }); };
  const nav = async hash => { await page.evaluate(h => { location.hash = h; }, hash); await sleep(350); };
  const text = sel => page.$eval(sel, e => e.textContent || '').catch(() => '');
  const count = sel => page.$$eval(sel, e => e.length);
  const clickText = async (sel, t) => { const done = await page.evaluate((s, tt) => { const el = [...document.querySelectorAll(s)].find(e => (e.textContent || '').includes(tt)); if (el) { el.click(); return true; } return false; }, sel, t); if (!done) throw new Error(`No ${sel} with text "${t}"`); };

  await page.goto(BASE, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.hero', { timeout: 20000 });
  ok('welcome page shows', (await text('.hero h1')).includes('folders'));
  await shot('01-welcome');

  const t0 = Date.now();
  await clickText('button', 'Try it with the demo company');
  await page.waitForFunction(() => [...document.querySelectorAll('.modal h2')].some(h => (h.textContent || '').startsWith('Scan finished')), { timeout: 180000 });
  const scanMs = Date.now() - t0;
  const kpis = await page.$$eval('.modal .kpi b', els => els.map(e => (e.textContent || '').replace(/\s/g, '')));
  ok('scan sorted 308 files', kpis[0] === '308', kpis.join(','));
  ok('scan built 13 tools', kpis[1] === '13', kpis.join(','));
  ok('scan found lessons', parseInt(kpis[2], 10) >= 20, kpis[2]);
  await shot('02-scan-report');
  await clickText('.modal button', 'Open the tools');
  await page.waitForSelector('.gauto .card');
  await sleep(1200);
  ok('13 tool cards', (await count('.gauto > a.card')) === 13, await count('.gauto > a.card'));
  ok('tool cards have pictures', (await count('.gauto .thumb img')) >= 8, await count('.gauto .thumb img'));
  await shot('03-tools');

  await clickText('.gauto > a.card', 'V-2305');
  await page.waitForSelector('.tabs');
  await sleep(600);
  ok('tool page shows DP600', (await text('.page')).includes('DP600'));
  ok('tool page shows plan against actual', (await text('.page')).includes('Plan and progress') && (await text('.page')).includes('Economy'));
  ok('stations come from the strip layout', /8\s*st|Stations\s*8/.test(await text('.page')) || (await text('.tabs')).includes('Stations8'), (await text('.tabs')).slice(0, 120));
  await shot('04-tool-overview');
  const toolHash = await page.evaluate(() => location.hash.split('/').slice(0, 3).join('/'));
  for (const [tab, must] of [['files', 'Quoted'], ['stations', 'Station'], ['bom', 'Bill of materials'], ['tryout', 'Loop 1'], ['changes', 'change'], ['maintenance', 'Stroke counter'], ['quotes', 'Quotations'], ['similar', 'compared on'], ['lessons', 'Lessons from this tool'], ['checklists', 'Source:']]) {
    await nav(`${toolHash}/${tab}`);
    ok(`tool tab ${tab}`, (await text('.page')).includes(must), must);
    if (['tryout', 'similar', 'maintenance'].includes(tab)) await shot(`05-tool-${tab}`);
  }
  await nav(toolHash.replace('#/tool/', '#/passport/'));
  ok('passport', (await text('.page')).includes('Tool passport'));
  ok('passport for the customer hides money and scores', !/Performance|Margin|Quoted price|Design hours/.test(await text('.page')), (await text('.page')).match(/Performance|Margin|Quoted price|Design hours/)?.[0]);
  await shot('05-passport-customer', { fullPage: true });
  await nav(toolHash.replace('#/tool/', '#/passport/') + '?for=internal');
  ok('internal summary shows performance', (await text('.page')).includes('Performance'));

  // file drawer with previews: a PDF, a STEP model, a DXF
  await nav('#/files');
  await page.waitForSelector('table tbody tr');
  for (const [needle, sel, name] of [['.pdf', '.preview canvas', 'pdf'], ['.step', '.preview canvas', 'step'], ['.dxf', '.preview svg', 'dxf'], ['.xlsx', '.preview table', 'xlsx']]) {
    await page.$eval('.page input[placeholder^="Filter"]', (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, needle);
    await sleep(300);
    await page.click('table tbody tr td:nth-child(3)');
    try { await page.waitForSelector('.drawer ' + sel, { timeout: 30000 }); ok(`preview ${name}`, true); } catch { ok(`preview ${name}`, false, await text('.drawer .preview')); }
    await sleep(700);
    ok(`why-classified ${name}`, (await text('.drawer')).includes('Why "'));
    if (name === 'step' || name === 'pdf') await shot(`06-file-${name}`);
    await page.keyboard.press('Escape');
    await sleep(200);
  }

  await nav('#/search?q=' + encodeURIComponent('springback dp600'));
  await sleep(400);
  ok('search finds results', (await count('.list .li')) > 0);
  ok('search shows facets', (await count('.facet')) >= 3, await count('.facet'));
  await shot('07-search');
  await nav('#/search?q=' + encodeURIComponent('type:tool bends:>=2'));
  ok('feature search', (await count('.list .li')) >= 3, await count('.list .li'));
  await nav('#/search?q=' + encodeURIComponent('återfjädring'));
  ok('swedish synonym search', (await count('.list .li')) > 0);

  for (const [hash, must, name] of [['#/', 'Recently active', '08-dashboard'], ['#/board', 'Lifecycle board', '09-board'], ['#/parts', 'requirement', null], ['#/knowledge', 'By problem', '10-knowledge'], ['#/quotes', 'Hit rate', '11-quotations'], ['#/maintenance', 'Stroke', null], ['#/review', 'Review queue', null], ['#/sources', 'Demo Verktyg AB', '12-folders'], ['#/settings', 'Presses', null], ['#/guide', 'The tool is the product', '13-guide'], ['#/calc/cut', 'Formula and source', '14-calculator']]) {
    await nav(hash);
    await sleep(500);
    ok(`page ${hash}`, (await text('.page')).includes(must), must);
    if (name) await shot(name);
  }
  for (const [hash, must, name] of [['#/board?view=delivery', 'V-2407', '09b-delivery-list'], ['#/board?view=issues', 'Open tryout issues', '09c-open-issues']]) {
    await nav(hash);
    await sleep(400);
    ok(`page ${hash}`, (await text('.page')).includes(must), must);
    await shot(name);
  }
  await nav('#/');
  ok('start page lists late and due tools', (await text('.page')).includes('Late and due in 14 days') && (await text('.page')).includes('V-2407'));
  await nav('#/search?q=' + encodeURIComponent('is:late'));
  ok('search is:late', (await count('.list .li')) >= 1, await count('.list .li'));
  await nav('#/search?q=' + encodeURIComponent('bends:two'));
  ok('a filter that is not understood is named', (await text('.page')).includes('Not understood as a filter'));
  ok('presses imported from the press list', (await page.evaluate(() => location.hash = '#/settings', 0), await sleep(300), await count('.page table tbody tr')) >= 4);

  // new inquiry: three facts give similar tools
  await nav('#/inquiry');
  await sleep(300);
  await page.evaluate(() => { const set = (label, v) => { const l = [...document.querySelectorAll('label.f')].find(x => (x.querySelector('span')?.textContent || '').startsWith(label)); const el = l.querySelector('input,select'); el.value = v; el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); }; set('Sheet material', 'dp600'); set('Sheet thickness', '1.5'); set('Bends', '2'); set('Holes', '4'); });
  await sleep(600);
  ok('inquiry finds similar tools', (await text('.page')).includes('V-2305'));
  ok('inquiry gives estimates', (await text('.page')).includes('Tryout loops'));
  await shot('15-inquiry');

  // FEM quick run
  await nav('#/calc/fem');
  await page.waitForFunction(() => document.querySelectorAll('.page select option').length > 10, { timeout: 20000 });
  await clickText('.page button', 'Run the simulation');
  try { await page.waitForFunction(() => (document.querySelector('.page')?.textContent || '').includes('Peak punch force'), { timeout: 120000 }); ok('FEM run', true); } catch { ok('FEM run', false, await text('.page .note')); }
  await shot('16-fem');

  // persistence, dark theme, phone width
  await page.goto(BASE + '#/', { waitUntil: 'networkidle0' });
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('.kpi');
  ok('data survives a reload', (await text('.page')).includes('13'));
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  await sleep(300);
  await shot('17-dashboard-dark');
  await page.evaluate(() => document.documentElement.removeAttribute('data-theme'));
  await page.setViewport({ width: 400, height: 800 });
  await sleep(400);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok('no sideways scroll at 400 px', overflow <= 2, overflow);
  await shot('18-phone');

  ok('no console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  const failed = checks.filter(c => !c.ok);
  console.log(JSON.stringify({ checks: checks.length, failed: failed.map(f => f.name + ': ' + f.detail), scanMs, errors: errors.slice(0, 8) }, null, 1));
  process.exitCode = failed.length ? 1 : 0;
} catch (e) {
  console.error('E2E aborted:', e.message);
  console.log(JSON.stringify({ done: checks.filter(c => c.ok).map(c => c.name), failed: checks.filter(c => !c.ok).map(c => c.name + ': ' + c.detail), errors: errors.slice(0, 8) }, null, 1));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  server.kill();
}
