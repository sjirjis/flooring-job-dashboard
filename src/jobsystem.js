// SIMULATED JOB SYSTEM. Stands in for the installer's job/ordering software.
// It is read-only to the sync (GET only). Its data is made up and generated from the date.
import { centralDate } from './time.js';

export const PAGE_SIZE = 10;

export const CREWS = [
  { id: 'F1', name: 'Flooring 1', lead: 'Marco', truck: 'Truck 4', trade: 'floor' },
  { id: 'F2', name: 'Flooring 2', lead: 'Dee', truck: 'Truck 7', trade: 'floor' },
  { id: 'C1', name: 'Cabinets 1', lead: 'Andre', truck: 'Box truck 2', trade: 'cab' },
  { id: 'C2', name: 'Cabinets 2', lead: 'Luis', truck: 'Box truck 5', trade: 'cab' },
  { id: 'T1', name: 'Countertops', lead: 'Priya', truck: 'Slab truck 1', trade: 'top' },
];

const BUILDERS = [['Northmoor Homes', 'Cedar Run', 'Alder Falls'], ['Pennyroyal Builders', 'Stonefield', 'Marrow Creek'], ['Osprey Point Homes', 'Lantern Hill', 'Fallow Bend']];
// Each kind of job lists the parts it uses, main material first.
const KINDS = {
  floor: [['Vinyl plank, main floor', 'LVP-OAK7 TRM-QR ADH-4G'], ['Carpet, bedrooms and stairs', 'CPT-GRY PAD-8LB TCK-04'], ['Tile, baths and laundry', 'TIL-1224 THN-50 GRT-SND'], ['Vinyl plank, whole house', 'LVP-OAK7 TRM-QR ADH-4G']],
  cab: [['Kitchen cabinets', 'CAB-B36 CAB-W30 CAB-SB33 HDW-PL5 PNL-END'], ['Bath vanities', 'VAN-48 HDW-PL5'], ['Kitchen and bath cabinets', 'CAB-B36 CAB-W30 CAB-SB33 VAN-48 HDW-PL5'], ['Laundry cabinets', 'CAB-W30 CAB-B36 HDW-PL5']],
  top: [['Quartz kitchen tops', 'QTZ-WHT SNK-UM30 BSP-4IN ADH-EPX'], ['Bath vanity tops', 'QTZ-WHT SNK-BTH BSP-4IN'], ['Granite island and perimeter', 'GRN-ASH SNK-UM30 ADH-EPX'], ['Laundry and bath tops', 'QTZ-WHT BSP-4IN ADH-EPX']],
};
// sku: item, unit, warehouse bin, min qty, max qty
const PARTS = {
  'LVP-OAK7': ['Vinyl plank, weathered oak 7in', 'box', 'A-12', 18, 46], 'TRM-QR': ['Quarter round, white 8ft', 'pc', 'M-01', 10, 34], 'ADH-4G': ['Flooring adhesive 4 gal', 'pail', 'D-02', 1, 3],
  'CPT-GRY': ['Carpet, pebble gray', 'sq yd', 'R-03', 40, 95], 'PAD-8LB': ['Carpet pad 8 lb', 'roll', 'R-09', 2, 5], 'TCK-04': ['Tack strip 4ft bundle', 'ea', 'M-06', 2, 5],
  'TIL-1224': ['Porcelain tile 12x24, sand', 'box', 'B-04', 8, 22], 'THN-50': ['Thinset mortar 50 lb', 'bag', 'D-08', 3, 8], 'GRT-SND': ['Sanded grout 25 lb', 'bag', 'D-09', 1, 3],
  'CAB-B36': ['Base cabinet 36in, shaker white', 'ea', 'K-02', 2, 5], 'CAB-W30': ['Wall cabinet 30in, shaker white', 'ea', 'K-05', 3, 8], 'CAB-SB33': ['Sink base 33in, shaker white', 'ea', 'K-07', 1, 2],
  'VAN-48': ['Vanity 48in, slate', 'ea', 'K-11', 1, 3], 'HDW-PL5': ['Bar pull 5in, matte black', 'ea', 'H-01', 14, 38], 'PNL-END': ['Finished end panel', 'ea', 'K-14', 2, 4],
  'QTZ-WHT': ['Quartz slab piece, arctic white', 'pc', 'S-02', 2, 5], 'GRN-ASH': ['Granite slab piece, ash', 'pc', 'S-06', 2, 4], 'SNK-UM30': ['Undermount sink 30in', 'ea', 'P-03', 1, 2],
  'SNK-BTH': ['Oval vanity sink', 'ea', 'P-05', 1, 3], 'BSP-4IN': ['Backsplash strip 4in', 'pc', 'S-09', 2, 6], 'ADH-EPX': ['Color-match epoxy kit', 'kit', 'D-05', 1, 2],
};
const SLOTS = [['07:00', '09:30'], ['09:45', '12:00'], ['12:45', '14:45'], ['15:00', '17:00']];
const PER_CREW = [4, 4, 3, 3, 3];
const TODAY_PATTERN = [['completed', 'completed', 'in_progress', 'scheduled'], ['completed', 'in_progress', 'scheduled', 'scheduled'], ['completed', 'incomplete', 'scheduled'], ['completed', 'in_progress', 'scheduled'], ['completed', 'completed', 'in_progress']];

function rng(seed) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Jobs for one calendar date. `rel` is -1 yesterday, 0 today, 1 tomorrow.
function dayJobs(date, rel) {
  const r = rng(date);
  const int = (a, b) => a + Math.floor(r() * (b - a + 1));
  const jobs = [];
  let n = 0;
  CREWS.forEach((crew, c) => {
    for (let s = 0; s < PER_CREW[c]; s++) {
      n++;
      const [builder, ...places] = BUILDERS[int(0, 2)];
      const [kind, skus] = KINDS[crew.trade][int(0, 3)];
      let status = 'scheduled';
      if (rel === 0) status = TODAY_PATTERN[c][s];
      if (rel < 0) status = (c === 0 && s === 3) || (c === 3 && s === 2) ? 'incomplete' : 'completed';
      jobs.push({
        ext_id: `LS-${date.slice(5, 7)}${date.slice(8)}-${String(n).padStart(2, '0')}`,
        date, start: SLOTS[s][0], end: SLOTS[s][1], crew_id: crew.id,
        builder, community: places[int(0, 1)], lot: int(2, 88),
        kind, status,
        status_note: status === 'incomplete' ? (rel === 0 ? 'Waiting on material' : 'Trim not finished') : '',
        lines: skus.split(' ').map((sku) => { const [item, unit, bin, lo, hi] = PARTS[sku]; const qty = int(lo, hi); return { sku, item, unit, bin, qty, received: qty, eta: '' }; }),
      });
    }
  });
  // Planted material problems, so there is always something to catch.
  const soon = centralDate(rel + 2);
  const short = (j, l = 0) => { const x = jobs[j].lines[l]; x.received = Math.max(1, Math.floor(x.qty * 0.6)); if (x.received >= x.qty) x.received = x.qty - 1; x.eta = soon; };
  const missing = (j, l = 0) => { const x = jobs[j].lines[l]; x.received = 0; x.eta = soon; };
  if (rel === 1) { short(1); missing(9, 1); short(14); }
  if (rel === 0) { missing(9); short(6, 1); }
  return jobs;
}

// "Office changes": edits made inside the job system after the last sync.
export const OFFICE_CHANGES = [
  { label: 'Missing material for tomorrow was received into the warehouse', apply: (t) => { const l = t[9].lines[1]; l.received = l.qty; l.eta = ''; } },
  { label: 'A builder added square footage to a tomorrow job', apply: (t) => { const l = t[0].lines[0]; l.qty += 4; l.received += 4; } },
  { label: 'A tomorrow job was moved to another crew', apply: (t) => { Object.assign(t[3], { crew_id: 'F2', start: '17:00', end: '18:00' }); } },
  { label: 'A same-day add-on was booked for tomorrow', apply: (t) => { t.push({ ...t[4], ext_id: t[4].ext_id.slice(0, -2) + '90', start: '17:15', end: '18:00', lot: 91, kind: 'Add-on: laundry room vinyl', lines: [{ sku: 'LVP-OAK7', item: 'Vinyl plank, weathered oak 7in', unit: 'box', bin: 'A-12', qty: 6, received: 6, eta: '' }] }); } },
];

export function allJobs(changes = 0, now = new Date()) {
  const days = [-1, 0, 1].map((rel) => dayJobs(centralDate(rel, now), rel));
  OFFICE_CHANGES.slice(0, changes).forEach((c) => c.apply(days[2]));
  return days.flat();
}

// HTTP-style handler. `state` is this visitor's simulated switches. `fast` skips the fake slowness.
export async function handleJobSystem(request, state, { fast = false } = {}) {
  if (request.method !== 'GET') return Response.json({ error: 'This job system accepts reads only.' }, { status: 405 });
  if (state.fail_mode) return Response.json({ error: 'Service unavailable' }, { status: 503 });
  const page = Math.max(1, parseInt(new URL(request.url).searchParams.get('page') || '1', 10) || 1);
  const jobs = allJobs(state.office_changes);
  const pages = Math.ceil(jobs.length / PAGE_SIZE);
  const slow = page === 3;
  if (!fast) await new Promise((r) => setTimeout(r, slow ? 1600 : 120));
  return Response.json({ simulated: true, page, pages, total: jobs.length, jobs: jobs.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE) });
}
