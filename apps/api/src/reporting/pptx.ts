import PptxGenJS from 'pptxgenjs';
import { PDFDocument } from 'pdf-lib';
import { buildReportDocument } from '../domain/report-document';
import type { ReportSnapshot } from '../domain/reporting';
import { layoutDocument, SLIDE_PAGE } from './layout';
import { embedFonts, pptxMetrics } from './metrics';
import { COLOR_HEX } from './pdf';

const PT = 72;

/**
 * Paint the SAME shared layout the PDF uses onto 16:9 slides (ADR 20). Text is hard-wrapped by the layout engine into
 * tight text boxes with exact line spacing, so nothing can reflow past the slide edge in PowerPoint/Keynote/LibreOffice.
 * Trade-off (documented): slide text does not re-wrap when edited. Timestamps inside the package are set by the PPTX
 * library at write time; slide *content* is a pure function of the snapshot.
 */
export async function renderPptx(snapshot: ReportSnapshot): Promise<Uint8Array> {
  const doc = buildReportDocument(snapshot);
  const metrics = pptxMetrics(await embedFonts(await PDFDocument.create()));
  const pages = layoutDocument(doc, SLIDE_PAGE, metrics);

  const pptx = new PptxGenJS();
  pptx.defineLayout({ name: 'SL_WIDE', width: SLIDE_PAGE.width / PT, height: SLIDE_PAGE.height / PT });
  pptx.layout = 'SL_WIDE';
  pptx.title = doc.title;
  pptx.subject = `Report ${snapshot.reportId}`;
  pptx.author = 'Service Learning Management Platform';
  pptx.company = 'Service Learning Management Platform';

  for (const laid of pages) {
    const slide = pptx.addSlide();
    slide.background = { color: 'FFFFFF' };
    for (const op of laid.ops) {
      if (op.k === 'rect') {
        slide.addShape(pptx.ShapeType.rect, { x: op.x / PT, y: op.y / PT, w: op.w / PT, h: Math.max(op.h, 0.5) / PT, fill: { color: COLOR_HEX[op.color] }, line: { type: 'none' } });
        continue;
      }
      const widest = Math.max(...op.lines.map((l) => metrics.width(l, op.size, op.bold)));
      slide.addText(
        op.lines.map((line, i) => ({ text: line === '' ? ' ' : line, options: { breakLine: i < op.lines.length - 1 } })),
        {
          x: op.x / PT, y: op.y / PT, w: (widest + 8) / PT, h: (op.lines.length * op.pitch) / PT,
          fontFace: 'Arial', fontSize: op.size, bold: op.bold, color: COLOR_HEX[op.color],
          margin: 0, valign: 'top', align: 'left', wrap: false, fit: 'none', lineSpacing: op.pitch, paraSpaceAfter: 0, paraSpaceBefore: 0,
        },
      );
    }
  }
  const out = await pptx.write({ outputType: 'nodebuffer' });
  return new Uint8Array(out as Buffer);
}
