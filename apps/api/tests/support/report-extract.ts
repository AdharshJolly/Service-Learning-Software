import JSZip from 'jszip';
import { PDFDocument, PDFRawStream, PDFName, PDFArray, PDFRef, decodePDFRawStream, type PDFContext } from 'pdf-lib';

/** Test helpers: read the text a PDF/PPTX artifact actually contains, without comparing bytes. */

const latin1 = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes);

function streamsOf(context: PDFContext, contents: unknown): Uint8Array[] {
  const list = contents instanceof PDFArray ? contents.asArray() : [contents];
  const out: Uint8Array[] = [];
  for (const item of list) {
    const obj = item instanceof PDFRef ? context.lookup(item) : item;
    if (obj instanceof PDFRawStream) out.push(decodePDFRawStream(obj).decode());
  }
  return out;
}

/** One string per drawn text line (`<hex> Tj`), per page. pdf-lib writes standard-font text as WinAnsi hex strings. */
export async function pdfPages(bytes: Uint8Array): Promise<string[][]> {
  const pdf = await PDFDocument.load(bytes);
  return pdf.getPages().map((page) => {
    const contents = page.node.get(PDFName.of('Contents'));
    const lines: string[] = [];
    for (const data of streamsOf(pdf.context, contents)) {
      for (const m of latin1(data).matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) {
        const hex = m[1]!;
        let s = '';
        for (let i = 0; i < hex.length; i += 2) s += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
        lines.push(s);
      }
    }
    return lines;
  });
}

export const pdfText = async (bytes: Uint8Array) => (await pdfPages(bytes)).flat().join('\n');

export interface SlideInfo { texts: string[]; boxes: { x: number; y: number; w: number; h: number }[] }

const EMU_PER_POINT = 12700;

/** Slides of a PPTX in order: the text of every run line and the bounding box (in points) of every shape. */
export async function pptxSlides(bytes: Uint8Array): Promise<{ slides: SlideInfo[]; width: number; height: number }> {
  const zip = await JSZip.loadAsync(bytes);
  const presentation = await zip.file('ppt/presentation.xml')!.async('string');
  const size = presentation.match(/<p:sldSz[^>]*cx="(\d+)"[^>]*cy="(\d+)"/)!;
  const names = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/)![1]) - Number(b.match(/(\d+)\.xml$/)![1]));
  const slides: SlideInfo[] = [];
  for (const name of names) {
    const xml = await zip.file(name)!.async('string');
    const texts = [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]!.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'));
    const boxes = [...xml.matchAll(/<a:off x="(-?\d+)" y="(-?\d+)"\/>\s*<a:ext cx="(\d+)" cy="(\d+)"\/>/g)]
      .map((m) => ({ x: +m[1]! / EMU_PER_POINT, y: +m[2]! / EMU_PER_POINT, w: +m[3]! / EMU_PER_POINT, h: +m[4]! / EMU_PER_POINT }));
    slides.push({ texts, boxes });
  }
  return { slides, width: +size[1]! / EMU_PER_POINT, height: +size[2]! / EMU_PER_POINT };
}

export const pptxText = async (bytes: Uint8Array) => (await pptxSlides(bytes)).slides.flatMap((s) => s.texts).join('\n');
