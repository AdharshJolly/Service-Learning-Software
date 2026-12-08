import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

/**
 * Backend import boundaries (Milestone L8). The layering is
 *
 *   composition (app.ts, index.ts)  ->  transport (routes)  ->  application (services)  ->  domain / queries  ->  infrastructure
 *
 * Lower layers never import upward, routes never import each other, and only the entrypoint imports app.ts. Layers are
 * derived from file location and name, not from a list of today's files, so a new route, service or query module is
 * covered automatically. A failure names the importing file, the imported file and the rule that forbids the edge.
 */

const SRC = resolve(__dirname, '../../src');

type Layer = 'composition' | 'transport' | 'application' | 'domain' | 'query' | 'infrastructure' | 'shared' | 'middleware' | 'other';

const posix = (p: string) => p.split(sep).join('/');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return full.endsWith('.ts') ? [full] : [];
  });
}

const TRANSPORT_TOPLEVEL = new Set(['monitoring.ts', 'faculty-overview.ts', 'reports.ts']);
const INFRA_DIRS = ['storage/', 'malware/', 'observability/'];

function layerOf(rel: string): Layer {
  if (rel === 'app.ts' || rel === 'index.ts') return 'composition';
  if (rel.endsWith('/routes.ts') || TRANSPORT_TOPLEVEL.has(rel) || rel === 'notifications/ws.ts') return 'transport';
  if (rel === 'rate-limit/middleware.ts' || rel === 'rate-limit/inflight.ts' || rel === 'observability/request-context.ts') return 'middleware';
  if (/^modules\/[^/]+\/service\.ts$/.test(rel) || rel === 'reporting/service.ts' || rel === 'notifications/inbox.ts') return 'application';
  if (rel.startsWith('domain/')) return 'domain';
  if (rel.startsWith('queries/')) return 'query';
  if (rel === 'db.ts' || INFRA_DIRS.some((d) => rel.startsWith(d)) || (rel.startsWith('rate-limit/'))) return 'infrastructure';
  if (rel.startsWith('shared/')) return 'shared';
  return 'other';
}

const SPECIFIER = /(?:^|\n)\s*(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;

type Edge = { from: string; to: string | null; spec: string };

function importsOf(file: string): { relative: string[]; external: string[] } {
  const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
  const rel: string[] = [];
  const ext: string[] = [];
  for (const m of text.matchAll(SPECIFIER)) {
    const spec = m[1] ?? m[2] ?? m[3];
    if (!spec) continue;
    (spec.startsWith('.') ? rel : ext).push(spec);
  }
  return { relative: rel, external: ext };
}

function resolveRelative(fromFile: string, spec: string): string | null {
  const base = resolve(dirname(fromFile), spec);
  for (const candidate of [`${base}.ts`, join(base, 'index.ts'), base]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

const files = walk(SRC);
const relOf = (f: string) => posix(relative(SRC, f));

const edges: Edge[] = [];
const externalImports: { from: string; spec: string }[] = [];
for (const file of files) {
  const { relative: rels, external } = importsOf(file);
  for (const spec of rels) {
    const target = resolveRelative(file, spec);
    edges.push({ from: relOf(file), to: target ? relOf(target) : null, spec });
  }
  for (const spec of external) externalImports.push({ from: relOf(file), spec });
}

const isHono = (spec: string) => spec === 'hono' || spec.startsWith('hono/') || spec.startsWith('@hono/');

function violations(rule: string, predicate: (e: Edge & { fromLayer: Layer; toLayer: Layer }) => boolean): string[] {
  return edges
    .filter((e) => e.to !== null)
    .map((e) => ({ ...e, fromLayer: layerOf(e.from), toLayer: layerOf(e.to as string) }))
    .filter(predicate)
    .map((e) => `${rule}: ${e.from} (${e.fromLayer}) imports ${e.to} (${e.toLayer}) via '${e.spec}'`);
}

describe('backend import boundaries', () => {
  it('finds the source tree and resolves its imports (the checks below are not vacuous)', () => {
    expect(files.length).toBeGreaterThan(40);
    expect(edges.every((e) => e.to !== null), `unresolved relative imports: ${edges.filter((e) => e.to === null).map((e) => `${e.from} -> ${e.spec}`).join(', ')}`).toBe(true);
    for (const layer of ['transport', 'application', 'query', 'domain', 'infrastructure', 'shared'] as Layer[]) {
      expect(files.some((f) => layerOf(relOf(f)) === layer), `no file classified as ${layer}`).toBe(true);
    }
  });

  it('route modules do not import other route modules', () => {
    expect(violations('route -> route', (e) => e.fromLayer === 'transport' && e.toLayer === 'transport' && e.from !== e.to)).toEqual([]);
  });

  it('application services do not import routes or the composition root', () => {
    expect(violations('service -> transport/composition', (e) => e.fromLayer === 'application' && (e.toLayer === 'transport' || e.toLayer === 'composition'))).toEqual([]);
  });

  it('route modules do not touch the database directly (queries and transactions live in services and query modules)', () => {
    const offenders = externalImports.filter((i) => layerOf(i.from) === 'transport' && i.spec === '@service-learning/db').map((i) => `${i.from} imports '${i.spec}'`);
    expect(offenders).toEqual([]);
    expect(violations('route -> db', (e) => e.fromLayer === 'transport' && e.to === 'db.ts')).toEqual([]);
  });

  it('only the entrypoint imports app.ts', () => {
    expect(violations('import of app.ts', (e) => e.to === 'app.ts' && e.from !== 'index.ts')).toEqual([]);
  });

  it('domain and query modules do not import transport, application or composition code', () => {
    expect(violations('domain/query -> upper layer', (e) => (e.fromLayer === 'domain' || e.fromLayer === 'query') && ['transport', 'application', 'composition'].includes(e.toLayer))).toEqual([]);
  });

  it('infrastructure does not import application, transport or composition code', () => {
    expect(violations('infrastructure -> upper layer', (e) => e.fromLayer === 'infrastructure' && ['transport', 'application', 'composition'].includes(e.toLayer))).toEqual([]);
  });

  it('the shared kernel depends on no feature layer', () => {
    expect(violations('shared -> feature layer', (e) => e.fromLayer === 'shared' && ['transport', 'application', 'query', 'domain', 'composition'].includes(e.toLayer))).toEqual([]);
  });

  it('Hono stays out of services, domain, queries and infrastructure (HTTP middleware adapters excepted)', () => {
    const offenders = externalImports
      .filter((i) => isHono(i.spec) && ['application', 'domain', 'query', 'infrastructure'].includes(layerOf(i.from)))
      .map((i) => `${i.from} (${layerOf(i.from)}) imports '${i.spec}'`);
    expect(offenders).toEqual([]);
  });

  it('has no circular imports', () => {
    const graph = new Map<string, string[]>();
    for (const e of edges) if (e.to) graph.set(e.from, [...(graph.get(e.from) ?? []), e.to]);
    const state = new Map<string, 1 | 2>();
    const stack: string[] = [];
    const cycles: string[] = [];
    const visit = (node: string) => {
      state.set(node, 1);
      stack.push(node);
      for (const next of graph.get(node) ?? []) {
        if (state.get(next) === 1) cycles.push([...stack.slice(stack.indexOf(next)), next].join(' -> '));
        else if (!state.has(next)) visit(next);
      }
      stack.pop();
      state.set(node, 2);
    };
    for (const node of graph.keys()) if (!state.has(node)) visit(node);
    expect(cycles).toEqual([]);
  });
});
