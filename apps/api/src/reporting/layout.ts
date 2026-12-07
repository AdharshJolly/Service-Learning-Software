/**
 * Shared layout engine (Milestone I; docs/reporting.md, ADR 20). Turns a ReportDocument into pages of positioned
 * drawing operations. The PDF and PPTX renderers are thin backends that only paint these operations, so pagination,
 * wrapping and "nothing leaves the page" are decided once, deterministically, from the same text metrics.
 * Units are points; y grows downwards from the top of the page. No I/O, no clock, no randomness.
 */
import type { Block, KV, ReportDocument } from '../domain/report-document';

export type Color = 'ink' | 'muted' | 'accent' | 'rule' | 'band';

export type Op =
  | { k: 'text'; x: number; y: number; lines: string[]; size: number; bold: boolean; color: Color; pitch: number }
  | { k: 'rect'; x: number; y: number; w: number; h: number; color: Color };

export interface LaidPage { kind: 'cover' | 'body'; ops: Op[] }

export interface PageSpec {
  width: number; height: number; marginX: number; marginTop: number;
  /** Lowest y (exclusive) body content may reach; the footer lives below it. */
  contentBottom: number; footerY: number;
  body: number; small: number; h1: number; h2: number; coverTitle: number; coverSub: number;
  /** Line pitch as a multiple of the font size. */
  lead: number;
  /** Slides: every section starts a new page and continuation pages repeat the heading. PDF: sections flow. */
  sectionPerPage: boolean;
  coverTop: number;
  /** Safety valve: a report that would exceed this many pages fails instead of producing an unusable file. */
  maxPages: number;
  /** Table cells are cut at this many lines (with an ellipsis) so one row can never outgrow a page. */
  tableCellMaxLines: number;
}

export interface TextMetrics {
  width(text: string, size: number, bold: boolean): number;
  /** Make text drawable by the backend (strip control chars, replace unsupported glyphs). Must be idempotent. */
  normalize(text: string): string;
}

export class ReportTooLargeError extends Error {
  constructor() { super('Report exceeds the maximum page count'); this.name = 'ReportTooLargeError'; }
}

const ELLIPSIS = '...';

/** Break a single word wider than the line (long file name / URL) by characters; `rest` is the unfinished tail. */
function breakWord(word: string, size: number, bold: boolean, maxWidth: number, m: TextMetrics): { pieces: string[]; rest: string } {
  const pieces: string[] = [];
  let rest = word;
  while (m.width(rest, size, bold) > maxWidth) {
    let n = 1;
    while (n < rest.length && m.width(rest.slice(0, n + 1), size, bold) <= maxWidth) n++;
    pieces.push(rest.slice(0, n));
    rest = rest.slice(n);
  }
  return { pieces, rest };
}

function wrapWords(words: string[], size: number, bold: boolean, maxWidth: number, m: TextMetrics): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line === '' ? word : `${line} ${word}`;
    if (m.width(candidate, size, bold) <= maxWidth) { line = candidate; continue; }
    if (line !== '') { out.push(line); line = ''; }
    const broken = breakWord(word, size, bold, maxWidth, m);
    out.push(...broken.pieces);
    line = broken.rest;
  }
  out.push(line);
  return out;
}

export function wrapText(raw: string, size: number, bold: boolean, maxWidth: number, m: TextMetrics): string[] {
  const out: string[] = [];
  for (const para of m.normalize(raw).split('\n')) {
    const words = para.trim().split(/ +/).filter((w) => w !== '');
    if (words.length === 0) { out.push(''); continue; }
    out.push(...wrapWords(words, size, bold, maxWidth, m));
  }
  return out;
}
class Painter {
  readonly pages: LaidPage[] = [];
  private page!: LaidPage;
  private y = 0;
  private sectionTitle: string | null = null;
  private readonly contentW: number;

  constructor(private readonly spec: PageSpec, private readonly m: TextMetrics) {
    this.contentW = spec.width - 2 * spec.marginX;
  }

  private pitch(size: number) { return size * this.spec.lead; }
  private wrap(t: string, size: number, bold: boolean, w: number) { return wrapText(t, size, bold, w, this.m); }

  private newPage(kind: 'cover' | 'body') {
    if (this.pages.length >= this.spec.maxPages) throw new ReportTooLargeError();
    this.page = { kind, ops: [] };
    this.pages.push(this.page);
    this.y = this.spec.marginTop;
  }

  private ensure(height: number) {
    if (this.y + height > this.spec.contentBottom) this.continuePage();
  }

  /** Start a continuation page inside the current section (slides repeat the heading; PDF just continues). */
  private continuePage() {
    this.newPage('body');
    if (this.spec.sectionPerPage && this.sectionTitle) this.heading(`${this.sectionTitle} (continued)`);
  }

  private text(x: number, size: number, bold: boolean, color: Color, line: string) {
    const pitch = this.pitch(size);
    const last = this.page.ops[this.page.ops.length - 1];
    if (last?.k === 'text' && last.x === x && last.size === size && last.bold === bold && last.color === color
      && Math.abs(last.y + last.lines.length * pitch - this.y) < 0.001) {
      last.lines.push(line);
    } else {
      this.page.ops.push({ k: 'text', x, y: this.y, lines: [line], size, bold, color, pitch });
    }
    this.y += pitch;
  }

  private rect(x: number, y: number, w: number, h: number, color: Color) { this.page.ops.push({ k: 'rect', x, y, w, h, color }); }

  private heading(title: string) {
    const lines = this.wrap(title, this.spec.h1, true, this.contentW);
    for (const l of lines) this.text(this.spec.marginX, this.spec.h1, true, 'accent', l);
    this.rect(this.spec.marginX, this.y + 1, this.contentW, 1, 'rule');
    this.y += 10;
  }

  // ---- cover ------------------------------------------------------------------------------------------------------
  cover(doc: ReportDocument) {
    const s = this.spec;
    this.newPage('cover');
    this.y = s.coverTop;
    this.rect(s.marginX, this.y - 14, 56, 4, 'accent');
    for (const l of this.wrap(doc.title, s.coverTitle, true, this.contentW)) this.text(s.marginX, s.coverTitle, true, 'ink', l);
    this.y += 6;
    for (const l of this.wrap(doc.subtitle, s.coverSub, false, this.contentW)) this.text(s.marginX, s.coverSub, false, 'muted', l);
    this.y += 18;
    this.rect(s.marginX, this.y, this.contentW, 1, 'rule');
    this.y += 14;
    this.kvRows(doc.cover, 0.26);
  }

  // ---- sections ---------------------------------------------------------------------------------------------------
  section(title: string, blocks: Block[]) {
    this.sectionTitle = title;
    if (this.spec.sectionPerPage || this.page.kind === 'cover') this.newPage('body');
    else if (this.y + this.pitch(this.spec.h1) * 2 + this.pitch(this.spec.body) * 3 > this.spec.contentBottom) this.newPage('body');
    else this.y += 14;
    this.heading(title);
    for (const b of blocks) this.block(b);
  }

  private block(b: Block) {
    switch (b.type) {
      case 'kv': this.kvRows(b.rows, 0.34); this.y += 6; break;
      case 'paragraph': this.paragraph(b.text, b.muted ?? false); this.y += 6; break;
      case 'heading': this.subheading(b.text); break;
      case 'table': this.table(b.columns, b.rows); this.y += 6; break;
      case 'records': this.records(b.items); break;
    }
  }

  private subheading(text: string) {
    const s = this.spec;
    this.ensure(this.pitch(s.h2) + this.pitch(s.body) * 3);
    for (const l of this.wrap(text, s.h2, true, this.contentW)) this.text(s.marginX, s.h2, true, 'ink', l);
    this.y += 2;
  }

  private paragraph(text: string, muted: boolean, x = this.spec.marginX, width = this.contentW) {
    const size = muted ? this.spec.small : this.spec.body;
    const lines = this.wrap(text, size, false, width);
    // Keep at least two lines together so a heading/label is never stranded at the bottom of a page.
    this.ensure(this.pitch(size) * Math.min(lines.length, 2));
    for (const l of lines) {
      this.ensure(this.pitch(size));
      this.text(x, size, false, muted ? 'muted' : 'ink', l);
    }
  }

  /** Label column + wrapped value column. A row is kept whole on one page; an absurdly tall one is cut with an ellipsis. */
  private kvRows(rows: KV[], labelFrac: number) {
    const s = this.spec;
    const labelW = Math.round(this.contentW * labelFrac);
    const gap = 10;
    const valueW = this.contentW - labelW - gap;
    const maxLines = Math.floor((s.contentBottom - s.marginTop - this.pitch(s.h1) * 3) / this.pitch(s.body));
    for (const [label, value] of rows) {
      const labelLines = this.wrap(label, s.body, true, labelW);
      let valueLines = this.wrap(value, s.body, false, valueW);
      if (valueLines.length > maxLines) valueLines = [...valueLines.slice(0, maxLines - 1), ELLIPSIS];
      const n = Math.max(labelLines.length, valueLines.length);
      this.ensure(this.pitch(s.body) * n + 3);
      const top = this.y;
      for (const l of labelLines) this.text(s.marginX, s.body, true, 'muted', l);
      this.y = top;
      for (const l of valueLines) this.text(s.marginX + labelW + gap, s.body, false, 'ink', l);
      this.y = top + this.pitch(s.body) * n + 3;
    }
  }

  private cell(text: string, width: number): string[] {
    const s = this.spec;
    const lines = this.wrap(text, s.small, false, width);
    if (lines.length <= s.tableCellMaxLines) return lines;
    const kept = lines.slice(0, s.tableCellMaxLines);
    let last = kept[kept.length - 1]!;
    while (last.length > 0 && this.m.width(last + ELLIPSIS, s.small, false) > width) last = last.slice(0, -1);
    kept[kept.length - 1] = last + ELLIPSIS;
    return kept;
  }

  private table(columns: { header: string; width: number }[], rows: string[][]) {
    const s = this.spec;
    const pad = 4;
    const xs: number[] = [];
    const ws: number[] = [];
    let cx = s.marginX;
    for (const c of columns) { xs.push(cx); const w = this.contentW * c.width; ws.push(w); cx += w; }
    const pitch = this.pitch(s.small);
    const header = () => {
      this.ensure(pitch + 2 * pad + this.pitch(s.small) * 2);
      this.rect(s.marginX, this.y, this.contentW, pitch + 2 * pad, 'band');
      const top = this.y + pad;
      columns.forEach((c, i) => { this.y = top; this.text(xs[i]! + pad, s.small, true, 'ink', this.cell(c.header, ws[i]! - 2 * pad)[0] ?? ''); });
      this.y = top + pitch + pad;
    };
    header();
    for (const row of rows) {
      const cells = row.map((t, i) => this.cell(t, ws[i]! - 2 * pad));
      const n = Math.max(...cells.map((c) => c.length), 1);
      const h = n * pitch + 2 * pad;
      if (this.y + h > s.contentBottom) { this.continuePage(); header(); }
      const top = this.y + pad;
      cells.forEach((lines, i) => { this.y = top; for (const l of lines) this.text(xs[i]! + pad, s.small, false, 'ink', l); });
      this.y = top + n * pitch + pad;
      this.rect(s.marginX, this.y, this.contentW, 0.5, 'rule');
    }
  }

  private records(items: { title: string; fields: KV[]; texts: KV[] }[]) {
    const s = this.spec;
    for (const it of items) {
      const titleLines = this.wrap(it.title, s.body + 1, true, this.contentW);
      this.ensure(this.pitch(s.body + 1) * titleLines.length + this.pitch(s.body) * 2 + 4);
      for (const l of titleLines) this.text(s.marginX, s.body + 1, true, 'ink', l);
      this.y += 2;
      this.kvRows(it.fields, 0.3);
      for (const [label, value] of it.texts) {
        this.ensure(this.pitch(s.small) + this.pitch(s.body) * 2);
        this.text(s.marginX, s.small, true, 'muted', label);
        this.paragraph(value, false);
        this.y += 2;
      }
      this.y += 8;
    }
  }

  /** Footers need the final page count, so they are added last. */
  footers(footerLeft: string) {
    const s = this.spec;
    const total = this.pages.length;
    const left = this.m.normalize(footerLeft);
    this.pages.forEach((p, i) => {
      if (p.kind === 'cover') return;
      const right = `${s.sectionPerPage ? 'Slide' : 'Page'} ${i + 1} of ${total}`;
      p.ops.push({ k: 'rect', x: s.marginX, y: s.footerY - 6, w: s.width - 2 * s.marginX, h: 0.5, color: 'rule' });
      p.ops.push({ k: 'text', x: s.marginX, y: s.footerY, lines: [left], size: s.small, bold: false, color: 'muted', pitch: this.pitch(s.small) });
      p.ops.push({ k: 'text', x: s.width - s.marginX - this.m.width(right, s.small, false), y: s.footerY, lines: [right], size: s.small, bold: false, color: 'muted', pitch: this.pitch(s.small) });
    });
  }
}

export function layoutDocument(doc: ReportDocument, spec: PageSpec, metrics: TextMetrics): LaidPage[] {
  const painter = new Painter(spec, metrics);
  painter.cover(doc);
  for (const s of doc.sections) painter.section(s.title, s.blocks);
  painter.footers(doc.footer);
  return painter.pages;
}

// ---- page specifications for the two artifact kinds -----------------------------------------------------------------
export const PDF_PAGE: PageSpec = {
  width: 595.28, height: 841.89, marginX: 52, marginTop: 56, contentBottom: 841.89 - 64, footerY: 841.89 - 44,
  body: 10, small: 8.5, h1: 17, h2: 12, coverTitle: 28, coverSub: 14, lead: 1.35, sectionPerPage: false,
  coverTop: 230, maxPages: 400, tableCellMaxLines: 3,
};

/** 16:9 slide, 13.333in x 7.5in. */
export const SLIDE_PAGE: PageSpec = {
  width: 960, height: 540, marginX: 56, marginTop: 36, contentBottom: 540 - 44, footerY: 540 - 28,
  body: 14, small: 11, h1: 28, h2: 17, coverTitle: 40, coverSub: 20, lead: 1.3, sectionPerPage: true,
  coverTop: 150, maxPages: 200, tableCellMaxLines: 2,
};
