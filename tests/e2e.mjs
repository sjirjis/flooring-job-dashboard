// Starts its own local server on port 4330 (short sandbox lifetime, throwaway database),
// drives it in a real browser, checks the PDF, saves screenshots, then stops the server.
import { spawn, execSync } from 'node:child_process';
import { rmSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { flagText, ticketGroups, problemLines } from '../public/shared.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'tests', 'out');
const shots = join(root, 'screenshots');
const PORT = process.env.PORT || '4330';
const LIVE = !!process.env.TEST_URL; // TEST_URL = check the published site (skips what needs the local server)
const BASE = (process.env.TEST_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const TTL = 20;

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
mkdirSync(shots, { recursive: true });
if (!LIVE) try { await fetch(BASE); throw new Error('Port ' + PORT + ' is already in use. Stop that server first.'); } catch (e) { if (e.message.startsWith('Port')) throw e; }

const env = { ...process.env, PERSIST_TO: join(out, 'state'), WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' };
if (!LIVE) execSync('node scripts/setup.mjs', { cwd: root, env, stdio: 'inherit' });
const server = LIVE ? null : spawn(process.execPath, [join(root, 'node_modules/wrangler/bin/wrangler.js'), 'dev', '--local', '--port', PORT, '--test-scheduled', '--persist-to', join(out, 'state'), '--var', `SANDBOX_TTL_SECONDS:${TTL}`], { cwd: root, env });
let serverLog = '';
server?.stdout.on('data', (d) => (serverLog += d));
server?.stderr.on('data', (d) => (serverLog += d));
const stop = () => { try { process.platform === 'win32' ? execSync(`taskkill /PID ${server.pid} /T /F`, { stdio: 'ignore' }) : server.kill(); } catch {} };

let passed = 0;
const ok = (name) => { passed++; console.log('PASS', name); };
const consoleErrors = [];
let browser;

try {
  for (let i = 0; ; i++) { try { await fetch(BASE); break; } catch { assert(i < 90, 'server did not start'); await new Promise((r) => setTimeout(r, 1000)); } }
  browser = await chromium.launch().catch(() => chromium.launch({ channel: 'msedge' }));

  const open = async (viewport = { width: 1440, height: 900 }) => {
    const context = await browser.newContext({ viewport, acceptDownloads: true });
    const page = await context.newPage();
    page.on('console', (m) => m.type() === 'error' && consoleErrors.push(`${m.text()} ${m.location().url}`));
    page.on('pageerror', (e) => consoleErrors.push(String(e)));
    await page.goto(BASE);
    await page.waitForSelector('.hero');
    return { context, page };
  };
  const stateOf = (page) => page.evaluate(() => fetch('/api/state').then((r) => r.json()));
  const logText = (page) => page.locator('#log').innerText();
  const sync = async (page) => {
    await page.click('#syncBtn');
    await page.waitForSelector('#syncBtn:has-text("Syncing")');
    await page.waitForSelector('#syncBtn:has-text("Sync now"):not([disabled])', { timeout: 30000 });
    await page.waitForTimeout(200);
  };
  const noSideScroll = async (page, label) => {
    const w = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    assert(w[0] <= w[1], `${label}: page is ${w[0]}px wide in a ${w[1]}px window`);
  };

  // 1. first sync
  const a = await open();
  let s = await stateOf(a.page);
  const total = s.jobs.length;
  assert(total >= 50);
  assert(s.events.some((e) => e.msg.includes(`${total} new, 0 updated, 0 unchanged`)));
  assert.equal(new Set(s.jobs.map((j) => j.ext_id)).size, total);
  ok(`first sync loaded ${total} jobs`);
  await a.page.screenshot({ path: join(shots, 'desktop.png') });
  await a.page.screenshot({ path: join(out, 'board-full.png'), fullPage: true });

  // 2. re-sync (keyboard: focus the button, press Enter)
  await a.page.focus('#syncBtn');
  await a.page.keyboard.press('Enter');
  await a.page.waitForSelector('#syncBtn:has-text("Syncing")');
  await a.page.waitForTimeout(700);
  await a.page.screenshot({ path: join(out, 'panel-syncing.png') });
  await a.page.waitForSelector('#syncBtn:has-text("Sync now"):not([disabled])', { timeout: 30000 });
  s = await stateOf(a.page);
  assert.equal(s.jobs.length, total);
  assert.match(await logText(a.page), new RegExp(`0 new, 0 updated, ${total} unchanged`));
  assert.match(await logText(a.page), /slow to answer/);
  ok('re-sync (by keyboard) made no duplicates and waited out the slow page');

  // 3. changes in the job system arrive on the next sync
  const lineCount = () => s.jobs.reduce((n, j) => n + j.lines.length, 0);
  const problemsBefore = problemLines(s.jobs.filter((j) => j.date === s.tomorrow)).length;
  const expected = [[0, 1], [0, 1], [0, 1], [1, 0]];
  for (const [i, [added, updated]] of expected.entries()) {
    const before = s;
    await a.page.click('#changeBtn');
    await a.page.waitForFunction((n) => document.querySelector('#changeNote').textContent.includes(`(${n} of`), i + 1);
    assert.deepEqual((await stateOf(a.page)).jobs, before.jobs, 'board must not change before a sync');
    await sync(a.page);
    s = await stateOf(a.page);
    assert.match(await logText(a.page), new RegExp(`${added} new, ${updated} updated`));
    assert.equal(s.jobs.length, total + (i === 3 ? 1 : 0));
    assert.equal(new Set(s.jobs.map((j) => j.ext_id)).size, s.jobs.length);
    assert.notDeepEqual(s.jobs, before.jobs);
  }
  assert.equal(problemLines(s.jobs.filter((j) => j.date === s.tomorrow)).length, problemsBefore - 1);
  assert(await a.page.locator('#changeBtn').isDisabled());
  assert(lineCount() > 0);
  ok('4 job-system changes: updated jobs changed, the add-on was added once');

  // 4. failure, last good data, recovery
  const good = s;
  await a.page.check('#failSwitch');
  await a.page.waitForFunction(() => document.querySelector('#log').textContent.includes('switch ON'));
  await sync(a.page);
  const failLog = await logText(a.page);
  for (const n of [1, 2, 3]) assert(failLog.includes(`try ${n} of 3`));
  assert.match(failLog, /Sync failed/);
  assert.match(await a.page.locator('#alert').innerText(), /not answering/);
  assert.match(await a.page.locator('#fresh').innerText(), /Sync failed\. Data from .*(seconds|min) ago|just now/);
  s = await stateOf(a.page);
  assert.equal(s.sync.state, 'failed');
  assert.deepEqual(s.jobs, good.jobs);
  assert.equal(s.sync.lastOk, good.sync.lastOk);
  await a.page.screenshot({ path: join(shots, 'panel.png') });
  await a.page.uncheck('#failSwitch');
  await a.page.waitForFunction(() => document.querySelector('#log').textContent.includes('switch OFF'));
  await sync(a.page);
  assert.match(await logText(a.page), /Recovered/);
  assert.equal(await a.page.locator('#alert').innerText(), '');
  ok('failure: 3 tries, clear failed state, last good data kept, then recovery');
  await a.page.click('#panelClose');

  // 5. check-in from a phone-sized tab reaches the office board in another tab
  const phone = await a.context.newPage();
  phone.on('console', (m) => m.type() === 'error' && consoleErrors.push(`${m.text()} ${m.location().url}`));
  phone.on('pageerror', (e) => consoleErrors.push(String(e)));
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.goto(BASE + '/#field');
  await phone.waitForSelector('.phone');
  s = await stateOf(phone);
  const mine = s.jobs.filter((j) => j.date === s.today && j.crew_id === 'F1');
  const doneId = mine.find((j) => j.status === 'scheduled').ext_id;
  const notId = mine.find((j) => j.status === 'in_progress').ext_id;
  await phone.click(`[data-done="${doneId}"]`);
  await phone.waitForSelector(`[data-done="${doneId}"][disabled]`);
  await phone.click(`[data-notdone="${notId}"]`);
  await phone.fill('textarea[name=note]', 'QA note <b>not bold</b>');
  await phone.waitForTimeout(6000); // a background refresh must not wipe the open form
  assert.equal(await phone.inputValue('textarea[name=note]'), 'QA note <b>not bold</b>');
  await phone.click('form button[type=submit]');
  await phone.waitForSelector('form', { state: 'detached' });
  await phone.waitForSelector('.said:has-text("QA note <b>not bold</b>")');
  await a.page.waitForSelector(`[data-job="${doneId}"].s-completed`, { timeout: 8000 });
  await a.page.waitForSelector(`[data-job="${notId}"].s-incomplete`, { timeout: 8000 });
  await sync(a.page);
  s = await stateOf(a.page);
  assert.equal(s.jobs.find((j) => j.ext_id === doneId).status, 'completed');
  assert.equal(s.jobs.find((j) => j.ext_id === notId).status, 'incomplete');
  await a.page.click('#panelClose');
  ok('check-ins reach the office board and survive a re-sync');

  // 6. recap in the simulated inbox
  await phone.click('#recapBtn');
  await phone.waitForSelector('.mail-body:has-text("QA note")');
  assert.match(await phone.locator('.mail-body').innerText(), /Simulated/i);
  assert.match(await phone.locator('#main').innerText(), /nothing is really emailed/i);
  await noSideScroll(phone, 'inbox 390');
  await phone.screenshot({ path: join(out, 'inbox-mobile.png'), fullPage: true });
  ok('end-of-day recap appears in the simulated inbox');

  // 7. PDF
  const fresh = await open();
  s = await stateOf(fresh.page);
  const [download] = await Promise.all([fresh.page.waitForEvent('download'), fresh.page.click('.hero [data-pdf]')]);
  const file = join(out, download.suggestedFilename());
  await download.saveAs(file);
  const pdf = await getDocument({ data: new Uint8Array(readFileSync(file)), verbosity: 0 }).promise;
  let text = '';
  for (let i = 1; i <= pdf.numPages; i++) {
    const p = await pdf.getPage(i);
    assert.deepEqual(p.view, [0, 0, 612, 792]);
    const items = (await p.getTextContent()).items;
    for (const it of items) assert(it.transform[4] >= 30 && it.transform[4] + it.width <= 582 && it.transform[5] > 15, `text off page ${i}: ${it.str}`);
    text += items.map((it) => it.str).join(' ') + ' ';
  }
  const jobs = ticketGroups(s).flatMap((g) => g.jobs);
  assert.equal(jobs.length, s.jobs.filter((j) => j.date === s.tomorrow).length);
  for (const j of jobs) {
    assert(text.includes(j.ext_id), `PDF is missing ${j.ext_id}`);
    for (const l of j.lines) { assert(text.includes(l.sku)); assert(text.includes(`${l.qty} ${l.unit}`)); if (flagText(l)) assert(text.includes(flagText(l)), flagText(l)); }
  }
  for (const j of s.jobs.filter((j) => j.date !== s.tomorrow)) assert(!text.includes(j.ext_id), `PDF has a job from another day: ${j.ext_id}`);
  const lines = jobs.flatMap((j) => j.lines);
  const flags = (text.match(/(SHORT: have|MISSING: none)/g) || []).length;
  assert.equal(flags, problemLines(jobs).length * 2); // once in the summary, once on the crew ticket
  assert.equal((text.match(/\(([A-Z]{3}-[A-Z0-9]+)\)/g) || []).length, lines.length);
  ok(`PDF matches the data: ${pdf.numPages} Letter pages, ${jobs.length} jobs, ${lines.length} lines, ${flags / 2} flags`);
  await fresh.page.goto(BASE + '/#tickets');
  await fresh.page.waitForSelector('.sheet');
  const [one] = await Promise.all([fresh.page.waitForEvent('download'), fresh.page.click('[data-pdf="C1"]')]);
  assert.match(one.suggestedFilename(), /cabinets-1\.pdf$/);
  await one.saveAs(join(out, 'crew.pdf'));
  ok('single-crew PDF downloads');

  // 8. isolation
  const other = s; // a brand-new visitor, after visitor A made changes
  assert.equal(other.jobs.length, total);
  assert.equal(other.officeChanges.done, 0);
  assert(!JSON.stringify(other).includes('QA note'));
  assert.equal(other.jobs.find((j) => j.ext_id === doneId).status, 'scheduled');
  ok('a second visitor sees none of the first visitor’s changes');

  // guard rails
  const post = await fresh.page.evaluate(async () => (await fetch('/sim/jobsystem/v1/jobs', { method: 'POST' })).status);
  assert.equal(post, 405);
  consoleErrors.splice(consoleErrors.findIndex((e) => e.includes('405')), 1);
  const cross = await fetch(BASE + '/api/reset', { method: 'POST', headers: { Origin: 'https://elsewhere.invalid', Cookie: `sid=${(await fresh.context.cookies())[0].value}` } });
  assert.equal(cross.status, 403);
  assert.equal((await fetch(BASE + '/api/reset', { method: 'POST' })).status, 401);
  ok('job system refuses writes; other sites and strangers cannot change data');

  // 9. reset
  await a.page.click('#resetBtn');
  await a.page.waitForFunction(() => location.hash === '#board');
  s = await stateOf(a.page);
  assert.equal(s.jobs.length, total);
  assert.equal(s.officeChanges.done, 0);
  assert(!JSON.stringify(s).includes('QA note'));
  assert.equal(s.inbox.length, 1);
  ok('reset puts the visitor back to the start');

  // every screen at both widths
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    const v = await open({ width: w, height: h });
    for (const tab of ['board', 'tickets', 'field', 'inbox', 'how']) {
      await v.page.goto(`${BASE}/#${tab}`);
      await v.page.waitForTimeout(300);
      await noSideScroll(v.page, `${tab} ${w}`);
      assert.doesNotMatch(await v.page.locator('body').innerText(), /Invalid Date|undefined|NaN|\[object/, `${tab}: broken text`);
      assert.equal(await v.page.getAttribute('#upworkLink', 'href'), 'https://www.upwork.com/freelancers/~01fefd062f114e8558');
      await v.page.screenshot({ path: join(out, `${tab}-${w}.png`), fullPage: true });
    }
    await v.page.goto(BASE + '/#board');
    if (w === 390) await v.page.screenshot({ path: join(shots, 'mobile.png') });
    await v.page.click('#panelBtn');
    await noSideScroll(v.page, `panel ${w}`);
    await v.page.screenshot({ path: join(out, `panel-${w}.png`) });
    await v.page.keyboard.press('Escape');
    assert(await v.page.locator('#panel').isHidden());
    await v.page.locator('.tag').first().click();
    await v.page.screenshot({ path: join(out, `dialog-${w}.png`) });
    await v.context.close();
  }
  ok('no sideways scrolling at 390px or 1440px; panel and dialog open and close');

  // 10. scheduled work
  if (!LIVE) {
  const cron = async (hour) => assert.equal((await fetch(`${BASE}/cdn-cgi/handler/scheduled?cron=0+*+*+*+*&time=${Date.UTC(2026, 11, 21, hour)}`)).status, 200);
  const late = await open();
  await cron(5);
  assert(!(await stateOf(late.page)).events.some((e) => e.msg.startsWith('Scheduled sync started')), 'nothing should run at other hours');
  await cron(11);
  assert((await stateOf(late.page)).events.some((e) => e.msg.startsWith('Scheduled sync started')));
  await cron(0);
  assert((await stateOf(late.page)).inbox.length === 2);
  ok('scheduled sync and 6 pm recap run from the schedule');
  const sidOf = async (c) => (await c.cookies()).find((x) => x.name === 'sid').value;
  const oldSid = await sidOf(late.context);
  for (const c of browser.contexts()) await c.close();
  await new Promise((r) => setTimeout(r, (TTL + 1) * 1000));
  const keep = await open();
  await cron(5);
  const probe = (sid) => fetch(BASE + '/api/sync', { method: 'POST', headers: { Cookie: `sid=${sid}` } }).then((r) => r.status);
  assert.equal(await probe(oldSid), 401);
  assert.equal(await probe(await sidOf(keep.context)), 200);
  ok('cleanup removes old sandboxes and keeps active ones');
  } else console.log('SKIP scheduled work and cleanup (local only)');

  assert.deepEqual(consoleErrors, []);
  ok('no console errors');
  console.log(`\nALL ${passed} CHECKS PASSED`);
} catch (e) {
  console.error('\nFAIL after', passed, 'checks:', e);
  console.error('console:', consoleErrors);
  console.error(serverLog.slice(-4000));
  process.exitCode = 1;
} finally {
  await browser?.close();
  stop();
}
