#!/usr/bin/env node
// Fails when a pull request adds a dependency that the base branch does not have, unless it is approved.
//
//   BASE_SHA=<base commit> [DEPENDENCY_APPROVED=true] node scripts/check-new-dependencies.mjs
//
// Checks every tracked package.json (found with git, not a hard-coded list):
//  - new names in dependencies / devDependencies / optionalDependencies / peerDependencies
//  - new or changed entries in overrides / resolutions (they silently swap what gets installed)
//  - new or changed bundleDependencies and workspaces
// Version bumps of an existing dependency are not flagged (Dependabot handles those), but any spec
// that is not a plain registry version range is flagged as non-registry and is never auto-approved.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const DEP_SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];
const OVERRIDE_SECTIONS = ['overrides', 'resolutions'];
const LIST_SECTIONS = ['bundleDependencies', 'bundledDependencies', 'workspaces'];
const base = process.env.BASE_SHA;
const approved = process.env.DEPENDENCY_APPROVED === 'true';

if (!base || /^0+$/.test(base)) {
  console.log('No base commit (not a pull request); nothing to compare.');
  process.exit(0);
}

const git = (args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });

function manifestPaths() {
  const listed = (ref) =>
    (ref ? git(['ls-tree', '-r', '--name-only', ref]) : git(['ls-files']))
      .split('\n')
      .filter((p) => /(^|\/)package\.json$/.test(p) && !p.split('/').includes('node_modules'));
  return [...new Set([...listed(null), ...listed(base)])].sort();
}

function baseManifest(path) {
  try {
    return JSON.parse(git(['show', `${base}:${path}`]));
  } catch {
    return null; // the manifest is new in this PR
  }
}

function headManifest(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null; // deleted in this PR
  }
}

// Allow-list: a plain semver version or range, a dist-tag, "*", or a workspace: reference. Everything
// else (npm: aliases, git, github shorthand, URLs, file:, link:, anything with ":" or "/") is non-registry.
const REGISTRY_SPEC = /^(workspace:[\w.^~*<>=|\s-]*|[\w.^~*<>=|\s-]*)$/;
const isRegistrySpec = (spec) => typeof spec === 'string' && REGISTRY_SPEC.test(spec);

function flatten(value, prefix = '', out = new Map()) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [k, v] of Object.entries(value)) flatten(v, prefix ? `${prefix}>${k}` : k, out);
  } else {
    out.set(prefix, JSON.stringify(value));
  }
  return out;
}

const added = [];
const changed = [];
const nonRegistry = [];

for (const path of manifestPaths()) {
  const beforeJson = baseManifest(path);
  const afterJson = headManifest(path);
  if (!afterJson) continue;

  // Dependencies.
  const known = new Set();
  const beforeSpecs = new Map();
  for (const s of DEP_SECTIONS) {
    for (const [name, spec] of Object.entries(beforeJson?.[s] ?? {})) {
      known.add(name);
      beforeSpecs.set(`${s}:${name}`, spec);
    }
  }
  for (const s of DEP_SECTIONS) {
    for (const [name, spec] of Object.entries(afterJson[s] ?? {})) {
      const specChanged = beforeSpecs.get(`${s}:${name}`) !== spec;
      if (!known.has(name) && !String(spec).startsWith('workspace:')) added.push(`${path}: ${name}@${spec} (${s})`);
      if (specChanged && !isRegistrySpec(spec)) nonRegistry.push(`${path}: ${name}@${spec} (${s})`);
    }
  }

  // Overrides and resolutions (also nested), bundled dependencies and workspaces.
  for (const s of [...OVERRIDE_SECTIONS, ...LIST_SECTIONS]) {
    const before = flatten(beforeJson?.[s]);
    for (const [key, value] of flatten(afterJson[s])) {
      if (before.get(key) === value) continue;
      changed.push(`${path}: ${s}${key ? `.${key}` : ''} = ${value}`);
      if (OVERRIDE_SECTIONS.includes(s) && !isRegistrySpec(JSON.parse(value))) nonRegistry.push(`${path}: ${s}.${key} = ${value}`);
    }
  }
}

if (added.length === 0 && changed.length === 0 && nonRegistry.length === 0) {
  console.log('No new dependencies.');
  process.exit(0);
}

if (added.length > 0) {
  console.log('New dependencies in this pull request:');
  for (const line of added) console.log(`  + ${line}`);
}
if (changed.length > 0) {
  console.log('New or changed overrides, resolutions, bundled dependencies or workspaces:');
  for (const line of changed) console.log(`  ~ ${line}`);
}
if (nonRegistry.length > 0) {
  console.log('Specs that are not a plain registry version (npm alias, git, URL, file or link):');
  for (const line of nonRegistry) console.log(`  ! ${line}`);
}

if (approved && nonRegistry.length === 0) {
  console.log('Approved: the "dependency-approved" label is set.');
  process.exit(0);
}

console.error(
  nonRegistry.length > 0
    ? '\nSpecs outside the npm registry are never auto-approved. Use a registry version or ask a maintainer.'
    : '\nA maintainer must review these changes (see docs/operations.md, "Dependency approval") and add the "dependency-approved" label.',
);
process.exit(1);
