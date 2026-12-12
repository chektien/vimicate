import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

export const SQLITE_HISTORY_RUNTIME = '2026.11.7';
import { PROFILES } from './sqlite-history-profiles.mjs';
import { verifyPinnedClosure } from './runtime-closure-november11.mjs';

export const SQLITE_HISTORY_SUPPORTED_RUNTIMES = Object.freeze(Object.keys(PROFILES));
export function sqliteHistoryCheck(condition, message) {
  if (!condition) throw new Error(`vimicate sqlite history: ${message}`);
}
export function sqliteHistoryRevision(value) {
  sqliteHistoryCheck(value && (value.generation === null || (typeof value.generation === 'string'
    && value.generation.length > 0 && value.generation.length <= 256))
    && (value.maxSeq === null || (Number.isSafeInteger(value.maxSeq) && value.maxSeq >= 0)), 'invalid transcript watermark');
  return JSON.stringify([value.generation, value.maxSeq]);
}
function neverReplayOldestChatHistoryRecord() {
  return false;
}
export async function loadSqliteHistoryRuntime(packageRoot) {
  sqliteHistoryCheck(typeof packageRoot === 'string' && path.isAbsolute(packageRoot), 'absolute package root required');
  const info = JSON.parse(await fs.readFile(path.join(packageRoot, 'package.json'), 'utf8'));
  const profile = Object.hasOwn(PROFILES, info.version) ? PROFILES[info.version] : undefined;
  sqliteHistoryCheck(info.name === 'openclaw' && profile, 'unsupported OpenClaw runtime');
  if (profile.closure) await verifyPinnedClosure(path.join(await fs.realpath(packageRoot), 'dist'), profile.closure,
    'vimicate sqlite history: private native reader fingerprint mismatch');
  for (const [filename, expected] of Object.entries(profile.pins)) {
    const bytes = await fs.readFile(path.join(packageRoot, 'dist', filename));
    const allowed = Array.isArray(expected) ? expected : [expected];
    sqliteHistoryCheck(allowed.includes(crypto.createHash('sha256').update(bytes).digest('hex')), `private native reader fingerprint mismatch: ${filename}`);
  }
  // 10.10 history workers read the prepared native runtime-config snapshot.
  // A capture-local import duplicates that authority and sees no snapshot.
  // Resolve these pinned read ports from the package identity, as run truth does.
  const nativeRequire = (profile.nativeIdentity || info.version === '2026.10.10') ? createRequire(path.join(packageRoot, 'package.json')) : undefined;
  const load = relative => nativeRequire ? nativeRequire(path.join(packageRoot, 'dist', relative))
    : import(pathToFileURL(path.join(packageRoot, 'dist', relative)).href);
  if (profile.entrypoints) {
    // 9.6+ runs plugin imports from a private capture copy that omits worker
    // files. Pin this copy's workers to the installed package before any
    // reader module resolves its worker URL at evaluation.
    const [filename, key] = profile.entrypoints;
    const entrypoints = (await load(filename))[key];
    const transcript = entrypoints?.sessionTranscript;
    sqliteHistoryCheck(transcript?.distWorkerPath === 'config/sessions/session-transcript.worker.js',
      'native worker entrypoints differ');
    await fs.access(path.join(packageRoot, 'dist', transcript.distWorkerPath));
    if (!nativeRequire) for (const entry of Object.values(entrypoints)) {
      if (entry.root === undefined && entry.package === undefined) entry.root = packageRoot;
    }
  }
  // A profile may pin worker-side owners it must never evaluate on the main
  // thread (11.6 worker bundles use top-level await). `loads` names the
  // modules to import; every pin is still verified above.
  const filenames = profile.loads ?? Object.keys(profile.pins);
  const [loaded, store] = await Promise.all([
    Promise.all(filenames.map(async filename => [filename, await load(filename)])),
    load('plugin-sdk/session-store-runtime.js'),
  ]);
  const modules = Object.fromEntries(loaded);
  // Normalize minified aliases at this versioned boundary, not in consumers.
  let mappedChat;
  let mappedReaders;
  let mappedDisplay;
  let readRevision;
  let preparePage;
  if (profile.bindings) {
    const select = ([filename, key]) => modules[filename][key];
    mappedChat = Object.fromEntries(Object.entries(profile.bindings.chat)
      .map(([stable, binding]) => [stable, select(binding)]));
    if (profile.bindings.preparePage) preparePage = select(profile.bindings.preparePage);
    mappedChat.o = neverReplayOldestChatHistoryRecord;
    mappedReaders = { _: select(profile.bindings.readers) };
    mappedDisplay = { t: select(profile.bindings.display) };
    readRevision = select(profile.bindings.accessor);
  } else {
    const [chatName, readersName, displayName, accessorName] = filenames;
    const stableKeys = ['i', 'r', 'c', 'a', 'o'];
    mappedChat = Object.fromEntries(stableKeys.map((key, i) => [key, modules[chatName][profile.chatKeys[i]]]));
    mappedReaders = { _: modules[readersName][profile.readersKey ?? '_'] };
    mappedDisplay = modules[displayName];
    readRevision = modules[accessorName][profile.accessorKey ?? 't'];
  }
  sqliteHistoryCheck([...Object.values(mappedChat), mappedReaders._, mappedDisplay.t, readRevision,
    store.getSessionEntry, store.listSessionEntries, store.resolveTranscriptSessionKeyBySessionId,
    ...(profile.bindings?.preparePage ? [preparePage] : [])]
    .every(value => typeof value === 'function'), 'native reader exports differ');
  return { chat: mappedChat, readers: mappedReaders, display: mappedDisplay, store, readRevision, preparePage };
}
