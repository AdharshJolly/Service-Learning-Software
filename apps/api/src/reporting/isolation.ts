/**
 * Runs CPU-bound work in a Bun Worker that is terminated on timeout. Unlike Promise.race, terminate() stops a renderer
 * stuck in a synchronous loop, so a pathological report can never pin the API's event loop.
 */
export class RenderTimeoutError extends Error {}

export type WorkerReply<T> = { ok: true; value: T } | { ok: false; name: string; message: string };

export const isolationAvailable = () => typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined' && typeof Worker !== 'undefined';

export function runInWorker<T>(workerUrl: URL, message: unknown, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const worker = new Worker(workerUrl);
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate();
      fn();
    };
    const timer = setTimeout(() => finish(() => reject(new RenderTimeoutError('render timed out'))), timeoutMs);
    worker.onmessage = (event: MessageEvent<WorkerReply<T>>) => finish(() => {
      const reply = event.data;
      if (reply.ok) resolve(reply.value);
      else reject(Object.assign(new Error(reply.message), { name: reply.name }));
    });
    worker.onerror = (event: ErrorEvent) => finish(() => reject(new Error(event.message || 'render worker crashed')));
    worker.postMessage(message);
  });
}
