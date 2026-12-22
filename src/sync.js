// Sync: reads every page from the job system, then applies the result in one transaction.
// Jobs are keyed by (visitor, job number), so running it again can never duplicate anything.
import { handleJobSystem } from './jobsystem.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const KEEP_EVENTS = 80;

export async function logEvent(env, sid, level, msg, emit) {
  const at = Date.now();
  await env.DB.prepare('INSERT INTO events (sandbox_id, at, level, msg) VALUES (?1, ?2, ?3, ?4)').bind(sid, at, level, msg).run();
  emit?.({ at, level, msg });
}

async function fetchPage(env, sid, page, opts, log) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    // Read the switch fresh each try, so flipping it mid-sync behaves like a real outage.
    const state = await env.DB.prepare('SELECT fail_mode, office_changes FROM sandboxes WHERE id = ?1').bind(sid).first();
    const started = Date.now();
    const res = await handleJobSystem(new Request(`https://jobsystem.invalid/v1/jobs?page=${page}`), state, opts);
    if (res.ok) {
      const took = Date.now() - started;
      if (took > 1000) await log('warn', `Page ${page} was slow to answer (${(took / 1000).toFixed(1)} s). Waited for it.`);
      return res.json();
    }
    await log('error', `Job system did not answer (error ${res.status}), try ${attempt} of 3.`);
    if (attempt < 3) await wait(opts.fast ? 0 : attempt * 800);
  }
  return null;
}

export async function runSync(env, sid, trigger, { fast = false, emit } = {}) {
  const log = (level, msg) => logEvent(env, sid, level, msg, emit);
  const before = await env.DB.prepare('SELECT last_state FROM sandboxes WHERE id = ?1').bind(sid).first();
  await log('info', `${trigger} sync started. Reading from the simulated job system.`);

  const jobs = [];
  for (let page = 1, pages = 1; page <= pages; page++) {
    const body = await fetchPage(env, sid, page, { fast }, log);
    if (!body) {
      await env.DB.prepare("UPDATE sandboxes SET last_state = 'failed', last_try = ?2 WHERE id = ?1").bind(sid, Date.now()).run();
      await log('error', 'Sync failed. Nothing was changed. The screen keeps the last good data.');
      return { ok: false };
    }
    pages = body.pages;
    jobs.push(...body.jobs);
    await log('info', `Read page ${page} of ${pages} (${body.jobs.length} jobs).`);
  }

  const [oldJobs, oldLines] = await env.DB.batch([
    env.DB.prepare('SELECT ext_id, data FROM jobs WHERE sandbox_id = ?1').bind(sid),
    env.DB.prepare('SELECT ext_id, data FROM lines WHERE sandbox_id = ?1 ORDER BY ext_id, line_no').bind(sid),
  ]);
  const linesBy = {};
  for (const l of oldLines.results) (linesBy[l.ext_id] ||= []).push(l.data);
  const old = new Map(oldJobs.results.map((j) => [j.ext_id, j.data + '|' + (linesBy[j.ext_id] || []).join('')]));

  const changed = [];
  let added = 0, updated = 0, unchanged = 0;
  for (const { lines, ...job } of jobs) {
    const data = JSON.stringify(job);
    const lineData = lines.map((l) => JSON.stringify(l));
    const prev = old.get(job.ext_id);
    old.delete(job.ext_id);
    if (prev === data + '|' + lineData.join('')) { unchanged++; continue; }
    prev === undefined ? added++ : updated++;
    changed.push({ ext_id: job.ext_id, date: job.date, data, lines: lineData });
  }
  const gone = [...old.keys()];
  const payload = JSON.stringify(changed);
  const now = Date.now();
  const touched = JSON.stringify([...changed.map((c) => c.ext_id), ...gone]);

  await env.DB.batch([
    env.DB.prepare('DELETE FROM lines WHERE sandbox_id = ?1 AND ext_id IN (SELECT value FROM json_each(?2))').bind(sid, touched),
    env.DB.prepare('DELETE FROM jobs WHERE sandbox_id = ?1 AND ext_id IN (SELECT value FROM json_each(?2))').bind(sid, JSON.stringify(gone)),
    env.DB.prepare(`INSERT INTO jobs (sandbox_id, ext_id, date, data, updated_at)
      SELECT ?1, value ->> 'ext_id', value ->> 'date', value ->> 'data', ?3 FROM json_each(?2) WHERE true
      ON CONFLICT (sandbox_id, ext_id) DO UPDATE SET date = excluded.date, data = excluded.data, updated_at = excluded.updated_at`).bind(sid, payload, now),
    env.DB.prepare(`INSERT OR REPLACE INTO lines (sandbox_id, ext_id, line_no, data)
      SELECT ?1, j.value ->> 'ext_id', l.key, l.value FROM json_each(?2) j, json_each(j.value, '$.lines') l`).bind(sid, payload),
    env.DB.prepare("UPDATE sandboxes SET last_ok = ?2, last_try = ?2, last_state = 'ok' WHERE id = ?1").bind(sid, now),
  ]);

  if (before?.last_state === 'failed') await log('good', 'Recovered. The job system is answering again.');
  await log('good', `${jobs.length} jobs checked: ${added} new, ${updated} updated, ${unchanged} unchanged${gone.length ? `, ${gone.length} dropped off` : ''}. No duplicates.`);
  await log('good', "Tomorrow's pick tickets are up to date.");
  await env.DB.prepare('DELETE FROM events WHERE sandbox_id = ?1 AND id <= (SELECT id FROM events WHERE sandbox_id = ?1 ORDER BY id DESC LIMIT 1 OFFSET ?2)').bind(sid, KEEP_EVENTS).run();
  return { ok: true, added, updated, unchanged, removed: gone.length, total: jobs.length };
}
