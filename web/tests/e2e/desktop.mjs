// End-to-end check of the desktop program: start it, scan a real folder on disk through its
// folder chooser, and check that the database file keeps the result.
//   node tests/e2e/desktop.mjs <program> <folder to scan> [data folder]
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';

const [exe, folder, dataArg] = process.argv.slice(2);
if (!exe || !folder) { console.error('usage: desktop.mjs <program> <folder> [data folder]'); process.exit(2); }
const data = dataArg || mkdtempSync(join(tmpdir(), 'toolroom-'));
const PORT = 4188, BASE = `http://127.0.0.1:${PORT}/`;
const CHROME = process.env.CHROME_PATH || [join(homedir(), '.cache/chrome/chrome-headless-shell/linux-160.0.8195.19/chrome-headless-shell-linux64/chrome-headless-shell'), '/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const checks = [];
const ok = (name, cond, detail = '') => { checks.push({ name, ok: !!cond, detail: String(detail) }); if (!cond) console.error('FAIL', name, detail); };
const start = () => spawn(exe, ['-no-browser', '-keep', '-port', String(PORT), '-data', data], { stdio: 'ignore' });
const up = async () => { for (let i = 0; i < 40; i++) { try { const r = await fetch(BASE + 'api/info'); if (r.ok) return r.json(); } catch { /* not yet */ } await sleep(200); } throw new Error('the program did not start'); };

let proc = start(), browser;
const errors = [];
try {
  const info = await up();
  ok('program answers', info.app === 'toolroom-plm', JSON.stringify(info));
  // the guard: a foreign site cannot use the local server, and a path cannot leave its folder
  ok('foreign origin refused', (await fetch(BASE + 'api/info', { headers: { Origin: 'https://example.com' } })).status === 403);
  ok('cross-site fetch refused', (await fetch(BASE + 'api/kv/items', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status === 403);
  ok('path traversal refused', (await fetch(BASE + 'api/fs/read?root=' + encodeURIComponent(folder) + '&path=' + encodeURIComponent('../../etc/passwd'))).status === 400);
  ok('unknown store refused', (await fetch(BASE + 'api/kv/secrets')).status === 404);
  const dirs = await (await fetch(BASE + 'api/fs/dirs?path=' + encodeURIComponent(folder))).json();
  ok('folder chooser lists sub-folders', dirs.dirs.length >= 1, dirs.dirs.map(d => d.name).join(','));

  browser = await puppeteer.launch({ executablePath: CHROME, headless: 'shell', args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  const text = sel => page.$eval(sel, e => e.textContent || '').catch(() => '');
  const clickText = async (sel, t) => { const done = await page.evaluate((s, tt) => { const el = [...document.querySelectorAll(s)].find(e => (e.textContent || '').includes(tt)); if (el) { el.click(); return true; } return false; }, sel, t); if (!done) throw new Error(`No ${sel} with text "${t}"`); };

  await page.goto(BASE, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.hero');
  ok('desktop mode detected', (await text('.side-foot')).includes('desktop program'));
  await clickText('button', 'Choose a folder to scan');
  await page.waitForSelector('.modal input');
  await page.$eval('.modal input', (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, folder);
  await clickText('.modal button', 'Scan this folder');
  await page.waitForFunction(() => [...document.querySelectorAll('.modal h2')].some(h => (h.textContent || '').startsWith('Scan finished')), { timeout: 240000 });
  const kpis = await page.$$eval('.modal .kpi b', els => els.map(e => (e.textContent || '').replace(/\s/g, '')));
  ok('folder scan sorted 303 files', kpis[0] === '303', kpis.join(','));
  ok('folder scan built 13 tools', kpis[1] === '13', kpis.join(','));
  await clickText('.modal button', 'Open the tools');
  await page.waitForSelector('.gauto > a.card');
  await page.evaluate(() => { location.hash = '#/files'; });
  await page.waitForSelector('table tbody tr');
  await page.$eval('.page input[placeholder^="Filter"]', e => { e.value = '.pdf'; e.dispatchEvent(new Event('input', { bubbles: true })); });
  await sleep(300);
  await page.click('table tbody tr td:nth-child(3)');
  await page.waitForSelector('.drawer .preview canvas', { timeout: 30000 });
  ok('original opens from disk', true);
  ok('open-with-program buttons shown', (await text('.drawer .modal-h')).includes('Show in folder'));
  await browser.close(); browser = null;

  // stop the program and start it again: the database file must hold everything
  proc.kill(); await sleep(800);
  ok('database file exists', existsSync(join(data, 'toolroom.db')));
  proc = start(); await up();
  const items = await (await fetch(BASE + 'api/kv/items')).json();
  const files = await (await fetch(BASE + 'api/kv/files?keys=1')).json();
  ok('13 tools after restart', items.length === 13, items.length);
  ok('303 file records after restart', files.length === 303, files.length);
  ok('no console errors', errors.length === 0, errors.slice(0, 4).join(' | '));
  const failed = checks.filter(c => !c.ok);
  console.log(JSON.stringify({ checks: checks.length, failed: failed.map(f => f.name + ': ' + f.detail), errors: errors.slice(0, 6) }, null, 1));
  process.exitCode = failed.length ? 1 : 0;
} catch (e) {
  console.error('aborted:', e.message);
  console.log(JSON.stringify({ done: checks.filter(c => c.ok).map(c => c.name), failed: checks.filter(c => !c.ok).map(c => c.name + ': ' + c.detail), errors: errors.slice(0, 6) }, null, 1));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  proc.kill();
}
