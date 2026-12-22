// Small rules shared by the Worker (recap), the screens and the PDF, so they can't disagree.
export const shortDate = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
export function lineState(l) {
  if (l.received >= l.qty) return 'ready';
  return l.received > 0 ? 'short' : 'missing';
}
export function materialState(job) {
  const s = job.lines.map(lineState);
  return s.includes('missing') ? 'missing' : s.includes('short') ? 'short' : 'ready';
}
export function flagText(l) {
  const eta = l.eta ? `, due ${shortDate(l.eta)}` : '';
  if (lineState(l) === 'short') return `SHORT: have ${l.received} of ${l.qty}${eta}`;
  if (lineState(l) === 'missing') return `MISSING: none in warehouse${eta}`;
  return '';
}
export const STATUS_LABEL = { scheduled: 'Scheduled', in_progress: 'On site', completed: 'Done', incomplete: 'Not finished' };
export const niceDate = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
export const niceTime = (hm) => { const [h, m] = hm.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')}${h < 12 ? 'a' : 'p'}`; };

// Tomorrow's jobs grouped by crew, in start-time order. This is what a pick ticket prints.
export function ticketGroups(state, crewId) {
  return state.crews
    .filter((c) => !crewId || c.id === crewId)
    .map((crew) => ({ crew, jobs: state.jobs.filter((j) => j.date === state.tomorrow && j.crew_id === crew.id).sort((a, b) => a.start.localeCompare(b.start)) }))
    .filter((g) => g.jobs.length);
}
export function problemLines(jobs) {
  return jobs.flatMap((job) => job.lines.filter((l) => lineState(l) !== 'ready').map((line) => ({ job, line })));
}
