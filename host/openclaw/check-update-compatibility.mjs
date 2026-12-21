import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import crypto from 'node:crypto';
import { verifyArtifactIntegrity } from './plugin-artifact-integrity.mjs';
import { PROFILES } from './sqlite-history-profiles.mjs';
import { DISPATCH_PROFILES } from './session-run-truth-dispatch.mjs';
import { verifyPinnedClosure } from './runtime-closure-november11.mjs';
import { TALK_CONSULT_RUNTIME_PROFILES, detectTalkConsultCoreRoute, detectTalkConsultStockRoute, talkConsultImportClosure } from './talk-consult-runtime.mjs';
import { ACTIVATION_AUDITED_RUNTIMES, VIMICATE_PLUGIN_ID, configuredLoadPaths, resolveVimicateActivation } from './openclaw-plugin-activation.mjs';
import { REGISTRATION_SOURCES, VIMICATE_PLUGIN_INDEX, loaderPathRefusal, vimicateConfigRefusal } from './openclaw-plugin-admission.mjs';

const gunzipAsync = promisify(gunzip);
const stableRuntime = /^2026\.\d+\.\d+(?:-\d+)?$/;

async function resolveAuditedRuntime(target) {
  if (stableRuntime.test(target ?? '')) return target;
  if (!target || !path.isAbsolute(target) || path.extname(target) !== '.tgz') {
    throw new Error('Vimicate requires an explicit audited release or absolute local .tgz');
  }
  const archivePath = await fs.realpath(target);
  const archive = await gunzipAsync(await fs.readFile(archivePath));
  for (let offset = 0; offset + 512 <= archive.length;) {
    const header = archive.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0)) break;
    const field = (start, end) => header.subarray(start, end).toString('utf8').replace(/\0.*$/, '');
    const name = [field(345, 500), field(0, 100)].filter(Boolean).join('/');
    const sizeText = field(124, 136).trim();
    const size = Number.parseInt(sizeText || '0', 8);
    if (!Number.isSafeInteger(size) || size < 0) throw new Error('Local OpenClaw package has invalid tar metadata');
    const bodyStart = offset + 512;
    if (name === 'package/package.json') {
      const metadata = JSON.parse(archive.subarray(bodyStart, bodyStart + size).toString('utf8'));
      if (metadata.name !== 'openclaw' || !stableRuntime.test(metadata.version ?? '')) {
        throw new Error('Local package is not an exact stable OpenClaw release');
      }
      return metadata.version;
    }
    offset = bodyStart + Math.ceil(size / 512) * 512;
  }
  throw new Error('Local OpenClaw package has no package/package.json');
}

// The checkout's audited runtime boundary. A candidate is checked with these only when the selected
// build carries the same bytes, so the result describes the plugin that will run.
const BOUNDARY_SOURCE = /^(?:sqlite-history-profiles.*|runtime-closure-.*|host-closure-.*|session-run-truth-dispatch|session-run-truth-profiles-.*|talk-consult-runtime(?:-profiles|-core-profiles)?|talk-consult-profile-.*|talk-closure-.*)\.mjs$/u;
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

/** The candidate must be an existing unpacked OpenClaw package of exactly `auditedRuntime`. */
async function candidatePackageRoot(packageRoot, auditedRuntime) {
  if (typeof packageRoot !== 'string' || !path.isAbsolute(packageRoot)) throw new Error('Candidate OpenClaw package must be an absolute directory');
  const root = await fs.realpath(packageRoot).catch(() => { throw new Error(`Candidate OpenClaw package does not exist: ${packageRoot}`); });
  const metadata = await fs.readFile(path.join(root, 'package.json'), 'utf8').then(JSON.parse, () => undefined);
  if (metadata?.name !== 'openclaw' || metadata.version !== auditedRuntime) {
    throw new Error(`Candidate OpenClaw package is not ${auditedRuntime}`);
  }
  return root;
}

/**
 * Verify an unpacked candidate package against the audited history and run-truth boundary for its
 * exact version. Hashes files only; nothing from the candidate is imported or executed. Both
 * profiles must exist and each must verify something, so a release without them refuses.
 */
async function verifyCandidatePackage(root, auditedRuntime, build, grant) {
  const source = path.dirname(fileURLToPath(import.meta.url));
  for (const [name, hash] of Object.entries(build.files)) {
    if (!BOUNDARY_SOURCE.test(name)) continue;
    const bytes = await fs.readFile(path.join(source, name)).catch(() => undefined);
    if (!bytes || sha256(bytes) !== hash) {
      throw new Error('Selected Vimicate plugin build does not carry this checkout\'s audited runtime boundary; check the candidate with the checkout that built it');
    }
  }
  const dist = path.join(root, 'dist');
  const refuse = detail => { throw new Error(`Candidate OpenClaw package is not an audited ${auditedRuntime} composition: ${detail}`); };
  const profiles = [['history', PROFILES[auditedRuntime]], ['run-truth', DISPATCH_PROFILES[auditedRuntime]]];
  for (const [label, profile] of profiles) {
    if (!profile) refuse(`no audited ${label} profile`);
    if (!profile.closure && Object.keys(profile.pins ?? {}).length === 0) refuse(`the ${label} profile verifies nothing`);
  }
  for (const [, profile] of profiles) {
    if (profile.closure) await verifyPinnedClosure(dist, profile.closure, 'closure').catch(error => refuse(error.message));
    for (const [name, expected] of Object.entries(profile.pins ?? {})) {
      const bytes = await fs.readFile(path.join(dist, name)).catch(() => refuse(`missing module: ${name}`));
      if (![expected].flat().includes(sha256(bytes))) refuse(`fingerprint mismatch: ${name}`);
    }
  }
  return liveVoiceRoute(dist, auditedRuntime, grant);
}

/**
 * How the selected build will treat Live Voice on this candidate, by reading files only. `admitted` needs
 * the audited Talk route closure. A release that requires its core route then needs every core-route
 * owner, or a listed release whose route owner keeps the stock session-route shape (2026.12.7,
 * 2026.12.10, 2026.12.11, 2026.12.13, 2026.12.14 and 2026.12.15), where ACP-bound threads are still refused per thread. Otherwise (2026.11.7) the exact
 * core owners still give the native route, and stock bytes leave the plugin's own hook guard, which
 * OpenClaw runs only with the conversation-access grant. Without admission the plugin blocks every
 * consult fail-closed and the rest of it is unaffected.
 */
async function liveVoiceRoute(dist, version, grant) {
  const profile = Object.hasOwn(TALK_CONSULT_RUNTIME_PROFILES, version) ? TALK_CONSULT_RUNTIME_PROFILES[version] : undefined;
  if (!profile?.closure || !profile.entries) return { admitted: false, reason: 'no-talk-profile' };
  const entries = Object.values(profile.entries);
  try {
    if (Object.hasOwn(profile.closure, 'paths')) {
      await verifyPinnedClosure(dist, profile.closure, 'Talk route closure');
      for (const [name, , hash] of entries) {
        if (sha256(await fs.readFile(path.join(dist, name))) !== hash) throw new Error(`entry ${name}`);
      }
    } else {
      // The legacy profile: the plugin's own static-import line scan of the entries. It reads and hashes files only.
      const closure = await talkConsultImportClosure(dist, entries.map(([name]) => name));
      if (closure.files !== profile.closure.files || closure.digest !== profile.closure.digest) throw new Error('import closure integrity mismatch');
      for (const [name, , hash] of entries) if (closure.hashes[name] !== hash) throw new Error(`entry ${name}`);
    }
  } catch (error) { return { admitted: false, reason: 'talk-closure-unaccepted', detail: error.message }; }
  if (await detectTalkConsultCoreRoute(dist, version)) return { admitted: true, reason: 'core-session-route' };
  if (await detectTalkConsultStockRoute(dist, version)) return { admitted: true, reason: 'stock-session-route' };
  if (profile.coreRouteRequired === true) return { admitted: false, reason: 'core-route-unverified' };
  return grant ? { admitted: true, reason: 'plugin-hook-route' } : { admitted: false, reason: 'hook-grant-missing' };
}

async function discoverBuilds(config) {
  const candidates = new Set();
  const selected = new Set();
  async function inspect(directory, explicit = false) {
    let manifest;
    try { manifest = JSON.parse(await fs.readFile(path.join(directory, 'openclaw.plugin.json'), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return; throw error; }
    if (manifest.id !== VIMICATE_PLUGIN_ID) return;
    const real = await fs.realpath(directory);
    candidates.add(real);
    if (explicit) selected.add(real);
  }
  for (const directory of configuredLoadPaths(config)) {
    // OpenClaw resolves `~` and relative entries against its own home and working directory.
    if (!path.isAbsolute(directory)) throw new Error(`plugins.load.paths entry ${JSON.stringify(directory)} is not absolute, so where OpenClaw would look cannot be checked; use an absolute path`);
    await inspect(directory, true);
    // OpenClaw also discovers sibling plugin builds under this root.
    const siblings = await fs.readdir(path.dirname(directory), { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return [];
      throw error;
    });
    for (const entry of siblings) {
      if (entry.isDirectory()) await inspect(path.join(path.dirname(directory), entry.name));
    }
  }
  return { candidates, selected };
}

/**
 * Why OpenClaw would not register the Vimicate plugin, or undefined when it would, in the loader's
 * order: activation, discovery of the one explicit build and its path safety, then the effective
 * entry's config against the selected manifest and the plugin's own registration guard.
 */
async function registrationRefusal(config, activation) {
  if (!activation.enabled) return { reason: activation.reason };
  const { candidates, selected } = await discoverBuilds(config);
  // Enabled by default but named by nothing: no Vimicate build will be discovered from this configuration.
  if (activation.entryEnabled !== true && candidates.size === 0) return { reason: 'not configured' };
  if (selected.size !== 1 || candidates.size !== 1) {
    throw new Error('Vimicate needs one explicit plugin build and no duplicate sibling plugin IDs; archive stale builds outside discovery');
  }
  const directory = [...selected][0];
  const blocked = await loaderPathRefusal(directory);
  if (blocked) return { reason: blocked, directory };
  const build = await verifyArtifactIntegrity(directory);
  // Registration is modelled from this checkout's code, so the build must carry exactly that code.
  const source = path.dirname(fileURLToPath(import.meta.url));
  for (const name of REGISTRATION_SOURCES) {
    const bytes = name === 'index.mjs' ? Buffer.from(VIMICATE_PLUGIN_INDEX) : await fs.readFile(path.join(source, name));
    if (build.files[name] !== sha256(bytes)) {
      throw new Error(`Selected Vimicate plugin build registers with different code (${name}); check it with the checkout that built it`);
    }
  }
  const manifest = JSON.parse(await fs.readFile(path.join(directory, 'openclaw.plugin.json'), 'utf8'));
  return { reason: vimicateConfigRefusal(manifest, activation.config), directory, build };
}

/**
 * Read metadata only. No plugin execution, configuration writes or lifecycle calls. With
 * `packageRoot`, also hash the unpacked candidate against the audited boundary for that release.
 * Whether OpenClaw would register the plugin is computed with its own activation, discovery and
 * config validation rules and the plugin's registration guard. A plugin it would not register is
 * never checked, so requiring Live Voice or history then refuses.
 */
export async function checkUpdateCompatibility(config, target, { packageRoot, requireLiveVoice = false, requireHistory = false } = {}) {
  if (requireLiveVoice && packageRoot === undefined) throw new Error('Live Voice can only be required of an unpacked candidate package');
  const required = requireLiveVoice ? 'Live Voice and history' : requireHistory ? 'history' : undefined;
  const activation = resolveVimicateActivation(config);
  const { reason: inactive, directory, build } = await registrationRefusal(config, activation);
  if (inactive && packageRoot === undefined && !required) return { skipped: 'plugin-inactive', reason: inactive };
  const auditedRuntime = await resolveAuditedRuntime(target);
  // A named candidate must exist even when the plugin is off, so a typo never reads as a pass.
  const candidateRoot = packageRoot === undefined ? undefined : await candidatePackageRoot(packageRoot, auditedRuntime);
  if (required && !ACTIVATION_AUDITED_RUNTIMES.includes(auditedRuntime)) {
    throw new Error(`Plugin activation rules of OpenClaw ${auditedRuntime} are not audited, so ${required} cannot be required; nothing was checked`);
  }
  if (inactive) {
    if (required) throw new Error(`OpenClaw would not load the Vimicate plugin (${inactive}), so ${required} would be unavailable; the candidate boundary was not checked`);
    return { skipped: 'plugin-inactive', reason: inactive };
  }
  const metadata = JSON.parse(await fs.readFile(path.join(directory, 'package.json'), 'utf8'));
  if (!metadata.vimicate?.auditedRuntimes?.includes(auditedRuntime)) {
    throw new Error(`Active Vimicate plugin has no audited compatibility metadata for ${auditedRuntime}; build and select a compatible plugin before updating`);
  }
  if (packageRoot === undefined) return { activation: activation.reason };
  const liveVoice = await verifyCandidatePackage(candidateRoot, auditedRuntime, build, activation.grant);
  if (requireLiveVoice && !liveVoice.admitted) throw new Error(`Candidate OpenClaw package does not admit Live Voice: ${liveVoice.reason}`);
  return { activation: activation.reason, liveVoice };
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    const args = process.argv.slice(3);
    const index = args.indexOf('--tag');
    const target = index >= 0 ? args[index + 1] : args.find(arg => arg.startsWith('--tag='))?.slice(6);
    const packageIndex = args.indexOf('--package');
    const packageRoot = packageIndex >= 0 ? args[packageIndex + 1] ?? '' : args.find(arg => arg.startsWith('--package='))?.slice(10);
    const requireLiveVoice = args.includes('--require-live-voice');
    const requireHistory = args.includes('--require-history');
    const result = await checkUpdateCompatibility(JSON.parse(await fs.readFile(process.argv[2], 'utf8')), target, { packageRoot, requireLiveVoice, requireHistory });
    console.log(result?.skipped
      ? `OpenClaw would not load the Vimicate plugin (${result.reason}); ${packageRoot === undefined ? 'nothing was checked' : 'the candidate package exists but its boundary was NOT checked'}.`
      : packageRoot === undefined
        ? 'Vimicate update compatibility metadata passed; post-install runtime fingerprint checks still required.'
        : `Vimicate update compatibility metadata and candidate package boundary passed (Live Voice ${result.liveVoice.admitted ? 'admitted' : 'blocked'}: ${result.liveVoice.reason}); post-install runtime checks still required.`);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
