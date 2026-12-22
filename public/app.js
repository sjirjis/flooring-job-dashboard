import { lineState, materialState, flagText, ticketGroups, problemLines, niceDate, niceTime, STATUS_LABEL } from './shared.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const MAT = { ready: 'Material ready', short: 'Material short', missing: 'Material missing' };
const clock = (ms) => new Date(ms).toLocaleTimeString('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' });
const clockS = (ms) => new Date(ms).toLocaleTimeString('en-US', { timeZone: 'America/Chicago', hour12: false });

let state = null;
let syncing = false;
let skew = 0;
let fieldCrew = 'F1';
let openForm = null; // job number whose "Not finished" form is open
let inboxKey = null;
let lastPaint = '';

const tab = () => (location.hash.slice(1) || 'board').split('/')[0];
const crewName = (id) => state.crews.find((c) => c.id === id).name;
const on = (date) => state.jobs.filter((j) => j.date === date);

async function api(path, body) {
  const res = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (res.status === 401) return api('/api/state');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function apply(next) {
  state = next;
  skew = next.serverNow - Date.now();
  render();
}

// ---------- shared pieces ----------
function age(ms) {
  const s = Math.max(0, Math.round((Date.now() + skew - ms) / 1000));
  if (s < 60) return s < 5 ? 'just now' : `${s} seconds ago`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} hr ${m % 60} min ago`;
}

function paintFreshness() {
  if (!state) return;
  const f = $('#fresh');
  const failed = state.sync.state === 'failed';
  f.className = 'fresh' + (failed ? ' bad' : '');
  f.textContent = syncing ? 'Syncing now…' : failed ? `Sync failed. Data from ${age(state.sync.lastOk)}` : `Synced ${age(state.sync.lastOk)}`;
  const banner = failed
    ? `<div class="failbar"><strong>The job system is not answering.</strong> You are seeing the last good data, from ${clock(state.sync.lastOk)} Central (<span>${age(state.sync.lastOk)}</span>). Nothing was lost. ${state.sync.failMode ? 'Turn off the test switch in Behind the scenes, then press Sync now.' : 'Press Sync now to try again.'}</div>`
    : '';
  if ($('#alert').innerHTML !== banner) $('#alert').innerHTML = banner;
  for (const b of [$('#syncBtn'), $('#panelSync')]) { b.disabled = syncing; b.textContent = syncing ? 'Syncing…' : 'Sync now'; }
}

function paintPanel() {
  $('#failSwitch').checked = state.sync.failMode;
  const c = state.officeChanges;
  $('#changeBtn').disabled = c.done >= c.total;
  $('#changeNote').textContent = c.done ? `Last change: ${c.last}. (${c.done} of ${c.total})` : 'Then press Sync now and watch the board update.';
  if (!syncing) $('#log').innerHTML = state.events.map(logLine).join('');
}
const logLine = (e) => `<li class="lv-${esc(e.level)}"><time>${clockS(e.at)}</time><span>${esc(e.msg)}</span></li>`;

const matBadge = (job) => { const m = materialState(job); return `<span class="mat mat-${m}">${MAT[m]}</span>`; };
const pill = (s) => `<span class="pill s-${s}">${STATUS_LABEL[s]}</span>`;

// ---------- screens ----------
function board() {
  const today = on(state.today), tom = on(state.tomorrow);
  const done = today.filter((j) => j.status === 'completed').length;
  const open = state.jobs.filter((j) => j.date <= state.today && j.status === 'incomplete');
  const tomProblems = problemLines(tom);
  const todayShort = today.filter((j) => materialState(j) !== 'ready' && j.status !== 'completed');
  const crews = new Set(tom.map((j) => j.crew_id)).size;
  return `
  <section class="hero">
    <div>
      <p class="kicker">${niceDate(state.today)}</p>
      <h1>Tomorrow's pick tickets are ready.</h1>
      <p class="lede">No opening ${tom.length} jobs one at a time. They're pulled, grouped by crew and checked for missing material.</p>
      <div class="actions">
        <button class="btn btn-amber" type="button" data-pdf="">Download all pick tickets (PDF)</button>
        <a class="btn btn-ghost" href="#tickets">Look at them first</a>
      </div>
    </div>
    <ul class="receipt" aria-label="Done before you got in">
      <li class="receipt-title">Done before you got in</li>
      <li><b>${state.jobs.length}</b> jobs pulled (yesterday to tomorrow)</li>
      <li><b>${tom.length}</b> pick tickets for <b>${crews}</b> crews</li>
      <li class="${tomProblems.length ? 'warn' : ''}"><b>${tomProblems.length}</b> material problem${tomProblems.length === 1 ? '' : 's'} flagged for tomorrow</li>
    </ul>
  </section>
  <section class="stats" aria-label="Today at a glance">
    <div class="stat"><span class="num">${done}<i>/${today.length}</i></span><span>jobs done today</span><span class="bar" aria-hidden="true"><i style="width:${today.length ? (done / today.length) * 100 : 0}%"></i></span></div>
    <div class="stat"><span class="num">${today.length - done}</span><span>still open today</span></div>
    <div class="stat ${open.length ? 'alarm' : ''}"><span class="num">${open.length}</span><span>not finished, need a return visit</span></div>
    <div class="stat ${todayShort.length + tomProblems.length ? 'alarm' : ''}"><span class="num">${todayShort.length}<i> today</i> · ${tomProblems.length}<i> tomorrow</i></span><span>material problems</span></div>
  </section>
  <section class="attention">
    <div>
      <h2>Fix before the trucks load</h2>
      <ul class="list">${tomProblems.map(({ job, line }) => `<li><button type="button" data-job="${job.ext_id}"><span class="flag">${esc(flagText(line))}</span><span>${esc(line.item)}</span><small>${job.ext_id} · ${crewName(job.crew_id)} · tomorrow ${niceTime(job.start)}</small></button></li>`).join('') || '<li class="empty">Nothing short for tomorrow.</li>'}</ul>
    </div>
    <div>
      <h2>Not finished</h2>
      <ul class="list">${open.map((j) => `<li><button type="button" data-job="${j.ext_id}"><span class="flag">${esc(j.status_note || 'Not finished')}</span><span>${esc(j.community)} lot ${j.lot}, ${esc(j.kind.toLowerCase())}</span><small>${j.ext_id} · ${crewName(j.crew_id)} · ${j.date === state.today ? 'today' : 'yesterday'}</small></button></li>`).join('') || '<li class="empty">Every job so far is finished.</li>'}</ul>
    </div>
  </section>
  <section>
    <div class="section-head"><h2>Today by crew</h2><p>Sample day, partway through. Tap a job to see its material.</p></div>
    <div class="lanes">${state.crews.map((c) => {
      const jobs = today.filter((j) => j.crew_id === c.id);
      return `<div class="lane t-${c.trade}">
        <div class="lane-head"><h3>${c.name}</h3><p>${c.lead} · ${c.truck}</p><p class="progress">${jobs.filter((j) => j.status === 'completed').length} of ${jobs.length} done</p></div>
        <ul>${jobs.map((j) => `<li><button type="button" class="tag s-${j.status}" data-job="${j.ext_id}">
          <span class="tag-top"><b>${niceTime(j.start)}</b>${pill(j.status)}</span>
          <span class="tag-where">${esc(j.community)} lot ${j.lot}</span>
          <span class="tag-kind">${esc(j.kind)}</span>
          <span class="tag-foot"><span>${j.ext_id}</span>${matBadge(j)}</span></button></li>`).join('')}</ul></div>`;
    }).join('')}</div>
  </section>`;
}
function tickets() {
  const groups = ticketGroups(state);
  return `
  <div class="page-head">
    <div><p class="kicker">For ${niceDate(state.tomorrow)}</p><h1>Pick tickets by crew</h1><p>One download, one stack of paper. Print on regular Letter paper.</p></div>
    <button class="btn btn-amber" type="button" data-pdf="">Download all (PDF)</button>
  </div>
  ${groups.map((g) => `<section class="sheet">
    <div class="sheet-head"><div><h2>${g.crew.name}</h2><p>${g.crew.lead} · ${g.crew.truck} · ${g.jobs.length} jobs</p></div><button class="btn" type="button" data-pdf="${g.crew.id}">PDF for ${g.crew.name}</button></div>
    ${g.jobs.map((j) => `<div class="ticket">
      <div class="ticket-head"><b>${j.ext_id}</b><span>${esc(j.community)} lot ${j.lot} · ${esc(j.builder)}</span><time>${niceTime(j.start)} to ${niceTime(j.end)}</time></div>
      <p class="ticket-kind">${esc(j.kind)}</p>
      <ul>${j.lines.map((l) => `<li class="${lineState(l)}"><span class="box" aria-hidden="true"></span><b>${l.qty} ${l.unit}</b><span>${esc(l.item)}<small>${l.sku}</small>${lineState(l) === 'ready' ? '' : `<em>${esc(flagText(l))}</em>`}</span><span class="bin">Bin ${l.bin}</span></li>`).join('')}</ul>
    </div>`).join('')}
  </section>`).join('')}`;
}

function field() {
  const today = on(state.today);
  const jobs = today.filter((j) => j.crew_id === fieldCrew);
  return `
  <div class="page-head"><div><p class="kicker">What the installer sees on a phone</p><h1>Field check-in</h1><p>Mark a job and watch the office board change.</p></div></div>
  <div class="field">
    <section class="phone" aria-label="Installer phone view">
      <label class="pick">Your crew
        <select id="crewSelect">${state.crews.map((c) => `<option value="${c.id}" ${c.id === fieldCrew ? 'selected' : ''}>${c.name} (${c.lead})</option>`).join('')}</select>
      </label>
      ${jobs.map((j) => `<article class="visit s-${j.status}">
        <div class="tag-top"><b>${niceTime(j.start)}</b>${pill(j.status)}</div>
        <h2>${esc(j.community)} lot ${j.lot}</h2>
        <p>${esc(j.kind)} · ${j.ext_id}</p>
        ${j.status_note ? `<p class="said">${esc(j.status_note)}</p>` : ''}
        ${openForm === j.ext_id ? `<form data-incomplete="${j.ext_id}">
          <label>Why?<select name="reason">${state.reasons.map((r) => `<option>${r}</option>`).join('')}</select></label>
          <label>Note<textarea name="note" rows="2" maxlength="240">Sample note: two boxes short, finishing tomorrow morning.</textarea></label>
          <div class="two"><button class="btn btn-solid" type="submit">Send</button><button class="btn" type="button" data-cancel>Cancel</button></div>
        </form>` : `<div class="two">
          <button class="btn btn-done" type="button" data-done="${j.ext_id}" ${j.status === 'completed' ? 'disabled' : ''}>Done</button>
          <button class="btn" type="button" data-notdone="${j.ext_id}">Not finished</button>
        </div>`}
      </article>`).join('')}
    </section>
    <section class="office">
      <h2>What the office sees</h2>
      <p class="big">${today.filter((j) => j.status === 'completed').length} of ${today.length} done today</p>
      <ul class="crewbars">${state.crews.map((c) => {
        const cj = today.filter((j) => j.crew_id === c.id);
        return `<li class="${c.id === fieldCrew ? 'me' : ''}"><span>${c.name}</span><span class="cells">${cj.map((j) => `<i class="s-${j.status}" title="${j.ext_id}: ${STATUS_LABEL[j.status]}"></i>`).join('')}</span><span>${cj.filter((j) => j.status === 'completed').length}/${cj.length}</span></li>`;
      }).join('')}</ul>
      <p class="legend"><i class="s-completed"></i>Done <i class="s-in_progress"></i>On site <i class="s-scheduled"></i>Scheduled <i class="s-incomplete"></i>Not finished</p>
      <p>At 6:00 pm Central the day's recap goes to the office. You don't have to wait.</p>
      <button class="btn btn-solid" type="button" id="recapBtn">Send today's recap now</button>
      <p class="sim-tag">Simulated inbox: no email is sent</p>
    </section>
  </div>`;
}

function inbox() {
  const msg = state.inbox.find((m) => m.key === inboxKey) || state.inbox[0];
  const items = (list) => list.map((j) => `<li><b>${j.id}</b> ${esc(j.where)} · ${j.crew}${j.note ? `<br><span class="said">${esc(j.note)}</span>` : ''}</li>`).join('');
  return `
  <div class="page-head"><div><p class="kicker">Simulated: nothing is really emailed</p><h1>Office inbox</h1><p>The end-of-day recap lands here.</p></div></div>
  <div class="mail">
    <ul class="mail-list">${state.inbox.map((m) => `<li><button type="button" data-mail="${m.key}" class="${m === msg ? 'on' : ''}"><b>${esc(m.subject)}</b><small>${clock(m.at)} Central · Simulated</small></button></li>`).join('')}</ul>
    ${msg ? `<article class="mail-body">
      <p class="sim-tag">Simulated</p>
      <h2>${esc(msg.subject)}</h2>
      <p>To: the office</p>
      <h3>Not finished (${msg.body.incomplete.length})</h3>
      <ul>${items(msg.body.incomplete) || '<li>None.</li>'}</ul>
      <h3>No check-in yet (${msg.body.notReported.length})</h3>
      <ul>${items(msg.body.notReported) || '<li>Everyone reported.</li>'}</ul>
      ${msg.body.tomorrowProblems === null ? '' : `<h3>Tomorrow</h3><p>${msg.body.tomorrowProblems} material line(s) short or missing on tomorrow's pick tickets.</p>`}
    </article>` : '<p class="empty">No mail yet.</p>'}
  </div>`;
}

function how() {
  return `
  <div class="page-head"><div><p class="kicker">In plain words</p><h1>How it works</h1></div></div>
  <ol class="steps">
    <li><h2>It reads your job system</h2><p>Several times a day it copies the scheduled jobs, what each one needs and whether the material is in. It only reads. It never changes anything there.</p></li>
    <li><h2>It builds tomorrow's paperwork</h2><p>One pick ticket per job, grouped by crew, with short or missing material called out at the top.</p></li>
    <li><h2>The field reports back</h2><p>Installers tap Done or Not finished on a phone. The office board updates and a recap goes out at the end of the day.</p></li>
    <li><h2>When something breaks, you know</h2><p>If the job system stops answering, it tries three times, says so plainly, and keeps the last good data on screen with its age.</p></li>
  </ol>
  <p class="sim-note">In this demo the job system and the recap email are simulated. The database, sync, pick ticket PDF and check-ins are real and running.</p>
  <details><summary>Technical detail</summary>
    <ul>
      <li>One Cloudflare Worker with a D1 (SQLite) database.</li>
      <li>Paged reads with three tries and back-off. All pages must arrive before anything is written, and the write is a single transaction.</li>
      <li>Records are keyed by job number, so running a sync twice can't create duplicates.</li>
      <li>Scheduled syncs at 5 am, 11 am and 3 pm Central (standard time), recap at 6 pm.</li>
      <li>Every visitor gets a private copy, removed after a day without use.</li>
      <li><a href="/sim/jobsystem/v1/jobs?page=1" target="_blank" rel="noopener">See one page of the simulated job system's raw data</a></li>
    </ul>
  </details>`;
}

const SCREENS = { board, tickets, field, inbox, how };

function render(force) {
  const name = SCREENS[tab()] ? tab() : 'board';
  document.querySelectorAll('.tabs a').forEach((a) => (a.dataset.tab === name ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  $('#homeLink').href = state.links.home;
  $('#upworkLink').href = state.links.upwork;
  paintFreshness();
  paintPanel();
  const html = SCREENS[name]();
  // Skip the repaint when nothing changed, and never wipe a half-typed note during a background refresh.
  if (!force && (html === lastPaint || $('#main form'))) return;
  const focused = document.activeElement && $('#main').contains(document.activeElement) ? focusKey(document.activeElement) : null;
  $('#main').innerHTML = lastPaint = html;
  if (focused) $(focused, $('#main'))?.focus({ preventScroll: true });
}
function focusKey(el) {
  if (el.id) return '#' + el.id;
  const a = [...el.attributes].find((x) => x.name.startsWith('data-'));
  return a ? `[${a.name}="${a.value}"]` : null;
}

function showJob(id) {
  const j = state.jobs.find((x) => x.ext_id === id);
  const d = $('#jobDialog');
  d.innerHTML = `<form method="dialog"><div class="tag-top"><b>${j.ext_id}</b>${pill(j.status)}</div>
    <h2>${esc(j.community)} lot ${j.lot}</h2>
    <p>${esc(j.kind)} · ${esc(j.builder)}<br>${niceDate(j.date)}, ${niceTime(j.start)} to ${niceTime(j.end)} · ${crewName(j.crew_id)}</p>
    ${j.status_note ? `<p class="said">${esc(j.status_note)}</p>` : ''}
    <ul class="dlines">${j.lines.map((l) => `<li><b>${l.qty} ${l.unit}</b> ${esc(l.item)}<span class="mat mat-${lineState(l)}">${lineState(l) === 'ready' ? 'In warehouse' : esc(flagText(l))}</span></li>`).join('')}</ul>
    <button class="btn btn-solid">Close</button></form>`;
  d.showModal();
}

async function downloadPdf(crewId, btn) {
  const label = btn.textContent;
  btn.disabled = true; btn.textContent = 'Building PDF…';
  try {
    const [PDFLib, { buildPickTickets }] = await Promise.all([import('./vendor/pdf-lib.js'), import('./pickpdf.js')]);
    const bytes = await buildPickTickets(PDFLib, state, crewId || undefined);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    a.download = `pick-tickets-${state.tomorrow}${crewId ? '-' + crewName(crewId).toLowerCase().replace(/\s+/g, '-') : ''}.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    toPanelLog(`Pick ticket PDF built: ${a.download}`);
  } catch (e) {
    console.warn(e);
    alert('The PDF could not be built. Reload and try again.');
  }
  btn.disabled = false; btn.textContent = label;
}
const toPanelLog = (msg) => { state.events.unshift({ at: Date.now() + skew, level: 'good', msg }); paintPanel(); };

function openPanel(open) {
  $('#panel').hidden = !open;
  $('#panelBtn').setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('panel-open', open);
  if (open) $('#panelClose').focus({ preventScroll: true });
}

async function syncNow() {
  if (syncing) return;
  syncing = true;
  openPanel(true);
  paintFreshness();
  $('#log').innerHTML = '';
  try {
    const res = await fetch('/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (res.ok) {
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        const parts = buf.split('\n');
        buf = parts.pop();
        for (const p of parts) { const e = JSON.parse(p); if (!e.done) $('#log').insertAdjacentHTML('afterbegin', logLine(e)); }
      }
    }
  } finally {
    syncing = false;
    apply(await api('/api/state'));
  }
}

async function act(path, body) {
  try { apply(await api(path, body)); render(true); }
  catch (e) { alert(e.message); apply(await api('/api/state')); }
}

document.addEventListener('click', (e) => {
  const t = e.target.closest('button, a');
  if (!t) return;
  if (t.dataset.pdf !== undefined) downloadPdf(t.dataset.pdf, t);
  else if (t.dataset.job) showJob(t.dataset.job);
  else if (t.dataset.done) act('/api/checkin', { ext_id: t.dataset.done, status: 'completed' });
  else if (t.dataset.notdone) { openForm = t.dataset.notdone; render(true); $('#main form select').focus(); }
  else if (t.dataset.cancel !== undefined) { openForm = null; render(true); }
  else if (t.dataset.mail) { inboxKey = t.dataset.mail; render(true); }
  else if (t.id === 'recapBtn') act('/api/recap', {}).then(() => { inboxKey = null; location.hash = 'inbox'; });
});
document.addEventListener('submit', (e) => {
  const id = e.target.dataset.incomplete;
  if (!id) return;
  e.preventDefault();
  const f = new FormData(e.target);
  openForm = null;
  e.target.remove();
  act('/api/checkin', { ext_id: id, status: 'incomplete', reason: f.get('reason'), note: f.get('note') });
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'crewSelect') { fieldCrew = e.target.value; openForm = null; render(true); $('#crewSelect').focus(); }
  if (e.target.id === 'failSwitch') act('/api/jobsystem/fail', { on: e.target.checked });
});
$('#syncBtn').onclick = syncNow;
$('#panelSync').onclick = syncNow;
$('#panelBtn').onclick = () => openPanel($('#panel').hidden);
$('#panelClose').onclick = () => { openPanel(false); $('#panelBtn').focus(); };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#panel').hidden && !$('#jobDialog').open) { openPanel(false); $('#panelBtn').focus(); } });
$('#changeBtn').onclick = () => act('/api/jobsystem/change', {});
$('#resetBtn').onclick = async () => { openForm = null; inboxKey = null; fieldCrew = 'F1'; await act('/api/reset', {}); location.hash = 'board'; scrollTo(0, 0); };
addEventListener('hashchange', () => { openForm = null; if (state) { render(true); scrollTo(0, 0); } });

apply(await api('/api/state'));
setInterval(paintFreshness, 1000);
setInterval(async () => { if (!document.hidden && !syncing) apply(await api('/api/state').catch(() => state)); }, 5000);
document.addEventListener('visibilitychange', async () => { if (!document.hidden && !syncing) apply(await api('/api/state')); });
