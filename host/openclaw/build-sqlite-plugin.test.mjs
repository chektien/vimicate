import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import crypto from 'node:crypto';
import { buildSqlitePlugin, sqlitePluginManifest } from './build-sqlite-plugin.mjs';
import { verifyArtifactIntegrity } from './plugin-artifact-integrity.mjs';
import { PROFILES } from './sqlite-history-profiles.mjs';

test('update fixtures work with a symlinked Terminal temporary directory', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-terminal-temp-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const alias = path.join(root, 'terminal-temp');
  await fs.symlink(root, alias);
  // macOS Terminal commonly supplies /var/... or /tmp, both symlink aliases.
  // Run the real consumers without relaxing the builder's fixed-parent guard.
  const env = { ...process.env, TMPDIR: alias, TMP: alias, TEMP: alias };
  delete env.NODE_TEST_CONTEXT;
  const { stdout } = await promisify(execFile)(process.execPath, ['--test', '--test-reporter=tap', '--test-concurrency=1',
    ...['check-update-compatibility.test.mjs', 'sqlite-history-runtime-acceptance.test.mjs']
      .map(name => fileURLToPath(new URL(name, import.meta.url)))], {
    // Three cold readers each own 180s setup + 30s operations, plus 90s for checker/build overhead.
    env, timeout: 720000,
  });
  assert.match(stdout, /# tests 12\b/);
  assert.match(stdout, /# fail 0\b/);
  if (env.OPENCLAW_HISTORY_TEST_PACKAGE_ROOT) assert.doesNotMatch(stdout, /exact audited runtime archived[^\n]*# SKIP/u);
});

test('packaged integration explicitly activates at startup and excludes old JSONL writers', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-plugin-artifact-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const result = await buildSqlitePlugin(path.join(root, 'plugin'));
  assert.equal(sqlitePluginManifest.activation.onStartup, true);
  assert.equal(result.runtime, '2026.11.7');
  assert.deepEqual(sqlitePluginManifest.contracts, { gatewayMethodDispatch: ['authenticated-request'] });
  assert.equal(Object.keys(result.files).length, 244);
  for (const name of ['acp-identity.mjs', 'question-context-order.mjs', 'history-proof.mjs']) assert.ok(result.files[name], name);
  for (const name of ['talk-consult-runtime-profiles.mjs', 'talk-consult-runtime-core-profiles.mjs', 'talk-consult-profile-november7.mjs',
    'talk-consult-profile-december13.mjs', 'talk-consult-profile-december14.mjs', 'talk-consult-profile-december15.mjs']) assert.ok(result.files[name], name);
  for (const name of ['runtime-closure-november11.mjs', 'sqlite-history-profiles-november11.mjs',
    ...['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].map(part => `host-closure-november11-${part}.mjs`)]) assert.ok(result.files[name], name);
  for (const release of ['december3', 'december4', 'december5', 'december6', 'december7']) {
    for (const name of [`runtime-closure-${release}.mjs`, `sqlite-history-profiles-${release}.mjs`,
      ...['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'].map(part => `host-closure-${release}-${part}.mjs`)]) assert.ok(result.files[name], name);
  }
  for (const name of ['talk-consult-route.mjs', 'talk-consult-runtime.mjs', ...['a', 'b', 'c', 'd'].map(part => `talk-closure-november11-${part}.mjs`),
    ...['december3', 'december4', 'december5', 'december6', 'december7'].flatMap(release => ['a', 'b', 'c', 'd', 'e'].map(part => `talk-closure-${release}-${part}.mjs`))]) {
    assert.ok(result.files[name], name);
  }
  assert.ok(result.files['session-billing.mjs']);
  assert.ok(result.files['acp-identity.mjs']);
  assert.ok(result.files['host-health.mjs']);
  assert.ok(result.files['sqlite-history-profiles-november7.mjs']);
  for (const name of ['runtime-reach-november7.mjs', 'runtime-reach-november7-dispatch.mjs', 'runtime-reach-november7-display.mjs', 'sqlite-history-profiles-november7-closure.mjs']) assert.ok(result.files[name], name);
  assert.ok(result.files['session-run-truth-profiles-november7.mjs']);
  assert.ok(result.files['vimicate-narration-validation.mjs']);
  assert.ok(result.files['vimicate-narration-worker.mjs']);
  assert.ok(result.files['sqlite-history-profiles-october.mjs']);
  const packaged = await import(pathToFileURL(path.join(result.destination, 'sqlite-history-profiles.mjs')));
  assert.deepEqual(packaged.PROFILES, PROFILES);
  assert.ok(result.files['vimicate-narration-page-views.mjs']);
  const integrity = await verifyArtifactIntegrity(result.destination);
  assert.equal(result.buildId, integrity.buildId);
  if (integrity.sourceRevision === null) assert.equal(integrity.sourceDirty, null);
  else {
    assert.match(integrity.sourceRevision, /^[a-f0-9]{40}$/);
    assert.equal(typeof integrity.sourceDirty, 'boolean');
  }
  const manifest = JSON.parse(await fs.readFile(path.join(result.destination, 'openclaw.plugin.json')));
  assert.deepEqual(manifest, sqlitePluginManifest);
  const metadata = JSON.parse(await fs.readFile(path.join(result.destination, 'package.json')));
  assert.equal(metadata.license, 'MIT');
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.9.2'));
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.9.4'));
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.9.5'));
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.9.6'));
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.9.8'));
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.9.9'));
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.10.2'));
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.10.4'));
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.10.5'));
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.10.6'));
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.10.7'));
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.10.8'));
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.10.10'));
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.11.1'));
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.11.3'));
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.11.4'));
  // One artifact must load on the installed runtime and on the update target.
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.11.6'));
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.11.7'));
  assert.equal(metadata.vimicate.auditedRuntimes.includes('2026.11.2'), false);
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.11.11'));
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.12.3'));
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.12.4'));
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.12.5'));
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.12.6'));
  assert.ok(metadata.vimicate.auditedRuntimes.includes('2026.12.7'));
  for (const unaudited of ['2026.12.1', '2026.12.2', '2026.12.8']) assert.equal(metadata.vimicate.auditedRuntimes.includes(unaudited), false);
  assert.equal(Object.keys(result.files).some(name => name.includes('ledger') || name.includes('installer')), false);
  const split = path.join(result.destination, 'sqlite-history-profiles-october.mjs');
  const splitBytes = await fs.readFile(split);
  await fs.appendFile(split, '\n// changed fingerprint partition\n');
  await assert.rejects(verifyArtifactIntegrity(result.destination), /integrity mismatch/);
  await fs.writeFile(split, splitBytes);
  const validators = path.join(result.destination, 'vimicate-narration-validation.mjs');
  const validatorBytes = await fs.readFile(validators);
  await fs.appendFile(validators, '\n// changed record validator\n');
  await assert.rejects(verifyArtifactIntegrity(result.destination), /integrity mismatch/);
  await fs.writeFile(validators, validatorBytes);
  await fs.appendFile(path.join(result.destination, 'index.mjs'), '\n// altered entry\n');
  await assert.rejects(verifyArtifactIntegrity(result.destination), /integrity mismatch/);
  await assert.rejects(buildSqlitePlugin(result.destination), /EEXIST/);
  await fs.symlink(root, path.join(root, 'link'));
  await assert.rejects(buildSqlitePlugin(path.join(root, 'link', 'other')), /fixed absolute/);
});

test('source archives build licensed hash-verified artifacts without borrowing enclosing Git identity', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-archive-build-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await promisify(execFile)('git', ['init', '--quiet', root]);
  const archive = path.join(root, 'archive'), sources = path.join(archive, 'host/openclaw');
  await fs.cp(fileURLToPath(new URL('.', import.meta.url)), sources, { recursive: true });
  const { buildSqlitePlugin: build } = await import(pathToFileURL(path.join(sources, 'build-sqlite-plugin.mjs')));
  const { verifyArtifactIntegrity: verify } = await import(pathToFileURL(path.join(sources, 'plugin-artifact-integrity.mjs')));
  const destination = path.join(root, 'plugin');
  await assert.rejects(build(destination), { code: 'ENOENT' });
  await assert.rejects(fs.stat(destination), { code: 'ENOENT' });
  const license = 'MIT License\nCopyright (c) 2026 Synthetic test fixture\nPermission is hereby granted, free of charge\nTHE SOFTWARE IS PROVIDED "AS IS"\n';
  await fs.writeFile(path.join(archive, 'THIRD_PARTY_NOTICES.md'), 'Synthetic retained notice\n');
  await fs.writeFile(path.join(archive, 'LICENSE'), 'PLACEHOLDER');
  await assert.rejects(build(destination), /finalized project MIT license/);
  await fs.writeFile(path.join(archive, 'LICENSE'), license);
  const result = await build(destination), integrity = await verify(destination);
  assert.equal(integrity.schemaVersion, 29);
  assert.equal(integrity.sourceRevision, null);
  assert.equal(integrity.sourceDirty, null);
  assert.equal(integrity.files.LICENSE, crypto.createHash('sha256').update(license).digest('hex'));
  assert.equal(await fs.readFile(path.join(destination, 'LICENSE'), 'utf8'), license);
  assert.equal(JSON.parse(await fs.readFile(path.join(destination, 'package.json'))).license, 'MIT');
  assert.equal(result.buildId, integrity.buildId);
  await fs.appendFile(path.join(destination, 'THIRD_PARTY_NOTICES.md'), 'tampered\n');
  await assert.rejects(verify(destination), /integrity mismatch/);
});

// Freeze historical schemas here independently from today's packaging list.
// Deriving them by subtracting names from the current list hides schema drift.
const legacyPayload = [
  'sqlite-gateway-plugin.mjs', 'sqlite-history-runtime.mjs', 'sqlite-history-evidence.mjs',
  'sqlite-history-profiles.mjs', 'sqlite-history-profiles-legacy.mjs',
  'sqlite-history-authority.mjs', 'sqlite-history-reader.mjs', 'sqlite-history-family.mjs',
  'session-run-truth.mjs', 'sqlite-history-plugin.mjs', 'session-archive-verification.mjs',
  'thread-registry.mjs', 'thread-registry-merge.mjs', 'vimicate-narration-plugin-runtime.mjs',
  'project-files.mjs', 'project-file-primitives.mjs', 'icloud-materialize.mjs',
  'vimicate-narration-record-contract.mjs', 'vimicate-narration-state-store.mjs',
  'vimicate-narration-page-views.mjs', 'index.mjs', 'openclaw.plugin.json', 'package.json',
];
for (const schemaVersion of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]) {
  test(`existing v${schemaVersion} artifacts retain their exact historical payload set`, async t => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), `vimicate-v${schemaVersion}-integrity-`)));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const names = [...legacyPayload,
      ...(schemaVersion >= 2 ? ['LICENSE', 'THIRD_PARTY_NOTICES.md'] : []),
      ...(schemaVersion >= 3 ? ['project-file-access.mjs', 'hosted-project-files.mjs', 'ssh-file-access.mjs'] : []),
      ...(schemaVersion >= 4 ? ['sqlite-history-profiles-october.mjs'] : []),
      ...(schemaVersion >= 5 ? ['vimicate-narration-worker.mjs'] : []),
      ...(schemaVersion >= 6 ? ['vimicate-narration-validation.mjs'] : []),
      ...(schemaVersion >= 7 ? ['session-billing.mjs'] : []),
      ...(schemaVersion >= 8 ? ['session-run-truth-dispatch.mjs', 'sqlite-history-profiles-november6.mjs'] : []),
      ...(schemaVersion >= 9 ? ['sqlite-history-profiles-november6-closure.mjs'] : []),
      ...(schemaVersion >= 10 ? ['host-health.mjs'] : []),
      ...(schemaVersion >= 11 ? ['sqlite-history-profiles-november7.mjs'] : []),
      ...(schemaVersion >= 12 ? ['runtime-reach-november7.mjs', 'runtime-reach-november7-dispatch.mjs', 'runtime-reach-november7-display.mjs',
        'session-run-truth-profiles-november7.mjs', 'sqlite-history-profiles-november7-closure.mjs'] : []),
      ...(schemaVersion >= 13 ? ['runtime-reach-november7-backfill.mjs', 'worker-bundle-november7-state-a.mjs', 'worker-bundle-november7-state-b.mjs',
        'worker-bundle-november7-transcript-a.mjs', 'worker-bundle-november7-transcript-b.mjs'] : []),
      ...(schemaVersion >= 14 ? ['worker-bundle-november7-sqlite-a.mjs', 'worker-bundle-november7-sqlite-b.mjs'] : []),
      ...(schemaVersion >= 15 ? ['talk-consult-route.mjs', 'talk-consult-runtime.mjs'] : []),
      ...(schemaVersion >= 16 ? ['a', 'b', 'c', 'd'].map(part => `talk-closure-november11-${part}.mjs`) : []),
      ...(schemaVersion >= 17 ? ['runtime-closure-november11.mjs', 'sqlite-history-profiles-november11.mjs',
        ...(schemaVersion >= 18 ? ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'] : ['a', 'b', 'c', 'd', 'e', 'f', 'g'])
          .map(part => `host-closure-november11-${part}.mjs`)] : []),
    ].sort();
    const files = {};
    for (const name of names) {
      const bytes = `v${schemaVersion} fixture ${name}`;
      await fs.writeFile(path.join(root, name), bytes);
      files[name] = crypto.createHash('sha256').update(bytes).digest('hex');
    }
    const buildId = crypto.createHash('sha256').update(JSON.stringify(Object.entries(files)
      .sort(([a], [b]) => a.localeCompare(b)))).digest('hex');
    const manifest = { schemaVersion, buildId, sourceRevision: 'b'.repeat(40), sourceDirty: false, files };
    await fs.writeFile(path.join(root, 'vimicate-build.json'), JSON.stringify(manifest));
    assert.equal((await verifyArtifactIntegrity(root)).buildId, buildId);
    if (schemaVersion < 5) {
      // Pre-worker artifacts must retain their original exact payload set too.
      await fs.writeFile(path.join(root, 'vimicate-build.json'), JSON.stringify({ ...manifest,
        files: { ...files, 'vimicate-narration-worker.mjs': '0'.repeat(64) } }));
      await assert.rejects(verifyArtifactIntegrity(root), /invalid plugin build manifest/);
    }
    // Historical schemas cannot silently acquire a module added after them.
    const later = schemaVersion < 6 ? 'vimicate-narration-validation.mjs' : schemaVersion < 7 ? 'session-billing.mjs' : schemaVersion < 8 ? 'session-run-truth-dispatch.mjs' : schemaVersion < 9 ? 'sqlite-history-profiles-november6-closure.mjs' : schemaVersion < 10 ? 'host-health.mjs' : schemaVersion < 11 ? 'sqlite-history-profiles-november7.mjs' : schemaVersion < 12 ? 'runtime-reach-november7.mjs' : schemaVersion < 13 ? 'worker-bundle-november7-state-a.mjs' : schemaVersion < 14 ? 'worker-bundle-november7-sqlite-a.mjs' : schemaVersion < 15 ? 'talk-consult-route.mjs' : schemaVersion < 16 ? 'talk-closure-november11-a.mjs' : schemaVersion < 17 ? 'runtime-closure-november11.mjs' : schemaVersion < 18 ? 'host-closure-november11-h.mjs' : 'runtime-closure-december3.mjs';
    await fs.writeFile(path.join(root, 'vimicate-build.json'), JSON.stringify({ ...manifest,
      files: { ...files, [later]: '0'.repeat(64) } }));
    await assert.rejects(verifyArtifactIntegrity(root), /invalid plugin build manifest/);
    await fs.writeFile(path.join(root, 'vimicate-build.json'), JSON.stringify(manifest));
    await fs.appendFile(path.join(root, 'index.mjs'), 'tampered');
    await assert.rejects(verifyArtifactIntegrity(root), /integrity mismatch/);
  });
}
