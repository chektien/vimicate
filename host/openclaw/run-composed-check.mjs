// The final composed check of one audited release, in one run. Nothing of the live installation is used.
// node host/openclaw/run-composed-check.mjs --stock STOCK --core CORE --core-talk CORE_TALK --scratch DIR
//   --core-audit PORT_INVENTORY --talk-patch TALK_MANIFEST [--apply] [--prepare-only] [--continue]
// Wrap it in the host watchdog and a clean environment, as every Gateway test is. Steps, in order:
//  1. APFS-clone the three installed-layout trees into DIR/trees (writable, no pending lifecycle marker).
//  2. Verify both compositions against the core port inventory and Talk manifest.
//     Run audit-composed-release.mjs on both. With --apply it writes the host and Talk digests,
//     the core-route owner hashes and the profile test's PUBLISHED block into this checkout.
//  3. The release profile test, the update and Talk tests on core plus Talk, then again on core alone.
//  4. A plugin built from this checkout into DIR/plugin.
//  5. The isolated Gateway on stock with core plus Talk applied. Its pins are every file core plus Talk changes
//     against stock, including the verified worker archive replacement and retained stock copies.
//  6. check-update-compatibility --require-history, then --require-history --require-live-voice, on core plus Talk.
// DIR/composed-check.json records each step's command, exit code and log. Stops at the first failure unless
// --continue. A pin failure always stops the run. --prepare-only stops before the Gateway and records pending checks.
import { composedReleasePins, distHashes } from './composed-release-pins.mjs';
import fs from 'node:fs/promises';
import { openSync, closeSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const HERE = import.meta.dirname;
const argv = process.argv.slice(2);
const option = name => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : undefined; };
const flag = name => argv.includes(name);
function usage(message) {
  console.error(`${message}\nUsage: node run-composed-check.mjs --stock STOCK --core CORE --core-talk CORE_TALK --scratch DIR --core-audit PORT_INVENTORY --talk-patch TALK_MANIFEST [--apply] [--prepare-only] [--continue]`);
  process.exit(2);
}
const inputs = { stock: option('--stock'), core: option('--core'), coreTalk: option('--core-talk') };
const scratchArg = option('--scratch');
if (Object.values(inputs).some(value => !value) || !scratchArg) usage('Three trees and a scratch directory are required.');
const coreAudit = option('--core-audit'), talkPatch = option('--talk-patch');

if (!coreAudit || !talkPatch) usage('The core receipt and Talk patch are required.');
const versionOf = async root => JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const metas = await Promise.all(Object.values(inputs).map(versionOf));
if (metas.some(meta => meta.name !== 'openclaw') || new Set(metas.map(meta => meta.version)).size !== 1) usage('All three trees must be one OpenClaw release.');
const version = metas[0].version;
const [year, month, day] = version.split('.');
const profileTest = `runtime-${year}${month.padStart(2, '0')}${day.padStart(2, '0')}-profile.test.mjs`;
await fs.access(path.join(HERE, profileTest)).catch(() => usage(`No profile test for ${version}.`));

await fs.mkdir(scratchArg, { recursive: true, mode: 0o700 });
const scratch = await fs.realpath(scratchArg);
for (const name of ['trees', 'plugin', 'home', 'logs']) {
  if (await fs.stat(path.join(scratch, name)).then(() => true, () => false)) usage(`${path.join(scratch, name)} exists. Use an empty scratch directory.`);
}
const record = { version, startedAt: new Date().toISOString(), inputs, apply: flag('--apply'), steps: [] };
const writeRecord = () => fs.writeFile(path.join(scratch, 'composed-check.json'), `${JSON.stringify(record, null, 1)}\n`);
await fs.mkdir(path.join(scratch, 'logs'), { mode: 0o700 });

/** Run one step with a bound, its output in its own log. */
async function step(name, command, args, { env = {}, timeout = 900_000 } = {}) {
  const log = path.join(scratch, 'logs', `${name}.log`);
  const fd = openSync(log, 'w', 0o600);
  const started = Date.now();
  const result = spawnSync(command, args, { cwd: HERE, env: { ...process.env, ...env }, stdio: ['ignore', fd, fd], timeout, killSignal: 'SIGTERM' });
  closeSync(fd);
  const exit = result.status ?? result.signal ?? (result.error ? `error: ${result.error.message}` : null);
  const entry = { name, command: [command, ...args].join(' '), env, exit, seconds: Math.round((Date.now() - started) / 1000), log };
  record.steps.push(entry);
  await writeRecord();
  console.log(`${exit === 0 ? 'ok  ' : 'FAIL'} ${name} (exit ${exit}, ${entry.seconds} s)`);
  if (exit !== 0 && !flag('--continue')) {
    console.error(`Stopped at ${name}. See ${log}.`);
    process.exit(1);
  }
  return exit === 0;
}

// 1. Disposable clones. Nothing ever writes to the supplied trees.
const trees = {};
for (const [label, source] of Object.entries(inputs)) {
  trees[label] = path.join(scratch, 'trees', label);
  await fs.mkdir(path.dirname(trees[label]), { recursive: true, mode: 0o700 });
  await step(`clone-${label}`, '/bin/cp', ['-cR', await fs.realpath(source), trees[label]]);
  await step(`writable-${label}`, '/bin/chmod', ['-R', 'u+w', trees[label]]);
  await fs.rm(path.join(trees[label], '.openclaw-lifecycle-pending'), { force: true });
}

// Verify before --apply writes closure digests or builds an artifact from them.
const isolatedAudit = path.join(scratch, 'isolated-audit.json');
try {
  const [stock, core, full] = await Promise.all([trees.stock, trees.core, trees.coreTalk].map(distHashes));
  const receipt = JSON.parse(await fs.readFile(coreAudit)), patch = JSON.parse(await fs.readFile(talkPatch));
  const pins = composedReleasePins({ version, stock, core, full, receipt, patch });
  await fs.writeFile(isolatedAudit, JSON.stringify({ runtime: version, completeDist: true, pins }, null, 1) + '\n');
  record.isolatedPins = { files: Object.keys(pins).length, problems: [] };
  record.steps.push({ name: 'isolated-pins', exit: 0 });
} catch (error) {
  record.steps.push({ name: 'isolated-pins', exit: 1, problems: [error.message] });
  await writeRecord();
  throw error;
}
await writeRecord();

// 2. Digests and the core route.
const node = process.execPath;
await step('audit-composed-release', node, ['--experimental-vm-modules', 'audit-composed-release.mjs', ...(flag('--apply') ? ['--apply'] : []),
  '--talk-patch', path.resolve(talkPatch), trees.core, trees.coreTalk], { timeout: 600_000 });

// 3. Profile and Talk tests on each composition.
const tests = [profileTest, 'check-update-compatibility.test.mjs', 'talk-consult-route.test.mjs', 'talk-consult-inherited-model.test.mjs'];
for (const label of ['coreTalk', 'core']) {
  await step(`tests-${label}`, node, ['--test', '--test-concurrency=1', ...tests], { timeout: 1_200_000,
    env: { OPENCLAW_PROFILE_BYTES: trees.stock, OPENCLAW_PROFILE_COMPOSED_BYTES: trees[label], OPENCLAW_TALK_PROFILE_BYTES: trees[label] } });
}

// 4. A plugin from this checkout, as updated by step 2.
const plugin = path.join(scratch, 'plugin');
await step('build-plugin', node, ['--input-type=module', '-e',
  `const { buildSqlitePlugin } = await import(${JSON.stringify(path.join(HERE, 'build-sqlite-plugin.mjs'))}); await buildSqlitePlugin(${JSON.stringify(plugin)});`]);

// 6. The update gate a real update runs, on the same built plugin.
const vimicateDir = path.join(scratch, 'home', 'vimicate');
await fs.mkdir(vimicateDir, { recursive: true, mode: 0o700 });
const config = path.join(scratch, 'openclaw.json');
await fs.writeFile(config, JSON.stringify({ plugins: { load: { paths: [plugin] }, entries: { 'vimicate-history-family': { enabled: true, config: {
  packageRoot: trees.coreTalk, stateDir: path.join(scratch, 'home', 'state'), vimicateDir,
  manifestPath: path.join(vimicateDir, 'manifest.json'), secretPath: path.join(vimicateDir, 'secret') } } } } }), { mode: 0o600 });
const checker = ['check-update-compatibility.mjs', config, '--tag', version, '--package', trees.coreTalk];
if (flag('--prepare-only')) {
  record.pending = ['isolated-gateway', 'check-history', 'check-final'];
  await writeRecord();
  console.log(`Prepared for isolated Gateway: ${scratch}`);
  process.exit(record.steps.every(entry => entry.exit === 0) ? 0 : 1);
}
await step('isolated-gateway', node, ['--test', 'isolated-gateway-acceptance.test.mjs'], { timeout: 900_000, env: {
  OPENCLAW_ISOLATED_STOCK: trees.stock, OPENCLAW_ISOLATED_COMPOSED: trees.coreTalk, OPENCLAW_ISOLATED_AUDIT: isolatedAudit,
  OPENCLAW_ISOLATED_PLUGIN: plugin, OPENCLAW_ISOLATED_REPORT: path.join(scratch, 'isolated-report.json') } });

await step('check-history', node, [...checker, '--require-history'], { timeout: 300_000 });
const passed = await step('check-final', node, [...checker, '--require-history', '--require-live-voice'], { timeout: 300_000 });

record.finishedAt = new Date().toISOString();
record.passed = passed && record.steps.every(entry => entry.exit === 0);
await writeRecord();
console.log(`${record.passed ? 'PASSED' : 'FAILED'}: ${path.join(scratch, 'composed-check.json')}`);
process.exitCode = record.passed ? 0 : 1;
