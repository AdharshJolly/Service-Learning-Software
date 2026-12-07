// Rewrites each app's coverage/lcov.info into coverage/lcov.sonar.info with
// repo-root-relative SF: paths (apps/<app>/src/...), which is what SonarQube
// expects when it scans from the repository root.
//
// Usage: bun scripts/sonar-lcov.mjs   (after the coverage runs in apps/api and apps/web)
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

for (const app of ['api', 'web']) {
  const src = path.join(root, 'apps', app, 'coverage', 'lcov.info');
  const out = path.join(root, 'apps', app, 'coverage', 'lcov.sonar.info');
  if (!fs.existsSync(src)) {
    console.warn(`${app}: ${src} not found, run the coverage first`);
    continue;
  }
  const lines = fs
    .readFileSync(src, 'utf8')
    .split(/\r?\n/)
    .map((line) => {
      if (!line.startsWith('SF:')) return line;
      let p = line.slice(3).replaceAll('\\', '/');
      if (/^[A-Za-z]:\//.test(p) || p.startsWith('/')) p = p.replace(/^.*?\/apps\/(api|web)\//, '');
      p = p.replace(/^\.\//, '').replace(/^apps\/(api|web)\//, '');
      return `SF:apps/${app}/${p}`;
    });
  fs.writeFileSync(out, lines.join('\n'));
  console.log(`${app}: ${lines.filter((l) => l.startsWith('SF:')).length} files -> ${path.relative(root, out)}`);
}
