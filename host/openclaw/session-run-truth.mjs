import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { DISPATCH_PROFILES, createDispatchRunTruthReader, loadDispatchDescribe } from './session-run-truth-dispatch.mjs';

// These private read ports are the actual session-visibility and steering
// owners in this audited runtime, not projections or reconstructed run IDs.
const PROFILES = {
  '2026.10.4': { pins: {
    'sessions-read-DziXtPpO.mjs': '02d60e4771037b8cf246f0aa83a5570b5ad717f8c4ecceb1b68c3d443f7fcbfe',
    'reply-run-registry.registry-5e3UVXZS.mjs': '4d141908a0b6f903581f2e953dc8d38446e03c3455d4eeaba41adeecdf18a939',
    'reply-run-registry.state-DhKeZ1Xr.mjs': '4fe110843b0469adb58c55f2fe326fc03a179fcc15af15c5f0451ad68ff63b93',
    'run-state-BmDkKYBf.mjs': '6b21928883f520ec96d050fdc6f451b227ae245f6e9a9955084a49be6157e31c',
    'agent-run-registry-BaxMDLZF.mjs': 'ea569b02f30cc28f27dfe56458d47c60bd8b2b693ea896056769cd2db65ec5c3',
  }, names: ['sessions-read-DziXtPpO.mjs', 'reply-run-registry.registry-5e3UVXZS.mjs', 'agent-run-registry-BaxMDLZF.mjs'], contextKeys: ['l', 'p'] },
  '2026.10.5': { pins: {
    'sessions-read-DNOkgOd5.mjs': '44bff1e02592f0242ff345490adc4bb1fcdf9308a8fae278cceed218ddf2d268',
    // Stock or independently reproduced final composed strict-steer/CLI-handoff owner.
    // Both retain the native read target; unknown repairs still fail closed.
    'reply-run-registry.registry-BswPq0Xd.mjs': ['7ab8196cf3cddf96eab5765b1dde3c686c5085d916942f46f9a76d49b5ccf011',
      'a69b2d162f752ea30f041e4f69257d3b6dd287d87db04f25f3ce5c88d2d188f2'],
    'reply-run-registry.state-DS4CE9I7.mjs': 'c27af03874d14da4a6951b4326c69aa628c3872a961cefa82345cdf369c41984',
    'run-state-BXApJNXC.mjs': 'ca4fbd6c14101308a3f580092ae6df0d8faebcdcca2134a77c58476128f710a2',
    'agent-run-registry-zReSioYT.mjs': '044e05d84430cbf03f2229374ab2e1b755f2f9819817185db2c0e002f0e48db9',
  }, names: ['sessions-read-DNOkgOd5.mjs', 'reply-run-registry.registry-BswPq0Xd.mjs', 'agent-run-registry-zReSioYT.mjs'], contextKeys: ['u', 'm'] },
  // Exact stock and independently composed 10.6 native read owners.
  '2026.10.6': { pins: {
    'sessions-read-CLHMalI8.mjs': '78a3acefe7675edd60490fb15460821470a5174adc215e784866f6387d0835ff',
    'reply-run-registry.registry-BzgREenr.mjs': ['97fa852990fad79952a412b5d2b060545b1d8d090277e1a73fe9194c029d006f', '58b1acc4f8247f49db508c8dfd82a1480d3f1249cb60488446a982427c1c1acd'],
    'reply-run-registry.state-D1xBAHhE.mjs': '1a600e0c7e377af3b98505e353bb4150ce15951deed95a163d6009c3da5f27ed',
    'run-state-CteOnHdg.mjs': '88c5dbaca2efe6b7d81a8639fbee10bd68cf4ed7bdd73cd3f1d444fc8caa00f0',
    'agent-run-registry-B2Kia58i.mjs': 'c9f4f4f212243869e6139a2a4e164ea91d5c7d7e9e841cd2b0e2657cb6b4ab47',
  }, names: ['sessions-read-CLHMalI8.mjs', 'reply-run-registry.registry-BzgREenr.mjs', 'agent-run-registry-B2Kia58i.mjs'], contextKeys: ['u', 'm'] },
  // Exact stock and independently composed 10.7 native read owners.
  '2026.10.7': { pins: {
    'sessions-read-BXwTspcX.mjs': '99177eb84c5f83e9ec139265a82d74a7b40b87dc65c79fb453b77310c29bb5e1',
    'reply-run-registry.registry-CLWEwkqe.mjs': ['37065df16b88723461726b15c9c8a35fb58495a27e0427512c12610a86464cea',
      '3821fc29255382ef3442e001b1369c6eaa08e3a9b41956a7aa7eeea36cb6f941'],
    'reply-run-registry.state-BRc2hVR0.mjs': 'c95ff55271d25e7c177b43c4f08226a7e0a1a44f4f27824e25314fb05decfb0f',
    'run-state-BoegaeAc.mjs': '3c41fa35671a7751674613db4580fb0b70efa47b115dd28ef2280a39bbd3c99d',
    'agent-run-registry-B2Kia58i.mjs': 'c9f4f4f212243869e6139a2a4e164ea91d5c7d7e9e841cd2b0e2657cb6b4ab47',
  }, names: ['sessions-read-BXwTspcX.mjs', 'reply-run-registry.registry-CLWEwkqe.mjs', 'agent-run-registry-B2Kia58i.mjs'], contextKeys: ['u', 'm'] },
  // Audited 10.8 native exports and read-only ownership, with 10.7 retained.
  '2026.10.8': { pins: {
    'sessions-read-DaqLIW6z.mjs': '9905e06fcdfd4719f534b5bb511e9d3543fc4b37878aea38cb9bfd35eee3ef7d',
    'reply-run-registry.registry-P4L3EVyw.mjs': ['602242c6722b34d6329b9e038069da481cf45ec242a287f837e4f3091238819c', 'eb9690d0b7519d7d5cfa371731b028b7045e7f2ef8b38ee4181e2d96a613496c'],
    'reply-run-registry.state-B-nq-w__.mjs': 'f9617daa5e96bb211ae5a5db68ffe94e19880391e7e1f15d38c56d576d17ee92',
    'run-state-C8aVTQMT.mjs': 'b11e705666e5f5ca52f3d373d77d99d189b774ecf382c4ec330a5307d9cfc795',
    'agent-run-registry-fu4Yij2z.mjs': 'b8204a43f641a5c78a41200a979bc16ac5d335af05f6fa3a04d999e4616187d7',
  }, names: ['sessions-read-DaqLIW6z.mjs', 'reply-run-registry.registry-P4L3EVyw.mjs', 'agent-run-registry-fu4Yij2z.mjs'], contextKeys: ['u', 'm'] },
  '2026.10.10': {
  "pins": {
    "sessions-read-BSqkIDDT.mjs": "9eef254172c87c5bb4d1d563f0e5a55e9310bd0f5e5f0f38f3b15b8b4b3a710c",
    "reply-run-registry.registry-AU46m76C.mjs": "a7e1c1965373c611b83e1d6002966880df944c295e68e928a1970cc82a909e44",
    "reply-run-registry.state-Cbu_mr1k.mjs": "65dee666e8319b5c6af92e73bf9e14b6a79bd5f9defe04d2f1f55e7829ec6227",
    "run-state-0vqQz4hS.mjs": "c24361ea31d353abcad4f10cd3c790a7361cd445f21da82b4cac64258ebb27c5",
    "agent-run-registry-Dvv4_0by.mjs": "9a4a059d0d7a3e7aa038cb15b3212e6c4188738e8edbe15219819c9b92ef7564"
  },
  "names": [
    "sessions-read-BSqkIDDT.mjs",
    "reply-run-registry.registry-AU46m76C.mjs",
    "agent-run-registry-Dvv4_0by.mjs"
  ],
  "contextKeys": [
    "u",
    "m"
  ],
  "attachedBackend": ["reply-run-registry.state-Cbu_mr1k.mjs", "h"]
},
  '2026.11.1': {
  "pins": {
    "sessions-read-8WZVwcoa.mjs": "18cd9519c887dda62c6e7624f98f7afd10f41ee78f576190362d79898a2b2fa1",
    "reply-run-registry.registry-BlzIDIz-.mjs": "b79235432b7d0d7abd5530afdfd54ab8f5bb5e1740f9b76d68759aa8498a2a9c",
    "reply-run-registry.state-BOesaMPG.mjs": "57e5eb71ce43d1e64db1b679e7d7f6eadac399b9340a7e2d8e52cceadfaa3a97",
    "run-state-DCOv0i_E.mjs": "c77b1b29a9fe3429c3a3a2a6edb0383fb0ed04bd488caefbcd05b0684433b9d8",
    "agent-run-registry-BBn72PQp.mjs": "4bcf9f868f516c7174461cfd12d445599c965de2a568eec144eed3c5e52cc0c5"
  },
  "names": [
    "sessions-read-8WZVwcoa.mjs",
    "reply-run-registry.registry-BlzIDIz-.mjs",
    "agent-run-registry-BBn72PQp.mjs"
  ],
  "contextKeys": [
    "u",
    "m"
  ],
  "attachedBackend": [
    "reply-run-registry.state-BOesaMPG.mjs",
    "h"
  ]
},
  // Exact 11.3 owners. Bodies equal 11.1 after chunk renaming.
  '2026.11.3': {
    "pins": {
      "sessions-read-QORJB2sW.mjs": "e4d3754d938a84a46e1dabbd42ee0412a10a5fa7767c533e7677902ea997712c",
      "reply-run-registry.registry-DjlsSV_e.mjs": "9feb674beecdaa523265fcdbc30a1c8c14c16619bda0faa2e5823e83092b81a6",
      "reply-run-registry.state-Hn_UqZjq.mjs": "0f591c92c3167660e9a49d9a0251fbf942734c03fd8e46c8874db4c64add6cec",
      "run-state-DZ4Vfz1J.mjs": "9a2a833702ecedd012a78bd3f65e096547198a99de5306a2c353e113f3ab3370",
      "agent-run-registry-gmaPgO-n.mjs": "a38c1b6b97c4632c774213677c0fed825f30924791084868854b618da5f664d6"
    },
    "names": [
      "sessions-read-QORJB2sW.mjs",
      "reply-run-registry.registry-DjlsSV_e.mjs",
      "agent-run-registry-gmaPgO-n.mjs"
    ],
    "contextKeys": [
      "u",
      "m"
    ],
    "attachedBackend": [
      "reply-run-registry.state-Hn_UqZjq.mjs",
      "h"
    ]
  },
  // Exact 11.4 implementation owners behind the native forwarding wrappers.
  '2026.11.4': {
    "pins": {
      "sessions-read-Dtk7yx0m.mjs": "daaa9428610d331b4e056d3091ff6d4a0e72252ed5b2834477a4048a478bd37a",
      "reply-run-registry.registry-B3cxf6i3.mjs": "3daca1128b1321cb7087d1ad3be158fffa89c7500d182f5bed66076a1bb1ff8a",
      "reply-run-registry.state-D1Ddb-al.mjs": "91606d0f1a3ca3f2d09590b72e9d91d00df568a1e21b9603f57c35536e628018",
      "run-state-9YRqE2tl.mjs": "a360ec987423bf04c590c8927bea9767d6d737163941a613b681c3b870871ad4",
      "agent-run-registry-CNPBq0iu.mjs": "54a2b8e7e2896b779da3603e28ee85b887fdeaa83afb91a3f1fe8bbe1a5b5e3e"
    },
    "names": [
      "sessions-read-Dtk7yx0m.mjs",
      "reply-run-registry.registry-B3cxf6i3.mjs",
      "agent-run-registry-CNPBq0iu.mjs"
    ],
    "contextKeys": [
      "u",
      "m"
    ],
    "attachedBackend": [
      "reply-run-registry.state-D1Ddb-al.mjs",
      "h"
    ]
  },
};
export async function loadSessionRunTruthRuntime(packageRoot) {
  const root = await fs.realpath(packageRoot);
  const metadata = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  if (metadata.name === 'openclaw' && Object.hasOwn(DISPATCH_PROFILES, metadata.version)) {
    return { describe: await loadDispatchDescribe(root, metadata.version), dispatch: true };
  }
  const profile = Object.hasOwn(PROFILES, metadata.version) ? PROFILES[metadata.version] : undefined;
  if (metadata.name !== 'openclaw' || !profile) throw new Error('Active-run identity requires an audited Gateway runtime.');
  for (const [name, hash] of Object.entries(profile.pins)) {
    const bytes = await fs.readFile(path.join(root, 'dist', name));
    const allowed = Array.isArray(hash) ? hash : [hash];
    if (!allowed.includes(crypto.createHash('sha256').update(bytes).digest('hex'))) throw new Error('Active-run identity runtime integrity mismatch.');
  }
  // Plugin capture imports duplicate module-local WeakMaps while retaining the
  // shared operation census. Load from the native package's parent identity so
  // the resolver sees the same attached backend as chat.send, not a captured
  // registry that mistakes that backend for unavailable. Node's ESM/require
  // cache is shared; this does not reconstruct or expose a different run ID.
  const nativeRequire = createRequire(path.join(root, 'package.json'));
  const load = name => nativeRequire(path.join(root, 'dist', name));
  const [{ t: handlers }, { g: registry }, contexts] = await Promise.all(profile.names.map(load));
  const [getAgentRunContext, hasLiveAgentRunContext] = profile.contextKeys.map(key => contexts[key]);
  const getAttachedBackend = profile.attachedBackend ? load(profile.attachedBackend[0])[profile.attachedBackend[1]] : undefined;
  if (typeof handlers?.['sessions.describe'] !== 'function' || typeof registry?.resolveCurrentMessageInjectionTarget !== 'function'
    || typeof getAgentRunContext !== 'function' || typeof hasLiveAgentRunContext !== 'function'
    || (profile.attachedBackend && typeof getAttachedBackend !== 'function')) throw new Error('Active-run identity read ports unavailable.');
  return { describe: handlers['sessions.describe'], registry, runContexts: { getAgentRunContext, hasLiveAgentRunContext }, getAttachedBackend };
}

/**
 * Positive scheduled-origin proof for the exact steering target only. The
 * isolated cron runner claims its run context with a job map; announcements,
 * agent RPC continuations and interactive turns never do. Any missing, stale
 * or differently scoped fact is unknown, never "not scheduled".
 */
export function scheduledRunOrigin(runContexts, runId, sessionKey, sessionId) {
  if (!runContexts || !runId || typeof sessionId !== 'string' || !sessionId) return undefined;
  const context = runContexts.getAgentRunContext(runId);
  if (!context || !runContexts.hasLiveAgentRunContext(runId) || context.sessionKey !== sessionKey || context.sessionId !== sessionId) return undefined;
  const jobs = context.cronRunsByJobId;
  return jobs instanceof Map && jobs.size > 0 ? { kind: 'scheduled', runId, sessionId } : undefined;
}

/**
 * The attached execution owner, including while injection is unavailable. It is
 * current, open, not aborting and owned by the described concrete generation.
 * It is never a steering target and never replaces activeRunId.
 */
export function attachedCurrentRunId(registry, key, sessionId, getAttachedBackend) {
  if (typeof registry?.resolveCurrentInterruptTarget !== 'function' || typeof registry.get !== 'function'
    || typeof sessionId !== 'string' || !sessionId.trim()) return '';
  const operation = registry.get(key);
  if (getAttachedBackend) {
    // Native 10.10 interrupt targets are opaque operation handles. The pinned
    // backend read port supplies identity without interpreting that handle.
    if (!operation || operation.sessionId !== sessionId || operation.result != null
      || operation.abortSignal?.aborted !== false) return '';
    const backend = getAttachedBackend(operation);
    const runId = typeof backend?.runId === 'string' ? backend.runId.trim() : '';
    return runId && registry.get(key) === operation && getAttachedBackend(operation) === backend ? runId : '';
  }
  const target = registry.resolveCurrentInterruptTarget(key);
  const runId = typeof target?.runId === 'string' ? target.runId.trim() : '';
  if (!operation || !runId || target.isCurrent?.() !== true || registry.get(key) !== operation
    || operation.sessionId !== sessionId || operation.result != null || operation.abortSignal?.aborted !== false) return '';
  return runId;
}

/**
 * Native session activity omits runs registered as hidden: private
 * completions (11.3+), subagent coordination and internal turns. Their
 * identities never become user-facing activity, so native describe stays the
 * only authority for those sessions. Runtimes without these flags are visible.
 */
export function isHiddenSessionRun(runContexts, chatRuns, runId) {
  if (!runId) return false;
  const context = runContexts?.getAgentRunContext?.(runId);
  if (context && (context.isControlUiVisible === false || context.projectSessionActive === false
    || context.projectSessionLifecycle === false)) return true;
  const chat = chatRuns instanceof Map ? chatRuns.get(runId) : undefined;
  return Boolean(chat && (chat.controlUiVisible === false || chat.projectSessionActive === false));
}

export function createSessionRunTruthReader({ describe, registry, runContexts, getAttachedBackend }) {
  return async options => {
    const { params, respond } = options;
    const key = params?.sessionKey;
    if (typeof key !== 'string' || !/^agent:[A-Za-z0-9_-]+:.+$/u.test(key) || key.length > 1024 || /[\r\n]/u.test(key) || Object.keys(params).some(name => name !== 'sessionKey')) {
      respond(false, undefined, { code: 'INVALID_REQUEST', message: 'One canonical session route is required.' }); return;
    }
    // Native describe retains the caller, visibility, incognito and sharing
    // checks. A hidden/denied route is never looked up in the live registry.
    await describe({ ...options, params: { key }, respond: (ok, payload, error) => {
      if (!ok || !payload?.session) { respond(ok, payload, error); return; }
      const session = payload.session;
      if (session.key !== key) { respond(false, undefined, { code: 'INVALID_REQUEST', message: 'Use the canonical session route.' }); return; }
      options.signal?.throwIfAborted();
      if (options.hasCurrentClientAuthority && !options.hasCurrentClientAuthority()) throw new Error('Gateway read authority retired.');
      const target = registry.resolveCurrentMessageInjectionTarget(key);
      const chatRuns = options.context?.chatAbortControllers;
      const targetRunId = typeof target?.runId === 'string' ? target.runId.trim() : '';
      const runId = isHiddenSessionRun(runContexts, chatRuns, targetRunId) ? '' : targetRunId;
      const origin = scheduledRunOrigin(runContexts, runId, key, session.sessionId);
      const attached = attachedCurrentRunId(registry, key, session.sessionId, getAttachedBackend);
      const attachedRunId = isHiddenSessionRun(runContexts, chatRuns, attached) ? '' : attached;
      // No injection target is not proof of idle. The runtime may be active
      // but not currently steerable, so never erase its busy state in that case.
      respond(true, { session: { key, ...(typeof session.sessionId === 'string' && session.sessionId.trim() ? { sessionId: session.sessionId } : {}), hasActiveRun: runId ? true : session.hasActiveRun,
        ...(runId ? { activeRunId: runId } : {}), ...(attachedRunId ? { attachedRunId } : {}), ...(origin ? { activeRunOrigin: origin } : {}), status: runId ? 'running' : session.status } });
    } });
  };
}

export function registerSessionRunTruth(api, { packageRoot }) {
  let pending;
  api.registerGatewayMethod('vimicate.runs.read', async options => {
    try {
      pending ??= loadSessionRunTruthRuntime(packageRoot).then(runtime => runtime.dispatch ? createDispatchRunTruthReader(runtime) : createSessionRunTruthReader(runtime))
        .catch(error => { pending = undefined; throw error; });
      await (await pending)(options);
    } catch (error) {
      options.respond(false, undefined, { code: 'UNAVAILABLE', message: error instanceof Error ? error.message : 'Active-run identity unavailable.' });
    }
  }, { scope: 'operator.read' });
}
