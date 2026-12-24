// End-to-end check of the promise "nothing a person typed is lost": edit rows that came from files
// in a real browser, run a full rescan, and look again. Also the dialogs that guard a phase change.
//   npm run build && node tests/e2e/edits.mjs [--shots dir]
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import puppeteer from 'puppeteer-core';

const PORT = 4181;
const BASE = `http://localhost:${PORT}/`;
const shotsArg = process.argv.indexOf('--shots');
const SHOTS = shotsArg > 0 ? resolve(process.argv[shotsArg + 1]) : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const CHROME = process.env.CHROME_PATH || [
  join(homedir(), '.cache/chrome/chrome-headless-shell/linux-160.0.8195.19/chrome-headless-shell-linux64/chrome-headless-shell'),
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find(existsSync);
if (!CHROME) { console.error('No Chrome found. Set CHROME_PATH.'); process.exit(2); }

const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errors = [];
const checks = [];
const ok = (name, cond, detail = '') => { checks.push({ name, ok: !!cond }); if (!cond) console.error('FAIL', name, '|', String(detail).slice(0, 500)); };
const flat = s => s.replace(/[\s\u00a0\u202f]+/g, ' ');
let browser;
try {
  for (let i = 0; i < 40; i++) { try { const r = await fetch(BASE); if (r.ok) break; } catch { /* not up yet */ } await sleep(250); }
  browser = await puppeteer.launch({ executablePath: CHROME, headless: 'shell', args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  const shot = async name => { if (SHOTS) await page.screenshot({ path: join(SHOTS, name + '.png') }); };
  const nav = async hash => { await page.evaluate(h => { location.hash = h; }, hash); await sleep(450); };
  const text = async sel => flat(await page.$eval(sel, e => e.textContent || '').catch(() => ''));
  const clickText = async (sel, t) => { const done = await page.evaluate((s, tt) => { const el = [...document.querySelectorAll(s)].find(e => (e.textContent || '').includes(tt)); if (el) { el.click(); return true; } return false; }, sel, t); if (!done) throw new Error(`No ${sel} with text "${t}"`); await sleep(350); };
  // fills a field of the open dialog (or of the page) by the start of its label
  const fill = (label, value, scope = '.modal') => page.evaluate((l, v, sc) => {
    const lab = [...document.querySelectorAll(sc + ' label.f')].find(x => (x.querySelector('span')?.textContent || '').startsWith(l));
    if (!lab) throw new Error('No field ' + l);
    const el = lab.querySelector('input,select,textarea');
    const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, label, value, scope);
  const save = async () => { await clickText('.modal .modal-f button', 'Save'); await sleep(500); };
  const toolHash = async no => {
    await nav('#/tools');
    await page.waitForSelector('.gauto > a.card');
    await clickText('.gauto > a.card', no);
    await page.waitForSelector('.tabs');
    await sleep(400);
    return page.evaluate(() => location.hash.split('/').slice(0, 3).join('/'));
  };

  await page.goto(BASE, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.hero', { timeout: 20000 });
  await clickText('button', 'Try it with the demo company');
  await page.waitForFunction(() => [...document.querySelectorAll('.modal h2')].some(h => (h.textContent || '').startsWith('Scan finished')), { timeout: 180000 });
  await clickText('.modal button', 'Open the tools');
  await page.waitForSelector('.gauto .card');

  // who is typing
  await nav('#/settings');
  await fill('Your name', 'T. Manager', '.page');
  await sleep(300);
  await fill('Design', '650', '.page');
  await sleep(300);

  const h = await toolHash('V-2305');

  // 1. a tryout issue read from a report: mark it solved and give it an owner
  await nav(h + '/tryout');
  await clickText('table tbody tr', 'Återfjädring 4° på båda flänsar');
  ok('the issue dialog says the row came from a report', (await text('.modal')).includes('Read from the tryout report'));
  await fill('Status', 'solved');
  await fill('Who takes the action', 'L. Demosson');
  await fill('Promised for', '2023-06-20');
  await save();
  let t = await text('.page');
  ok('the issue shows as solved with its owner', /Återfjädring 4° på båda flänsar.{0,160}L\. Demosson.{0,40}solved/.test(t), t.match(/Återfjädring 4°.{0,220}/)?.[0]);
  await shot('e1-tryout-edited');

  // 2. the loop itself: a result typed against the report
  await page.evaluate(() => { [...document.querySelectorAll('.card')].find(c => (c.querySelector('.card-h h3')?.textContent || '').startsWith('Loop 1')).querySelector('.card-h button[class*="ghost"]:last-of-type').click(); });
  await sleep(350);
  ok('the loop dialog opens', (await text('.modal h2')).includes('Edit tryout loop'), await text('.modal h2'));
  await fill('Result', 'approved');
  await fill('Press hours', '6');
  await save();

  // 3. a change request: decide it and say who pays
  await nav(h + '/changes');
  await clickText('table tbody tr', 'ECR-031');
  await fill('Status', 'approved');
  await fill('Who pays', 'customer');
  await fill('Price to the customer', '45000');
  await save();
  t = await text('.page');
  ok('the change is approved and charged to the customer', t.includes('approved') && t.includes('customer, not invoiced') && /Charged to the customer\s*45 000/.test(t), t.slice(0, 600));
  await shot('e2-change-decided');
  await nav(h);
  t = await text('.page');
  ok('the margin counts the change as income', t.includes('-58 760'), t.match(/Economy.{0,500}/)?.[0]);

  // 4. the promised delivery, renegotiated
  await clickText('table tbody tr', 'Delivery');
  ok('the step dialog opens', (await text('.modal h2')).includes('Edit step'), await text('.modal h2'));
  await fill('Planned ready', '2023-07-21');
  await save();
  t = await text('.page');
  ok('the new promised date is used', t.includes('delivery promised 2023-07-21') && t.includes('ready 17 d late'), t.slice(0, 500));

  // 5. a maintenance cost corrected, and a row removed
  await nav(h + '/maintenance');
  await clickText('table tbody tr', 'Bockstål steg 5');
  await fill('Cost', '9999');
  await save();
  await clickText('table tbody tr', 'Kalibrering steg 6');
  await clickText('.modal .modal-f button', 'Delete');
  await sleep(500);
  t = await text('.page');
  ok('maintenance: cost typed, one row removed', t.includes('9 999') && !t.includes('Kalibrering steg 6') && /4 events/.test(t), t.slice(0, 500));

  // now the full rescan
  await nav('#/sources');
  await clickText('.card .card-h button', 'Full rescan');
  ok('a full rescan asks first and says what is kept', (await text('.modal')).includes('What you typed is kept'), await text('.modal'));
  await clickText('.modal .modal-f button', 'Full rescan');
  await page.waitForFunction(() => [...document.querySelectorAll('.modal h2')].some(x => (x.textContent || '').startsWith('Scan finished')), { timeout: 180000 });
  await page.evaluate(() => { [...document.querySelectorAll('.modal button')].find(b => (b.textContent || '').includes('Open the tools')).click(); });
  await sleep(600);

  await nav(h + '/tryout');
  t = await text('.page');
  ok('after a full rescan: the issue is still solved, with its owner', /Återfjädring 4° på båda flänsar.{0,160}L\. Demosson.{0,40}solved/.test(t), t.match(/Återfjädring 4°.{0,220}/)?.[0]);
  ok('after a full rescan: loop 1 is still approved with its hours', /Loop 1.{0,80}6 h press.{0,160}Approved/.test(t), t.match(/Loop 1.{0,260}/)?.[0]);
  ok('after a full rescan: the other loops still follow their reports', /Loop 2.{0,200}Rework/.test(t) && /Loop 4.{0,200}Approved/.test(t));
  await nav(h + '/changes');
  t = await text('.page');
  ok('after a full rescan: the change is still approved and charged', t.includes('customer, not invoiced') && /Charged to the customer\s*45 000/.test(t) && /Changes\s*1\D/.test(t), t.slice(0, 500));
  await nav(h + '/maintenance');
  t = await text('.page');
  ok('after a full rescan: the typed cost stays and the removed row stays removed', t.includes('9 999') && !t.includes('Kalibrering steg 6') && /4 events/.test(t), t.slice(0, 500));
  await nav(h);
  t = await text('.page');
  ok('after a full rescan: the typed delivery date stays, the real one follows the documents', t.includes('delivery promised 2023-07-21') && t.includes('ready 17 d late') && t.includes('2023-08-07'), t.slice(0, 500));
  ok('after a full rescan: 46 files, 8 stations, 13 BOM lines as before', /Files\s*46/.test(t) && /Stations\s*8/.test(t) && /Bill of materials\s*13/.test(t), t.slice(0, 400));
  ok('the history of the tool names who did what', /History\s*\d+ changes made by people/.test(t) && t.includes('T. Manager') && t.includes('Status requested → approved'), t.match(/History.{0,600}/)?.[0]);
  await shot('e3-after-full-rescan');

  // a phase change past an unsigned checklist
  const h7 = await toolHash('V-2407');
  await page.select('select[aria-label="Lifecycle phase"]', 'approved');
  await sleep(400);
  t = await text('.modal');
  ok('moving past an unsigned checklist names it', t.includes('is not signed off') && t.includes('points open'), t);
  await shot('e4-checklist-warning');
  await clickText('.modal .modal-f button', 'anyway');
  await sleep(500);
  ok('the tool moved', (await page.$eval('select[aria-label="Lifecycle phase"]', e => e.value)) === 'approved');
  t = await text('.page');
  ok('the log says the checklist was not signed off', t.includes('not signed off'), t.match(/History.{0,500}/)?.[0] || t.slice(-600));

  // a quotation marked won offers the next phase
  const h44 = await toolHash('Q24-044');
  await nav(h44 + '/quotes');
  await clickText('table tbody tr', 'Q24-044');
  await fill('Outcome', 'won');
  await fill('Why won or lost', 'Lead time');
  await save();
  t = await text('.modal');
  ok('a won quotation offers to move the tool to design', t.includes('Move Q24-044 to Design?'), t);
  await clickText('.modal .modal-f button', 'Move to Design');
  await sleep(500);
  ok('the tool is in design', (await page.$eval('select[aria-label="Lifecycle phase"]', e => e.value)) === 'design');

  // a new inquiry keeps its estimate
  await nav('#/inquiry');
  await sleep(300);
  await fill('Sheet material', 'dp600', '.page');
  await fill('Sheet thickness', '1.5', '.page');
  await fill('Bends', '2', '.page');
  await fill('Inquiry or tool number', 'Q25-001', '.page');
  await fill('Name', 'U-bracket', '.page');
  await fill('Customer', 'Beta Automotive AB', '.page');
  await sleep(500);
  await clickText('.page button', 'Create the tool record in phase Inquiry');
  await sleep(700);
  t = await text('.page');
  ok('the inquiry is saved with a draft quotation from similar tools', t.includes('Q25-001') && t.includes('538 000') && t.includes('Draft from similar tools, not sent'), t.slice(0, 700));
  await shot('e5-inquiry-saved');

  ok('no console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
} catch (e) {
  console.error('E2E aborted:', e.message);
  checks.push({ name: 'aborted: ' + e.message, ok: false });
} finally {
  if (browser) await browser.close();
  server.kill();
}
const failed = checks.filter(c => !c.ok);
console.log(JSON.stringify({ checks: checks.length, failed: failed.map(f => f.name), errors: errors.slice(0, 6) }, null, 1));
process.exit(failed.length ? 1 : 0);
