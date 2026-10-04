import { PDFDocument, rgb } from 'pdf-lib';
import { buildReportDocument } from '../domain/report-document';
import type { ReportSnapshot } from '../domain/reporting';
import { layoutDocument, PDF_PAGE, type Color } from './layout';
import { embedFonts, pdfMetrics } from './metrics';

export const COLOR_HEX: Record<Color, string> = { ink: '1F2937', muted: '6B7280', accent: '1D4ED8', rule: 'D1D5DB', band: 'EEF2F7' };
const rgbOf = (c: Color) => {
  const h = COLOR_HEX[c];
  return rgb(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255);
};

/**
 * Paint the shared layout of the snapshot's document onto A4 pages. All decisions (what to say, where it wraps, where
 * pages break) are made upstream; this only draws. Metadata dates are the snapshot's own, so the same snapshot renders
 * to the same bytes.
 */
export async function renderPdf(snapshot: ReportSnapshot): Promise<Uint8Array> {
  const doc = buildReportDocument(snapshot);
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const fonts = await embedFonts(pdf);
  const pages = layoutDocument(doc, PDF_PAGE, pdfMetrics(fonts));

  const stamp = new Date(snapshot.generatedAt);
  pdf.setTitle(doc.title);
  pdf.setSubject(`Report ${snapshot.reportId}`);
  pdf.setAuthor('Service Learning Management Platform');
  pdf.setCreator('Service Learning Management Platform');
  pdf.setProducer('Service Learning Management Platform (pdf-lib)');
  pdf.setCreationDate(stamp);
  pdf.setModificationDate(stamp);

  for (const laid of pages) {
    const page = pdf.addPage([PDF_PAGE.width, PDF_PAGE.height]);
    for (const op of laid.ops) {
      if (op.k === 'rect') {
        page.drawRectangle({ x: op.x, y: PDF_PAGE.height - op.y - op.h, width: op.w, height: op.h, color: rgbOf(op.color) });
      } else {
        op.lines.forEach((line, i) => {
          if (line === '') return;
          page.drawText(line, {
            x: op.x, y: PDF_PAGE.height - (op.y + i * op.pitch) - op.size * 0.95, size: op.size,
            font: op.bold ? fonts.bold : fonts.regular, color: rgbOf(op.color),
          });
        });
      }
    }
  }
  return pdf.save({ useObjectStreams: false });
}
