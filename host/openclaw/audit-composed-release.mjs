// Audit-only. Reads two composed trees of one audited release, the core composition and core plus Talk,
// without evaluating any of their modules. Runs the host and Talk closure audits on each, finds the Talk
// publisher's owners as the files core plus Talk changes, and prints what to append. With --apply it writes
// the digests, the core-route owner hashes and the profile test's PUBLISHED block into this checkout.
// When this checkout already records exactly these two compositions and this core route, it verifies them and writes nothing.
// node --experimental-vm-modules host/openclaw/audit-composed-release.mjs [--apply] [--talk-patch FILE] CORE CORE_TALK
// run-composed-check.mjs runs this and every check that follows it in one step.
import { distHashes, isDigest, sha256 } from './composed-release-pins.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { HOST_CLOSURE_DECEMBER_6 } from './runtime-closure-december6.mjs';
import { HOST_CLOSURE_DECEMBER_7 } from './runtime-closure-december7.mjs';
import { HOST_CLOSURE_DECEMBER_10 } from './runtime-closure-december10.mjs';
import { HOST_CLOSURE_DECEMBER_11 } from './runtime-closure-december11.mjs';
import { HOST_CLOSURE_DECEMBER_13 } from './runtime-closure-december13.mjs';
import { HOST_CLOSURE_DECEMBER_14 } from './runtime-closure-december14.mjs';
import { HOST_CLOSURE_DECEMBER_15 } from './runtime-closure-december15.mjs';
import { TALK_CONSULT_CORE_ROUTE_PROFILES, TALK_CONSULT_RUNTIME_PROFILES } from './talk-consult-runtime.mjs';

const HERE = import.meta.dirname;
const RELEASES = {
  '2026.12.6': { flag: '--host-2026.12.6', host: HOST_CLOSURE_DECEMBER_6, closureFile: 'runtime-closure-december6.mjs',
    test: 'runtime-20261206-profile.test.mjs', owners: 5,
    // The Talk row's agent-command hunk (the ACP refusal) is composed by the 12.6 core builder, so this
    // core-owned route owner is equal in both trees and joins the five Talk publisher owners in the core route.
    coreOwners: ['agent-command-CECqu_GB.mjs'] },
  // 12.7 has the same five Talk publisher owners, three of them with their 12.6 stock bytes, and the core builder
  // again composes the agent-command hunk (talk-consult-session-route) into the declaring agent-command chunk.
  '2026.12.7': { flag: '--host-2026.12.7', host: HOST_CLOSURE_DECEMBER_7, closureFile: 'runtime-closure-december7.mjs',
    test: 'runtime-20261207-profile.test.mjs', owners: 5, coreOwners: ['agent-command-CsfZ6y8P.mjs'] },
  // 12.10 maps the five Talk publisher owners one to one (the consult tool and the voice provider SDK keep their 12.7
  // bytes) and the agent-command declaring chunk. Whether the 12.10 core builder again composes the route hunk into it
  // is confirmed by --apply, which refuses when the core route differs between the two trees.
  '2026.12.10': { flag: '--host-2026.12.10', host: HOST_CLOSURE_DECEMBER_10, closureFile: 'runtime-closure-december10.mjs',
    test: 'runtime-20261210-profile.test.mjs', owners: 5, coreOwners: ['agent-command-0wI2Z9vE.mjs'] },
  // 12.11 keeps the 12.10 GPT-Live delegation controller and capability catalog byte for byte, so its Talk publisher
  // carries the launch acknowledgment layer and must give exactly the outputs without the spoken launch note.
  // Any other output of those two owners refuses. The core-route entry written here then has one hash per owner.
  '2026.12.11': { flag: '--host-2026.12.11', host: HOST_CLOSURE_DECEMBER_11, closureFile: 'runtime-closure-december11.mjs',
    test: 'runtime-20261211-profile.test.mjs', owners: 5, coreOwners: ['agent-command-pBLkHEgY.mjs'],
    talkOutputs: {
      'realtime-quicksilver-delegation-controller-CsG1umTh.mjs': '3303bcbfce72e15dafff612f1486f7b32b733559d7cf97273d9354408f057234',
      'extensions/openai/capability-catalog.js': 'c2a25121c021a0344fdb7f463a7a8f48f9fa467e00bd1c1e0aa224e52002ce13',
    } },
  // 12.13 renames the other four Talk publisher owners and keeps the capability catalog's output. All five reviewed
  // outputs are pinned, so any other output refuses.
  '2026.12.13': { flag: '--host-2026.12.13', host: HOST_CLOSURE_DECEMBER_13, closureFile: 'runtime-closure-december13.mjs',
    test: 'runtime-20261213-profile.test.mjs', owners: 5, coreOwners: ['agent-command-DFHEyEPh.mjs'],
    talkOutputs: {
      'agent-consult-tool-BQkI9mvM.mjs': '434ae0bb098a0c4ca61f3c2de9652e07af00a05bb02dbca64f948cc6bb5581ae',
      'extensions/openai/capability-catalog.js': 'c2a25121c021a0344fdb7f463a7a8f48f9fa467e00bd1c1e0aa224e52002ce13',
      'handlers-DO5mAKKc.mjs': '34dcef8daa5f5cda6e2d376c5d2e7c306a5316971dc428b014de1580ca1b1d88',
      'plugin-sdk/realtime-voice-provider.js': '67e8fb117fd208ca1d2ea443ebead043c0cad3efad0c6a7d11a23350249ecdc0',
      'realtime-quicksilver-delegation-controller-CtnM4q_y.mjs': '3a6286ab46b9059f80104475e67e51a64cffed20905061a37cea6531cb91632f',
    } },
  // 12.14 keeps four Talk publisher owners byte for byte from stock 12.13, so they keep their 12.13 outputs. Only the
  // handlers owner is renamed, with a new output. All five reviewed outputs are pinned, so any other output refuses.
  '2026.12.14': { flag: '--host-2026.12.14', host: HOST_CLOSURE_DECEMBER_14, closureFile: 'runtime-closure-december14.mjs',
    test: 'runtime-20261214-profile.test.mjs', owners: 5, coreOwners: ['agent-command-lvLGo6WX.mjs'],
    talkOutputs: {
      'agent-consult-tool-BQkI9mvM.mjs': '434ae0bb098a0c4ca61f3c2de9652e07af00a05bb02dbca64f948cc6bb5581ae',
      'extensions/openai/capability-catalog.js': 'c2a25121c021a0344fdb7f463a7a8f48f9fa467e00bd1c1e0aa224e52002ce13',
      'handlers-Dzn8Ye2M.mjs': '96225053c31fc6cc44bb6126ce96adcb97d97fed41cba4acc390956717a918e9',
      'plugin-sdk/realtime-voice-provider.js': '67e8fb117fd208ca1d2ea443ebead043c0cad3efad0c6a7d11a23350249ecdc0',
      'realtime-quicksilver-delegation-controller-CtnM4q_y.mjs': '3a6286ab46b9059f80104475e67e51a64cffed20905061a37cea6531cb91632f',
    } },
  // 12.15 keeps two Talk publisher owners byte for byte from stock 12.14, so they keep their 12.14 outputs.
  // Pin the other three outputs too, so even without a manifest only the reviewed Talk patch passes.
  '2026.12.15': { flag: '--host-2026.12.15', host: HOST_CLOSURE_DECEMBER_15, closureFile: 'runtime-closure-december15.mjs',
    test: 'runtime-20261215-profile.test.mjs', owners: 5, coreOwners: ['agent-command-ClyjM7q8.mjs'],
    talkOutputs: {
      'agent-consult-tool-BQkI9mvM.mjs': '434ae0bb098a0c4ca61f3c2de9652e07af00a05bb02dbca64f948cc6bb5581ae',
      'extensions/openai/capability-catalog.js': 'c2a25121c021a0344fdb7f463a7a8f48f9fa467e00bd1c1e0aa224e52002ce13',
      'handlers-BTy0oT0k.mjs': 'd92e4977daf2b44fc65d7f55afa2258096c41931e6a00765c51a360a72e9cb1c',
      'plugin-sdk/realtime-voice-provider.js': '6f643caa6ba2f9a498ef4ea84747a402a14330cf520f3772a708538b8f0b90a2',
      'realtime-quicksilver-delegation-controller-R73f9W5u.mjs': '15c4d7def90209c61167dddaf98a5d0a5a8fbefc21276840ba6901151f2b47dc',
    } },
};
const sorted = list => [...list].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

function usage(message) {
  console.error(`${message}\nUsage: node --experimental-vm-modules audit-composed-release.mjs [--apply] [--talk-patch FILE] CORE CORE_TALK`);
  process.exit(2);
}

const argv = process.argv.slice(2);
const apply = argv.includes('--apply');
const patchAt = argv.indexOf('--talk-patch');
const patchFile = patchAt >= 0 ? argv[patchAt + 1] : undefined;
const trees = argv.filter((arg, index) => arg !== '--apply' && (patchAt < 0 || (index !== patchAt && index !== patchAt + 1)));
if (trees.length !== 2 || (patchAt >= 0 && !patchFile)) usage('Two trees are required.');
const [coreRoot, talkRoot] = await Promise.all(trees.map(tree => fs.realpath(tree)));
const versions = await Promise.all([coreRoot, talkRoot].map(async root => JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'))));
if (versions.some(meta => meta.name !== 'openclaw') || versions[0].version !== versions[1].version) usage('Both trees must be one OpenClaw release.');
const version = versions[0].version;
const release = RELEASES[version];
if (!release) usage(`No composed step is prepared for ${version}.`);
const talkProfile = TALK_CONSULT_RUNTIME_PROFILES[version];
// Each release's Talk profile is its own file, named like its host closure file.
const talkFile = release.closureFile.replace(/^runtime-closure-/u, 'talk-consult-profile-');

async function audit(script, args) {
  const { stdout } = await promisify(execFile)(process.execPath, ['--experimental-vm-modules', path.join(HERE, script), ...args],
    { timeout: 300_000, maxBuffer: 32 * 1024 * 1024 });
  return JSON.parse(stdout);
}

// The publishers' byte-for-byte backups of each file they change. Nothing imports them.
const BACKUP = /\.pre-runtime-\d{8}$/u;

async function auditTree(label, root) {
  const dist = path.join(root, 'dist');
  const host = await audit('audit-rooted-closure.mjs', [release.flag, dist]);
  const entries = Object.values(talkProfile.entries);
  const talk = await audit('audit-talk-static-imports.mjs', [dist, ...entries.map(([name]) => name)]);
  const entryDrift = [];
  for (const [name, , hash] of entries) if (sha256(await fs.readFile(path.join(dist, name))) !== hash) entryDrift.push(name);
  const status = (digest, accepted) => (accepted.some(pin => pin.digest === digest) ? 'accepted' : 'new');
  return {
    label, root,
    host: { files: host.files, digest: host.digest, samePaths: same(host.paths, release.host.paths), status: status(host.digest, release.host.accepted) },
    talk: { files: talk.files, digest: talk.digest, samePaths: same(talk.paths, talkProfile.closure.paths),
      status: status(talk.digest, talkProfile.closure.accepted), entryDrift },
  };
}

const [core, coreTalk] = [await auditTree('core', coreRoot), await auditTree('core plus Talk', talkRoot)];
const [coreFiles, talkFiles] = await Promise.all([coreRoot, talkRoot].map(distHashes));
const changed = sorted(new Set([...coreFiles.keys(), ...talkFiles.keys()])).filter(name => !BACKUP.test(name) && coreFiles.get(name) !== talkFiles.get(name));
const owners = Object.fromEntries(changed.filter(name => talkFiles.has(name)).map(name => [name, talkFiles.get(name)]));
const problems = [];
const coreRoute = { ...owners };
for (const name of release.coreOwners ?? []) {
  if (!coreFiles.has(name) || coreFiles.get(name) !== talkFiles.get(name) || !isDigest(coreFiles.get(name))) {
    problems.push(`core-owned route owner ${name} is missing or differs between the trees`);
  } else coreRoute[name] = coreFiles.get(name);
}
for (const tree of [core, coreTalk]) {
  if (!tree.host.samePaths) problems.push(`${tree.label}: host closure paths differ from the pinned ${release.host.paths.length}, re-audit the closure`);
  if (!tree.talk.samePaths) problems.push(`${tree.label}: Talk closure paths differ from the pinned ${talkProfile.closure.paths.length}`);
  if (tree.talk.entryDrift.length) problems.push(`${tree.label}: Talk entries changed (${tree.talk.entryDrift.join(', ')}), review the route and re-pin`);
}
if (changed.some(name => !talkFiles.has(name) || !coreFiles.has(name))) problems.push('core plus Talk adds or removes files');
if (changed.some(name => !isDigest(coreFiles.get(name)) || !isDigest(talkFiles.get(name)))) problems.push('each Talk owner must be a regular file in both trees');
if (changed.length !== release.owners) problems.push(`core plus Talk changes ${changed.length} files, expected ${release.owners} Talk owners`);
if (patchFile) {
  const patch = JSON.parse(await fs.readFile(patchFile, 'utf8'));
  if (patch.runtime !== version) problems.push(`Talk patch is for ${patch.runtime}`);
  const after = Object.fromEntries(Object.entries(patch.owners ?? {}).map(([name, value]) => [name, value?.after]));
  if (!same(Object.keys(after), changed)) problems.push('Talk patch owners differ from the files core plus Talk changes');
  for (const [name, hash] of Object.entries(after)) if (owners[name] !== hash) problems.push(`Talk patch after hash differs for ${name}`);
}
for (const [name, hash] of Object.entries(release.talkOutputs ?? {})) {
  if (owners[name] !== hash) problems.push(`Talk owner ${name} is not its audited ${version} output`);
}
// Both compositions and the whole core route are already in this checkout, so this run only verifies them.
const recordedRoute = TALK_CONSULT_CORE_ROUTE_PROFILES[version];
const recorded = [core, coreTalk].every(tree => tree.host.status === 'accepted' && tree.talk.status === 'accepted')
  && same(Object.entries(recordedRoute ?? {}).map(([name, hash]) => `${name} ${hash}`), Object.entries(coreRoute).map(([name, hash]) => `${name} ${hash}`));
// A recorded release is only ever verified. New digests need the old record removed first.
if (recordedRoute && !recorded) problems.push(`this checkout records another ${version} composition, so these trees are not the recorded ones`);
if (core.host.digest === coreTalk.host.digest) problems.push('core and core plus Talk have the same host digest');
if (!recorded && release.host.accepted.some(entry => entry.digest === core.host.digest)) problems.push('the core tree has an already accepted host digest');
if (!changed.some(name => talkProfile.closure.paths.includes(name))) problems.push('no Talk owner inside the Talk closure, so its digests cannot differ');
const published = {
  core: core.host.digest, coreTalk: coreTalk.host.digest, talkCore: core.talk.digest, talkCoreTalk: coreTalk.talk.digest, coreRoute,
};

const pin = (files, digest) => `Object.freeze({ files: ${files}, digest: '${digest}' }),`;
// A core that changes nothing in the Talk closure keeps an accepted Talk digest, which is not appended again.
const talkPins = [[core.talk, `The ${version} core publisher on stock.`], [coreTalk.talk, `Core plus the ${version} Talk publisher.`]]
  .filter(([tree], index, all) => tree.status === 'new' && all.findIndex(([other]) => other.digest === tree.digest) === index)
  .flatMap(([tree, note]) => [`      // ${note}`, `      ${pin(tree.files, tree.digest)}`]);
const ownerLines = Object.entries(coreRoute).map(([name, hash]) => `    '${name}': '${hash}',`);
const snippets = {
  [release.closureFile]: [`    // The ${version} core publisher on stock.`, `    ${pin(core.host.files, core.host.digest)}`,
    `    // Core plus the ${version} Talk publisher.`, `    ${pin(coreTalk.host.files, coreTalk.host.digest)}`],
  [talkFile]: talkPins,
  'talk-consult-runtime-core-profiles.mjs': [`  // The ${changed.length} owners of the ${version} Talk publisher (\`after\`)${release.coreOwners ? ` and the core-owned ${release.coreOwners.join(', ')}` : ''}. All must match for the core route.`,
    `  // Stock, core only or any mix is not the core route. It gets Live Voice only if TALK_CONSULT_STOCK_ROUTE_PROFILES lists ${version}.`,
    `  '${version}': Object.freeze({`, ...ownerLines, '  }),'],
  [release.test]: [`const PUBLISHED = Object.freeze(${JSON.stringify(published, null, 2).replace(/"/gu, '\'')});`],
};
console.log(JSON.stringify({ version, core, coreTalk, talkOwners: owners, coreRoute, recorded, problems }, null, 2));
if (recorded && !problems.length) {
  console.error('\nVerified: this checkout already records both compositions and the core route. Nothing to write.');
  process.exit(0);
}
for (const [file, lines] of Object.entries(snippets)) console.log(`\n// ${file}\n${lines.join('\n')}`);
console.log(`\n// Composed-case tests, after applying:\n// env -i HOME=<scratch>/home TMPDIR=<scratch>/tmp PATH=/opt/homebrew/bin:/usr/bin:/bin \\
//   OPENCLAW_PROFILE_BYTES=<stock> OPENCLAW_PROFILE_COMPOSED_BYTES=${talkRoot} OPENCLAW_TALK_PROFILE_BYTES=${talkRoot} \\
//   node --test host/openclaw/${release.test} host/openclaw/check-update-compatibility.test.mjs host/openclaw/talk-consult-route.test.mjs host/openclaw/talk-consult-inherited-model.test.mjs
// Repeat with OPENCLAW_PROFILE_COMPOSED_BYTES=${coreRoot} for the core composition.`);

if (!apply) process.exit(problems.length ? 1 : 0);
if (problems.length) { console.error(`\nNot applied: ${problems.length} problem(s).`); process.exit(1); }
if (core.host.status !== 'new' || coreTalk.host.status !== 'new' || Object.hasOwn(TALK_CONSULT_CORE_ROUTE_PROFILES, version)) {
  console.error('\nNot applied: these digests or this core route are already recorded.');
  process.exit(1);
}

/** Replace the single occurrence of `from` in a checkout file. */
async function replaceOnce(file, from, to) {
  const target = path.join(HERE, file);
  const text = await fs.readFile(target, 'utf8');
  const at = text.indexOf(from);
  if (at < 0 || text.indexOf(from, at + 1) >= 0) throw new Error(`${file}: anchor not found exactly once`);
  await fs.writeFile(target, `${text.slice(0, at)}${to}${text.slice(at + from.length)}`);
}
const after = (accepted, lines) => {
  const line = `${pin(accepted[0].files, accepted[0].digest)}\n`;
  return [line, `${line}${lines.join('\n')}\n`];
};
await replaceOnce(release.closureFile, ...after(release.host.accepted, snippets[release.closureFile]));
if (talkPins.length) await replaceOnce(talkFile, ...after(talkProfile.closure.accepted, talkPins));
await replaceOnce('talk-consult-runtime-core-profiles.mjs', '  }),\n});\n', `  }),\n${snippets['talk-consult-runtime-core-profiles.mjs'].join('\n')}\n});\n`);
await replaceOnce(release.test, 'const PUBLISHED = undefined;\n', `// Written by audit-composed-release.mjs --apply.\n${snippets[release.test][0]}\n`);
console.error(`\nApplied to ${release.closureFile}, ${talkFile}, talk-consult-runtime-core-profiles.mjs and ${release.test}.`);
