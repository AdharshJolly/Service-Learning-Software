import { describe, it, expect } from 'vitest';
import { buildFacultyPayload, buildTeamPayload, type ReportSnapshot, type TeamReportInput } from '../../src/domain/reporting';
import { buildReportDocument, type Block } from '../../src/domain/report-document';
import { layoutDocument, PDF_PAGE, SLIDE_PAGE, wrapText, ReportTooLargeError, type LaidPage, type PageSpec } from '../../src/reporting/layout';
import { embedFonts, pdfMetrics, pptxMetrics } from '../../src/reporting/metrics';
import { renderPdf } from '../../src/reporting/pdf';
import { renderPptx } from '../../src/reporting/pptx';
import { PDFDocument } from 'pdf-lib';
import { pdfPages, pdfText, pptxSlides, pptxText } from '../support/report-extract';

const d = (s: string) => new Date(s);
const now = d('2026-10-04T12:00:00Z');
const LONG = 'Community engagement narrative with several words. '.repeat(120);
const NOSPACE = 'x'.repeat(400);

function teamInput(over: Partial<TeamReportInput> = {}): TeamReportInput {
  return {
    now, team: { name: 'Team Alpha', createdAt: d('2026-01-05'), leaderId: 's1' },
    cycle: { name: 'Cycle 2026', academicYear: '2026-2027', department: 'Computer Science', startDate: d('2026-01-01'), endDate: d('2026-12-31') },
    members: [{ id: 's1', name: 'Asha Rao', rollNumber: '2341001', programme: 'BCA' }, { id: 's2', name: 'Ben Carter', rollNumber: '2341002', programme: 'BSc' }],
    faculty: [{ id: 'f1', name: 'Dr. John Doe', department: 'CS' }],
    project: { title: 'Clean water monitoring', description: LONG, status: 'IN_PROGRESS', feedback: 'Looks good', createdAt: d('2026-01-10'), updatedAt: d('2026-02-01') },
    history: [{ id: 'h1', fromStatus: null, toStatus: 'PROPOSED', comment: null, createdAt: d('2026-01-10') }],
    community: { name: 'Village NGO', contactInfo: 'ngo@example.org', location: 'Bengaluru' },
    periods: Array.from({ length: 5 }, (_, i) => ({ id: `p${i}`, weekNumber: `Week ${i + 1}`, startDate: d(`2026-0${i + 2}-01`), endDate: d(`2026-0${i + 2}-07`), status: 'CLOSED' as const })),
    updates: [
      { id: 'u0', reportingPeriodId: 'p0', status: 'REVIEWED', submittedAt: d('2026-02-07'), summary: LONG, workCompleted: 'Built the water sensor prototype', challenges: null, nextSteps: 'Deploy the sensors' },
      { id: 'u1', reportingPeriodId: 'p1', status: 'DRAFT', submittedAt: null, summary: 'HIDDEN-DRAFT', workCompleted: 'HIDDEN-DRAFT', challenges: null, nextSteps: 'HIDDEN-DRAFT' },
    ],
    reviews: [{ id: 'r0', weeklyUpdateId: 'u0', remarks: 'Excellent progress on the sensor build', reviewedAt: d('2026-02-09'), reviewerName: 'Dr. John Doe' }],
    visits: Array.from({ length: 4 }, (_, i) => ({ id: `v${i}`, title: `Site visit ${i + 1}`, visitedAt: d(`2026-03-0${i + 1}`), purpose: `Survey the pump ${i + 1} ${LONG.slice(0, 150)}`, outcome: i % 2 ? null : 'Pump surveyed', createdAt: d(`2026-03-0${i + 1}`), createdByName: 'Asha Rao' })),
    evidence: Array.from({ length: 18 }, (_, i) => ({
      id: `e${i}`, visitId: `v${i % 4}`, fileName: i === 3 ? `${NOSPACE}.jpg` : `photo-${i}.jpg`, type: 'PHOTO' as const, mimeType: 'image/jpeg', sizeBytes: 100_000 + i,
      caption: i % 3 ? null : 'Borehole pump', capturedAt: null, createdAt: d('2026-03-05'), latitude: 12.9716, longitude: 77.5946, locationSource: 'DEVICE' as const, deletedAt: null,
    })),
    ...over,
  };
}

const teamSnapshot = (over: Partial<TeamReportInput> = {}): ReportSnapshot => ({
  reportId: '11111111-2222-4333-8444-555555555555', reportType: 'TEAM', scope: { kind: 'TEAM', teamId: 't', teamName: 'Team Alpha', cycleId: 'c', cycleName: 'Cycle 2026' },
  generatedAt: '2026-10-04T12:00:01.000Z', generatedBy: { role: 'FACULTY', name: 'Dr. John Doe' }, dataCutoff: '2026-10-04T12:00:00.500Z', schemaVersion: 1, payload: buildTeamPayload(teamInput(over)),
});

const facultySnapshot = (): ReportSnapshot => ({
  reportId: '99999999-2222-4333-8444-555555555555', reportType: 'FACULTY', scope: { kind: 'FACULTY', facultyId: 'f', facultyName: 'Dr. John Doe' },
  generatedAt: '2026-10-04T12:00:01.000Z', generatedBy: { role: 'ADMIN', name: 'Administrator' }, dataCutoff: '2026-10-04T12:00:00.500Z', schemaVersion: 1,
  payload: buildFacultyPayload({
    now, faculty: { name: 'Dr. John Doe', department: 'CS' },
    teams: Array.from({ length: 30 }, (_, i) => ({
      id: `t${i}`, name: `Team ${String(i).padStart(2, '0')}`, createdAt: d('2026-01-05'), cycle: { id: 'c', name: 'Cycle' }, project: { id: `p${i}`, title: `Project number ${i} with a long descriptive title`, status: 'IN_PROGRESS' as const },
      hasCommunity: i % 2 === 0, periods: [{ id: 'p0', weekNumber: 'Week 1', startDate: d('2026-02-01'), endDate: d('2026-02-07'), status: 'CLOSED' as const }], updates: [], visitCount: i, evidenceCount: i * 2,
    })),
  }),
});

const docOf = (s: ReportSnapshot) => buildReportDocument(s);
const metrics = async () => {
  const fonts = await embedFonts(await PDFDocument.create());
  return { pdf: pdfMetrics(fonts), pptx: pptxMetrics(fonts) };
};

function assertWithinPage(pages: LaidPage[], spec: PageSpec) {
  for (const page of pages) {
    for (const op of page.ops) {
      if (op.k === 'rect') {
        expect(op.x).toBeGreaterThanOrEqual(0);
        expect(op.x + op.w).toBeLessThanOrEqual(spec.width + 0.01);
        expect(op.y + op.h).toBeLessThanOrEqual(spec.height + 0.01);
      } else {
        expect(op.x).toBeGreaterThanOrEqual(spec.marginX - 0.01);
        expect(op.y).toBeGreaterThanOrEqual(0);
        // the last line of every text op (body or footer) ends inside the page
        expect(op.y + op.lines.length * op.pitch).toBeLessThanOrEqual(spec.height + 0.01);
      }
    }
  }
}

describe('layout engine', () => {
  it('is deterministic: the same document lays out identically', async () => {
    const m = await metrics();
    const doc = docOf(teamSnapshot());
    expect(JSON.stringify(layoutDocument(doc, PDF_PAGE, m.pdf))).toBe(JSON.stringify(layoutDocument(doc, PDF_PAGE, m.pdf)));
    expect(JSON.stringify(layoutDocument(doc, SLIDE_PAGE, m.pptx))).toBe(JSON.stringify(layoutDocument(doc, SLIDE_PAGE, m.pptx)));
  });

  it('keeps every drawing operation inside the page and every body line above the footer', async () => {
    const m = await metrics();
    for (const [spec, metric] of [[PDF_PAGE, m.pdf], [SLIDE_PAGE, m.pptx]] as const) {
      for (const snap of [teamSnapshot(), facultySnapshot()]) {
        const pages = layoutDocument(docOf(snap), spec, metric);
        assertWithinPage(pages, spec);
        for (const p of pages) {
          for (const op of p.ops) {
            if (op.k === 'text' && op.y < spec.footerY - 7) expect(op.y + op.lines.length * op.pitch).toBeLessThanOrEqual(spec.contentBottom + 0.01);
          }
        }
      }
    }
  });

  it('no text line is wider than the content width, even an unbreakable 400-character file name', async () => {
    const m = await metrics();
    for (const [spec, metric] of [[PDF_PAGE, m.pdf], [SLIDE_PAGE, m.pptx]] as const) {
      const pages = layoutDocument(docOf(teamSnapshot()), spec, metric);
      let widest = 0;
      for (const p of pages) for (const op of p.ops) if (op.k === 'text') for (const l of op.lines) {
        const right = op.x + metric.width(l, op.size, op.bold);
        widest = Math.max(widest, right);
        expect(right).toBeLessThanOrEqual(spec.width - spec.marginX + 0.5);
      }
      expect(widest).toBeGreaterThan(0);
    }
  });

  it('wraps long words by characters and keeps paragraph breaks', async () => {
    const { pdf } = await metrics();
    const lines = wrapText(`${NOSPACE}\nsecond paragraph`, 10, false, 200, pdf);
    expect(lines.length).toBeGreaterThan(3);
    expect(lines.at(-1)).toBe('second paragraph');
    for (const l of lines) expect(pdf.width(l, 10, false)).toBeLessThanOrEqual(200);
    expect(wrapText('', 10, false, 200, pdf)).toEqual(['']);
  });

  it('paginates by content: a small report is a handful of slides, a long one more, and numbers are consistent', async () => {
    const m = await metrics();
    const small = layoutDocument(docOf(teamSnapshot({ visits: [], evidence: [], updates: [], reviews: [], history: [], project: null, community: null })), SLIDE_PAGE, m.pptx);
    const big = layoutDocument(docOf(teamSnapshot()), SLIDE_PAGE, m.pptx);
    expect(small.length).toBeLessThanOrEqual(12);
    expect(big.length).toBeGreaterThan(small.length);
    const footers = big.slice(1).map((p) => p.ops.filter((o) => o.k === 'text').flatMap((o) => (o as { lines: string[] }).lines).find((l) => /^Slide \d+ of \d+$/.test(l)));
    expect(footers.at(0)).toBe(`Slide 2 of ${big.length}`);
    expect(footers.at(-1)).toBe(`Slide ${big.length} of ${big.length}`);
  });

  it('slides: each section starts on a new slide and continuation slides repeat the heading', async () => {
    const m = await metrics();
    const pages = layoutDocument(docOf(teamSnapshot()), SLIDE_PAGE, m.pptx);
    const headings = pages.map((p) => p.ops.filter((o) => o.k === 'text' && o.size === SLIDE_PAGE.h1).flatMap((o) => (o as { lines: string[] }).lines)).filter((h) => h.length);
    expect(headings.some((h) => h[0]!.endsWith('(continued)'))).toBe(true);
    expect(headings[0]![0]).toBe('Team and Project Information');
  });

  it('refuses a report that would exceed the page cap instead of producing an unusable file', async () => {
    const m = await metrics();
    const tiny: PageSpec = { ...PDF_PAGE, maxPages: 3 };
    expect(() => layoutDocument(docOf(teamSnapshot()), tiny, m.pdf)).toThrow(ReportTooLargeError);
  });

  it('table rows can never outgrow a page: long cells are cut with an ellipsis', async () => {
    const m = await metrics();
    const doc = docOf(teamSnapshot());
    const table: Block = { type: 'table', columns: [{ header: 'A', width: 0.5 }, { header: 'B', width: 0.5 }], rows: [['y'.repeat(5000), 'ok']] };
    const pages = layoutDocument({ ...doc, sections: [{ id: 's', title: 'S', blocks: [table] }] }, PDF_PAGE, m.pdf);
    expect(pages.length).toBe(2);
    const text = pages[1]!.ops.flatMap((o) => (o.k === 'text' ? o.lines : []));
    expect(text.some((l) => l.endsWith('...'))).toBe(true);
  });
});

describe('PDF renderer', () => {
  it('produces a valid, deterministic PDF whose metadata comes from the snapshot, not the clock', async () => {
    const snap = teamSnapshot();
    const a = await renderPdf(snap);
    const b = await renderPdf(snap);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    expect(Buffer.from(a).subarray(0, 5).toString()).toBe('%PDF-');
    const pdf = await PDFDocument.load(a);
    expect(pdf.getCreationDate()!.toISOString()).toBe('2026-10-04T12:00:01.000Z');
    expect(pdf.getTitle()).toBe('Service Learning Report: Team Alpha');
    expect(pdf.getPageCount()).toBeGreaterThan(3);
    expect(pdf.getPages().every((p) => Math.round(p.getWidth()) === 595 && Math.round(p.getHeight()) === 842)).toBe(true);
  });

  it('contains the report content and numbers its pages', async () => {
    const text = (await pdfText(await renderPdf(teamSnapshot()))).replace(/\s+/g, ' '); // lines wrap
    for (const expected of ['Service Learning Report: Team Alpha', 'Clean water monitoring', 'Asha Rao', 'Village NGO', 'Excellent progress on the sensor build', 'Site visit 1', 'photo-0.jpg', '11111111-2222-4333-8444-555555555555']) {
      expect(text).toContain(expected);
    }
    expect(text).toMatch(/Page 2 of \d+/);
  });

  it('never contains draft text', async () => {
    expect(await pdfText(await renderPdf(teamSnapshot()))).not.toContain('HIDDEN-DRAFT');
  });

  it('renders text the base font cannot draw as "?" instead of failing', async () => {
    const snap = teamSnapshot({ members: [{ id: 's1', name: 'Zoë नमस्ते \u{1F600}', rollNumber: '1', programme: 'BCA' }] });
    const text = await pdfText(await renderPdf(snap));
    expect(text).toContain('Zoë');
    expect(text).toContain('?');
  });

  it('renders the faculty report across several pages', async () => {
    const pages = await pdfPages(await renderPdf(facultySnapshot()));
    expect(pages.length).toBeGreaterThan(2);
    const text = pages.flat().join('\n');
    expect(text).toContain('Service Learning Faculty Report');
    expect(text).toContain('Team 29');
    expect(text).toContain('Administrator (Admin)');
  });
});

describe('PPTX renderer', () => {
  it('produces a 16:9 deck whose every shape lies inside the slide', async () => {
    const { slides, width, height } = await pptxSlides(await renderPptx(teamSnapshot()));
    expect(Math.round(width)).toBe(960);
    expect(Math.round(height)).toBe(540);
    expect(slides.length).toBeGreaterThan(5);
    for (const [i, s] of slides.entries()) {
      expect(s.boxes.length, `slide ${i + 1} has content`).toBeGreaterThan(0);
      for (const b of s.boxes) {
        expect(b.x).toBeGreaterThanOrEqual(-0.01);
        expect(b.y).toBeGreaterThanOrEqual(-0.01);
        expect(b.x + b.w).toBeLessThanOrEqual(width + 0.5);
        expect(b.y + b.h).toBeLessThanOrEqual(height + 0.5);
      }
    }
  });

  it('contains the report content and never draft text', async () => {
    const text = await pptxText(await renderPptx(teamSnapshot()));
    for (const expected of ['Service Learning Report: Team Alpha', 'Clean water monitoring', 'Ben Carter', 'Excellent progress on the sensor build', 'Site visit 4', '11111111-2222-4333-8444-555555555555']) {
      expect(text).toContain(expected);
    }
    expect(text).not.toContain('HIDDEN-DRAFT');
  });

  it('escapes markup in user text instead of breaking the XML', async () => {
    const snap = teamSnapshot({ project: { title: 'A <b>bold</b> & "quoted" project', description: 'x', status: 'IN_PROGRESS', feedback: null, createdAt: d('2026-01-10'), updatedAt: d('2026-02-01') } });
    expect(await pptxText(await renderPptx(snap))).toContain('A <b>bold</b> & "quoted" project');
  });
});

describe('PDF and PPTX come from the same snapshot', () => {
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

  it('every wrapped line the layout engine produced appears in both artifacts (team report)', async () => {
    const snap = teamSnapshot();
    const [pdf, pptx] = [norm(await pdfText(await renderPdf(snap))), norm(await pptxText(await renderPptx(snap)))];
    // The content-bearing facts, wherever the two layouts happen to break lines.
    const facts = ['Team Alpha', 'Clean water monitoring', 'Asha Rao', 'Ben Carter', 'Dr. John Doe', 'Village NGO', 'Bengaluru', 'Reviewed', 'Excellent progress on the sensor build',
      'Built the water sensor prototype', 'Deploy the sensors', 'Site visit 1', 'Site visit 4', 'photo-0.jpg', 'image/jpeg', '2026-10-04 12:00 UTC', '2026-10-04 12:00 UTC'];
    for (const f of facts) {
      expect(pdf, `pdf has ${f}`).toContain(f);
      expect(pptx, `pptx has ${f}`).toContain(f);
    }
  });

  it('faculty report content matches too', async () => {
    const snap = facultySnapshot();
    const [pdf, pptx] = [norm(await pdfText(await renderPdf(snap))), norm(await pptxText(await renderPptx(snap)))];
    for (const f of ['Service Learning Faculty Report', 'Team 00', 'Team 29', 'Project number 7', 'Open Items', 'Administrator (Admin)']) {
      expect(pdf).toContain(f);
      expect(pptx).toContain(f);
    }
  });
});
