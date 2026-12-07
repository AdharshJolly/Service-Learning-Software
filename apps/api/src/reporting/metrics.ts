import { PDFDocument, StandardFonts, type PDFFont } from 'pdf-lib';
import type { TextMetrics } from './layout';

/**
 * Text metrics for the layout engine. Helvetica/Helvetica-Bold are the PDF base-14 fonts (no font files, nothing to
 * embed, fully deterministic). Arial is metric-compatible with Helvetica, so the PPTX renderer measures with the same
 * numbers and sets its text in Arial: a line that fits in the PDF fits on the slide.
 */
export interface FontSet { regular: PDFFont; bold: PDFFont }

export async function embedFonts(pdf: PDFDocument): Promise<FontSet> {
  return { regular: await pdf.embedFont(StandardFonts.Helvetica), bold: await pdf.embedFont(StandardFonts.HelveticaBold) };
}

// Zero-width/format characters and line/paragraph separators carry no glyph; dropping them keeps text comparable.
const INVISIBLE = /[\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060\ufeff]/g;
// XML 1.0 forbids most C0 controls (PPTX is XML); DEL/C1 are never meaningful in report text. \n is kept (paragraph break).
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\ufffe\uffff]/g;

/** Common cleanup used by both artifact kinds. Idempotent. */
export function cleanText(text: string): string {
  return text.normalize('NFC').replaceAll(/\r\n?/g, '\n').replaceAll(/\t/g, ' ').replaceAll(INVISIBLE, '').replaceAll(CONTROL, '');
}

/** Metrics + normalisation for the PDF: WinAnsi cannot draw other scripts, so unsupported code points become "?". */
export function pdfMetrics(fonts: FontSet): TextMetrics {
  const regular = new Set(fonts.regular.getCharacterSet());
  const bold = new Set(fonts.bold.getCharacterSet());
  const normalize = (text: string) => {
    let out = '';
    for (const ch of cleanText(text)) {
      const cp = ch.codePointAt(0)!;
      out += cp === 10 || (regular.has(cp) && bold.has(cp)) ? ch : '?';
    }
    return out;
  };
  return {
    normalize,
    width: (text, size, isBold) => (isBold ? fonts.bold : fonts.regular).widthOfTextAtSize(text, size),
  };
}

/**
 * PPTX text is Unicode-capable, so only the common cleanup applies. Width is measured with the Helvetica metrics
 * (Arial-compatible); glyphs outside the base font's character set are measured as '?' so wide scripts still get a
 * sane line width.
 */
export function pptxMetrics(fonts: FontSet): TextMetrics {
  const supported = new Set(fonts.regular.getCharacterSet());
  const measurable = (text: string) => { let o = ''; for (const ch of text) o += supported.has(ch.codePointAt(0)!) ? ch : '?'; return o; };
  return {
    normalize: cleanText,
    width: (text, size, isBold) => (isBold ? fonts.bold : fonts.regular).widthOfTextAtSize(measurable(text), size),
  };
}
