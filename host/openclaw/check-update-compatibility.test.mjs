import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { checkUpdateCompatibility } from './check-update-compatibility.mjs';
import { buildSqlitePlugin } from './build-sqlite-plugin.mjs';
import { writeArtifactIntegrity } from './plugin-artifact-integrity.mjs';
import { resolveVimicateActivation } from './openclaw-plugin-activation.mjs';
import { VIMICATE_CONFIG_FIELDS, VIMICATE_CONFIG_SCHEMA, loaderPathRefusal, vimicateConfigRefusal } from './openclaw-plugin-admission.mjs';

const execFileAsync = promisify(execFile);
const ID = 'vimicate-history-family';
// The five integration paths the plugin needs. The fixed registry directory must exist when it registers.
const integration = vimicateDir => ({ packageRoot: '/opt/openclaw', stateDir: '/var/openclaw', vimicateDir,
  manifestPath: '/var/vimicate/manifest.json', secretPath: '/var/vimicate/secret' });
const enabledEntry = vimicateDir => ({ enabled: true, config: integration(vimicateDir) });

test('preflight blocks unaudited runtimes and duplicate discovery before lifecycle work', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-update-check-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const selected = path.join(root, 'current');
  await buildSqlitePlugin(selected);
  const manifest = JSON.stringify({ id: 'vimicate-history-family' });
  const config = { plugins: { entries: { [ID]: enabledEntry(root) }, load: { paths: [selected] } } };
  await checkUpdateCompatibility(config, '2026.9.2');
  await checkUpdateCompatibility(config, '2026.9.7');
  await checkUpdateCompatibility(config, '2026.9.9');
  await checkUpdateCompatibility(config, '2026.10.2');
  await checkUpdateCompatibility(config, '2026.10.4');
  await checkUpdateCompatibility(config, '2026.10.5');
  await checkUpdateCompatibility(config, '2026.10.10');
  await checkUpdateCompatibility(config, '2026.11.1');
  await checkUpdateCompatibility(config, '2026.11.3');
  await checkUpdateCompatibility(config, '2026.11.4');
  await checkUpdateCompatibility(config, '2026.11.7');
  await checkUpdateCompatibility(config, '2026.11.11');
  await checkUpdateCompatibility(config, '2026.12.3');
  await checkUpdateCompatibility(config, '2026.12.4');
  await checkUpdateCompatibility(config, '2026.12.5');
  await checkUpdateCompatibility(config, '2026.12.6');
  await checkUpdateCompatibility(config, '2026.12.7');
  await checkUpdateCompatibility(config, '2026.12.10');
  await checkUpdateCompatibility(config, '2026.12.11');
  await checkUpdateCompatibility(config, '2026.12.13');
  await checkUpdateCompatibility(config, '2026.12.14');
  await checkUpdateCompatibility(config, '2026.12.15');
  for (const unaudited of ['2026.12.1', '2026.12.2', '2026.12.8', '2026.12.9', '2026.12.12', '2026.12.3-1', '2026.12.4-1', '2026.12.5-1', '2026.12.6-1', '2026.12.7-1', '2026.12.10-1', '2026.12.11-1', '2026.12.13-1', '2026.12.14-1', '2026.12.15-1']) {
    await assert.rejects(checkUpdateCompatibility(config, unaudited), /no audited compatibility/);
  }
  await assert.rejects(checkUpdateCompatibility(config, '2026.11.5'), /no audited compatibility/);
  await assert.rejects(checkUpdateCompatibility(config, '2026.11.2'), /no audited compatibility/);
  await assert.rejects(checkUpdateCompatibility(config, '2026.9.3'), /no audited compatibility/);
  await assert.rejects(checkUpdateCompatibility(config, 'latest'), /explicit audited release/);
  const packageRoot = path.join(root, 'archive', 'package');
  await fs.mkdir(packageRoot, { recursive: true });
  await fs.writeFile(path.join(packageRoot, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2026.9.2' }));
  const archive = path.join(root, 'openclaw-local.tgz');
  await execFileAsync('tar', ['-C', path.dirname(packageRoot), '-czf', archive, 'package']);
  await checkUpdateCompatibility(config, archive);
  const duplicate = path.join(root, 'old');
  await fs.mkdir(duplicate);
  await fs.writeFile(path.join(duplicate, 'openclaw.plugin.json'), manifest);
  await assert.rejects(checkUpdateCompatibility(config, '2026.9.2'), /duplicate sibling/);
  await fs.rm(duplicate, { recursive: true });
  await fs.appendFile(path.join(selected, 'sqlite-history-runtime.mjs'), '\n// changed after build\n');
  await assert.rejects(checkUpdateCompatibility(config, '2026.9.4'), /integrity mismatch/);
  await checkUpdateCompatibility({}, undefined);
});

// The 12.3 to 12.15 boundary owner a one-byte variant changes is the Claude CLI session history index the rows patch.
const CANDIDATE_RELEASES = {
  '2026.12.3': { closure: 'runtime-closure-december3.mjs', name: 'HOST_CLOSURE_DECEMBER_3', owner: 'infra/shared-worker-host-cli-session-history-C7XozC0W.mjs' },
  '2026.12.4': { closure: 'runtime-closure-december4.mjs', name: 'HOST_CLOSURE_DECEMBER_4', owner: 'infra/shared-worker-host-cli-session-history-Bww0uBv2.mjs' },
  '2026.12.5': { closure: 'runtime-closure-december5.mjs', name: 'HOST_CLOSURE_DECEMBER_5', owner: 'infra/shared-worker-host-cli-session-history-B8GwN1wm.mjs' },
  '2026.12.6': { closure: 'runtime-closure-december6.mjs', name: 'HOST_CLOSURE_DECEMBER_6', owner: 'infra/shared-worker-host-cli-session-history-Br6b4jF-.mjs',
    stub: 'session-row-projection-BBw_dNuw.mjs' },
  '2026.12.7': { closure: 'runtime-closure-december7.mjs', name: 'HOST_CLOSURE_DECEMBER_7', owner: 'infra/shared-worker-host-cli-session-history-CI_Inj13.mjs',
    stub: 'session-row-projection-CA02uVj0.mjs' },
  '2026.12.10': { closure: 'runtime-closure-december10.mjs', name: 'HOST_CLOSURE_DECEMBER_10', owner: 'infra/shared-worker-host-cli-session-history-CJqg0FHv.mjs',
    stub: 'session-row-projection-DJtb2NC0.mjs' },
  '2026.12.11': { closure: 'runtime-closure-december11.mjs', name: 'HOST_CLOSURE_DECEMBER_11', owner: 'infra/shared-worker-host-cli-session-history-DgbaKx8d.mjs',
    stub: 'session-row-projection-Dv3FCXct.mjs' },
  '2026.12.13': { closure: 'runtime-closure-december13.mjs', name: 'HOST_CLOSURE_DECEMBER_13', owner: 'infra/shared-worker-host-cli-session-history-TQtEMN_v.mjs',
    stub: 'session-row-projection-CzwBsfCN.mjs' },
  '2026.12.14': { closure: 'runtime-closure-december14.mjs', name: 'HOST_CLOSURE_DECEMBER_14', owner: 'infra/shared-worker-host-cli-session-history-7xwq1AZl.mjs',
    stub: 'session-row-projection-Dn1m0sQY.mjs' },
  '2026.12.15': { closure: 'runtime-closure-december15.mjs', name: 'HOST_CLOSURE_DECEMBER_15', owner: 'infra/shared-worker-host-cli-session-history-KUcyElso.mjs',
    stub: 'session-row-projection-DJfkkIez.mjs' },
};
const candidateRoots = await Promise.all(['OPENCLAW_PROFILE_BYTES', 'OPENCLAW_PROFILE_COMPOSED_BYTES'].map(async name => {
  const supplied = process.env[name];
  if (!supplied) return undefined;
  const { version } = JSON.parse(await fs.readFile(path.join(supplied, 'package.json'), 'utf8'));
  return Object.hasOwn(CANDIDATE_RELEASES, version) ? { root: await fs.realpath(supplied), version } : undefined;
}));

test('a candidate package must be the audited composition of the exact target before an update', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-update-package-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const selected = path.join(root, 'current');
  await buildSqlitePlugin(selected);
  const config = { plugins: { entries: { [ID]: enabledEntry(root) }, load: { paths: [selected] } } };
  const fake = path.join(root, 'openclaw');
  await fs.mkdir(path.join(fake, 'dist'), { recursive: true });
  await fs.writeFile(path.join(fake, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2026.12.3' }));
  await fs.writeFile(path.join(fake, 'dist', 'chat-history-pages-DITtT0BS.mjs'), 'throw new Error("imported");');
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.3', { packageRoot: fake }),
    /not an audited 2026\.12\.3 composition: closure: missing module: /u);
  await assert.rejects(checkUpdateCompatibility(config, '2026.11.11', { packageRoot: fake }), /Candidate OpenClaw package is not 2026\.11\.11/u);
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.4', { packageRoot: fake }), /Candidate OpenClaw package is not 2026\.12\.4/u);
  const fake124 = path.join(root, 'openclaw-1204');
  await fs.mkdir(path.join(fake124, 'dist'), { recursive: true });
  await fs.writeFile(path.join(fake124, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2026.12.4' }));
  await fs.writeFile(path.join(fake124, 'dist', 'chat-history-pages-Dio6B2O3.mjs'), 'throw new Error("imported");');
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.4', { packageRoot: fake124 }),
    /not an audited 2026\.12\.4 composition: closure: missing module: /u);
  const fake125 = path.join(root, 'openclaw-1205');
  await fs.mkdir(path.join(fake125, 'dist'), { recursive: true });
  await fs.writeFile(path.join(fake125, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2026.12.5' }));
  await fs.writeFile(path.join(fake125, 'dist', 'chat-history-pages-BbaYrLTU.mjs'), 'throw new Error("imported");');
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.5', { packageRoot: fake125 }),
    /not an audited 2026\.12\.5 composition: closure: missing module: /u);
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.5', { packageRoot: fake124 }), /Candidate OpenClaw package is not 2026\.12\.5/u);
  const fake126 = path.join(root, 'openclaw-1206');
  await fs.mkdir(path.join(fake126, 'dist'), { recursive: true });
  await fs.writeFile(path.join(fake126, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2026.12.6' }));
  await fs.writeFile(path.join(fake126, 'dist', 'chat-history-pages-BVa2LFk_.mjs'), 'throw new Error("imported");');
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.6', { packageRoot: fake126 }),
    /not an audited 2026\.12\.6 composition: closure: missing module: /u);
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.6', { packageRoot: fake125 }), /Candidate OpenClaw package is not 2026\.12\.6/u);
  const fake127 = path.join(root, 'openclaw-1207');
  await fs.mkdir(path.join(fake127, 'dist'), { recursive: true });
  await fs.writeFile(path.join(fake127, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2026.12.7' }));
  await fs.writeFile(path.join(fake127, 'dist', 'chat-history-pages-CeZqWSzH.mjs'), 'throw new Error("imported");');
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.7', { packageRoot: fake127 }),
    /not an audited 2026\.12\.7 composition: closure: missing module: /u);
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.7', { packageRoot: fake126 }), /Candidate OpenClaw package is not 2026\.12\.7/u);
  const fake1210 = path.join(root, 'openclaw-1210');
  await fs.mkdir(path.join(fake1210, 'dist'), { recursive: true });
  await fs.writeFile(path.join(fake1210, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2026.12.10' }));
  await fs.writeFile(path.join(fake1210, 'dist', 'chat-history-pages-n7_AQ9vJ.mjs'), 'throw new Error("imported");');
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.10', { packageRoot: fake1210 }),
    /not an audited 2026\.12\.10 composition: closure: missing module: /u);
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.10', { packageRoot: fake127 }), /Candidate OpenClaw package is not 2026\.12\.10/u);
  const fake1211 = path.join(root, 'openclaw-1211');
  await fs.mkdir(path.join(fake1211, 'dist'), { recursive: true });
  await fs.writeFile(path.join(fake1211, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2026.12.11' }));
  await fs.writeFile(path.join(fake1211, 'dist', 'chat-history-pages-BqEr_k2i.mjs'), 'throw new Error("imported");');
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.11', { packageRoot: fake1211 }),
    /not an audited 2026\.12\.11 composition: closure: missing module: /u);
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.11', { packageRoot: fake1210 }), /Candidate OpenClaw package is not 2026\.12\.11/u);
  const fake1213 = path.join(root, 'openclaw-1213');
  await fs.mkdir(path.join(fake1213, 'dist'), { recursive: true });
  await fs.writeFile(path.join(fake1213, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2026.12.13' }));
  await fs.writeFile(path.join(fake1213, 'dist', 'chat-history-pages-B-z8IeAz.mjs'), 'throw new Error("imported");');
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.13', { packageRoot: fake1213 }),
    /not an audited 2026\.12\.13 composition: closure: missing module: /u);
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.13', { packageRoot: fake1211 }), /Candidate OpenClaw package is not 2026\.12\.13/u);
  const fake1214 = path.join(root, 'openclaw-1214');
  await fs.mkdir(path.join(fake1214, 'dist'), { recursive: true });
  await fs.writeFile(path.join(fake1214, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2026.12.14' }));
  await fs.writeFile(path.join(fake1214, 'dist', 'chat-history-pages-D4JdKBQh.mjs'), 'throw new Error("imported");');
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.14', { packageRoot: fake1214 }),
    /not an audited 2026\.12\.14 composition: closure: missing module: /u);
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.14', { packageRoot: fake1213 }), /Candidate OpenClaw package is not 2026\.12\.14/u);
  const fake1215 = path.join(root, 'openclaw-1215');
  await fs.mkdir(path.join(fake1215, 'dist'), { recursive: true });
  await fs.writeFile(path.join(fake1215, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2026.12.15' }));
  await fs.writeFile(path.join(fake1215, 'dist', 'chat-history-pages-FFjtXt6B.mjs'), 'throw new Error("imported");');
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.15', { packageRoot: fake1215 }),
    /not an audited 2026\.12\.15 composition: closure: missing module: /u);
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.15', { packageRoot: fake1214 }), /Candidate OpenClaw package is not 2026\.12\.15/u);
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.3', { packageRoot: 'relative' }), /absolute directory/u);
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.3', { requireLiveVoice: true }), /only be required of an unpacked candidate/u);
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.3', { packageRoot: path.join(root, 'missing') }), /does not exist/u);
  // A runtime listed as audited without both boundary profiles refuses instead of passing on zero hashes.
  const older = path.join(root, 'openclaw-older');
  await fs.mkdir(path.join(older, 'dist'), { recursive: true });
  await fs.writeFile(path.join(older, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2026.11.4' }));
  await assert.rejects(checkUpdateCompatibility(config, '2026.11.4', { packageRoot: older }),
    /not an audited 2026\.11\.4 composition: no audited run-truth profile/u);
  // With the plugin off a named candidate must still exist, and the result never claims a boundary pass.
  for (const [disabled, reason] of [[{}, 'not configured'], [{ plugins: { entries: { 'vimicate-history-family': { enabled: false } } } }, 'disabled in config']]) {
    assert.deepEqual(await checkUpdateCompatibility(disabled, '2026.12.3'), { skipped: 'plugin-inactive', reason });
    await assert.rejects(checkUpdateCompatibility(disabled, '2026.12.3', { packageRoot: path.join(root, 'missing') }), /does not exist/u);
    await assert.rejects(checkUpdateCompatibility(disabled, '2026.12.3', { packageRoot: 'relative' }), /absolute directory/u);
    await assert.rejects(checkUpdateCompatibility(disabled, '2026.12.3', { packageRoot: older }), /is not 2026\.12\.3/u);
    await assert.rejects(checkUpdateCompatibility(disabled, undefined, { packageRoot: fake }), /explicit audited release/u);
    assert.deepEqual(await checkUpdateCompatibility(disabled, '2026.12.3', { packageRoot: fake }), { skipped: 'plugin-inactive', reason });
    await assert.rejects(checkUpdateCompatibility(disabled, '2026.12.3', { packageRoot: fake, requireLiveVoice: true }), /would not load the Vimicate plugin/u);
  }
  // The CLI reports the same refusal and exits nonzero.
  const configPath = path.join(root, 'openclaw.json');
  await fs.writeFile(configPath, JSON.stringify(config));
  const cli = path.join(import.meta.dirname, 'check-update-compatibility.mjs');
  await assert.rejects(execFileAsync(process.execPath, [cli, configPath, '--tag', '2026.12.3', '--package', fake]),
    error => error.code === 1 && /not an audited 2026\.12\.3 composition/u.test(error.stderr));
  const disabledPath = path.join(root, 'disabled.json');
  await fs.writeFile(disabledPath, JSON.stringify({}));
  await assert.rejects(execFileAsync(process.execPath, [cli, disabledPath, '--tag', '2026.12.3', '--package', path.join(root, 'missing')]),
    error => error.code === 1 && /does not exist/u.test(error.stderr));
  const skipped = await execFileAsync(process.execPath, [cli, disabledPath, '--tag', '2026.12.3', '--package', fake]);
  assert.match(skipped.stdout, /would not load the Vimicate plugin \(not configured\); the candidate package exists but its boundary was NOT checked/u);
  assert.doesNotMatch(skipped.stdout, /boundary passed/u);
  // A self-consistent artifact with a different per-release Talk profile cannot vouch for this checkout.
  await fs.appendFile(path.join(selected, 'talk-consult-profile-december15.mjs'), '\n');
  await fs.rm(path.join(selected, 'vimicate-build.json'));
  await writeArtifactIntegrity(selected);
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.15', { packageRoot: fake1215 }), /audited runtime boundary/u);
  // An unsealed change fails the integrity check first.
  const profile = path.join(selected, 'sqlite-history-profiles-december3.mjs');
  await fs.appendFile(profile, '\n// different audit\n');
  await assert.rejects(checkUpdateCompatibility(config, '2026.12.3', { packageRoot: fake }), /integrity mismatch/u);
});

test('the 12.3 to 12.15 stock and composed candidates pass and a one-byte variant is refused', { skip: !candidateRoots.some(Boolean) }, async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-update-package-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const selected = path.join(root, 'current');
  await buildSqlitePlugin(selected);
  const config = { plugins: { entries: { [ID]: enabledEntry(root) }, load: { paths: [selected] } } };
  const configPath = path.join(root, 'openclaw.json');
  await fs.writeFile(configPath, JSON.stringify(config));
  const cli = path.join(import.meta.dirname, 'check-update-compatibility.mjs');
  const { TALK_CONSULT_CORE_ROUTE_PROFILES, TALK_CONSULT_RUNTIME_PROFILES, detectTalkConsultStockRoute, talkConsultCoreRouteHashes } = await import('./talk-consult-runtime.mjs');
  for (const { root: candidate, version } of candidateRoots.filter(Boolean)) {
    const { stdout } = await execFileAsync(process.execPath, [cli, configPath, '--tag', version, '--package', candidate]);
    assert.match(stdout, /candidate package boundary passed/u);
    // Live Voice is admitted on the six Talk owners or, on 12.7 and 12.10, on the stock session route, and only then
    // can an update require it.
    const owners = Object.entries(TALK_CONSULT_CORE_ROUTE_PROFILES[version] ?? {});
    const core = owners.length > 0 && (await Promise.all(owners.map(async ([name, hash]) => talkConsultCoreRouteHashes(hash).includes(crypto.createHash('sha256').update(await fs.readFile(path.join(candidate, 'dist', name))).digest('hex'))))).every(Boolean);
    const stock = !core && await detectTalkConsultStockRoute(path.join(candidate, 'dist'), version);
    const talk = core || stock, admittedAs = core ? 'core-session-route' : 'stock-session-route';
    // A release without a Talk route profile would be refused before the core route is read.
    const blocked = Object.hasOwn(TALK_CONSULT_RUNTIME_PROFILES, version) ? 'core-route-unverified' : 'no-talk-profile';
    assert.deepEqual((await checkUpdateCompatibility(config, version, { packageRoot: candidate })).liveVoice,
      talk ? { admitted: true, reason: admittedAs } : { admitted: false, reason: blocked });
    assert.match(stdout, talk ? new RegExp(`Live Voice admitted: ${admittedAs}`, 'u') : new RegExp(`Live Voice blocked: ${blocked}`, 'u'));
    const required = execFileAsync(process.execPath, [cli, configPath, '--tag', version, '--package', candidate, '--require-live-voice']);
    if (talk) assert.match((await required).stdout, new RegExp(`Live Voice admitted: ${admittedAs}`, 'u'));
    else await assert.rejects(required, error => error.code === 1 && new RegExp(`does not admit Live Voice: ${blocked}`, 'u').test(error.stderr));
  }
  // Copy the pinned boundary only, then change one byte of the moved CLI history index.
  for (const { root: source, version } of candidateRoots.filter(Boolean)) {
    const release = CANDIDATE_RELEASES[version];
    const closure = (await import(`./${release.closure}`))[release.name];
    const variant = path.join(root, `variant-${version}`);
    for (const name of closure.paths) {
      await fs.mkdir(path.dirname(path.join(variant, 'dist', name)), { recursive: true });
      await fs.copyFile(path.join(source, 'dist', name), path.join(variant, 'dist', name));
    }
    await fs.writeFile(path.join(variant, 'package.json'), JSON.stringify({ name: 'openclaw', version }));
    // The Talk route closure is absent from this copy, so Live Voice is reported blocked and nothing else changes.
    assert.equal((await checkUpdateCompatibility(config, version, { packageRoot: variant })).liveVoice.reason,
      Object.hasOwn(TALK_CONSULT_RUNTIME_PROFILES, version) ? 'talk-closure-unaccepted' : 'no-talk-profile');
    if (release.stub) {
      // The prewarm loads the session row projection through this re-export alone, so its absence fails preflight.
      const stub = path.join(variant, 'dist', release.stub), aside = `${stub}.aside`;
      await fs.rename(stub, aside);
      await assert.rejects(checkUpdateCompatibility(config, version, { packageRoot: variant, requireHistory: true }),
        new RegExp(`not an audited ${version.replaceAll('.', '\\.')} composition: closure: missing module: ${release.stub.replaceAll('.', '\\.')}$`, 'u'));
      await assert.rejects(execFileAsync(process.execPath, [cli, configPath, '--tag', version, '--package', variant, '--require-history']),
        error => error.code === 1 && error.stderr.includes(`closure: missing module: ${release.stub}`));
      await fs.rename(aside, stub);
    }
    await fs.appendFile(path.join(variant, 'dist', release.owner), ' ');
    await assert.rejects(checkUpdateCompatibility(config, version, { packageRoot: variant }),
      new RegExp(`not an audited ${version.replaceAll('.', '\\.')} composition: closure: closure integrity mismatch`, 'u'));
  }
});

// OpenClaw's own activation order for a load-path plugin (config-state in 11.7, 11.11, 12.3, 12.4 and 12.5).
const withPlugins = (plugins, entry = { enabled: true }) => ({ plugins: { ...plugins, entries: { ...plugins.entries, [ID]: entry } } });
const NOT_LOADING = [
  ['plugins disabled', withPlugins({ enabled: false })],
  ['blocked by denylist', withPlugins({ deny: [' Vimicate-History-Family '] })],
  ['not in allowlist', withPlugins({ allow: ['some-other-plugin'] })],
];
const loading = vimicateDir => withPlugins({ enabled: true, allow: ['some-other-plugin', ID], deny: ['some-other-plugin'] }, enabledEntry(vimicateDir));
const LOADING = loading('/');

test('activation follows the loader order, including case, allowlist and default enablement', () => {
  for (const [reason, config] of NOT_LOADING) assert.deepEqual([resolveVimicateActivation(config).enabled, resolveVimicateActivation(config).reason], [false, reason]);
  assert.equal(resolveVimicateActivation(LOADING).reason, 'enabled in config');
  // Deny and an explicit disable win over the allowlist and the entry, in that order.
  assert.equal(resolveVimicateActivation(withPlugins({ allow: [ID], deny: [ID] })).reason, 'blocked by denylist');
  assert.equal(resolveVimicateActivation(withPlugins({ enabled: false, deny: [ID] }, { enabled: false })).reason, 'plugins disabled');
  assert.equal(resolveVimicateActivation(withPlugins({ allow: [ID] }, { enabled: false })).reason, 'disabled in config');
  // A non-bundled plugin with no entry loads by default, and an allowlist alone selects it.
  assert.deepEqual([resolveVimicateActivation({}).enabled, resolveVimicateActivation({}).reason], [true, 'enabled by default']);
  assert.equal(resolveVimicateActivation({ plugins: { allow: ['VIMICATE-HISTORY-FAMILY'] } }).reason, 'selected in allowlist');
  assert.equal(resolveVimicateActivation({ plugins: { allow: [] } }).enabled, true);
  // Non-string list items are ignored and a non-boolean `enabled` is not a disable.
  assert.equal(resolveVimicateActivation(withPlugins({ allow: [7, null] }, { enabled: 'false' })).enabled, true);
  assert.equal(resolveVimicateActivation({ plugins: { enabled: 0 } }).reason, 'plugins disabled');
  // The plugin's hook grant reads its exact key, and an ambiguous or slotted configuration is refused.
  assert.equal(resolveVimicateActivation(withPlugins({}, { hooks: { allowConversationAccess: true } })).grant, true);
  assert.equal(resolveVimicateActivation({ plugins: { entries: { 'Vimicate-History-Family': { hooks: { allowConversationAccess: true } } } } }).grant, false);
  assert.throws(() => resolveVimicateActivation({ plugins: { entries: { [ID]: {}, 'VIMICATE-history-family': { enabled: false } } } }), /2 entries for the Vimicate plugin/u);
  assert.throws(() => resolveVimicateActivation({ plugins: { slots: { memory: ID } } }), /slots\.memory names the Vimicate plugin/u);
  assert.throws(() => resolveVimicateActivation({ plugins: { slots: { contextEngine: ` ${ID}` } } }), /slots\.contextEngine/u);
});

// Every way the effective entry keeps the plugin from registering, with the loader's or the plugin's reason.
const MISSING = field => `${field}: must have required property '${field}'`;
const ALL_MISSING = `invalid config: ${VIMICATE_CONFIG_FIELDS.map(MISSING).join(', ')}`;
const RELATIVE = 'registration would fail: explicit absolute gateway integration paths required';
const REGISTRY = 'registration would fail: vimicate project files: fixed registry directory required';
const without = (config, field) => Object.fromEntries(Object.entries(config).filter(([name]) => name !== field));
async function unregistrable(root) {
  const full = integration(root);
  await fs.writeFile(path.join(root, 'registry-file'), '');
  await fs.symlink(root, path.join(root, 'registry-link'));
  return [
    ['no entry', undefined, ALL_MISSING],
    ['enabled without config', { enabled: true }, ALL_MISSING],
    ['null config', { config: null }, ALL_MISSING],
    ['config not an object', { config: 'paths' }, 'invalid config: <root>: must be object'],
    ...VIMICATE_CONFIG_FIELDS.map(field => [`missing ${field}`, { config: without(full, field) }, `invalid config: ${MISSING(field)}`]),
    ...VIMICATE_CONFIG_FIELDS.map(field => [`relative ${field}`, { config: { ...full, [field]: field === 'vimicateDir' ? 'vimicate' : `relative/${field}` } }, RELATIVE]),
    ['empty stateDir', { config: { ...full, stateDir: '' } }, 'invalid config: stateDir: must not have fewer than 1 characters'],
    ['numeric secretPath', { config: { ...full, secretPath: 7 } }, 'invalid config: secretPath: must be string'],
    ['extra homeDir', { config: { ...full, homeDir: '/home' } }, 'invalid config: <root>: must not have additional properties: "homeDir"'],
    ['missing registry directory', { config: { ...full, vimicateDir: path.join(root, 'absent') } }, REGISTRY],
    ['registry directory behind a symlink', { config: { ...full, vimicateDir: path.join(root, 'registry-link') } }, REGISTRY],
    ['registry path is a file', { config: { ...full, vimicateDir: path.join(root, 'registry-file') } }, 'registration would fail: vimicate project files: unsafe registry directory'],
  ];
}
const withEntry = (selected, entry) => ({ plugins: { ...(entry === undefined ? {} : { entries: { [ID]: entry } }), load: { paths: [selected] } } });
const cli = path.join(import.meta.dirname, 'check-update-compatibility.mjs');

/** Neither requirement passes, the plain check never claims a boundary pass, and the CLI exits 1 with the reason. */
async function assertRefused(root, config, version, fake, reason) {
  const refusal = error => error.message.includes(`would not load the Vimicate plugin (${reason})`);
  await assert.rejects(checkUpdateCompatibility(config, version, { packageRoot: fake, requireLiveVoice: true }), refusal);
  await assert.rejects(checkUpdateCompatibility(config, version, { packageRoot: fake, requireHistory: true }), refusal);
  await assert.rejects(checkUpdateCompatibility(config, version, { requireHistory: true }), refusal);
  assert.deepEqual(await checkUpdateCompatibility(config, version, { packageRoot: fake }), { skipped: 'plugin-inactive', reason });
  const configPath = path.join(root, 'refused.json');
  await fs.writeFile(configPath, JSON.stringify(config));
  for (const flag of ['--require-live-voice', '--require-history']) {
    await assert.rejects(execFileAsync(process.execPath, [cli, configPath, '--tag', version, '--package', fake, flag]),
      error => error.code === 1 && error.stderr.includes(`would not load the Vimicate plugin (${reason})`) && !/passed/u.test(error.stdout));
  }
}
async function emptyCandidate(root, version) {
  const fake = path.join(root, `openclaw-${version}`);
  await fs.mkdir(path.join(fake, 'dist'), { recursive: true });
  await fs.writeFile(path.join(fake, 'package.json'), JSON.stringify({ name: 'openclaw', version }));
  return fake;
}
const unaudited = version => new RegExp(`not an audited ${version.replaceAll('.', '\\.')} composition`, 'u');

test('a plugin OpenClaw would not load is never checked and cannot satisfy a Live Voice or history requirement', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-update-activation-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const selected = path.join(root, 'current');
  await buildSqlitePlugin(selected);
  for (const version of ['2026.12.15', '2026.12.14', '2026.12.13', '2026.12.11', '2026.12.10', '2026.12.7', '2026.12.6', '2026.12.5', '2026.12.4', '2026.12.3', '2026.11.11']) {
    const fake = await emptyCandidate(root, version);
    const load = config => ({ plugins: { ...config.plugins, load: { paths: [selected] } } });
    for (const [reason, config] of NOT_LOADING) await assertRefused(root, load(config), version, fake, reason);
    // The control reaches the candidate boundary, which this empty tree fails.
    for (const flag of ['requireLiveVoice', 'requireHistory']) {
      await assert.rejects(checkUpdateCompatibility(load(loading(root)), version, { packageRoot: fake, [flag]: true }), unaudited(version));
    }
  }
  // A release whose activation owner was not read cannot be required to load the plugin.
  await assert.rejects(checkUpdateCompatibility(withEntry(selected, enabledEntry(root)), '2026.11.4', { requireHistory: true }), /activation rules of OpenClaw 2026\.11\.4 are not audited/u);
});

test('an entry the loader or the plugin would refuse before registration never passes, and a complete one does', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-update-config-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const selected = path.join(root, 'current');
  await buildSqlitePlugin(selected);
  const cases = await unregistrable(root);
  for (const version of ['2026.12.15', '2026.12.14', '2026.12.13', '2026.12.11', '2026.12.10', '2026.12.7', '2026.12.6', '2026.12.5', '2026.12.4', '2026.12.3', '2026.11.11']) {
    const fake = await emptyCandidate(root, version);
    for (const [, entry, reason] of cases) await assertRefused(root, withEntry(selected, entry), version, fake, reason);
    // Positive controls: a complete entry reaches the candidate boundary with or without `enabled`.
    for (const entry of [{ config: integration(root) }, enabledEntry(root)]) {
      for (const flag of ['requireLiveVoice', 'requireHistory']) {
        await assert.rejects(checkUpdateCompatibility(withEntry(selected, entry), version, { packageRoot: fake, [flag]: true }), unaudited(version));
      }
    }
    assert.deepEqual(await checkUpdateCompatibility(withEntry(selected, { config: integration(root) }), version), { activation: 'enabled by default' });
  }
  // The plugin's own guard refuses each relative path before registering anything.
  const { registerVimicateSqliteGateway } = await import('./sqlite-gateway-plugin.mjs');
  const api = new Proxy({}, { get: () => { throw new Error('registered'); } });
  for (const field of VIMICATE_CONFIG_FIELDS) {
    assert.throws(() => registerVimicateSqliteGateway(api, { ...integration(root), [field]: 'relative' }), /explicit absolute gateway integration paths required/u);
  }
  // The selected manifest's schema is the one modelled, and a different one is not guessed at.
  const manifest = JSON.parse(await fs.readFile(path.join(selected, 'openclaw.plugin.json'), 'utf8'));
  assert.deepEqual(manifest.configSchema, JSON.parse(JSON.stringify(VIMICATE_CONFIG_SCHEMA)));
  assert.equal(vimicateConfigRefusal({}, integration(root)), 'missing config schema');
  assert.throws(() => vimicateConfigRefusal({ configSchema: { ...manifest.configSchema, required: [] } }, {}), /schema this checkout cannot evaluate/u);
  // A build whose registration code differs from this checkout cannot be vouched for, even with a consistent integrity record.
  await fs.appendFile(path.join(selected, 'sqlite-gateway-plugin.mjs'), '\n');
  await assert.rejects(checkUpdateCompatibility(withEntry(selected, enabledEntry(root)), '2026.12.3'), /integrity mismatch/u);
  await fs.rm(path.join(selected, 'vimicate-build.json'));
  await writeArtifactIntegrity(selected);
  await assert.rejects(checkUpdateCompatibility(withEntry(selected, enabledEntry(root)), '2026.12.3', { requireHistory: true }),
    /registers with different code \(sqlite-gateway-plugin\.mjs\)/u);
});

/** Unsafe build trees, each in its own directory because the loader caches what it discovered. */
async function unsafeBuilds(root) {
  const build = async name => { const directory = path.join(root, name); await buildSqlitePlugin(directory); return directory; };
  const worldRoot = await build('world-root');
  await fs.chmod(worldRoot, 0o707);
  const worldEntry = await build('world-entry');
  await fs.chmod(path.join(worldEntry, 'index.mjs'), 0o606);
  const hardlinked = await build('hardlinked');
  await fs.link(path.join(hardlinked, 'index.mjs'), path.join(root, 'hardlinked-index.mjs'));
  const symlinked = await build('symlinked');
  await fs.rename(path.join(symlinked, 'index.mjs'), path.join(root, 'symlinked-index.mjs'));
  await fs.symlink(path.join(root, 'symlinked-index.mjs'), path.join(symlinked, 'index.mjs'));
  const missing = await build('missing-entry');
  await fs.rm(path.join(missing, 'index.mjs'));
  return [
    [worldRoot, `blocked plugin candidate: world-writable path (${worldRoot}, mode=707)`],
    [worldEntry, `blocked plugin candidate: world-writable path (${path.join(worldEntry, 'index.mjs')}, mode=606)`],
    [hardlinked, 'extension entry escapes package directory: ./index.mjs'],
    [symlinked, 'extension entry escapes package directory: ./index.mjs'],
    [missing, 'extension entry not found: index.mjs'],
  ];
}

test('a build the loader would not discover safely is refused before anything else is checked', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-update-paths-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const builds = path.join(root, 'builds');
  await fs.mkdir(builds);
  const fake = await emptyCandidate(root, '2026.12.3');
  for (const [directory, reason] of await unsafeBuilds(builds)) {
    assert.equal(await loaderPathRefusal(directory), reason);
    // Each unsafe build is checked alone, so a sibling never stands in for it.
    const alone = path.join(root, 'alone', path.basename(directory));
    await fs.mkdir(path.dirname(alone), { recursive: true });
    await fs.rename(directory, alone);
    await assertRefused(root, withEntry(alone, enabledEntry(root)), '2026.12.3', fake, reason.replaceAll(directory, alone));
    await fs.rename(alone, directory);
  }
  const selected = path.join(root, 'current');
  await buildSqlitePlugin(selected);
  // The owner must be the Gateway's user or root. Only the other-write bit is refused, as in the loader.
  const { uid } = await fs.stat(selected);
  assert.equal(await loaderPathRefusal(selected, { uid: uid + 1 }), `blocked plugin candidate: suspicious ownership (${selected}, uid=${uid}, expected uid=${uid + 1} or root)`);
  assert.equal(await loaderPathRefusal(selected, { uid: null }), undefined);
  await fs.chmod(selected, 0o770);
  assert.equal(await loaderPathRefusal(selected), undefined);
  // A load path through a symbolic link is resolved as the loader resolves it, and a relative one is refused.
  const link = path.join(root, 'link');
  await fs.symlink(selected, link);
  await assert.rejects(checkUpdateCompatibility(withEntry(link, enabledEntry(root)), '2026.12.3', { packageRoot: fake, requireHistory: true }), unaudited('2026.12.3'));
  await assert.rejects(checkUpdateCompatibility(withEntry(path.relative(process.cwd(), selected), enabledEntry(root)), '2026.12.3', { requireHistory: true }), /is not absolute/u);
});

const NOT_CANONICAL = /does not declare the verified extension entry \.\/index\.mjs \(.*\), so OpenClaw would load code this checkout did not verify/u;
/**
 * Builds whose `package.json` declares a different entry, each with a consistent integrity record and
 * in its own directory. `reason` is the loader's refusal. Otherwise the checker refuses to vouch for
 * the build, and `release` is what the release loader picks instead (relative to the build).
 */
async function entryBuilds(root) {
  await fs.writeFile(path.join(root, 'outside.mjs'), 'export default {};\n');
  const absent = path.join(root, 'absent-outside.mjs');
  const cases = [
    ['canonical without ./', { extensions: ['index.mjs'] }, { release: ['index.mjs'], admitted: true }],
    ['a different module', { extensions: ['./sqlite-gateway-plugin.mjs'] }, { release: ['sqlite-gateway-plugin.mjs'] }],
    ['a missing entry', { extensions: ['./absent.mjs'] }, { reason: 'extension entry not found: absent.mjs' }],
    ['an existing entry outside the build', { extensions: ['../outside.mjs'] }, { reason: 'extension entry escapes package directory: ../outside.mjs' }],
    ['a missing absolute entry outside the build', { extensions: [absent] }, { reason: `extension entry escapes package directory: ${absent}` }],
    ['an empty declaration', { extensions: [] }, { reason: 'package.json openclaw.extensions is empty' }],
    ['a non-array declaration', { extensions: './index.mjs' }, { reason: 'package.json openclaw.extensions must be an array' }],
    ['a blank entry', { extensions: [' '] }, { reason: 'package.json openclaw.extensions[0] must be a non-empty string' }],
    ['a non-object openclaw field', './index.mjs', { reason: 'package.json openclaw must be an object' }],
    // The loader falls back to its default index files here, which the checker does not follow.
    ['no declaration', {}, { release: ['index.mjs'] }],
    ['two entries', { extensions: ['./index.mjs', './project-files.mjs'] }, { release: ['index.mjs', 'project-files.mjs'] }],
    ['a runtime extension', { extensions: ['./index.mjs'], runtimeExtensions: ['./project-files.mjs'] }, { release: ['project-files.mjs'] }],
    ['a setup entry', { extensions: ['./index.mjs'], setupEntry: './project-files.mjs' }, { release: ['index.mjs'] }],
    ['a TypeScript entry', { extensions: ['./index.ts'] }, { release: ['index.mjs'] }],
  ];
  const builds = [];
  for (const [index, [label, openclaw, expected]] of cases.entries()) {
    const directory = path.join(root, `entry-${index}`);
    await buildSqlitePlugin(directory);
    const metadataPath = path.join(directory, 'package.json');
    const metadata = JSON.parse(await fs.readFile(metadataPath, 'utf8'));
    await fs.writeFile(metadataPath, JSON.stringify({ ...metadata, openclaw }, null, 2));
    await fs.rm(path.join(directory, 'vimicate-build.json'));
    await writeArtifactIntegrity(directory);
    builds.push({ label, directory, ...expected });
  }
  return builds;
}

test('only the canonical entry the loader would resolve can satisfy a Live Voice or history requirement', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-update-entry-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const builds = path.join(root, 'builds');
  await fs.mkdir(builds);
  const entries = await entryBuilds(builds);
  // Each build is moved alone, and its `../outside.mjs` still exists there.
  await fs.mkdir(path.join(root, 'alone'));
  await fs.copyFile(path.join(builds, 'outside.mjs'), path.join(root, 'alone', 'outside.mjs'));
  for (const version of ['2026.12.15', '2026.12.14', '2026.12.13', '2026.12.11', '2026.12.10', '2026.12.7', '2026.12.6', '2026.12.5', '2026.12.4', '2026.12.3', '2026.11.11']) {
    const fake = await emptyCandidate(root, version);
    for (const { label, directory, reason, admitted } of entries) {
      // Each build is checked alone, so a sibling never stands in for it.
      const alone = path.join(root, 'alone', path.basename(directory));
      await fs.mkdir(path.dirname(alone), { recursive: true });
      await fs.rename(directory, alone);
      const config = withEntry(alone, enabledEntry(root));
      if (admitted) {
        assert.equal(await loaderPathRefusal(alone), undefined, label);
        for (const flag of ['requireLiveVoice', 'requireHistory']) {
          await assert.rejects(checkUpdateCompatibility(config, version, { packageRoot: fake, [flag]: true }), unaudited(version), `${version} ${label}`);
        }
      } else if (reason) {
        assert.equal(await loaderPathRefusal(alone), reason, label);
        await assertRefused(root, config, version, fake, reason);
      } else {
        await assert.rejects(loaderPathRefusal(alone), NOT_CANONICAL, label);
        for (const flag of ['requireLiveVoice', 'requireHistory']) {
          await assert.rejects(checkUpdateCompatibility(config, version, { packageRoot: fake, [flag]: true }), NOT_CANONICAL, `${version} ${label}`);
        }
        await assert.rejects(checkUpdateCompatibility(config, version), NOT_CANONICAL, `${version} ${label}`);
        const configPath = path.join(root, 'entry.json');
        await fs.writeFile(configPath, JSON.stringify(config));
        for (const flag of ['--require-live-voice', '--require-history']) {
          await assert.rejects(execFileAsync(process.execPath, [cli, configPath, '--tag', version, '--package', fake, flag]),
            error => error.code === 1 && NOT_CANONICAL.test(error.stderr) && !/passed/u.test(error.stdout), `${version} ${label} ${flag}`);
        }
      }
      await fs.rename(alone, directory);
    }
  }
  // The canonical entry's bytes are also this checkout's: a rewritten index.mjs with a consistent record is refused.
  const selected = path.join(root, 'current');
  await buildSqlitePlugin(selected);
  await fs.writeFile(path.join(selected, 'index.mjs'), 'export default { id: \'vimicate-history-family\', register() {} };\n');
  await fs.rm(path.join(selected, 'vimicate-build.json'));
  await writeArtifactIntegrity(selected);
  await assert.rejects(checkUpdateCompatibility(withEntry(selected, enabledEntry(root)), '2026.12.3', { requireHistory: true }),
    /registers with different code \(index\.mjs\)/u);
});

// Real 11.7, 11.11 and 12.3 to 12.15 trees (stock or composed) named by the profile variables.
const releaseRoots = (await Promise.all(['OPENCLAW_PROFILE_BYTES', 'OPENCLAW_PROFILE_COMPOSED_BYTES', 'OPENCLAW_TALK_PROFILE_BYTES'].map(async name => {
  const supplied = process.env[name];
  if (!supplied) return undefined;
  const { version } = JSON.parse(await fs.readFile(path.join(supplied, 'package.json'), 'utf8'));
  return ['2026.11.7', '2026.11.11', '2026.12.3', '2026.12.4', '2026.12.5', '2026.12.6', '2026.12.7', '2026.12.10', '2026.12.11', '2026.12.13', '2026.12.14', '2026.12.15'].includes(version) ? { root: await fs.realpath(supplied), version } : undefined;
}))).filter(Boolean).filter((item, index, all) => all.findIndex(other => other.root === item.root) === index);

test('on a real candidate only a configuration that loads the plugin is checked or admitted', { skip: releaseRoots.length === 0 }, async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-update-activation-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const selected = path.join(root, 'current');
  await buildSqlitePlugin(selected);
  const cli = path.join(import.meta.dirname, 'check-update-compatibility.mjs');
  const { TALK_CONSULT_CORE_ROUTE_PROFILES, TALK_CONSULT_RUNTIME_PROFILES, detectTalkConsultStockRoute, loadTalkConsultRuntime, talkConsultCoreRouteHashes } = await import('./talk-consult-runtime.mjs');
  const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
  for (const { root: candidate, version } of releaseRoots) {
    const owners = Object.entries(TALK_CONSULT_CORE_ROUTE_PROFILES[version] ?? {});
    // The plugin's own Talk loader decides whether the closure is accepted. Its exports are stubbed, so nothing is imported.
    const loads = await loadTalkConsultRuntime(candidate, { requireFrom: () => new Proxy({}, { get: () => () => undefined }) }).then(() => true, () => false);
    const core = loads && owners.length > 0 && (await Promise.all(owners.map(async ([name, hash]) => talkConsultCoreRouteHashes(hash).includes(sha(await fs.readFile(path.join(candidate, 'dist', name)).catch(() => '')))))).every(Boolean);
    // 12.7 and 12.10 keep the stock session route in stock and composed trees.
    const stock = loads && !core && await detectTalkConsultStockRoute(path.join(candidate, 'dist'), version);
    const run = async (config, ...flags) => {
      config = { plugins: config.plugins ?? {} };
      const configPath = path.join(root, 'openclaw.json');
      await fs.writeFile(configPath, JSON.stringify({ plugins: { ...config.plugins, load: { paths: [selected] } } }));
      return execFileAsync(process.execPath, [cli, configPath, '--tag', version, '--package', candidate, ...flags]);
    };
    for (const [reason, config] of NOT_LOADING) {
      await assert.rejects(run(config, '--require-live-voice'), error => error.code === 1 && error.stderr.includes(`would not load the Vimicate plugin (${reason})`));
      await assert.rejects(run(config, '--require-history'), error => error.code === 1 && error.stderr.includes(`would not load the Vimicate plugin (${reason})`));
      const { stdout } = await run(config);
      assert.match(stdout, /boundary was NOT checked/u);
      assert.doesNotMatch(stdout, /boundary passed/u);
    }
    // Builds that are enabled but would be refused before registration fail both requirements on the real tree too.
    for (const [label, config, reason] of [['no entry', {}, ALL_MISSING], ['enabled without config', withPlugins({}), ALL_MISSING],
      ['relative stateDir', withPlugins({}, { config: { ...integration(root), stateDir: 'state' } }), RELATIVE],
      ['missing secretPath', withPlugins({}, { config: without(integration(root), 'secretPath') }), `invalid config: ${MISSING('secretPath')}`]]) {
      for (const flag of ['--require-live-voice', '--require-history']) {
        await assert.rejects(run(config, flag), error => error.code === 1 && error.stderr.includes(`would not load the Vimicate plugin (${reason})`)
          && !/passed/u.test(error.stdout), `${version} ${label} ${flag}`);
      }
    }
    // The default-activation control: a complete entry without `enabled` is checked.
    assert.match((await run(withPlugins({}, { config: integration(root) }), '--require-history')).stdout, /candidate package boundary passed/u);
    // The passing control: the boundary is checked and Live Voice is reported for this tree.
    const LOADING = loading(root);
    const { stdout } = await run(LOADING, '--require-history');
    assert.match(stdout, /candidate package boundary passed/u);
    // 11.7 has no mandatory core route: other accepted bytes leave the plugin's hook guard, which needs the grant.
    const hook = loads && version === '2026.11.7' && !core;
    // A release without a Talk route profile is refused before its closure is read.
    const profiled = Object.hasOwn(TALK_CONSULT_RUNTIME_PROFILES, version);
    const reason = !profiled ? 'no-talk-profile' : !loads ? 'talk-closure-unaccepted' : core ? 'core-session-route' : stock ? 'stock-session-route'
      : hook ? 'hook-grant-missing' : 'core-route-unverified';
    assert.match(stdout, new RegExp(`Live Voice ${core || stock ? 'admitted' : 'blocked'}: ${reason}\\)`, 'u'));
    const granted = withPlugins(LOADING.plugins, { ...enabledEntry(root), hooks: { allowConversationAccess: true } });
    const { liveVoice } = await checkUpdateCompatibility({ plugins: { ...granted.plugins, load: { paths: [selected] } } }, version, { packageRoot: candidate });
    assert.deepEqual({ ...liveVoice, detail: undefined }, { admitted: core || stock || hook, reason: hook ? 'plugin-hook-route' : reason, detail: undefined });
    if (!loads && profiled) assert.match(liveVoice.detail, /integrity mismatch/u);
    t.diagnostic(`${version} ${path.basename(candidate)}: Talk loader ${loads ? 'accepts' : 'refuses'} the tree, core owners ${core ? 'match' : 'do not match'}, stock route ${stock ? 'kept' : 'absent'}, Live Voice ${reason}`);
    const required = run(LOADING, '--require-live-voice');
    if (core || stock) assert.match((await required).stdout, new RegExp(`Live Voice admitted: ${reason}`, 'u'));
    else await assert.rejects(required, error => error.code === 1 && /does not admit Live Voice/u.test(error.stderr));
  }
});

/** The release's own config validator and load-path discovery, imported from a real installed-layout tree. */
async function releaseLoader(candidate) {
  const dist = path.join(candidate, 'dist');
  const names = await fs.readdir(dist);
  const find = async (pattern, marker) => {
    for (const name of names.filter(name => pattern.test(name))) {
      if ((await fs.readFile(path.join(dist, name), 'utf8')).includes(marker)) return pathToFileURL(path.join(dist, name)).href;
    }
    throw new Error(`no module with ${marker}`);
  };
  const exported = async (pattern, name) => Object.values(await import(await find(pattern, `function ${name}(`))).find(value => value?.name === name);
  return { validatePluginConfig: await exported(/^schema-validator-.*\.mjs$/u, 'validatePluginConfig'),
    discover: await exported(/^discovery-[^c].*\.mjs$/u, 'discoverConfiguredPluginLoadPaths') };
}

/** An installed-layout release carries its dependencies, so its loader modules must import. A dist-only tree cannot. */
const installedLayout = root => fs.stat(path.join(root, 'node_modules')).then(stat => stat.isDirectory(), () => false);
const installedReleases = (await Promise.all(releaseRoots.map(async release => ((await installedLayout(release.root)) ? release : undefined)))).filter(Boolean);
const distOnlyReleases = releaseRoots.filter(release => !installedReleases.includes(release));

/** Compare the checker with one supplied installed-layout release. A release whose loader cannot be imported fails. */
async function compareWithRelease(t, parent, { root: candidate, version }) {
  const loader = await releaseLoader(candidate).catch(error => {
    throw new Error(`${version} ${path.basename(candidate)}: the supplied installed-layout release could not be imported, so nothing was compared (${error.message})`);
  });
  // Each release gets its own fixtures.
  const root = await fs.mkdtemp(path.join(parent, `${version}-${path.basename(candidate)}-`));
  const selected = path.join(root, 'current');
  await buildSqlitePlugin(selected);
  const manifest = JSON.parse(await fs.readFile(path.join(selected, 'openclaw.plugin.json'), 'utf8'));
  const full = integration(root);
  const values = [...(await unregistrable(root)).map(([, entry]) => entry?.config), full, { ...full, stateDir: ' ' },
    { ...full, zz: 1, aa: 2 }, { stateDir: 5, homeDir: '/home' }, { ...full, stateDir: '', packageRoot: 3 }, 0, []];
  for (const value of values) {
    const release = loader.validatePluginConfig({ origin: 'config', schema: manifest.configSchema, value });
    const reason = vimicateConfigRefusal(manifest, value);
    if (!release.ok) assert.equal(reason, `invalid config: ${release.error.join(', ')}`, `${version} ${JSON.stringify(value)}`);
    // What the release accepts is refused only by the plugin's own registration checks.
    else assert.ok(reason === undefined || reason.startsWith('registration would fail: '), `${version} ${JSON.stringify(value)}`);
  }
  const builds = path.join(root, `builds-${version}-${path.basename(candidate)}`);
  await fs.mkdir(builds);
  const safe = path.join(builds, 'safe');
  await buildSqlitePlugin(safe);
  await fs.chmod(safe, 0o770);
  for (const [directory, reason] of [...await unsafeBuilds(builds), [safe, undefined]]) {
    const { candidates, diagnostics } = loader.discover({ loadPaths: [directory], env: process.env, deduplicate: true });
    assert.equal(await loaderPathRefusal(directory), reason);
    if (reason) {
      assert.deepEqual(candidates, [], `${version} ${directory}`);
      assert.ok(diagnostics.some(diagnostic => diagnostic.message === reason), `${version} ${JSON.stringify(diagnostics)}`);
    } else assert.deepEqual(candidates.map(candidate => [candidate.source, candidate.origin]), [[path.join(directory, 'index.mjs'), 'config']]);
  }
  // The declared entry: the loader's refusals match, and every entry the checker will not vouch for is one the release would load instead.
  const entries = await entryBuilds(builds);
  for (const { label, directory, reason, admitted, release } of entries) {
    const { candidates, diagnostics } = loader.discover({ loadPaths: [directory], env: process.env, deduplicate: true });
    const picked = candidates.map(candidate => path.relative(directory, candidate.source)).sort();
    if (reason) {
      assert.equal(await loaderPathRefusal(directory), reason, label);
      assert.deepEqual(picked, [], `${version} ${label}`);
      assert.ok(diagnostics.some(diagnostic => diagnostic.message === reason), `${version} ${label} ${JSON.stringify(diagnostics)}`);
    } else {
      assert.deepEqual(picked, release, `${version} ${label}`);
      if (admitted) assert.equal(await loaderPathRefusal(directory), undefined, label);
      else await assert.rejects(loaderPathRefusal(directory), NOT_CANONICAL, `${version} ${label}`);
    }
  }
  t.diagnostic(`${version} ${path.basename(candidate)}: ${values.length} configs, 6 build trees and ${entries.length} entry declarations agree with the release loader`);
}

test('the checker refuses exactly what the release config validator and load-path discovery refuse',
  { skip: installedReleases.length === 0 && `no installed-layout release supplied${distOnlyReleases.length ? ` (dist-only, not importable: ${distOnlyReleases.map(release => release.version).join(', ')})` : ''}` }, async t => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-update-release-loader-')));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    for (const release of installedReleases) await compareWithRelease(t, root, release);
    for (const release of distOnlyReleases) t.diagnostic(`${release.version} ${path.basename(release.root)}: dist-only tree, so its loader is not imported`);
  });

test('a supplied installed-layout release whose loader cannot be imported fails the comparison instead of passing', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-update-release-import-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const release = async (name, installed) => {
    const tree = path.join(root, name);
    await fs.mkdir(path.join(tree, 'dist'), { recursive: true });
    await fs.writeFile(path.join(tree, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2026.12.3' }));
    // Each loader module needs a dependency that is not installed.
    await fs.writeFile(path.join(tree, 'dist', 'schema-validator-x.mjs'), "import 'vimicate-absent-dependency';\nexport function validatePluginConfig() {}\n");
    await fs.writeFile(path.join(tree, 'dist', 'discovery-x.mjs'), "import 'vimicate-absent-dependency';\nexport function discoverConfiguredPluginLoadPaths() {}\n");
    if (installed) await fs.mkdir(path.join(tree, 'node_modules'));
    return tree;
  };
  const installed = await release('installed', true);
  assert.equal(await installedLayout(installed), true);
  await assert.rejects(compareWithRelease(t, root, { root: installed, version: '2026.12.3' }),
    /2026\.12\.3 installed: the supplied installed-layout release could not be imported, so nothing was compared \(.*vimicate-absent-dependency/u);
  // A dist-only tree is never selected for the comparison, so it is reported instead of compared.
  assert.equal(await installedLayout(await release('dist-only', false)), false);
});
