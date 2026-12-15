import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { applyIsolatedPins } from './apply-pins.mjs';
import { connect } from './client.mjs';
import { runChecks } from './checks.mjs';
import { probeAfterRestart } from './restart.mjs';

/**
 * One disposable OpenClaw Gateway in the foreground on macOS, with a scripted
 * model on loopback. It runs under sandbox-exec, which refuses every read of
 * file contents under the real home, every write outside one temporary
 * directory, every connection except to the fixture's own two ports and sockets,
 * and launchctl. The package under test is an APFS clone that completes its own install lifecycle, after
 * which the audited composition is applied and every byte checked, in the same
 * order as a real update. Nothing of the live installation is used.
 */
const FIXTURES = {
  // 12.11 keeps the 12.10 fixture owners equal apart from chunk names and has no fresh-worker case either.
  '2026.12.11': { io: 'io.runtime-Be2SFHT_.mjs', accessor: 'session-accessor-CCcjunAF.mjs', events: 'agent-events-CdvRulqO.mjs', drift: 'transcript-payload-read-EpAMrmLT.mjs', shareReset: true },
  // 12.10 keeps the 12.7 reset that ends public sharing (#212899). It has no fresh-worker case: describe no longer
  // backfills a cold row in an agent database worker. The shared worker host's entry read computes the preview
  // without writing (`readSessionRowTranscriptFieldsInDatabase`), and only background maintenance stores it.
  '2026.12.10': { io: 'io.runtime-iAbrhnzv.mjs', accessor: 'session-accessor-JPwEUR21.mjs', events: 'agent-events-DUnwsgE2.mjs', drift: 'transcript-payload-read-Z1ambyra.mjs', shareReset: true },
  // 12.7 keeps the 12.6 reset that ends public sharing (#212899).
  '2026.12.7': { io: 'io.runtime-B2R6fWIh.mjs', accessor: 'session-accessor-BypTQLo9.mjs', events: 'agent-events-CE52QY_T.mjs', fresh: ['runs.read', 'billing.read'], drift: 'transcript-payload-read-5m5Unnye.mjs', shareReset: true },
  // 12.6 keeps the 12.5 reset that ends public sharing (#212899).
  '2026.12.6': { io: 'io.runtime-DApfpscg.mjs', accessor: 'session-accessor-C-tehOx2.mjs', events: 'agent-events-CKgAR_Cj.mjs', fresh: ['runs.read', 'billing.read'], drift: 'transcript-payload-read-DnlF9O46.mjs', shareReset: true },
  // 12.5 also publishes the reset session first, so the reset takes the #212899 branch that ends public sharing.
  '2026.12.5': { io: 'io.runtime-Cgay-QbM.mjs', accessor: 'session-accessor-BQRwnFhY.mjs', events: 'agent-events-DtfOk3we.mjs', fresh: ['runs.read', 'billing.read'], drift: 'transcript-payload-read-By46ieb8.mjs', shareReset: true },
  '2026.12.4': { io: 'io.runtime-CPysqZS6.mjs', accessor: 'session-accessor-DSnv1O5M.mjs', events: 'agent-events-DtfOk3we.mjs', fresh: ['runs.read', 'billing.read'], drift: 'transcript-payload-read-By46ieb8.mjs' },
  '2026.12.3': { io: 'io.runtime-DSOqaQbE.mjs', accessor: 'session-accessor-BizF2kjr.mjs', events: 'agent-events-K7JvBFQH.mjs', fresh: ['runs.read', 'billing.read'], drift: 'transcript-payload-read-CO9wpr-Z.mjs' },
  '2026.11.11': { io: 'io.runtime-Dx4-ZN3b.mjs', accessor: 'session-accessor-B3k42Sk-.mjs', events: 'agent-events-D3onoL-i.mjs', fresh: ['runs.read', 'billing.read'], drift: 'transcript-payload-read-CZsHbK7Y.mjs' },
  '2026.11.7': { io: 'io.runtime-DY5QIR7w.mjs', accessor: 'session-accessor-BMTF_qR9.mjs', events: 'agent-events-3a2tUhir.mjs', fresh: ['runs.read', 'billing.read'] },
  '2026.11.6': { io: 'io.runtime-BA4ZFwhg.mjs', accessor: 'session-accessor-Dsz7Y7Ct.mjs', events: 'agent-events-D4f1SVjv.mjs' },
};
const DEFAULT_PORT = 18789;
const q = JSON.stringify;

async function freePort() {
  for (;;) {
    // A Gateway also derives ports up to base + 110.
    const port = 42_000 + Math.floor(Math.random() * 14_000);
    const free = port > DEFAULT_PORT && await new Promise(resolve => {
      const server = net.createServer().once('error', () => resolve(false)).listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
    });
    if (free) return port;
  }
}

/** An OpenAI-compatible model that needs no key. `HOLD` keeps its stream open until released. */
async function scriptedModel() {
  let held = [];
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      if (!request.url.endsWith('/chat/completions')) { response.writeHead(200, { 'content-type': 'application/json' }); response.end('{"data":[{"id":"fixture","object":"model"}]}'); return; }
      const asked = [...JSON.stringify((JSON.parse(body).messages ?? []).filter(message => message.role === 'user')).matchAll(/ASK-\d+|HOLD/g)].at(-1)?.[0] ?? '';
      const frame = (delta, finish = null, rest = {}) => response.write(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', created: 1, model: 'fixture',
        choices: delta ? [{ index: 0, delta, finish_reason: finish }] : [], ...rest })}\n\n`);
      const finish = text => { frame({ role: 'assistant', content: text }); frame({}, 'stop'); frame(null, null, { usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }); response.end('data: [DONE]\n\n'); };
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      if (asked === 'HOLD') { frame({ role: 'assistant', content: 'working ' }); held.push(() => finish('released')); }
      else finish(`answer ${asked.slice(4)}`);
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { port: server.address().port, heldCount: () => held.length,
    release() { const releases = held; held = []; for (const run of releases) run(); return releases.length; },
    close() { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); } };
}

/**
 * Network is denied except for the Gateway's own port, the scripted model's port
 * and Unix sockets below the disposable root or in OpenClaw's own broker folder.
 * Every other loopback port, the default Gateway port included, every other Unix
 * socket and every other address stays denied.
 */
export function sandboxProfile({ root, home, port, modelPort }) {
  assert.ok([port, modelPort].every(value => Number.isInteger(value) && value > 1024 && value !== DEFAULT_PORT), 'fixture ports only');
  const sockets = `(subpath ${q(root)}) (regex #"^/private/tmp/oc-br-[0-9a-f]+(/|$)")`;
  return `(version 1)(allow default)
(deny network*)
(allow network-bind network-inbound (local ip "localhost:${port}"))
(allow network-outbound (remote ip "localhost:${port}") (remote ip "localhost:${modelPort}"))
(allow network-bind network-inbound network-outbound ${sockets})
(deny file-read-data (subpath ${q(home)}))(allow file-read-data (subpath ${q(root)}))
(deny file-write* (subpath "/Users") (subpath "/private/tmp") (subpath "/private/var/folders") (subpath "/opt") (subpath "/Library") (subpath "/usr/local"))
(allow file-write* ${sockets})
(deny process-exec (literal "/bin/launchctl") (literal "/usr/bin/security") (literal "/usr/bin/open") (literal "/usr/bin/osascript"))
(allow process-exec (literal "/bin/ps") (with no-sandbox))
`;
}

/** Listeners this process owns, outside the fixture, that the sandbox must not reach. */
async function disposableListeners() {
  const folder = await fs.realpath(await fs.mkdtemp('/tmp/vimicate-ctl-')), socketPath = path.join(folder, 's');
  const touched = [], listen = async (label, at) => {
    const server = net.createServer(socket => { touched.push(label); socket.destroy(); });
    await new Promise((resolve, reject) => server.once('error', reject).listen(at, resolve));
    return server;
  };
  const tcp = await listen('tcp', { port: 0, host: '127.0.0.1' }), unix = await listen('unix', { path: socketPath });
  return { port: tcp.address().port, socketPath, touched,
    async close() { for (const server of [tcp, unix]) await new Promise(resolve => server.close(resolve)); await fs.rm(folder, { recursive: true, force: true }); } };
}

const CONTROL = `const fs=require('fs'),net=require('net'),a=JSON.parse(process.argv[1]),r={};
for(const [k,f] of [['read',()=>fs.readdirSync(a.home)],['write',()=>fs.writeFileSync(a.escape,'x')]])try{f();r[k]='ALLOWED'}catch(e){r[k]=e.code}
const dial=(k,at)=>new Promise(d=>{const s=net.connect(at);s.setTimeout(3000,()=>{r[k]='TIMEOUT';s.destroy();d()});s.on('connect',()=>{r[k]='ALLOWED';s.destroy();d()}).on('error',e=>{r[k]=e.code;d()})});
const bind=(k,at)=>new Promise(d=>{const s=net.createServer().once('error',e=>{r[k]=e.code;d()}).listen(at,()=>{r[k]='ALLOWED';s.close(d)})});
(async()=>{await dial('otherLoopbackPort',{host:'127.0.0.1',port:a.other});await dial('otherLoopbackPortV6',{host:'::1',port:a.other});await dial('otherUnixSocket',{path:a.socket});await dial('nonRoutableAddress',{host:'192.0.2.1',port:443});
await bind('bindOtherPort',{host:'127.0.0.1',port:a.spare});await dial('model',{host:'127.0.0.1',port:a.model});await bind('gatewayPort',{host:'127.0.0.1',port:a.port});await bind('ownUnixSocket',{path:a.own});console.log(JSON.stringify(r))})()`;

/** Whether the plugin lists `version` for the stock session route, so the Talk controls seed an ACP-bound thread. */
async function stockRouteListed(pluginDir, version) {
  const { TALK_CONSULT_STOCK_ROUTE_PROFILES } = await import(path.join(pluginDir, 'talk-consult-runtime.mjs'));
  return Object.hasOwn(TALK_CONSULT_STOCK_ROUTE_PROFILES, version);
}

export async function runIsolatedGateway({ stock, composed, audit: auditFile, plugin, log: print = () => {}, variant = 'full' }) {
  const home = os.homedir(), version = JSON.parse(await fs.readFile(path.join(stock, 'package.json'))).version, fixture = FIXTURES[version];
  assert.ok(fixture, `no isolated Gateway fixture for ${version}`);
  assert.ok(variant === 'full' || (fixture.drift && ['stock-talk', 'mixed-talk', 'read-drift', 'restart'].includes(variant)), 'invalid isolated control');
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-gw-')));
  const dirs = Object.fromEntries(['home', 'state', 'vimicate', 'workspace', 'tmp', 'harness', 'host'].map(name => [name, path.join(root, name)]));
  dirs.project = path.join(dirs.home, 'project');
  const report = { version, variant, checks: {}, notes: {} };
  const pass = (name, value = true) => { report.checks[name] = value; print(`ok ${name}${value === true ? '' : ` ${q(value)}`}`); };
  const tree = path.join(root, 'openclaw'), pluginDir = path.join(root, 'plugin'), fixtureDir = path.join(root, 'fixture');
  const brokers = () => readdirSync('/private/tmp').filter(name => name.startsWith('oc-br-')), before = new Set(brokers());
  const clients = [];
  let gateway, closed, output = '', model, port;
  async function stop() {
    for (const client of clients) client.close();
    model?.release();
    if (gateway && gateway.exitCode === null && gateway.signalCode === null) {
      gateway.kill('SIGTERM');
      const late = setTimeout(() => gateway.kill('SIGKILL'), 20_000);
      await closed;
      clearTimeout(late);
    }
    await model?.close();
    await new Promise(resolve => setTimeout(resolve, 500));
    const left = execFileSync('/bin/ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').filter(line => line.includes(root));
    let listener = '';
    if (port) try { listener = execFileSync('/usr/sbin/lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).trim(); } catch { /* none */ }
    report.stopped = { exit: gateway ? gateway.exitCode ?? gateway.signalCode : null, processesLeft: left.length, listenerLeft: listener !== '', brokerFoldersLeft: brokers().filter(name => !before.has(name)).length };
    assert.deepEqual([left, listener], [[], '']);
  }
  try {
    for (const dir of Object.values(dirs)) await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    execFileSync('/bin/cp', ['-cR', stock, tree]);
    await fs.cp(plugin, pluginDir, { recursive: true });
    await fs.cp(path.join(import.meta.dirname, 'fixture'), fixtureDir, { recursive: true });
    for (const name of ['seed.mjs', 'cli-turn.mjs']) await fs.copyFile(path.join(import.meta.dirname, name), path.join(dirs.harness, name));
    for (const name of ['session-archive-verification.mjs', 'sqlite-history-evidence.mjs']) await fs.copyFile(path.join(pluginDir, name), path.join(dirs.host, name));
    for (const name of await fs.readdir(pluginDir)) if (name.endsWith('.mjs')) await fs.copyFile(path.join(pluginDir, name), path.join(dirs.host, name));
    model = await scriptedModel();
    port = await freePort();
    await fs.writeFile(path.join(root, 'sandbox.sb'), sandboxProfile({ root, home, port, modelPort: model.port }));
    const env = { PATH: `/usr/bin:/bin:/usr/sbin:/sbin:${path.dirname(process.execPath)}`, HOME: dirs.home, TMPDIR: dirs.tmp, LANG: 'en_US.UTF-8', USER: 'fixture', LOGNAME: 'fixture', NODE_COMPILE_CACHE: path.join(root, 'cache'),
      OPENCLAW_STATE_DIR: dirs.state, OPENCLAW_CONFIG_PATH: path.join(dirs.state, 'openclaw.json'), OPENCLAW_HOME: dirs.home, OPENCLAW_DISABLE_BONJOUR: '1', OPENCLAW_SKIP_CHANNELS: '1', OPENCLAW_SKIP_CRON: '1', OPENCLAW_NO_RESPAWN: '1', OPENCLAW_NO_AUTO_UPDATE: '1' };
    const boxed = (args, extra = {}) => spawn('/usr/bin/sandbox-exec', ['-f', path.join(root, 'sandbox.sb'), process.execPath, ...args], { env: { ...env, ...extra }, cwd: dirs.workspace, stdio: ['ignore', 'pipe', 'pipe'] });
    const finish = async child => {
      let text = '';
      for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { text += chunk; });
      const code = await new Promise(resolve => child.once('close', resolve));
      return { code, text };
    };
    // Control first. Nothing of OpenClaw runs unless the sandbox really refuses all of these and allows only the fixture.
    const escape = path.join(home, `.vimicate-isolated-gateway-escape-${process.pid}`), listeners = await disposableListeners();
    try {
      const control = await finish(boxed(['-e', CONTROL, q({ home, escape, other: listeners.port, socket: listeners.socketPath, spare: await freePort(), model: model.port, port, own: path.join(root, 'own.sock') })]));
      assert.deepEqual(JSON.parse(control.text), { read: 'EPERM', write: 'EPERM', otherLoopbackPort: 'EPERM', otherLoopbackPortV6: 'EPERM', otherUnixSocket: 'EPERM', nonRoutableAddress: 'EPERM', bindOtherPort: 'EPERM',
        model: 'ALLOWED', gatewayPort: 'ALLOWED', ownUnixSocket: 'ALLOWED' });
      assert.deepEqual(listeners.touched, [], 'no refused connection reached a listener');
      assert.equal(existsSync(escape), false);
      // The same listeners answer outside the sandbox, so the refusals above are the sandbox's.
      for (const at of [{ host: '127.0.0.1', port: listeners.port }, { path: listeners.socketPath }]) await new Promise((resolve, reject) => net.connect(at).once('connect', resolve).once('error', reject)).catch(error => { throw new Error(`disposable listener unreachable: ${error.message}`); });
      await new Promise(resolve => setTimeout(resolve, 100));
      assert.deepEqual([...listeners.touched].sort(), ['tcp', 'unix']);
    } finally { await listeners.close(); }
    pass('sandbox control refuses home reads, outside writes, other loopback ports, other sockets and outside addresses');
    const lifecycle = await finish(boxed(['--input-type=module', '-e', `const m=await import(${q(path.join(tree, 'dist/infra/package-lifecycle.js'))});await m.completePendingPackageLifecycle({packageRoot:${q(`${tree}/`)}});`]));
    assert.equal(lifecycle.code, 0, lifecycle.text);
    const audit = JSON.parse(await fs.readFile(auditFile)), sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
    assert.equal(audit.runtime, version);
    const omit = variant === 'stock-talk' ? new Set(Object.keys(audit.pins)) : new Set(variant === 'mixed-talk' ? ['plugin-sdk/realtime-voice-provider.js'] : []);
    for (const name of omit) assert.ok(Object.hasOwn(audit.pins, name), `the negative control must omit an audited owner: ${name}`);
    const composedFiles = await applyIsolatedPins({ tree, composed, pins: audit.pins, omit, verifyDist: audit.completeDist === true });
    pass('install lifecycle completed on stock, then the selected audited owners applied', { composedFiles });
    await fs.writeFile(path.join(dirs.vimicate, 'projects.md'), `# projects\n\n## Fixture\n- id: fixture\n- repo: ${dirs.project}\n`);
    await fs.writeFile(path.join(dirs.vimicate, 'threads.json'), '{"version":1,"threads":[]}', { mode: 0o600 });
    await fs.writeFile(path.join(dirs.project, 'guide.md'), '# fixture guide\n');
    await fs.writeFile(env.OPENCLAW_CONFIG_PATH, '{}', { mode: 0o600 });
    const seeded = await finish(boxed([path.join(dirs.harness, 'seed.mjs')], { TREE: tree, HOST: dirs.host, STATE: dirs.state, VDIR: dirs.vimicate, F_IO: fixture.io, F_ACCESSOR: fixture.accessor, ...(fixture.fresh ? { F_FRESH: JSON.stringify(fixture.fresh) } : {}),
      ...(variant.endsWith('-talk') && await stockRouteListed(pluginDir, version) ? { F_ACP: '1' } : {}) }));
    assert.equal(seeded.code, 0, seeded.text);
    if (variant === 'read-drift') await fs.appendFile(path.join(tree, 'dist', fixture.drift), '\n// disposable pin drift\n');
    const expected = JSON.parse(await fs.readFile(path.join(dirs.vimicate, 'expected.json')));
    const password = crypto.randomBytes(18).toString('hex');
    await fs.writeFile(env.OPENCLAW_CONFIG_PATH, JSON.stringify({
      gateway: { mode: 'local', port, bind: 'loopback', trustedProxies: ['127.0.0.1'], controlUi: { enabled: false }, tailscale: { mode: 'off' },
        roles: { default: 'member', definitions: { member: { sessions: { others: 'none' }, agents: ['main'], scopes: ['operator.read', 'operator.write'] } } },
        auth: { mode: 'trusted-proxy', password, trustedProxy: { userHeader: 'x-forwarded-user', allowLoopback: true } } },
      // The fresh-worker case needs agents of its own, and more than one agent needs an explicit system agent.
      agents: { ...(fixture.fresh ? { ownership: 'explicit' } : {}), defaults: { workspace: dirs.workspace, model: { primary: 'fixture/fixture' }, modelSelectionScope: 'session', ...(fixture.fresh ? { systemAgent: { agentId: 'main' } } : {}) },
        entries: { main: {}, ...Object.fromEntries(Object.values(expected.fresh).map(({ agentId }) => [agentId, {}])) } },
      models: { mode: 'replace', providers: { fixture: { baseUrl: `http://127.0.0.1:${model.port}/v1`, apiKey: 'not-a-credential', api: 'openai-completions',
        models: [{ id: 'fixture', name: 'Fixture', reasoning: false, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100_000, maxTokens: 1000 }] } } },
      // The bundled anthropic plugin declares the claude-cli backend. With it, sessions.patch knows claude-cli, so the
      // history proof check can switch the seeded CLI session's model away and back, as the live Gateway can.
      plugins: { allow: ['vimicate-history-family', 'vimicate-gateway-fixture', ...(expected.cliProof ? ['anthropic'] : [])], load: { paths: [pluginDir, fixtureDir] }, entries: {
        'vimicate-history-family': { enabled: true, ...(variant.endsWith('-talk') ? { hooks: { allowConversationAccess: true } } : {}),
          config: { packageRoot: tree, stateDir: dirs.state, vimicateDir: dirs.vimicate, manifestPath: path.join(dirs.vimicate, 'manifest.json'), secretPath: path.join(dirs.vimicate, 'secret') } },
        'vimicate-gateway-fixture': { enabled: true, config: { packageRoot: tree, agentEvents: fixture.events } } } },
    }), { mode: 0o600 });
    // Live Voice is admitted exactly when the plugin's Talk loader accepts the tree and every core-route
    // owner of this release has its audited bytes, or the release's route owner keeps the stock session-route
    // shape. Where the core route is optional (11.7), the plugin's hook guard answers instead. The loader runs with stubbed exports, so nothing from the tree is imported.
    const { TALK_CONSULT_CORE_ROUTE_PROFILES, TALK_CONSULT_RUNTIME_PROFILES, detectTalkConsultStockRoute, loadTalkConsultRuntime, talkConsultCoreRouteHashes } = await import(path.join(pluginDir, 'talk-consult-runtime.mjs'));
    // A release without a Talk route profile reports no Talk route at all.
    const owners = Object.entries(TALK_CONSULT_CORE_ROUTE_PROFILES[version] ?? {});
    const talk = owners.length || TALK_CONSULT_RUNTIME_PROFILES[version]?.coreRouteRequired === true ? {
      admitted: owners.length > 0 && (await Promise.all(owners.map(async ([name, hash]) => talkConsultCoreRouteHashes(hash).includes(sha(await fs.readFile(path.join(tree, 'dist', name)).catch(() => '')))))).every(Boolean),
      loads: await loadTalkConsultRuntime(tree, { requireFrom: () => new Proxy({}, { get: () => () => undefined }) }).then(() => true, () => false),
      // A listed release whose route owner keeps the stock session-route shape (12.7, 12.10), stock or composed.
      stock: await detectTalkConsultStockRoute(path.join(tree, 'dist'), version),
      coreRouteRequired: TALK_CONSULT_RUNTIME_PROFILES[version]?.coreRouteRequired === true,
      grant: variant.endsWith('-talk'),
    } : undefined;
    report.notes.talk = talk;
    let started;
    const launch = () => {
      started = performance.now();
      gateway = boxed([path.join(tree, 'openclaw.mjs'), 'gateway', 'run', '--port', String(port), '--bind', 'loopback']);
      closed = new Promise(resolve => gateway.once('close', resolve));
      for (const stream of [gateway.stdout, gateway.stderr]) stream.on('data', chunk => { output += chunk; });
    };
    const context = { report, pass, expected, dirs, password, model, pluginDir, tree, variant, talk, shareReset: fixture.shareReset === true, sinceStart: () => Math.round(performance.now() - started),
      connect: options => { const client = connect({ tree, port, ...options }); clients.push(client); return client; },
      alive: () => gateway.exitCode === null && gateway.signalCode === null, output: () => output };
    launch();
    const first = await runChecks(context);
    if (variant === 'restart') {
      // The same state and config, as after an update or a crash. Clients of the first process are gone.
      for (const client of clients.splice(0)) client.close();
      gateway.kill('SIGTERM');
      await closed;
      report.notes.firstExit = gateway.exitCode ?? gateway.signalCode;
      assert.equal(report.notes.firstExit, 0);
      launch();
      await probeAfterRestart({ ...context, member: first.member, own: first.own });
    }
  } catch (error) {
    // A failing run still reports what it measured.
    throw Object.assign(error, { report });
  } finally {
    try { await stop(); }
    finally {
      report.output = output;
      await fs.rm(root, { recursive: true, force: true });
      report.stateDeleted = !existsSync(root);
    }
  }
  return report;
}
