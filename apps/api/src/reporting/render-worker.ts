import type { ReportFormat, ReportSnapshot } from '../domain/reporting';
import { rendererFor } from './renderers';

/** Bun Worker entry: renders one format from one immutable snapshot. Pure function of its input, no DB or storage access. */
declare const self: {
  onmessage: ((e: MessageEvent<{ snapshot: ReportSnapshot; format: ReportFormat }>) => void) | null;
  postMessage(message: unknown, transfer?: unknown[]): void;
};

self.onmessage = (event) => { void handle(event); };

async function handle(event: MessageEvent<{ snapshot: ReportSnapshot; format: ReportFormat }>): Promise<void> {
  try {
    const { snapshot, format } = event.data;
    const bytes = await rendererFor(snapshot.schemaVersion, format)(snapshot);
    self.postMessage({ ok: true, value: bytes });
  } catch (err) {
    const e = err as Error;
    self.postMessage({ ok: false, name: e?.name ?? 'Error', message: e?.message ?? 'render failed' });
  }
};
