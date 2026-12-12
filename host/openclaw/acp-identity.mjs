import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadSessionRunTruthRuntime } from './session-run-truth.mjs';
import { visibleSession } from './session-billing.mjs';

/**
 * Read-only identity of a spawned ACP child. The Gateway projects such a child
 * with its parent's model, yet its own ACP metadata names the harness agent
 * (`antigravity`, provider `acp-antigravity`) and the acpx run record names the
 * model the harness actually ran (`current_model_id`). This answers the child's
 * `:model` form (`acp-antigravity/gemini-4-neon`) and runtime only when every
 * fact agrees. The key must be visible and ACP-shaped, of the described
 * generation, with acpx metadata for a known native agent. The run record must
 * belong to the same backend session as that metadata, as acpx itself requires
 * before it reuses a record. One model must hold across the record, its session
 * options and the spawn's requested model. Anything else answers no identity,
 * so the app keeps its generic "ACP" label. It never writes and returns no
 * paths, record content or error text.
 */
export const ACP_IDENTITY_METHOD = 'vimicate.acp.identity';
export const ACP_IDENTITY_SCHEMA = 1;
export const ACP_IDENTITY_UNAVAILABLE = 'ACP identity unavailable.';
/** The acpx plugin's native agents. Each one's runtime and provider id is `acp-<agent>`. */
export const ACPX_NATIVE_AGENTS = Object.freeze(['antigravity', 'copilot', 'grok-build', 'kilocode', 'opencode', 'pi', 'qoder', 'qwen']);
export const ACPX_RECORD_MAX_BYTES = 8 * 1024 * 1024;
const ACP_CHILD = /^agent:[A-Za-z0-9_-]+:acp:[A-Za-z0-9_-]{1,128}$/u;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u;
const THINKING = /^(?:off|minimal|low|medium|high|xhigh|max)$/u;
const HANDLE_PREFIX = 'acpx:v2:';
const plain = value => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = value => (typeof value === 'string' && value ? value : undefined);

/**
 * acpx's encoded runtime handle (`acpx:v2:` + base64url JSON), decoded with the
 * fields acpx's own `decodeAcpxRuntimeHandleState` requires, or undefined.
 */
export function decodeAcpxHandle(runtimeSessionName) {
  if (typeof runtimeSessionName !== 'string' || !runtimeSessionName.startsWith(HANDLE_PREFIX) || runtimeSessionName.length > 8192) return undefined;
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(runtimeSessionName.slice(HANDLE_PREFIX.length), 'base64url').toString('utf8'));
  } catch {
    return undefined;
  }
  if (!plain(parsed)) return undefined;
  const [name, agent, cwd, mode] = [text(parsed.name), text(parsed.agent), text(parsed.cwd), parsed.mode];
  if (!name || !agent || !cwd || (mode !== 'oneshot' && mode !== 'persistent')) return undefined;
  return {
    name, agent, cwd, mode,
    acpxRecordId: text(parsed.acpxRecordId),
    backendSessionId: text(parsed.backendSessionId),
    agentSessionId: text(parsed.agentSessionId),
  };
}

/**
 * The run record and backend session this child's ACP metadata binds, or
 * undefined. acpx keys a persistent run by the session key and a oneshot run by
 * the handle's record id. The handle carries the metadata's run mode. Only a
 * resolved identity names a backend session: a reset (`prepare-fresh`) or a run
 * not yet ensured leaves it pending, so its old record answers nothing. The
 * identity and the handle must name the same record and backend session.
 */
export function boundAcpxRun(sessionKey, agent, acp) {
  const handle = decodeAcpxHandle(acp.runtimeSessionName);
  if (!handle || handle.name !== sessionKey || handle.agent.toLowerCase() !== agent || handle.mode !== acp.mode) return undefined;
  const recordId = handle.mode === 'persistent' ? sessionKey : handle.acpxRecordId;
  if (!recordId || (handle.acpxRecordId !== undefined && handle.acpxRecordId !== recordId)) return undefined;
  if (recordId !== sessionKey && !recordId.startsWith(`${sessionKey}:`)) return undefined;
  const identity = acp.identity;
  if (!plain(identity) || identity.state !== 'resolved' || identity.acpxRecordId !== recordId) return undefined;
  const backendSessionId = text(identity.acpxSessionId);
  if (!backendSessionId || handle.backendSessionId !== backendSessionId) return undefined;
  const agentSessionIds = [handle.agentSessionId, text(identity.agentSessionId)].filter(Boolean);
  return { recordId, backendSessionId, agentSessionIds, cwd: handle.cwd };
}

/**
 * Whether the record is the bound run as acpx would reuse it: the same id,
 * session name, backend session (and agent session, when either side names
 * one) and working directory, with no reset pending.
 */
export function recordOwnedBy(record, sessionKey, run) {
  if (!plain(record) || record.schema !== 'acpx.session.v1' || !plain(record.acpx)) return false;
  if (record.acpx_record_id !== run.recordId || record.name !== sessionKey) return false;
  if (record.acp_session_id !== run.backendSessionId || run.agentSessionIds.some(id => record.agent_session_id !== id)) return false;
  const cwd = text(record.cwd)?.trim();
  if (!cwd || path.resolve(cwd) !== path.resolve(run.cwd.trim())) return false;
  return record.acpx.reset_on_next_ensure !== true;
}

/**
 * The confident identity for one generation, or undefined. `acpEntry` is the
 * SDK's `{ entry, acp }`. A stored model option is not required. Once the record
 * is bound to the child's current backend session, `current_model_id` is acpx's
 * record of the model that session reports, so requiring a spawn-time option
 * would only hide children spawned on the harness default. Any stored option
 * (the spawn's requested model, the record's session options) must agree.
 */
export async function resolveAcpChildIdentity({ sessionKey, sessionId, acpEntry, readRecord }) {
  const { entry, acp, storeReadFailed } = plain(acpEntry) ? acpEntry : {};
  if (storeReadFailed || !sessionId || entry?.sessionId !== sessionId || !plain(acp) || acp.backend !== 'acpx') return undefined;
  const agent = text(acp.agent)?.trim().toLowerCase() ?? '';
  if (!ACPX_NATIVE_AGENTS.includes(agent)) return undefined;
  const run = boundAcpxRun(sessionKey, agent, acp);
  if (!run) return undefined;
  const record = await readRecord(run.recordId);
  if (!recordOwnedBy(record, sessionKey, run)) return undefined;
  const state = record.acpx;
  const model = state.current_model_id;
  if (typeof model !== 'string' || !MODEL_ID.test(model)) return undefined;
  const sessionOptions = state.session_options;
  if (sessionOptions !== undefined && (!plain(sessionOptions) || (sessionOptions.model !== undefined && sessionOptions.model !== model))) return undefined;
  const offered = state.available_model_names;
  if (offered !== undefined && (!plain(offered) || !Object.hasOwn(offered, model))) return undefined;
  const provider = `acp-${agent}`;
  const options = plain(acp.runtimeOptions) ? acp.runtimeOptions : {};
  if (options.model !== undefined && options.model !== `${provider}/${model}` && options.model !== model) return undefined;
  const desired = plain(state.desired_config_options) ? state.desired_config_options.thought_level : undefined;
  const thinkingAgrees = typeof options.thinking === 'string' && THINKING.test(options.thinking) && (desired === undefined || desired === options.thinking);
  return { provider, model, modelRef: `${provider}/${model}`, runtime: provider, ...(thinkingAgrees ? { thinking: options.thinking } : {}) };
}

/** Only the fields the resolver reads. Messages, commands and everything else are dropped. */
function recordFields(parsed) {
  if (!plain(parsed)) return undefined;
  const state = parsed.acpx;
  return {
    schema: parsed.schema,
    acpx_record_id: parsed.acpx_record_id,
    name: parsed.name,
    acp_session_id: parsed.acp_session_id,
    agent_session_id: parsed.agent_session_id,
    cwd: parsed.cwd,
    acpx: plain(state) ? {
      current_model_id: state.current_model_id,
      session_options: state.session_options,
      available_model_names: state.available_model_names,
      desired_config_options: state.desired_config_options,
      reset_on_next_ensure: state.reset_on_next_ensure,
    } : state,
  };
}

/** Reads exactly `size` bytes, never more than `size + 1` in memory, or undefined when the file changed length. */
export async function readExactly(handle, size) {
  const bytes = Buffer.allocUnsafe(size + 1);
  let length = 0;
  while (length < bytes.length) {
    const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length);
    if (bytesRead === 0) break;
    length += bytesRead;
  }
  return length === size ? bytes.subarray(0, length) : undefined;
}

/**
 * Reads acpx run records from `<stateDir>/acpx/sessions` only. A record id maps
 * to its file as acpx names it (`encodeURIComponent(id).json`), and the store
 * must resolve inside the state directory. The file is opened without following
 * links or blocking, and must be a regular file of this user of at most 8 MiB.
 * A file that grows after its size is checked is refused without buffering
 * beyond the limit. Parsed records are kept by file identity (32 entries), so an
 * unchanged record is not reread. Every refusal or failure reads as no record.
 */
export function createAcpxRecordReader({ stateDir, acpxStateDir = () => undefined, limit = ACPX_RECORD_MAX_BYTES }) {
  const cache = new Map();
  const remember = (identity, value) => {
    cache.set(identity, value);
    if (cache.size > 32) cache.delete(cache.keys().next().value);
    return value;
  };
  return {
    async read(recordId) {
      // A custom acpx store is not this reader's to guess at.
      if (acpxStateDir() !== undefined || typeof recordId !== 'string' || !recordId || recordId.length > 512) return undefined;
      const sessions = path.join(stateDir, 'acpx', 'sessions');
      const file = path.join(sessions, `${encodeURIComponent(recordId)}.json`);
      if (path.dirname(file) !== sessions) return undefined;
      let handle;
      try {
        const [root, store] = await Promise.all([fs.promises.realpath(stateDir), fs.promises.realpath(sessions)]);
        if (!store.startsWith(`${root}${path.sep}`)) return undefined;
        const flags = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;
        handle = await fs.promises.open(path.join(store, path.basename(file)), flags);
        const stat = await handle.stat();
        if (!stat.isFile() || stat.uid !== process.getuid() || stat.size > limit) return undefined;
        const identity = `${file}\0${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}`;
        if (cache.has(identity)) {
          const value = cache.get(identity);
          cache.delete(identity);
          return remember(identity, value);
        }
        const bytes = await readExactly(handle, stat.size);
        if (!bytes) return undefined;
        return remember(identity, recordFields(JSON.parse(bytes.toString('utf8'))));
      } catch {
        return undefined;
      } finally {
        await handle?.close().catch(() => undefined);
      }
    },
    clear() { cache.clear(); },
  };
}

/** One ACP child per call. Hidden, missing, replaced and unresolved children answer identically. */
export function createAcpIdentityReader({ describe, readAcpEntry, readRecord }) {
  return async options => {
    const { params, respond, signal } = options;
    const valid = plain(params) && Object.keys(params).every(name => name === 'sessionKey')
      && typeof params.sessionKey === 'string' && ACP_CHILD.test(params.sessionKey);
    if (!valid) {
      respond(false, undefined, { code: 'INVALID_REQUEST', message: `${ACP_IDENTITY_METHOD} takes one spawned ACP child sessionKey.` });
      return;
    }
    const { sessionKey } = params;
    const current = () => {
      signal?.throwIfAborted();
      if (options.hasCurrentClientAuthority && !options.hasCurrentClientAuthority()) throw new Error('Gateway read authority retired.');
    };
    current();
    const session = await visibleSession(describe, options, sessionKey);
    const sessionId = typeof session?.sessionId === 'string' ? session.sessionId : '';
    current();
    let identity;
    if (sessionId) identity = await resolveAcpChildIdentity({ sessionKey, sessionId, acpEntry: await readAcpEntry(sessionKey), readRecord });
    current();
    const payload = identity
      ? { schemaVersion: ACP_IDENTITY_SCHEMA, sessionKey, sessionId, identity }
      : { schemaVersion: ACP_IDENTITY_SCHEMA, sessionKey };
    respond(true, payload, undefined);
  };
}

/**
 * The selected package's public `plugin-sdk/acp-runtime` reader, which joins the
 * entry with its ACP metadata. It reads with the Gateway's live config and the
 * plugin's own state directory, as OpenClaw's own callers do, so the metadata
 * and the acpx records come from one directory.
 */
export async function loadAcpEntryReader(packageRoot, { config = () => undefined, stateDir } = {}) {
  const sdk = await import(pathToFileURL(path.join(packageRoot, 'dist', 'plugin-sdk', 'acp-runtime.js')).href);
  if (typeof sdk.readAcpSessionEntryAsync !== 'function') throw new Error('ACP session metadata reader unavailable');
  return sessionKey => {
    const cfg = config();
    const env = stateDir ? { ...process.env, OPENCLAW_STATE_DIR: stateDir } : undefined;
    return sdk.readAcpSessionEntryAsync({ sessionKey, ...(cfg ? { cfg } : {}), ...(env ? { env } : {}) });
  };
}

/** Failures answer one fixed message: no error text, path or record detail leaves the host. */
export function registerAcpIdentity(api, { packageRoot, stateDir, loadEntryReader = loadAcpEntryReader }) {
  const config = () => api.runtime.config.current();
  const records = createAcpxRecordReader({ stateDir, acpxStateDir: () => config()?.plugins?.entries?.acpx?.config?.stateDir });
  let pending;
  const load = () => {
    pending ??= Promise.all([loadSessionRunTruthRuntime(packageRoot), loadEntryReader(packageRoot, { config, stateDir })])
      .then(([{ describe }, readAcpEntry]) => createAcpIdentityReader({ describe, readAcpEntry, readRecord: recordId => records.read(recordId) }))
      // A failed load is retried on the next call instead of being cached.
      .catch(error => {
        pending = undefined;
        throw error;
      });
    return pending;
  };
  api.registerGatewayMethod(ACP_IDENTITY_METHOD, async options => {
    try {
      await (await load())(options);
    } catch {
      options.respond(false, undefined, { code: 'UNAVAILABLE', message: ACP_IDENTITY_UNAVAILABLE });
    }
  }, { scope: 'operator.read' });
}
