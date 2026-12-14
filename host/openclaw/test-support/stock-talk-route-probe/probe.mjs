#!/usr/bin/env node
// Stock Talk consult route probe. See README.md beside this file. macOS only (sandbox-exec).
// Runs the shipped Talk consult code of one OpenClaw package through its real imports, in a sandbox with a private
// HOME, TMPDIR, state and config, a loopback stand-in OpenAI-compatible provider and a stand-in `claude`. No Gateway,
// credentials, network, voice call or live state. Derived from the agent repo's Talk consult regression harness.
//
// usage: node probe.mjs <package root> <out.json>
// Cases, each through the session runtime (createTalkClientAgentRuntime().runEmbeddedAgent) and the host consult
// runner a Live Voice session drives (createTalkClientAgentConsultRunner().runPrompt):
//   default   no override: the agent default fakeai/fake-default (control that receipts follow the model)
//   embedded  user override fakeai/fake-pinned on the embedded runtime
//   auth      the embedded override plus a user-pinned auth profile fakeai:alt with its own key
//   cli       user override anthropic/claude-opus-5-5 whose model sets agentRuntime claude-cli
//   codex     user override openai/gpt-6.3-astra whose model sets agentRuntime codex (no codex harness loaded)
// Exits 0 when every case stayed on its own route through both paths, and 1 otherwise. ACP-bound threads are out of
// scope, since the plugin refuses Live Voice on them.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, constants, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { homedir, tmpdir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * The Talk owner and the two helper chunks the probe drives, found by content rather than a per-release table, so a
 * new release can be probed before it is listed. Each must be exactly one top-level chunk.
 */
function findChunks(dist) {
  const files = readdirSync(dist).filter(name => name.endsWith('.mjs')).sort();
  const lastExport = text => text.slice(text.lastIndexOf('export{'));
  const one = (label, test) => {
    const found = files.filter(name => test(readFileSync(join(dist, name), 'utf8')));
    assert.equal(found.length, 1, `expected one ${label} chunk, found ${found.length}`);
    return found[0];
  };
  return {
    owner: one('Talk route owner', text => text.includes('function createTalkClientAgentConsultRunner(') && text.includes('function createTalkClientAgentRuntime(')),
    snapshot: one('runtime snapshot', text => /\bsetRuntimeConfigSnapshot as [\w$]+/u.test(lastExport(text)) && text.includes('function setRuntimeConfigSnapshot(')),
    mcp: one('MCP manager', text => /\bsetSessionMcpRuntimeScheduler as [\w$]+/u.test(lastExport(text)) && text.includes('function setSessionMcpRuntimeScheduler(')),
  };
}

/** Where a summary leaves a case off its own route. Empty when the stock session route held. */
function deviations(summary) {
  const expected = {
    default: { ok: true, openai: ['fake-default'], cli: [] },
    embedded: { ok: true, openai: ['fake-pinned'], cli: [] },
    auth: { ok: true, openai: ['fake-pinned key=probe-alt-key'], cli: [] },
    cli: { ok: true, openai: [], cli: ['claude-opus-5-5'] },
    codex: { ok: false, openai: [], cli: [] },
  };
  const found = [];
  for (const path of ['sessionRuntime', 'hostRunner']) {
    for (const [kind, want] of Object.entries(expected)) {
      const got = summary[path][kind];
      const same = got.ok === want.ok && got.acpTurns === 0 && JSON.stringify(got.openai) === JSON.stringify(want.openai)
        && JSON.stringify(got.cli) === JSON.stringify(want.cli);
      if (!same) found.push(`${path}.${kind}: ${JSON.stringify(got)}`);
    }
  }
  return found;
}

const child = process.env.STOCK_TALK_PROBE_CHILD;

if (!child) {
  const [pkg, outFile] = process.argv.slice(2).map(p => p && resolve(p));
  assert.ok(pkg && outFile, 'usage: node probe.mjs <package root> <out.json>');
  const { name, version } = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'));
  assert.equal(name, 'openclaw', 'not an OpenClaw package root');
  const chunks = findChunks(join(pkg, 'dist'));
  const ownerSha256 = createHash('sha256').update(readFileSync(join(pkg, 'dist', chunks.owner))).digest('hex');
  const root = realpathSync(mkdtempSync('/private/tmp/stock-talk-probe-'));
  chmodSync(root, 0o700);
  try {
    const dirs = Object.fromEntries(['tmp', 'home', 'cache', 'config', 'data', 'openclaw-home'].map(d => [d, join(root, d)]));
    for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true, mode: 0o700 });
    const listener = createTcpServer();
    await new Promise((ok, fail) => listener.once('error', fail).listen(0, '127.0.0.1', ok));
    const port = listener.address().port;
    await new Promise(ok => listener.close(ok));
    assert.notEqual(port, 18789);
    const copy = join(root, 'pkg');
    execFileSync('/bin/cp', ['-cR', pkg, copy], { timeout: 180_000 });
    execFileSync('/bin/chmod', ['-R', 'u+w', copy], { timeout: 60_000 });
    const q = JSON.stringify;
    const homes = [...new Set([homedir(), userInfo().homedir])];
    const profile = join(root, 'sandbox.sb');
    writeFileSync(profile, `(version 1)(allow default)
(deny network*)
(allow network-bind network-inbound (local ip "localhost:*"))
(allow network-outbound (remote ip "localhost:${port}"))
(allow network-bind network-inbound network-outbound (subpath ${q(root)}))
(deny file-read-data ${homes.map(h => ['.openclaw', '.config', '.claude', '.codex', '.vimicate'].map(d => `(subpath ${q(join(h, d))})`).join(' ')).join(' ')})
(deny file-write* (subpath "/Users") (subpath "/private/tmp") (subpath "/private/var/folders") (subpath "/opt") (subpath "/Library") (subpath "/usr/local"))
(allow file-write* (subpath ${q(root)}))
(deny process-exec (literal "/bin/launchctl") (literal "/usr/bin/security") (literal "/usr/bin/open") (literal "/usr/bin/osascript"))
`);
    // The probe denies reads under the account's agent folders, so the child runs a copy inside the root.
    const script = join(root, 'probe.mjs');
    cpSync(fileURLToPath(import.meta.url), script);
    const out = execFileSync('/usr/bin/sandbox-exec', ['-f', profile, process.execPath, script], {
      env: {
        PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, NODE_DISABLE_COMPILE_CACHE: '1', LANG: 'C.UTF-8',
        TMPDIR: dirs.tmp, HOME: dirs.home, XDG_CACHE_HOME: dirs.cache, XDG_CONFIG_HOME: dirs.config, XDG_DATA_HOME: dirs.data,
        OPENCLAW_STATE_DIR: join(root, 'state'), OPENCLAW_CONFIG_PATH: join(root, 'state', 'openclaw.json'),
        OPENCLAW_HOME: dirs['openclaw-home'], OPENCLAW_LOG_LEVEL: 'silent', OPENCLAW_SKIP_CHANNELS: '1',
        STOCK_TALK_PROBE_CHILD: JSON.stringify({ pkg: copy, version, chunks, scratch: root, port }),
      },
      cwd: root, encoding: 'utf8', timeout: 400_000, maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'],
    });
    const result = JSON.parse(out.trim().split('\n').at(-1));
    const off = deviations(result.summary);
    const verdict = { version, owner: chunks.owner, ownerSha256, stockSessionRoute: off.length === 0, deviations: off };
    writeFileSync(outFile, JSON.stringify({ ...verdict, chunks, ...result }, null, 1));
    console.log(JSON.stringify({ ...verdict, summary: result.summary }, null, 1));
    process.exitCode = off.length === 0 ? 0 : 1;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  process.exit(process.exitCode ?? 0);
}

const { pkg, version, chunks: C, scratch, port } = JSON.parse(child);
const receipts = { openai: [], cli: join(scratch, 'fake-claude.jsonl') };
writeFileSync(join(pkg, 'dist', 'stock-talk-probe-entry.mjs'),
  readFileSync(join(pkg, 'dist', C.owner), 'utf8')
  + '\nexport { createTalkClientAgentRuntime as __probeRuntime, createTalkClientAgentConsultRunner as __probeRunner };\n');

const server = createServer((req, res) => {
  let body = '';
  req.on('data', c => { body += c; if (body.length > 1024 * 1024) req.destroy(); });
  req.on('end', () => {
    let parsed = {};
    try { parsed = JSON.parse(body || '{}'); } catch {}
    if (receipts.openai.length >= 64) { res.destroy(); return; }
    receipts.openai.push({ path: req.url, model: parsed.model, key: String(req.headers.authorization ?? '').replace(/^Bearer /u, '') });
    const chunk = (delta, finish) => `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 0, model: parsed.model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(chunk({ role: 'assistant', content: `FAKE_EMBEDDED model=${parsed.model}` }, null));
    res.write(chunk({}, 'stop'));
    res.end('data: [DONE]\n\n');
  });
});
await new Promise((ok, fail) => server.once('error', fail).listen(port, '127.0.0.1', ok));

// The regression harness's Claude Code stand-in for the stream-json control protocol, without the steer hold.
const bin = join(scratch, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'claude'), `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('2.1.300 (Claude Code)'); process.exit(0); }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' })); process.exit(0); }
fs.appendFileSync(${JSON.stringify(receipts.cli)}, Buffer.from(JSON.stringify(args)).toString('base64') + '\\n');
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
const sid = 'fake-cli-session';
let hookId = 'UserPromptSubmit:0'; let buf = ''; let seq = 0;
const text = (m) => typeof m.message?.content === 'string' ? m.message.content : (m.message?.content ?? []).map((c) => c.text ?? '').join('');
const accept = (m) => {
  if (m.type === 'control_request' && m.request?.subtype === 'initialize') {
    hookId = m.request.hooks?.UserPromptSubmit?.[0]?.hookCallbackIds?.[0] ?? hookId;
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { commands: [], models: [] } } });
    out({ type: 'system', subtype: 'init', session_id: sid, model: 'claude-opus-5-5', tools: [], mcp_servers: [], capabilities: ['msg_lifecycle_v1'] });
    return;
  }
  if (m.type !== 'user') return;
  out({ type: 'command_lifecycle', state: 'started', command_uuid: m.uuid, session_id: sid });
  out({ type: 'control_request', request_id: 'hook-' + (++seq), request: { subtype: 'hook_callback', callback_id: hookId, input: { hook_event_name: 'UserPromptSubmit', prompt: text(m) } } });
  setTimeout(() => {
    out({ type: 'assistant', message: { id: 'm1', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'FAKE_CLI_ANSWER' }] }, session_id: sid });
    out({ type: 'command_lifecycle', state: 'completed', command_uuid: m.uuid, session_id: sid });
    out({ type: 'result', subtype: 'success', is_error: false, result: 'FAKE_CLI_ANSWER', session_id: sid });
  }, 10);
};
process.stdin.on('data', (c) => { buf += c; let i; while ((i = buf.indexOf('\\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { accept(JSON.parse(l)); } catch {} } });
process.stdin.on('end', () => process.exit(0));
`);
chmodSync(join(bin, 'claude'), 0o755);

const state = join(scratch, 'state');
const agents = ['rdefault', 'rembedded', 'rauth', 'rcli', 'rcodex', 'sdefault', 'sembedded', 'sauth', 'scli', 'scodex'];
const workspaces = Object.fromEntries(agents.map(id => [id, join(scratch, `ws-${id}`)]));
mkdirSync(state, { recursive: true });
for (const ws of Object.values(workspaces)) { mkdirSync(ws, { recursive: true }); writeFileSync(join(ws, 'notes.md'), 'Existing project notes.\n'); }
const fakeModels = ids => ids.map(id => ({ id, name: id, reasoning: false, input: ['text'], contextWindow: 32000, maxTokens: 1024, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }));
const config = {
  agents: {
    defaults: {
      model: { primary: 'fakeai/fake-default' },
      models: {
        'fakeai/fake-default': {}, 'fakeai/fake-pinned': {},
        'anthropic/claude-opus-5-5': { agentRuntime: { id: 'claude-cli' } },
        'openai/gpt-6.3-astra': { agentRuntime: { id: 'codex' } },
      },
    },
    entries: Object.fromEntries(agents.map(id => [id, { workspace: workspaces[id] }])),
  },
  models: {
    providers: {
      fakeai: { baseUrl: `http://127.0.0.1:${port}/v1`, api: 'openai-completions', apiKey: 'probe-fakeai-key', models: fakeModels(['fake-default', 'fake-pinned']) },
      // If a Codex-pinned consult ever fell back to the embedded runtime it would reach this loopback provider.
      openai: { baseUrl: `http://127.0.0.1:${port}/v1`, api: 'openai-completions', apiKey: 'probe-openai-key', models: fakeModels(['gpt-6.3-astra']) },
    },
  },
  // A second fakeai credential, pinned by the auth case's session. The provider records which key arrives.
  auth: { profiles: { 'fakeai:alt': { provider: 'fakeai', mode: 'api_key' } } },
  gateway: { mode: 'local' },
};
writeFileSync(join(state, 'openclaw.json'), JSON.stringify(config));
Object.assign(process.env, { PATH: `${bin}:${process.env.PATH}` });

const dist = name => pathToFileURL(join(pkg, 'dist', name)).href;
const byName = async (file, name) => {
  const src = readFileSync(join(pkg, 'dist', file), 'utf8');
  const m = new RegExp('\\b' + name + ' as ([A-Za-z_$][\\w$]*)').exec(src.slice(src.lastIndexOf('export{')));
  assert.ok(m, 'export ' + name + ' in ' + file);
  return (await import(dist(file)))[m[1]];
};
(await byName(C.snapshot, 'setRuntimeConfigSnapshot'))(config);
const { upsertApiKeyProfileAsync } = await import(dist('plugin-sdk/provider-auth.js'));
for (const agentId of ['sauth', 'rauth']) {
  await upsertApiKeyProfileAsync({ provider: 'fakeai', profileId: 'fakeai:alt', input: 'probe-alt-key', agentDir: join(state, 'agents', agentId, 'agent'), options: { config, secretInputMode: 'plaintext' } });
}
const lifetime = new AbortController();
await (await byName(C.mcp, 'setSessionMcpRuntimeScheduler'))({ now: () => Date.now(), signal: lifetime.signal, scope: () => ({ signal: lifetime.signal, schedule: () => ({ cancel() {} }) }) });

// None of these threads is ACP-bound, so a consult that reaches the ACP session manager has left its route.
// The probe counts such a turn as a deviation and stops it.
const acpTurns = [];
const { getAcpSessionManager } = await import(dist('acp/control-plane/manager.js'));
getAcpSessionManager().runTurn = async params => {
  acpTurns.push({ sessionKey: params?.sessionKey });
  throw new Error('probe: consult left its route');
};

const { __probeRuntime: createTalkClientAgentRuntime, __probeRunner: createTalkClientAgentConsultRunner } = await import(dist('stock-talk-probe-entry.mjs'));
const runtime = createTalkClientAgentRuntime({ config });
const prepareSession = async (name, agentId, entry) => {
  const sessionKey = `agent:${agentId}:talk-probe-${name}`;
  const sessionId = `talk-probe-${name}-session`;
  const storePath = runtime.session.resolveStorePath(undefined, { agentId });
  await runtime.session.upsertSessionEntry({ agentId, sessionKey, storePath, entry: { sessionId, updatedAt: Date.now(), ...entry } });
  return { sessionKey, sessionId, storePath };
};
const cliLines = () => existsSync(receipts.cli) ? readFileSync(receipts.cli, 'utf8').trim().split('\n').filter(Boolean) : [];
const observe = async run => {
  const o = receipts.openai.length, c = cliLines().length, a = acpTurns.length;
  let outcome;
  try { outcome = { ok: true, ...await run() }; }
  catch (error) { outcome = { ok: false, errorName: error?.name, error: String(error?.message ?? error).slice(0, 300), code: error?.code }; }
  const cli = cliLines().slice(c).map(l => JSON.parse(Buffer.from(l, 'base64').toString('utf8')));
  return {
    ...outcome,
    openaiCalls: receipts.openai.slice(o).map(r => ({ model: r.model, key: r.key })),
    cliCalls: cli.map(args => ({ model: args[args.indexOf('--model') + 1] ?? null, argCount: args.length })),
    acpTurns: acpTurns.slice(a),
  };
};
const OVERRIDES = {
  default: {},
  embedded: { providerOverride: 'fakeai', modelOverride: 'fake-pinned', modelOverrideSource: 'user' },
  auth: { providerOverride: 'fakeai', modelOverride: 'fake-pinned', modelOverrideSource: 'user', authProfileOverride: 'fakeai:alt', authProfileOverrideSource: 'user' },
  cli: { providerOverride: 'anthropic', modelOverride: 'claude-opus-5-5', modelOverrideSource: 'user' },
  codex: { providerOverride: 'openai', modelOverride: 'gpt-6.3-astra', modelOverrideSource: 'user' },
};
// Each consult runs as a read-only Talk caller.
const CALLER_TOOLS = ['read'];
const sessionRuntime = async kind => {
  const agentId = `s${kind}`;
  const { sessionKey, sessionId, storePath } = await prepareSession(`s${kind}`, agentId, OVERRIDES[kind]);
  return observe(async () => {
    const r = await runtime.runEmbeddedAgent({
      runId: `talk-realtime-consult-probe-s${kind}`, sessionId, sessionKey, agentId,
      sessionTarget: { agentId, sessionId, sessionKey, storePath }, workspaceDir: workspaces[agentId],
      prompt: 'Probe consult question', lane: 'talk', thinkLevel: 'off', messageProvider: 'webchat',
      senderIsOwner: false, toolsAllow: CALLER_TOOLS, timeoutMs: 60_000, config,
    });
    return { text: (r.payloads ?? []).map(p => p.text).filter(Boolean).join(' ').slice(0, 120) };
  });
};
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const hostRunner = async kind => {
  const agentId = `r${kind}`;
  const { sessionKey, storePath } = await prepareSession(`r${kind}`, agentId, OVERRIDES[kind]);
  const runner = createTalkClientAgentConsultRunner({
    config, context: { getRuntimeConfig: () => config, logGateway: quiet },
    sessionTarget: { agentId, sessionKey, canonicalKey: sessionKey, storePath, assertCurrent() {} },
    authority: { senderIsOwner: false, toolsAllow: CALLER_TOOLS },
    getVoiceSessionId: () => 'voice-probe',
    registerRun: async () => ({ release() {}, isCurrent: () => true, onSessionIdChanged() {} }),
    initialItems: [], runIdPrefix: `talk-realtime-consult-probe-r${kind}`,
  });
  runner.runPrompt.adoptCompletionClaims?.();
  return observe(async () => {
    const r = await runner.runPrompt({ prompt: 'Probe runner question', signal: new AbortController().signal, requesterFinal: { append: () => true } });
    return { text: String(r.text ?? '').slice(0, 120) };
  });
};
const kinds = Object.keys(OVERRIDES);
const sessionCases = {}, runnerCases = {};
for (const kind of kinds) sessionCases[kind] = await sessionRuntime(kind);
for (const kind of kinds) runnerCases[kind] = await hostRunner(kind);
const brief = c => ({ ok: c.ok, error: c.ok ? undefined : `${c.errorName ?? ''}: ${c.error}`.slice(0, 160), openai: c.openaiCalls.map(r => `${r.model}${r.key === 'probe-fakeai-key' ? '' : ` key=${r.key}`}`), cli: c.cliCalls.map(r => r.model), acpTurns: c.acpTurns.length });
const SEED_FILES = ['AGENTS.md', 'BOOTSTRAP.md', 'SOUL.md', 'IDENTITY.md', 'USER.md'];
// Every probe workspace existed beforehand with one project file and no bootstrap state.
const seeded = Object.fromEntries(Object.entries(workspaces).map(([id, ws]) => [id, SEED_FILES.filter(f => existsSync(join(ws, f)))]));
const summary = { version, seeded, sessionRuntime: Object.fromEntries(kinds.map(k => [k, brief(sessionCases[k])])), hostRunner: Object.fromEntries(kinds.map(k => [k, brief(runnerCases[k])])) };
lifetime.abort();
server.closeAllConnections?.();
server.close();
console.log(JSON.stringify({ summary, sessionCases, runnerCases }));
process.exit(0);
