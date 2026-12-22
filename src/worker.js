import { tourVideo } from './tour-video.js';
import { CREWS, OFFICE_CHANGES, handleJobSystem } from './jobsystem.js';
import { runSync, logEvent } from './sync.js';
import { centralDate, TZ } from './time.js';
import { materialState, niceDate, problemLines, STATUS_LABEL } from '../public/shared.js';

const MAX_SANDBOXES = 300;
const REASONS = ['Waiting on material', 'Site not ready', 'Damaged item', 'Ran out of time'];
const TABLES = ['jobs', 'lines', 'checkins', 'events', 'inbox'];

const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
const cookieSid = (req) => /(?:^|;\s*)sid=([0-9a-f-]{36})/.exec(req.headers.get('Cookie') || '')?.[1];

async function deleteSandboxes(env, where, ...binds) {
  await env.DB.batch([
    ...TABLES.map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE sandbox_id IN (SELECT id FROM sandboxes WHERE ${where})`).bind(...binds)),
    env.DB.prepare(`DELETE FROM sandboxes WHERE ${where}`).bind(...binds),
  ]);
}

// A new visitor gets a private copy, filled by a real first sync (no artificial slowness).
async function createSandbox(env, sid) {
  const now = Date.now();
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM sandboxes').first('n');
  if (count >= MAX_SANDBOXES) await deleteSandboxes(env, 'id IN (SELECT id FROM sandboxes ORDER BY last_seen LIMIT 20)');
  await env.DB.prepare('INSERT OR IGNORE INTO sandboxes (id, created_at, last_seen) VALUES (?1, ?2, ?2)').bind(sid, now).run();
  await runSync(env, sid, 'First', { fast: true });
  await sendRecap(env, sid, centralDate(-1), true);
}

async function loadJobs(env, sid) {
  const [jobs, lines, checkins] = await env.DB.batch([
    env.DB.prepare('SELECT ext_id, data FROM jobs WHERE sandbox_id = ?1').bind(sid),
    env.DB.prepare('SELECT ext_id, data FROM lines WHERE sandbox_id = ?1 ORDER BY ext_id, line_no').bind(sid),
    env.DB.prepare('SELECT ext_id, status, reason, note, at FROM checkins WHERE sandbox_id = ?1').bind(sid),
  ]);
  const linesBy = {}, checkBy = {};
  for (const l of lines.results) (linesBy[l.ext_id] ||= []).push(JSON.parse(l.data));
  for (const c of checkins.results) checkBy[c.ext_id] = c;
  return jobs.results.map((row) => {
    const job = JSON.parse(row.data);
    const c = checkBy[row.ext_id];
    // A field check-in wins over the job system's status, and survives re-syncs.
    if (c) Object.assign(job, { status: c.status, status_note: [c.reason, c.note].filter(Boolean).join(': '), checked_in_at: c.at });
    job.lines = linesBy[row.ext_id] || [];
    return job;
  }).sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.ext_id.localeCompare(b.ext_id));
}

async function sendRecap(env, sid, date, quiet = false) {
  const jobs = await loadJobs(env, sid);
  const day = jobs.filter((j) => j.date === date);
  if (!day.length) return;
  const brief = (j) => ({ id: j.ext_id, where: `${j.community} lot ${j.lot}`, crew: CREWS.find((c) => c.id === j.crew_id).name, note: j.status_note, status: STATUS_LABEL[j.status] });
  const done = day.filter((j) => j.status === 'completed');
  const open = day.filter((j) => j.status !== 'completed');
  const body = {
    date, total: day.length, done: done.length,
    incomplete: open.filter((j) => j.status === 'incomplete').map(brief),
    notReported: open.filter((j) => j.status !== 'incomplete').map(brief),
    tomorrowProblems: date === centralDate(0) ? problemLines(jobs.filter((j) => j.date === centralDate(1))).length : null,
  };
  const subject = `End of day, ${niceDate(date)}: ${done.length} of ${day.length} jobs done`;
  await env.DB.prepare(`INSERT INTO inbox (sandbox_id, key, at, subject, body) VALUES (?1, ?2, ?3, ?4, ?5)
    ON CONFLICT (sandbox_id, key) DO UPDATE SET at = excluded.at, subject = excluded.subject, body = excluded.body`)
    .bind(sid, 'recap-' + date, Date.now(), subject, JSON.stringify(body)).run();
  if (!quiet) await logEvent(env, sid, 'good', 'End-of-day recap put in the simulated inbox. No email was sent.');
}

async function stateFor(env, sid) {
  const sb = await env.DB.prepare('SELECT * FROM sandboxes WHERE id = ?1').bind(sid).first();
  const [events, inbox] = await env.DB.batch([
    env.DB.prepare('SELECT at, level, msg FROM events WHERE sandbox_id = ?1 ORDER BY id DESC LIMIT 60').bind(sid),
    env.DB.prepare('SELECT key, at, subject, body FROM inbox WHERE sandbox_id = ?1 ORDER BY at DESC').bind(sid),
  ]);
  return {
    today: centralDate(0), tomorrow: centralDate(1), timezone: TZ, serverNow: Date.now(),
    sync: { state: sb.last_state, lastOk: sb.last_ok, lastTry: sb.last_try, failMode: !!sb.fail_mode },
    officeChanges: { done: sb.office_changes, total: OFFICE_CHANGES.length, last: OFFICE_CHANGES[sb.office_changes - 1]?.label || '' },
    crews: CREWS, reasons: REASONS,
    jobs: await loadJobs(env, sid),
    events: events.results,
    inbox: inbox.results.map((m) => ({ ...m, body: JSON.parse(m.body) })),
    links: { home: env.HOMEPAGE_URL, upwork: env.UPWORK_URL },
  };
}

function syncStream(env, ctx, sid) {
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const enc = new TextEncoder();
  const emit = (e) => { writer.write(enc.encode(JSON.stringify(e) + '\n')).catch(() => {}); };
  ctx.waitUntil(
    runSync(env, sid, 'Manual', { emit })
      .then((result) => emit({ done: true, ...result }))
      .catch((err) => { console.error(err); emit({ done: true, ok: false }); })
      .finally(() => writer.close().catch(() => {})),
  );
  return new Response(readable, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' } });
}

async function handle(request, env, ctx) {
  const url = new URL(request.url);
  let sid = cookieSid(request);
  const known = sid && (await env.DB.prepare('UPDATE sandboxes SET last_seen = ?2 WHERE id = ?1 RETURNING id').bind(sid, Date.now()).first());
  let setCookie;
  if (!known) {
    // Only the first screen load creates a private copy. Anything else must already have one.
    if (!(request.method === 'GET' && url.pathname === '/api/state')) return json({ error: 'Your demo session ended. Reload the page.' }, 401);
    sid = crypto.randomUUID();
    await createSandbox(env, sid);
    setCookie = `sid=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400${url.protocol === 'https:' ? '; Secure' : ''}`;
  }

  if (url.pathname.startsWith('/sim/jobsystem/')) {
    const state = await env.DB.prepare('SELECT fail_mode, office_changes FROM sandboxes WHERE id = ?1').bind(sid).first();
    return handleJobSystem(request, state);
  }
  if (request.method === 'GET' && url.pathname === '/api/state') return json(await stateFor(env, sid), 200, setCookie ? { 'Set-Cookie': setCookie } : {});
  if (request.method !== 'POST') return json({ error: 'Not found' }, 404);

  // Changes must come from this site's own pages.
  const origin = request.headers.get('Origin');
  if (origin && new URL(origin).host !== url.host) return json({ error: 'Not allowed' }, 403);
  const body = await request.json().catch(() => ({}));

  switch (url.pathname) {
    case '/api/sync':
      return syncStream(env, ctx, sid);
    case '/api/jobsystem/fail':
      await env.DB.prepare('UPDATE sandboxes SET fail_mode = ?2 WHERE id = ?1').bind(sid, body.on ? 1 : 0).run();
      await logEvent(env, sid, body.on ? 'warn' : 'info', body.on ? 'Test switch ON: the simulated job system will now fail.' : 'Test switch OFF: the simulated job system is healthy again.');
      break;
    case '/api/jobsystem/change': {
      const row = await env.DB.prepare('UPDATE sandboxes SET office_changes = office_changes + 1 WHERE id = ?1 AND office_changes < ?2 RETURNING office_changes').bind(sid, OFFICE_CHANGES.length).first();
      if (row) await logEvent(env, sid, 'info', `In the job system: ${OFFICE_CHANGES[row.office_changes - 1].label}. Not on our board until the next sync.`);
      break;
    }
    case '/api/checkin': {
      const { ext_id, status } = body;
      if (!['completed', 'incomplete'].includes(status)) return json({ error: 'Pick Done or Not finished.' }, 400);
      const job = await env.DB.prepare('SELECT ext_id FROM jobs WHERE sandbox_id = ?1 AND ext_id = ?2 AND date = ?3').bind(sid, String(ext_id), centralDate(0)).first();
      if (!job) return json({ error: 'That job is not on today’s schedule.' }, 404);
      const reason = status === 'incomplete' && REASONS.includes(body.reason) ? body.reason : '';
      const note = String(body.note || '').trim().slice(0, 240);
      await env.DB.prepare('INSERT OR REPLACE INTO checkins (sandbox_id, ext_id, status, reason, note, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(sid, job.ext_id, status, reason, note, Date.now()).run();
      await logEvent(env, sid, 'good', `Field check-in: ${job.ext_id} marked ${STATUS_LABEL[status].toLowerCase()}. Office board updated.`);
      break;
    }
    case '/api/recap':
      await sendRecap(env, sid, centralDate(0));
      break;
    case '/api/reset':
      await deleteSandboxes(env, 'id = ?1', sid);
      await createSandbox(env, sid);
      break;
    default:
      return json({ error: 'Not found' }, 404);
  }
  return json(await stateFor(env, sid));
}

export default {
  async fetch(request, env, ctx) {
    if (new URL(request.url).pathname === '/tour.mp4') return tourVideo(request, env.ASSETS);
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith('/api/') && !pathname.startsWith('/sim/')) return env.ASSETS.fetch(request);
    try {
      return await handle(request, env, ctx);
    } catch (err) {
      console.error(err);
      return json({ error: 'Something went wrong in the demo. Try again.' }, 500);
    }
  },

  // Runs hourly. UTC 11, 17 and 21 = 5am, 11am and 3pm Central (standard time); 0 = 6pm recap.
  async scheduled(event, env) {
    await deleteSandboxes(env, 'last_seen < ?1', Date.now() - Number(env.SANDBOX_TTL_SECONDS) * 1000);
    const hour = new Date(event.scheduledTime).getUTCHours();
    if (![0, 11, 17, 21].includes(hour)) return;
    // Only the most recently used copies, to stay inside free-tier limits.
    const { results } = await env.DB.prepare('SELECT id FROM sandboxes ORDER BY last_seen DESC LIMIT 3').all();
    for (const { id } of results) {
      if (hour === 0) await sendRecap(env, id, centralDate(0));
      else await runSync(env, id, 'Scheduled', { fast: true });
    }
  },
};
