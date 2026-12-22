// Builds the pick tickets as a real PDF on US Letter. Readable on a black-and-white printer.
import { ticketGroups, problemLines, flagText, niceDate, niceTime } from './shared.js';

const W = 612, H = 792, M = 40;

export async function buildPickTickets(PDFLib, state, crewId) {
  const { PDFDocument, StandardFonts, rgb } = PDFLib;
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.07, 0.07, 0.07), soft = rgb(0.38, 0.38, 0.38), rule = rgb(0.7, 0.7, 0.7), shade = rgb(0.92, 0.92, 0.92);
  const day = niceDate(state.tomorrow);
  let page, y;

  const text = (s, x, yy, size = 10, font = reg, color = ink) => page.drawText(String(s), { x, y: yy, size, font, color });
  const right = (s, x, yy, size, font = reg, color = ink) => text(s, x - font.widthOfTextAtSize(String(s), size), yy, size, font, color);
  const fit = (s, max, size, font = reg) => { s = String(s); while (font.widthOfTextAtSize(s, size) > max) s = s.slice(0, -4) + '...'; return s; };
  const line = (yy, t = 0.6, color = rule) => page.drawLine({ start: { x: M, y: yy }, end: { x: W - M, y: yy }, thickness: t, color });

  function newPage(title, sub) {
    page = doc.addPage([W, H]);
    text('LARKFIELD SURFACES  (sample business, demo data)', M, H - 34, 8, bold, soft);
    right(`Pick for ${day}`, W - M, H - 34, 9, bold);
    text(title, M, H - 62, 22, bold);
    text(sub, M, H - 78, 10, reg, soft);
    line(H - 88, 2, ink);
    y = H - 108;
  }

  const groups = ticketGroups(state, crewId);
  const jobs = groups.flatMap((g) => g.jobs);
  const problems = problemLines(jobs);

  if (!crewId) {
    newPage('Warehouse summary', `${jobs.length} jobs, ${groups.length} crews, ${problems.length} material problems`);
    text('Sort these out before the trucks load', M, y, 13, bold); y -= 20;
    if (!problems.length) { text('Nothing short. Everything for tomorrow is in the warehouse.', M, y, 11); y -= 18; }
    for (const { job, line: l } of problems) {
      const crew = state.crews.find((c) => c.id === job.crew_id);
      text(flagText(l), M, y, 11, bold);
      text(fit(`${l.sku}  ${l.item}  |  ${job.ext_id}  |  ${crew.name}  |  ${job.community} lot ${job.lot}`, W - M * 2, 9.5), M, y - 13, 9.5, reg, soft);
      line(y - 20); y -= 36;
    }
    y -= 12;
    text('Crews', M, y, 13, bold); y -= 20;
    for (const g of groups) {
      text(`${g.crew.name}  (${g.crew.lead}, ${g.crew.truck})`, M, y, 11);
      right(`${g.jobs.length} jobs`, W - M, y, 11); line(y - 7); y -= 22;
    }
  }

  for (const g of groups) {
    const title = `${g.crew.name}  -  ${g.crew.lead}`;
    const sub = `${g.crew.truck}  |  ${g.jobs.length} jobs`;
    newPage(title, sub);
    for (const job of g.jobs) {
      const need = 58 + job.lines.length * 22;
      if (y - need < 60) newPage(title, sub + '  (continued)');
      page.drawRectangle({ x: M, y: y - 6, width: W - M * 2, height: 22, color: shade });
      text(job.ext_id, M + 6, y, 12, bold);
      text(fit(`${job.community} lot ${job.lot}  |  ${job.builder}`, 310, 10), M + 92, y, 10);
      right(`${niceTime(job.start)} - ${niceTime(job.end)}`, W - M - 6, y, 10, bold);
      y -= 22;
      text(job.kind, M + 6, y, 10, reg, soft);
      y -= 14;
      text('PICKED', M, y, 7, bold, soft); text('QTY', M + 46, y, 7, bold, soft); text('ITEM', M + 112, y, 7, bold, soft); text('BIN', W - M - 34, y, 7, bold, soft);
      y -= 6; line(y);
      for (const l of job.lines) {
        y -= 16;
        const flag = flagText(l);
        page.drawRectangle({ x: M + 8, y: y - 3, width: 12, height: 12, borderColor: ink, borderWidth: 1 });
        text(`${l.qty} ${l.unit}`, M + 46, y, 11, bold);
        text(fit(`${l.item}  (${l.sku})`, 370, 10), M + 112, y, 10);
        text(l.bin, W - M - 34, y, 11, bold);
        if (flag) {
          y -= 16;
          page.drawRectangle({ x: M + 112, y: y - 4, width: bold.widthOfTextAtSize(flag, 10) + 12, height: 15, borderColor: ink, borderWidth: 1.6 });
          text(flag, M + 118, y, 10, bold);
        }
        y -= 6; line(y);
      }
      y -= 30;
    }
    text('Picked by: ______________________    Loaded by: ______________________', M, 40, 10);
  }

  const pages = doc.getPages();
  pages.forEach((p, i) => p.drawText(`Page ${i + 1} of ${pages.length}`, { x: W - M - 60, y: 22, size: 8, font: reg, color: soft }));
  doc.setTitle(`Pick tickets for ${day}`);
  return doc.save();
}
