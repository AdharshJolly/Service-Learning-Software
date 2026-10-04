import type { ReportFormat, ReportSnapshot } from '../domain/reporting';
import { renderPdf } from './pdf';
import { renderPptx } from './pptx';

export type Renderer = (snapshot: ReportSnapshot) => Promise<Uint8Array>;

/**
 * Renderer registry keyed by snapshot schema version (docs/reporting.md "Schema versioning"). A future schema v2 adds a
 * `2:` entry (and its payload type); stored v1 snapshots keep rendering through `1:`, so old reports stay interpretable
 * and no stored artifact is ever rewritten.
 */
const RENDERERS: Record<number, Record<ReportFormat, Renderer>> = {
  1: { PDF: renderPdf, PPTX: renderPptx },
};

export function rendererFor(schemaVersion: number, format: ReportFormat): Renderer {
  const renderer = RENDERERS[schemaVersion]?.[format];
  if (!renderer) throw new Error(`No renderer for schema v${schemaVersion} ${format}`);
  return renderer;
}
