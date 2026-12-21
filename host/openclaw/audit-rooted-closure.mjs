// Audit-only. Parses modules without evaluating or importing them.
// node --experimental-vm-modules host/openclaw/audit-rooted-closure.mjs DIST ROOT...
// node --experimental-vm-modules host/openclaw/audit-rooted-closure.mjs --host-2026.11.11 DIST
// node --experimental-vm-modules host/openclaw/audit-rooted-closure.mjs --host-2026.12.3 DIST
// node --experimental-vm-modules host/openclaw/audit-rooted-closure.mjs --host-2026.12.4 DIST
// node --experimental-vm-modules host/openclaw/audit-rooted-closure.mjs --host-2026.12.5 DIST
// node --experimental-vm-modules host/openclaw/audit-rooted-closure.mjs --host-2026.12.6 DIST
// node --experimental-vm-modules host/openclaw/audit-rooted-closure.mjs --host-2026.12.7 DIST
// node --experimental-vm-modules host/openclaw/audit-rooted-closure.mjs --host-2026.12.10 DIST
// node --experimental-vm-modules host/openclaw/audit-rooted-closure.mjs --host-2026.12.11 DIST
// node --experimental-vm-modules host/openclaw/audit-rooted-closure.mjs --host-2026.12.13 DIST
// node --experimental-vm-modules host/openclaw/audit-rooted-closure.mjs --host-2026.12.14 DIST
// node --experimental-vm-modules host/openclaw/audit-rooted-closure.mjs --host-2026.12.15 DIST
// Follows static imports and re-exports (parser) and literal relative dynamic
// imports from every root. Worker entries are templated in 11.11, so callers
// name them as roots.
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { talkConsultImportClosure } from './talk-consult-runtime.mjs';
import { HOST_CLOSURE_ROOTS, HOST_CLOSURE_DYNAMIC, HOST_CLOSURE_BUNDLES, HOST_CLOSURE_TABLES, HOST_CLOSURE_MAX_FILES } from './runtime-closure-november11.mjs';
import { HOST_CLOSURE_DECEMBER_3_ROOTS, HOST_CLOSURE_DECEMBER_3_DYNAMIC, HOST_CLOSURE_DECEMBER_3_BUNDLES,
  HOST_CLOSURE_DECEMBER_3_TABLES } from './runtime-closure-december3.mjs';
import { HOST_CLOSURE_DECEMBER_4_ROOTS, HOST_CLOSURE_DECEMBER_4_DYNAMIC, HOST_CLOSURE_DECEMBER_4_BUNDLES,
  HOST_CLOSURE_DECEMBER_4_TABLES } from './runtime-closure-december4.mjs';
import { HOST_CLOSURE_DECEMBER_5_ROOTS, HOST_CLOSURE_DECEMBER_5_DYNAMIC, HOST_CLOSURE_DECEMBER_5_BUNDLES,
  HOST_CLOSURE_DECEMBER_5_TABLES } from './runtime-closure-december5.mjs';
import { HOST_CLOSURE_DECEMBER_6_ROOTS, HOST_CLOSURE_DECEMBER_6_DYNAMIC, HOST_CLOSURE_DECEMBER_6_BUNDLES,
  HOST_CLOSURE_DECEMBER_6_TABLES } from './runtime-closure-december6.mjs';
import { HOST_CLOSURE_DECEMBER_7_ROOTS, HOST_CLOSURE_DECEMBER_7_DYNAMIC, HOST_CLOSURE_DECEMBER_7_BUNDLES,
  HOST_CLOSURE_DECEMBER_7_TABLES } from './runtime-closure-december7.mjs';
import { HOST_CLOSURE_DECEMBER_10_ROOTS, HOST_CLOSURE_DECEMBER_10_DYNAMIC, HOST_CLOSURE_DECEMBER_10_BUNDLES,
  HOST_CLOSURE_DECEMBER_10_TABLES } from './runtime-closure-december10.mjs';
import { HOST_CLOSURE_DECEMBER_11_ROOTS, HOST_CLOSURE_DECEMBER_11_DYNAMIC, HOST_CLOSURE_DECEMBER_11_BUNDLES,
  HOST_CLOSURE_DECEMBER_11_TABLES } from './runtime-closure-december11.mjs';
import { HOST_CLOSURE_DECEMBER_13_ROOTS, HOST_CLOSURE_DECEMBER_13_DYNAMIC, HOST_CLOSURE_DECEMBER_13_BUNDLES,
  HOST_CLOSURE_DECEMBER_13_TABLES } from './runtime-closure-december13.mjs';
import { HOST_CLOSURE_DECEMBER_14_ROOTS, HOST_CLOSURE_DECEMBER_14_DYNAMIC, HOST_CLOSURE_DECEMBER_14_BUNDLES,
  HOST_CLOSURE_DECEMBER_14_TABLES } from './runtime-closure-december14.mjs';
import { HOST_CLOSURE_DECEMBER_15_ROOTS, HOST_CLOSURE_DECEMBER_15_DYNAMIC, HOST_CLOSURE_DECEMBER_15_BUNDLES,
  HOST_CLOSURE_DECEMBER_15_TABLES } from './runtime-closure-december15.mjs';

const MANAGED = {
  '--host-2026.11.11': { roots: HOST_CLOSURE_ROOTS, dynamic: HOST_CLOSURE_DYNAMIC, bundles: HOST_CLOSURE_BUNDLES, tables: HOST_CLOSURE_TABLES },
  '--host-2026.12.3': { roots: HOST_CLOSURE_DECEMBER_3_ROOTS, dynamic: HOST_CLOSURE_DECEMBER_3_DYNAMIC,
    bundles: HOST_CLOSURE_DECEMBER_3_BUNDLES, tables: HOST_CLOSURE_DECEMBER_3_TABLES },
  '--host-2026.12.4': { roots: HOST_CLOSURE_DECEMBER_4_ROOTS, dynamic: HOST_CLOSURE_DECEMBER_4_DYNAMIC,
    bundles: HOST_CLOSURE_DECEMBER_4_BUNDLES, tables: HOST_CLOSURE_DECEMBER_4_TABLES },
  '--host-2026.12.5': { roots: HOST_CLOSURE_DECEMBER_5_ROOTS, dynamic: HOST_CLOSURE_DECEMBER_5_DYNAMIC,
    bundles: HOST_CLOSURE_DECEMBER_5_BUNDLES, tables: HOST_CLOSURE_DECEMBER_5_TABLES },
  '--host-2026.12.6': { roots: HOST_CLOSURE_DECEMBER_6_ROOTS, dynamic: HOST_CLOSURE_DECEMBER_6_DYNAMIC,
    bundles: HOST_CLOSURE_DECEMBER_6_BUNDLES, tables: HOST_CLOSURE_DECEMBER_6_TABLES },
  '--host-2026.12.7': { roots: HOST_CLOSURE_DECEMBER_7_ROOTS, dynamic: HOST_CLOSURE_DECEMBER_7_DYNAMIC,
    bundles: HOST_CLOSURE_DECEMBER_7_BUNDLES, tables: HOST_CLOSURE_DECEMBER_7_TABLES },
  '--host-2026.12.10': { roots: HOST_CLOSURE_DECEMBER_10_ROOTS, dynamic: HOST_CLOSURE_DECEMBER_10_DYNAMIC,
    bundles: HOST_CLOSURE_DECEMBER_10_BUNDLES, tables: HOST_CLOSURE_DECEMBER_10_TABLES },
  '--host-2026.12.11': { roots: HOST_CLOSURE_DECEMBER_11_ROOTS, dynamic: HOST_CLOSURE_DECEMBER_11_DYNAMIC,
    bundles: HOST_CLOSURE_DECEMBER_11_BUNDLES, tables: HOST_CLOSURE_DECEMBER_11_TABLES },
  '--host-2026.12.13': { roots: HOST_CLOSURE_DECEMBER_13_ROOTS, dynamic: HOST_CLOSURE_DECEMBER_13_DYNAMIC,
    bundles: HOST_CLOSURE_DECEMBER_13_BUNDLES, tables: HOST_CLOSURE_DECEMBER_13_TABLES },
  '--host-2026.12.14': { roots: HOST_CLOSURE_DECEMBER_14_ROOTS, dynamic: HOST_CLOSURE_DECEMBER_14_DYNAMIC,
    bundles: HOST_CLOSURE_DECEMBER_14_BUNDLES, tables: HOST_CLOSURE_DECEMBER_14_TABLES },
  '--host-2026.12.15': { roots: HOST_CLOSURE_DECEMBER_15_ROOTS, dynamic: HOST_CLOSURE_DECEMBER_15_DYNAMIC,
    bundles: HOST_CLOSURE_DECEMBER_15_BUNDLES, tables: HOST_CLOSURE_DECEMBER_15_TABLES },
};
const DYNAMIC = /\bimport\(\s*(["'`])(\.\.?\/[^"'`$\\]+)\1\s*\)/gu;
const input = process.argv.slice(2);
const managed = Object.hasOwn(MANAGED, input[0] ?? '') && input.length === 2 ? MANAGED[input[0]] : undefined;
const args = managed
  ? ['--static', ...managed.dynamic.map(name => `--dynamic=${name}`),
    ...managed.bundles.map(name => `--bundle=${name}`), ...managed.tables.map(name => `--table=${name}`),
    input[1], ...Object.values(managed.roots).flat()]
  : input;
// --static: static imports only. --dynamic=NAME follows literal dynamic imports out of NAME only.
const staticOnly = args.includes('--static');
const lazyFrom = new Set(args.filter(arg => arg.startsWith('--dynamic=')).map(arg => arg.slice('--dynamic='.length)));
// --bundle=DIR/ follows literal dynamic imports out of every module under DIR/ (a worker bundle pinned whole).
const bundles = args.filter(arg => arg.startsWith('--bundle=')).map(arg => arg.slice('--bundle='.length));
// --table=NAME: a method table whose literal dynamic imports are per-method handlers; not followed (root the ones that run).
const tables = new Set(args.filter(arg => arg.startsWith('--table=')).map(arg => arg.slice('--table='.length)));
// --host-bound: the managed host closure's file bound, for a custom set of host roots.
const hostBound = managed || args.includes('--host-bound');
const [root, ...entries] = args.filter(arg => !arg.startsWith('--'));
if (!root || !entries.length || typeof vm.SourceTextModule !== 'function') {
  throw new Error('Usage: node --experimental-vm-modules audit-rooted-closure.mjs DIST ROOT...');
}
const dist = await fs.realpath(root);
let dynamic = 0;
const closure = await talkConsultImportClosure(dist, entries, (bytes, name) => {
  const text = bytes.toString('utf8');
  const requests = new vm.SourceTextModule(text).moduleRequests.map(request => request.specifier)
    .filter(specifier => specifier.startsWith('./') || specifier.startsWith('../'));
  const lazy = tables.has(name) || (staticOnly && !lazyFrom.has(name) && !bundles.some(prefix => name.startsWith(prefix))) ? [] : Array.from(text.matchAll(DYNAMIC), match => match[2]);
  dynamic += lazy.length;
  return [...requests, ...lazy];
}, hostBound ? { maxFiles: HOST_CLOSURE_MAX_FILES } : undefined);
console.log(JSON.stringify({ files: closure.files, digest: closure.digest, dynamic, paths: Object.keys(closure.hashes) }));
