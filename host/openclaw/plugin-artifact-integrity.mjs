import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const LEGACY_PAYLOAD_FILES = Object.freeze([
  'sqlite-gateway-plugin.mjs', 'sqlite-history-runtime.mjs', 'sqlite-history-evidence.mjs',
  'sqlite-history-profiles.mjs', 'sqlite-history-profiles-legacy.mjs',
  'sqlite-history-authority.mjs', 'sqlite-history-reader.mjs', 'sqlite-history-family.mjs',
  'session-run-truth.mjs', 'sqlite-history-plugin.mjs', 'session-archive-verification.mjs',
  'thread-registry.mjs', 'thread-registry-merge.mjs', 'vimicate-narration-plugin-runtime.mjs',
  'project-files.mjs', 'project-file-primitives.mjs', 'icloud-materialize.mjs',
  'vimicate-narration-record-contract.mjs', 'vimicate-narration-state-store.mjs',
  'vimicate-narration-page-views.mjs',
  'index.mjs', 'openclaw.plugin.json', 'package.json',
].sort());
const V2_PAYLOAD_FILES = Object.freeze([...LEGACY_PAYLOAD_FILES, 'LICENSE', 'THIRD_PARTY_NOTICES.md'].sort());
const V3_PAYLOAD_FILES = Object.freeze([...V2_PAYLOAD_FILES,
  'project-file-access.mjs', 'hosted-project-files.mjs', 'ssh-file-access.mjs'].sort());
const V4_PAYLOAD_FILES = Object.freeze([...V3_PAYLOAD_FILES, 'sqlite-history-profiles-october.mjs'].sort());
const V5_PAYLOAD_FILES = Object.freeze([...V4_PAYLOAD_FILES, 'vimicate-narration-worker.mjs'].sort());
const V6_PAYLOAD_FILES = Object.freeze([...V5_PAYLOAD_FILES, 'vimicate-narration-validation.mjs'].sort());
const V7_PAYLOAD_FILES = Object.freeze([...V6_PAYLOAD_FILES, 'session-billing.mjs'].sort());
const V8_PAYLOAD_FILES = Object.freeze([...V7_PAYLOAD_FILES, 'session-run-truth-dispatch.mjs', 'sqlite-history-profiles-november6.mjs'].sort());
const V9_PAYLOAD_FILES = Object.freeze([...V8_PAYLOAD_FILES, 'sqlite-history-profiles-november6-closure.mjs'].sort());
const V10_PAYLOAD_FILES = Object.freeze([...V9_PAYLOAD_FILES, 'host-health.mjs'].sort());
const V11_PAYLOAD_FILES = Object.freeze([...V10_PAYLOAD_FILES, 'sqlite-history-profiles-november7.mjs'].sort());
const V12_PAYLOAD_FILES = Object.freeze([...V11_PAYLOAD_FILES, 'runtime-reach-november7.mjs', 'runtime-reach-november7-dispatch.mjs',
  'runtime-reach-november7-display.mjs', 'session-run-truth-profiles-november7.mjs', 'sqlite-history-profiles-november7-closure.mjs'].sort());
const V13_PAYLOAD_FILES = Object.freeze([...V12_PAYLOAD_FILES, 'runtime-reach-november7-backfill.mjs', 'worker-bundle-november7-state-a.mjs', 'worker-bundle-november7-state-b.mjs',
  'worker-bundle-november7-transcript-a.mjs', 'worker-bundle-november7-transcript-b.mjs'].sort());
const V14_PAYLOAD_FILES = Object.freeze([...V13_PAYLOAD_FILES, 'worker-bundle-november7-sqlite-a.mjs', 'worker-bundle-november7-sqlite-b.mjs'].sort());
const V15_PAYLOAD_FILES = Object.freeze([...V14_PAYLOAD_FILES, 'talk-consult-route.mjs', 'talk-consult-runtime.mjs'].sort());
const V16_PAYLOAD_FILES = Object.freeze([...V15_PAYLOAD_FILES, 'talk-closure-november11-a.mjs', 'talk-closure-november11-b.mjs',
  'talk-closure-november11-c.mjs', 'talk-closure-november11-d.mjs'].sort());
const V17_PAYLOAD_FILES = Object.freeze([...V16_PAYLOAD_FILES, 'runtime-closure-november11.mjs', 'sqlite-history-profiles-november11.mjs',
  ...['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(part => `host-closure-november11-${part}.mjs`)].sort());
// v18 re-splits the same ordered host closure path list into ten generated parts.
const V18_PAYLOAD_FILES = Object.freeze([...V16_PAYLOAD_FILES, 'runtime-closure-november11.mjs', 'sqlite-history-profiles-november11.mjs',
  ...['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].map(part => `host-closure-november11-${part}.mjs`)].sort());
const releasePayload = release => [`runtime-closure-${release}.mjs`, `sqlite-history-profiles-${release}.mjs`,
  ...['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'].map(part => `host-closure-${release}-${part}.mjs`),
  ...['a', 'b', 'c', 'd', 'e'].map(part => `talk-closure-${release}-${part}.mjs`)];
// v19 as first shipped (83 files) adds the 2026.12.3 host read closure, history profile and Talk route closure.
// Frozen: the audited 2026.11.11 and 2026.12.3 builds of 7 December carry exactly this list.
const V19_DECEMBER3_PAYLOAD_FILES = Object.freeze([...V18_PAYLOAD_FILES, ...releasePayload('december3')].sort());
// The 2026.12.4 files later joined v19 (99 files) after builds with the list above had shipped. That is
// why v19 accepts exactly two lists. Frozen: the audited 2026.12.4 build cad50d33 carries this list.
const V19_DECEMBER4_PAYLOAD_FILES = Object.freeze([...V19_DECEMBER3_PAYLOAD_FILES, ...releasePayload('december4')].sort());
// v20 (115 files) adds the 2026.12.5 host read closure, history profile and Talk route closure.
// Frozen: the audited 2026.12.5 builds carry exactly this list.
const V20_PAYLOAD_FILES = Object.freeze([...V19_DECEMBER4_PAYLOAD_FILES, ...releasePayload('december5')].sort());
// v21 (133 files) adds the 2026.12.6 host read closure, history profile and stock Talk route closure,
// and the two Talk profile files split out of talk-consult-runtime.mjs. No schema 21 build had been
// recorded when the Talk files joined. Frozen: the audited 2026.12.6 build cca55277 carries this list.
const V21_PAYLOAD_FILES = Object.freeze([...V20_PAYLOAD_FILES, ...releasePayload('december6'),
  'talk-consult-runtime-profiles.mjs', 'talk-consult-runtime-core-profiles.mjs'].sort());
// v22 (149 files) adds the 2026.12.7 host read closure, history profile and stock Talk route closure.
// No schema 22 build had been recorded when the Talk files joined. Frozen: the audited 2026.12.7 builds
// up to 362943c0 carry exactly this list.
const V22_PAYLOAD_FILES = Object.freeze([...V21_PAYLOAD_FILES, ...releasePayload('december7')].sort());
// v23 (151 files) adds acp-identity.mjs, the read-only ACP child identity method, and
// question-context-order.mjs, the ask_user context-order guard. Both joined before any schema 23 build was
// recorded or selected (ACP candidate 441e7bd5 was staged only). Frozen: build f577b27d carries this list.
const V23_PAYLOAD_FILES = Object.freeze([...V22_PAYLOAD_FILES, 'acp-identity.mjs', 'question-context-order.mjs'].sort());
// v24 (152 files) adds history-proof.mjs, the read-only history completeness proof (BUG-337).
// Frozen: the audited 2026.12.7 build 9802a0b4 carries this list.
const V24_PAYLOAD_FILES = Object.freeze([...V23_PAYLOAD_FILES, 'history-proof.mjs'].sort());
// v25 (168 files) adds the 2026.12.10 host read closure, history profile and stock Talk route closure.
// Frozen: the audited 2026.12.10 builds carry exactly this list.
const V25_PAYLOAD_FILES = Object.freeze([...V24_PAYLOAD_FILES, ...releasePayload('december10')].sort());
// v26 (184 files) adds the 2026.12.11 host read closure, history profile and stock Talk route closure.
// Frozen: the audited 2026.12.11 builds carry exactly this list.
const V26_PAYLOAD_FILES = Object.freeze([...V25_PAYLOAD_FILES, ...releasePayload('december11')].sort());
// v27 (200 files) adds the 2026.12.13 host read closure, history profile and stock Talk route closure.
// Frozen: the audited 2026.12.13 builds carry exactly this list.
const V27_PAYLOAD_FILES = Object.freeze([...V26_PAYLOAD_FILES, ...releasePayload('december13')].sort());
// v28 (227 files) adds the 2026.12.14 host read closure, history profile and stock Talk route closure, and
// one Talk profile file per release (11.7 to 12.14) split out of talk-consult-runtime-profiles.mjs, which
// is now their index. Frozen: the audited 2026.12.14 builds carry exactly this list.
const TALK_PROFILE_RELEASES = ['november7', 'november11', 'december3', 'december4', 'december5', 'december6', 'december7',
  'december10', 'december11', 'december13', 'december14'];
const V28_PAYLOAD_FILES = Object.freeze([...V27_PAYLOAD_FILES, ...releasePayload('december14'),
  ...TALK_PROFILE_RELEASES.map(release => `talk-consult-profile-${release}.mjs`)].sort());
// v29 (244 files) adds the 2026.12.15 host read closure, history profile, stock Talk route closure and
// Talk route profile file. Any further payload change starts a new schema.
export const PLUGIN_PAYLOAD_FILES = Object.freeze([...V28_PAYLOAD_FILES, ...releasePayload('december15'),
  'talk-consult-profile-december15.mjs'].sort());
export const PLUGIN_SCHEMA_VERSION = 29;
// Every exact payload list each schema accepts. A manifest's keys must equal one of them.
export const ACCEPTED_PAYLOAD_FILES = Object.freeze({
  1: Object.freeze([LEGACY_PAYLOAD_FILES]), 2: Object.freeze([V2_PAYLOAD_FILES]), 3: Object.freeze([V3_PAYLOAD_FILES]),
  4: Object.freeze([V4_PAYLOAD_FILES]), 5: Object.freeze([V5_PAYLOAD_FILES]), 6: Object.freeze([V6_PAYLOAD_FILES]),
  7: Object.freeze([V7_PAYLOAD_FILES]), 8: Object.freeze([V8_PAYLOAD_FILES]), 9: Object.freeze([V9_PAYLOAD_FILES]),
  10: Object.freeze([V10_PAYLOAD_FILES]), 11: Object.freeze([V11_PAYLOAD_FILES]), 12: Object.freeze([V12_PAYLOAD_FILES]),
  13: Object.freeze([V13_PAYLOAD_FILES]), 14: Object.freeze([V14_PAYLOAD_FILES]), 15: Object.freeze([V15_PAYLOAD_FILES]),
  16: Object.freeze([V16_PAYLOAD_FILES]), 17: Object.freeze([V17_PAYLOAD_FILES]), 18: Object.freeze([V18_PAYLOAD_FILES]),
  19: Object.freeze([V19_DECEMBER3_PAYLOAD_FILES, V19_DECEMBER4_PAYLOAD_FILES]), 20: Object.freeze([V20_PAYLOAD_FILES]),
  21: Object.freeze([V21_PAYLOAD_FILES]), 22: Object.freeze([V22_PAYLOAD_FILES]), 23: Object.freeze([V23_PAYLOAD_FILES]),
  24: Object.freeze([V24_PAYLOAD_FILES]), 25: Object.freeze([V25_PAYLOAD_FILES]), 26: Object.freeze([V26_PAYLOAD_FILES]),
  27: Object.freeze([V27_PAYLOAD_FILES]), 28: Object.freeze([V28_PAYLOAD_FILES]), 29: Object.freeze([PLUGIN_PAYLOAD_FILES]),
});
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const buildId = files => digest(JSON.stringify(Object.entries(files).sort(([a], [b]) => a.localeCompare(b))));
async function safeBytes(root, name) {
  const file = path.join(root, name), stat = await fs.lstat(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 2 * 1024 * 1024) throw new Error('unsafe plugin payload: ' + name);
  return fs.readFile(file);
}
export async function artifactHashes(root, files = PLUGIN_PAYLOAD_FILES) {
  return Object.fromEntries(await Promise.all(files.map(async name => [name, digest(await safeBytes(root, name))])));
}
export async function writeArtifactIntegrity(root) {
  const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  // Exported source archives intentionally have no Git metadata. Do not invent
  // a revision or borrow the identity of an unrelated enclosing repository.
  let sourceRevision = null, sourceDirty = null;
  const hasGit = await fs.lstat(path.join(source, '.git')).then(() => true).catch(error => {
    if (error.code === 'ENOENT') return false;
    throw error;
  });
  if (hasGit) {
    sourceRevision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: source, encoding: 'utf8', timeout: 5000 }).trim();
    sourceDirty = Boolean(execFileSync('git', ['status', '--porcelain', '--', '.'], { cwd: source, encoding: 'utf8', timeout: 5000 }).trim());
  }
  const files = await artifactHashes(root);
  const manifest = { schemaVersion: PLUGIN_SCHEMA_VERSION, buildId: buildId(files), sourceRevision, sourceDirty, files };
  await fs.writeFile(path.join(root, 'vimicate-build.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return manifest;
}
export async function verifyArtifactIntegrity(root) {
  const manifest = JSON.parse(await safeBytes(root, 'vimicate-build.json'));
  const lists = Number.isInteger(manifest.schemaVersion) && Object.hasOwn(ACCEPTED_PAYLOAD_FILES, manifest.schemaVersion)
    ? ACCEPTED_PAYLOAD_FILES[manifest.schemaVersion] : [];
  const keys = manifest.files && JSON.stringify(Object.keys(manifest.files).sort());
  const payload = lists.find(list => JSON.stringify(list) === keys);
  const gitIdentity = /^[a-f0-9]{40,64}$/.test(manifest.sourceRevision ?? '') && typeof manifest.sourceDirty === 'boolean';
  const archiveIdentity = manifest.schemaVersion >= 2 && manifest.sourceRevision === null && manifest.sourceDirty === null;
  if (!payload || !(gitIdentity || archiveIdentity)) throw new Error('invalid plugin build manifest');
  const files = await artifactHashes(root, payload);
  if (manifest.buildId !== buildId(files) || Object.entries(files).some(([name, hash]) => manifest.files[name] !== hash)) {
    throw new Error('plugin payload integrity mismatch');
  }
  return manifest;
}
