#!/usr/bin/env node
// Fails when a pull request adds a dependency name that the base branch does not have, unless it is approved.
//
//   BASE_SHA=<base commit> [DEPENDENCY_APPROVED=true] node scripts/check-new-dependencies.mjs
//
// Version bumps of existing packages are not flagged (Dependabot handles those). New names, and any
// dependency pulled from git, a URL or a file path instead of the registry, are flagged.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];
const base = process.env.BASE_SHA;
const approved = process.env.DEPENDENCY_APPROVED === 'true';

if (!base || /^0+$/.test(base)) {
  console.log('No base commit (not a pull request); nothing to compare.');
  process.exit(0);
}

const manifests = ['package.json'];
for (const dir of ['apps', 'packages']) {
  if (!existsSync(dir)) continue;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && existsSync(join(dir, entry.name, 'package.json'))) {
      manifests.push(`${dir}/${entry.name}/package.json`);
    }
  }
}

function deps(json) {
  const out = new Map();
  for (const section of SECTIONS) {
    for (const [name, spec] of Object.entries(json?.[section] ?? {})) out.set(`${section}:${name}`, spec);
  }
  return out;
}

function baseManifest(path) {
  try {
    return JSON.parse(execFileSync('git', ['show', `${base}:${path}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch {
    return null; // the manifest is new in this PR
  }
}

const added = [];
const nonRegistry = [];
for (const path of manifests) {
  const before = deps(baseManifest(path));
  const after = deps(JSON.parse(readFileSync(path, 'utf8')));
  for (const [key, spec] of after) {
    const [section, name] = key.split(':');
    // A package that only moves between sections of the same manifest is not new.
    const knownInManifest = SECTIONS.some((s) => before.has(`${s}:${name}`));
    if (spec.startsWith('workspace:')) continue; // internal packages of this monorepo
    if (!knownInManifest) added.push(`${path}: ${name}@${spec} (${section})`);
    if (/^(git|github|https?|file|link|portal):|^[\w.-]+\/[\w.-]+(#.*)?$/.test(spec) && before.get(key) !== spec) {
      nonRegistry.push(`${path}: ${name}@${spec}`);
    }
  }
}

if (added.length === 0 && nonRegistry.length === 0) {
  console.log('No new dependencies.');
  process.exit(0);
}

console.log('New dependencies in this pull request:');
for (const line of added) console.log(`  + ${line}`);
if (nonRegistry.length > 0) {
  console.log('Dependencies that bypass the npm registry (git, URL, file or link):');
  for (const line of nonRegistry) console.log(`  ! ${line}`);
}

if (approved && nonRegistry.length === 0) {
  console.log('Approved: the "dependency-approved" label is set.');
  process.exit(0);
}

console.error(
  nonRegistry.length > 0
    ? '\nDependencies from outside the npm registry are never auto-approved. Use a registry version or ask a maintainer.'
    : '\nA maintainer must review the new dependencies (see docs/operations.md, "Dependency approval") and add the "dependency-approved" label.',
);
process.exit(1);
