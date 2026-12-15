import { TALK_CLOSURE_NOVEMBER_11_A } from './talk-closure-november11-a.mjs';
import { TALK_CLOSURE_NOVEMBER_11_B } from './talk-closure-november11-b.mjs';
import { TALK_CLOSURE_NOVEMBER_11_C } from './talk-closure-november11-c.mjs';
import { TALK_CLOSURE_NOVEMBER_11_D } from './talk-closure-november11-d.mjs';
import { TALK_CLOSURE_DECEMBER_3_A } from './talk-closure-december3-a.mjs';
import { TALK_CLOSURE_DECEMBER_3_B } from './talk-closure-december3-b.mjs';
import { TALK_CLOSURE_DECEMBER_3_C } from './talk-closure-december3-c.mjs';
import { TALK_CLOSURE_DECEMBER_3_D } from './talk-closure-december3-d.mjs';
import { TALK_CLOSURE_DECEMBER_3_E } from './talk-closure-december3-e.mjs';
import { TALK_CLOSURE_DECEMBER_4_A } from './talk-closure-december4-a.mjs';
import { TALK_CLOSURE_DECEMBER_4_B } from './talk-closure-december4-b.mjs';
import { TALK_CLOSURE_DECEMBER_4_C } from './talk-closure-december4-c.mjs';
import { TALK_CLOSURE_DECEMBER_4_D } from './talk-closure-december4-d.mjs';
import { TALK_CLOSURE_DECEMBER_4_E } from './talk-closure-december4-e.mjs';
import { TALK_CLOSURE_DECEMBER_5_A } from './talk-closure-december5-a.mjs';
import { TALK_CLOSURE_DECEMBER_5_B } from './talk-closure-december5-b.mjs';
import { TALK_CLOSURE_DECEMBER_5_C } from './talk-closure-december5-c.mjs';
import { TALK_CLOSURE_DECEMBER_5_D } from './talk-closure-december5-d.mjs';
import { TALK_CLOSURE_DECEMBER_5_E } from './talk-closure-december5-e.mjs';
import { TALK_CLOSURE_DECEMBER_6_A } from './talk-closure-december6-a.mjs';
import { TALK_CLOSURE_DECEMBER_6_B } from './talk-closure-december6-b.mjs';
import { TALK_CLOSURE_DECEMBER_6_C } from './talk-closure-december6-c.mjs';
import { TALK_CLOSURE_DECEMBER_6_D } from './talk-closure-december6-d.mjs';
import { TALK_CLOSURE_DECEMBER_6_E } from './talk-closure-december6-e.mjs';
import { TALK_CLOSURE_DECEMBER_7_A } from './talk-closure-december7-a.mjs';
import { TALK_CLOSURE_DECEMBER_7_B } from './talk-closure-december7-b.mjs';
import { TALK_CLOSURE_DECEMBER_7_C } from './talk-closure-december7-c.mjs';
import { TALK_CLOSURE_DECEMBER_7_D } from './talk-closure-december7-d.mjs';
import { TALK_CLOSURE_DECEMBER_7_E } from './talk-closure-december7-e.mjs';
import { TALK_CLOSURE_DECEMBER_10_A } from './talk-closure-december10-a.mjs';
import { TALK_CLOSURE_DECEMBER_10_B } from './talk-closure-december10-b.mjs';
import { TALK_CLOSURE_DECEMBER_10_C } from './talk-closure-december10-c.mjs';
import { TALK_CLOSURE_DECEMBER_10_D } from './talk-closure-december10-d.mjs';
import { TALK_CLOSURE_DECEMBER_10_E } from './talk-closure-december10-e.mjs';
import { TALK_CLOSURE_DECEMBER_11_A } from './talk-closure-december11-a.mjs';
import { TALK_CLOSURE_DECEMBER_11_B } from './talk-closure-december11-b.mjs';
import { TALK_CLOSURE_DECEMBER_11_C } from './talk-closure-december11-c.mjs';
import { TALK_CLOSURE_DECEMBER_11_D } from './talk-closure-december11-d.mjs';
import { TALK_CLOSURE_DECEMBER_11_E } from './talk-closure-december11-e.mjs';

/**
 * The exact owners `sessions.describe` uses to report a session's model and
 * runtime, reached the audited way. `agentRuntime` on a described row is
 * `resolveGatewaySessionRuntimeProjection` over the entry, its
 * `resolveSessionModelRef` selection and its published ACP metadata. The Talk
 * consult route guard computes the same projection so the app and the gate
 * name one route.
 *
 * The boundary is each entry's whole static relative import closure, pinned
 * as a file count and one digest of the sorted name/hash list. Minified
 * releases also pin the paths from a parser audit, not the legacy line scanner.
 * Each entry has its own hash. Dynamic imports run
 * lazily and are outside it. Any version, hash, closure or export difference
 * refuses to load, and the guard then blocks every Talk consult.
 *
 * A parser-audited profile may list `accepted` closures over one path set, one
 * per audited composition of the same release. Each is an exact digest of the
 * sorted name/hash list, so accepting a composed tree never widens the stock
 * one. `coreRouteRequired` marks a release whose stock Talk path was never
 * audited for the plugin's own hook guard: there Live Voice runs only on an
 * exact core-route profile and is refused otherwise, whatever the hook grant.
 *
 * 2026.11.11: the entries keep their 11.7 functions and exports. The new
 * `runtimeResolution` argument that session rows pass is a per-request memo
 * (`session-runtime-resolution-CDkuJZmv.mjs`) over the same
 * `resolveCurrentSessionAgentRuntimeMetadata` and effective-runtime owners. Its
 * cache key omits the session key, which the owners ignore under the prepared
 * agent scope both paths use (`model-runtime-policy-C-9JqdiW.mjs`), so the
 * direct call names the route `sessions.describe` reports. The stock and
 * integrated cores have separate accepted digests of those same 1,885 paths.
 *
 * 2026.12.3: the three entry bodies (`resolveGatewaySessionRuntimeProjection`,
 * `readAcpSessionMetaForEntryAsync`, `resolveSessionModelRef`) are byte-identical
 * to 11.11. `resolveEffectiveAgentRuntime` gains an optional `placementRuntime`
 * that only `chat.send` passes for a worker turn, so a describe projection and
 * this direct call still name one route. The closure of 1,967 paths reaches
 * `agent-consult-tool`, which the Talk publisher edits, so stock, the core
 * composition and core plus Talk each have their own accepted digest. A later
 * Talk or core change to any of these paths needs a re-pin.
 *
 * In 2026.12.4 the entries and every top-level function of the route owners
 * (`thinking-runtime`, `agent-runtime-metadata`, `session-model-ref`) are equal
 * to 12.3 apart from chunk names, over the same 1,967 paths. The core changes
 * `admitted-run-context` and the Talk publisher `agent-consult-tool`, so each
 * composition again has its own digest. 12.4 also admits the realtime and
 * transcription model against the caller's operator model policy (#212347) in
 * the Talk handlers, before a session starts. That is not the consult route,
 * which this profile resolves, and the pinned 12.4 handlers owner carries it.
 *
 * In 2026.12.5 the closure keeps 1,967 paths. Against stock 12.4, 1,528 files
 * are byte identical, 410 are equal after chunk names are normalized and 29
 * have other changes. Those 29 include the #212899 reset kernel and the SQLite
 * entry store, which now clears a public share on reset. The digest pins all of
 * them, and the three entries are equal to 12.4 apart from chunk names
 * (`session-meta-readonly` keeps its 12.4 bytes). Stock, the 12.5 core
 * composition and core plus Talk each have their own accepted digest, measured
 * on the agent repo's 12.5 publishers.
 *
 * 2026.12.6 keeps the three entries and 1,979 paths. `session-meta-readonly`
 * and `resolveSessionModelRef` are equal to 12.5 apart from chunk names. The
 * projection's route function now also returns `configuredRuntime` and
 * `embeddedAutoRuntime`, and without a `runtimeResolution` it resolves an `auto`
 * runtime through `resolveSessionProjectedAutoRuntime` where 12.5 passed no
 * embedded resolver. Session rows pass the per-request memo, whose `effective`
 * without a catalog entry calls that same function with the same config,
 * agent, provider, model and session key, and `resolveWorkerPlacementModelRuntime`
 * is equal to 12.5. So the direct call still names the route `sessions.describe`
 * reports, and the thinking step changes only the capacity runtime, never the
 * reported `agentRuntime`. Stock, the 12.6 core composition and core plus Talk
 * each have an accepted digest of the same 1,979 paths, measured on the merged
 * agent branch. Live Voice runs only on the six 12.6 core-route
 * owners, which only core plus Talk carries.
 *
 * 2026.12.7 keeps the four entries equal to 12.6 apart from chunk names, and
 * `plugin-sdk/model-session-runtime.js` only renames its chunk imports. The
 * closure has 1,977 paths. The consult owner and the core's admitted run context
 * are inside it, so the core composition and core plus Talk need their own
 * digests. Stock, the agent repo's core publisher and core plus Talk each have
 * one. Live Voice takes the core route on the 12.7 core-route owners, and any
 * other tree only through the stock session route
 * (`TALK_CONSULT_STOCK_ROUTE_PROFILES`).
 *
 * 2026.12.10 keeps every entry function equal to 12.7 apart from chunk and
 * minified names (`resolveGatewaySessionRuntimeProjection`,
 * `readAcpSessionMetaForEntryAsync`, `resolveSessionModelRef` and
 * `resolveSessionSelectedModelRefAsync`), with the same export letters. The
 * model selection chunk adds the runtime ownership reader beside them. The
 * closure has 2,011 paths. Stock, the core publisher and core plus Talk each have
 * an accepted digest. Live Voice takes the core route on the 12.10 core-route
 * owners, and any other tree only through the stock session route.
 *
 * 2026.12.11 keeps the four entries equal to 12.10 apart from chunk names, with
 * the same export letters, and `plugin-sdk/model-session-runtime.js` keeps its
 * statements. The closure has 2,012 paths. Two 12.10 paths are gone (the
 * session state notice text and the requester store key, whose functions moved
 * into the chat display projection and the requester tool policy) and three are
 * new, each split out of 12.10 code (`approval-gateway-runtime-methods`,
 * `session-mutation-guards` and `provider-endpoint-match`). Stock, the 12.11
 * core publisher's tree and core plus its Talk publisher are accepted. Live
 * Voice takes the stock session route on stock 12.11 and on core only, and the
 * core session route on core plus Talk.
 *
 * From 2026.12.5 the `selectedModel` entry is the session row's own selector
 * (`resolveSessionSelectedModelRefAsync`), which `sessions.describe` calls with
 * a reader of the stored parent. A child without its own override then reports
 * the parent's stored override, as the row does, where `resolveSessionModelRef`
 * saw only the agent default. The selector is inside both pinned closures, so
 * no digest moves, and neither 12.5 publisher changes it.
 */
export const TALK_CONSULT_RUNTIME_PROFILES = Object.freeze({
  '2026.11.7': Object.freeze({
    entries: Object.freeze({
      projection: ['session-utils-projection-DEERSHN8.mjs', 'i', '9ef78876d13d28ca5b5a0bd40c7366396ba313335dbbcab56b0715b81996fa06'],
      acpMeta: ['session-meta-readonly-CGa_S9Fu.mjs', 'r', '3d43a326705706022202edcf2053fdc9dfe4a0a728001fe0fc1a5ccc4b9fdf0e'],
      modelRef: ['plugin-sdk/model-session-runtime.js', 'resolveSessionModelRef', '6e474c0038d1b81aadf5719eb807b0fc98a3e47f1d960989ee6f68483c18619e'],
    }),
    closure: Object.freeze({ files: 1736, digest: '0216f2d1e7a32b3a12d0a3c328e14853ef25ddd9c618e725ef484c8a64f26ff8' }),
  }),
  '2026.11.11': Object.freeze({
    entries: Object.freeze({
      projection: ['session-utils-projection-DLSfcaeF.mjs', 'i', 'd5bf5d26d6438f8077416f9e339ee8a095aeac8f61ab1c3b1922b5ee4ccb82b4'],
      acpMeta: ['session-meta-readonly-CPK2DG24.mjs', 'r', '0983c170fb3f10f81462095a8346c7966d6cd6ea8f896bc67b1a19fc99d5ab56'],
      modelRef: ['plugin-sdk/model-session-runtime.js', 'resolveSessionModelRef', 'f30b97f3b1fbbde8f2730098f1db345cb4406087dd5455cac6fbf6eebe21edbd'],
    }),
    closure: Object.freeze({
      paths: Object.freeze([...TALK_CLOSURE_NOVEMBER_11_A, ...TALK_CLOSURE_NOVEMBER_11_B, ...TALK_CLOSURE_NOVEMBER_11_C, ...TALK_CLOSURE_NOVEMBER_11_D]),
      accepted: Object.freeze([
        // Stock npm openclaw@2026.11.11 (registry SHA-512 verified), parser audit of the three entries.
        Object.freeze({ files: 1885, digest: '6e21fe56c1cd9c3119b9e512067bd86dd7460878d0c9e8c9d66267341c28e4fb' }),
        // Integrated 25-file core repair and nine-owner Voice composition.
        Object.freeze({ files: 1885, digest: '9f2f3ec4a4e0816c416234513cbf9acb31f6d1a7795d7683f3cec54759460abc' }),
      ]),
    }),
    coreRouteRequired: true,
  }),
  '2026.12.3': Object.freeze({
    entries: Object.freeze({
      projection: ['session-utils-projection-CXNj156y.mjs', 'i', 'e4311bc65e2f7e33023391104d61b1a99653f03aff480c8f6dcaef74cc67b5af'],
      acpMeta: ['session-meta-readonly-Dbdn_tzO.mjs', 'r', 'b02db7a4e1d851d469b7f448f3d19fbe722fccc9b18c30abb87987568e7ac491'],
      modelRef: ['plugin-sdk/model-session-runtime.js', 'resolveSessionModelRef', '986549dd793f93e830845c29fc1983668b4b75a564083cabdee3adad020cb230'],
    }),
    closure: Object.freeze({
      paths: Object.freeze([...TALK_CLOSURE_DECEMBER_3_A, ...TALK_CLOSURE_DECEMBER_3_B, ...TALK_CLOSURE_DECEMBER_3_C,
        ...TALK_CLOSURE_DECEMBER_3_D, ...TALK_CLOSURE_DECEMBER_3_E]),
      accepted: Object.freeze([
        // Stock npm openclaw@2026.12.3, parser audit of the three entries.
        Object.freeze({ files: 1967, digest: '6124c838d6b880f73c7a39c9b3c3f2edb4baec9864f290133bb68fc875591761' }),
        // The 12.3 core composition (candidate r3). It changes admitted-run-context only.
        Object.freeze({ files: 1967, digest: 'af4b13165e6af757edd6ae085d399f8544e3a1acede125424ca7d3ec03992232' }),
        // Core plus the six-owner 12.3 Talk publisher, which also changes agent-consult-tool.
        Object.freeze({ files: 1967, digest: 'ade7bdc9bdfe88a9d2130db4af719ac43286085aa7181000b32ce5bf15b86451' }),
      ]),
    }),
    coreRouteRequired: true,
  }),
  '2026.12.4': Object.freeze({
    entries: Object.freeze({
      projection: ['session-utils-projection-TQZ4vHnK.mjs', 'i', 'e67448f3c63fec0cd1182bf67e225c5ffc4344611fc6295e687f302d3a15f505'],
      acpMeta: ['session-meta-readonly-BgvULekp.mjs', 'r', 'd4ada963d7ac887937587707416f7b2314bf268a88e8c0ab447049167628c2bc'],
      modelRef: ['plugin-sdk/model-session-runtime.js', 'resolveSessionModelRef', '8b9b35b80b2478aa23db55fe5b821da9c2647a629fd94c5a7f10643b5011ffaf'],
    }),
    closure: Object.freeze({
      paths: Object.freeze([...TALK_CLOSURE_DECEMBER_4_A, ...TALK_CLOSURE_DECEMBER_4_B, ...TALK_CLOSURE_DECEMBER_4_C,
        ...TALK_CLOSURE_DECEMBER_4_D, ...TALK_CLOSURE_DECEMBER_4_E]),
      accepted: Object.freeze([
        // Stock npm openclaw@2026.12.4, parser audit of the three entries.
        Object.freeze({ files: 1967, digest: '26df2f2de97cce2d3f8c37a3989ca1e83abba831637d53c80f56fd7da04a237f' }),
        // The 12.4 core composition (builder and core publisher). It changes admitted-run-context only.
        Object.freeze({ files: 1967, digest: '785a732556c323058f698b6b78777f382cce28fb773c67483dce400dfe467d40' }),
        // Core plus the six-owner 12.4 Talk publisher, which also changes agent-consult-tool.
        Object.freeze({ files: 1967, digest: '9090c42e6a20689e1a6930c9e619f49c5386a14f0bd8f856005cf735b44a141f' }),
      ]),
    }),
    coreRouteRequired: true,
  }),
  '2026.12.5': Object.freeze({
    entries: Object.freeze({
      projection: ['session-utils-projection-C3WZWMtd.mjs', 'i', 'e20e3f8c1fba893198c6e7bfcbd752d58f6a0c87805b42a42b0d992438ce1444'],
      acpMeta: ['session-meta-readonly-BgvULekp.mjs', 'r', 'd4ada963d7ac887937587707416f7b2314bf268a88e8c0ab447049167628c2bc'],
      modelRef: ['plugin-sdk/model-session-runtime.js', 'resolveSessionModelRef', '77c93c66ec04bf8e7c0821c51137349b53e59560ebfcf9138cf4666f1449c3c5'],
      selectedModel: ['session-utils-model-selection-Dwm9e5gu.mjs', 'n', '2ca978476f1a4bd5619a9e5fa5d007845387f4a800f1caf767f37cbc18e1b1ae'],
    }),
    closure: Object.freeze({
      paths: Object.freeze([...TALK_CLOSURE_DECEMBER_5_A, ...TALK_CLOSURE_DECEMBER_5_B, ...TALK_CLOSURE_DECEMBER_5_C,
        ...TALK_CLOSURE_DECEMBER_5_D, ...TALK_CLOSURE_DECEMBER_5_E]),
      accepted: Object.freeze([
        // Stock npm openclaw@2026.12.5, parser audit of the three entries.
        Object.freeze({ files: 1967, digest: '997eca845446652d8a196c7926890d34123522ca2aa9d2d67f42cde555bcb8d8' }),
        // The 12.5 core publisher on stock.
        Object.freeze({ files: 1967, digest: '3bffe63bc4165f030d1a0b092fd123a5f20711b820d00719f264970430c21758' }),
        // Core plus the six-owner 12.5 Talk publisher, which also changes agent-consult-tool.
        Object.freeze({ files: 1967, digest: 'fe7a92e260bf998e7878ad19bee25d065a49da25976a246f959c9ac5712afb87' }),
      ]),
    }),
    coreRouteRequired: true,
  }),
  '2026.12.6': Object.freeze({
    entries: Object.freeze({
      projection: ['session-utils-projection-C1V0QExe.mjs', 'i', 'a58409febe53732efe052a465b9742513cbfbd82103eb1bb9980f8e4d890ef0e'],
      acpMeta: ['session-meta-readonly-DxCH8WHw.mjs', 'r', 'ced669793835aba36aca2178610605809aadeb63757a866d66391327f866b772'],
      modelRef: ['plugin-sdk/model-session-runtime.js', 'resolveSessionModelRef', '51196739bdfcf912459d81025ec9dbf7b4afe7804ab2a9f398905824d1eafac0'],
      selectedModel: ['session-utils-model-selection-fOzeY8Wa.mjs', 'n', '124646d4e628d3268f714dbf1cdc63c5881bbcdfe1889cc3c46aa0c4465744c3'],
    }),
    closure: Object.freeze({
      paths: Object.freeze([...TALK_CLOSURE_DECEMBER_6_A, ...TALK_CLOSURE_DECEMBER_6_B, ...TALK_CLOSURE_DECEMBER_6_C,
        ...TALK_CLOSURE_DECEMBER_6_D, ...TALK_CLOSURE_DECEMBER_6_E]),
      accepted: Object.freeze([
        // Stock npm openclaw@2026.12.6, parser audit of the three entries.
        Object.freeze({ files: 1979, digest: '3903bb485be2122cba82d9a39244aacfdd6a172e90ffe75280480eeb6e62331e' }),
        // The 2026.12.6 core publisher on stock.
        Object.freeze({ files: 1979, digest: 'd63735cd3cb6c5bd03136187ad84cb838daec9fc006c7bc2f2344dd0fdaa7213' }),
        // Core plus the 2026.12.6 Talk publisher.
        Object.freeze({ files: 1979, digest: '271e84ba18ea0502ae1bc754dbb88cda814f29f1015c68f8d2f43d184d48bb86' }),
      ]),
    }),
    coreRouteRequired: true,
  }),
  '2026.12.7': Object.freeze({
    entries: Object.freeze({
      projection: ['session-utils-projection-Ce5PCfX-.mjs', 'i', '4c9637f7de8cfec959b43d9e32038aafb0f5cbd2e08ab15908886f92a4b3dfd2'],
      acpMeta: ['session-meta-readonly-CmJnXl78.mjs', 'r', 'b5b45f11d18975dccde4686c4d98752629662da46354a6ef78e40fb37ea74793'],
      modelRef: ['plugin-sdk/model-session-runtime.js', 'resolveSessionModelRef', 'ed1a0e00771cdaae89a3a4a08702955c5a7812f9930bcd1b0e3e4e5afc7fbd5f'],
      selectedModel: ['session-utils-model-selection-DEiqf8PU.mjs', 'n', '31125d8cd3e6b9247d0f25baaa34aef54c40284965da7dd910539d48299056d2'],
    }),
    closure: Object.freeze({
      paths: Object.freeze([...TALK_CLOSURE_DECEMBER_7_A, ...TALK_CLOSURE_DECEMBER_7_B, ...TALK_CLOSURE_DECEMBER_7_C,
        ...TALK_CLOSURE_DECEMBER_7_D, ...TALK_CLOSURE_DECEMBER_7_E]),
      accepted: Object.freeze([
        // Stock npm openclaw@2026.12.7, parser audit of the entries.
        Object.freeze({ files: 1977, digest: 'a66ce614702f4291d0aba5757fac923b4ade6855e52728b95a379f63a4491d8e' }),
        // The 2026.12.7 core publisher on stock.
        Object.freeze({ files: 1977, digest: 'e5a9412574280f1f051237740b8b121ce92eee0a477018d0fdebec60fece31d0' }),
        // Core plus the 2026.12.7 Talk publisher.
        Object.freeze({ files: 1977, digest: '77919d71b9eae83b89acfa5e6573b6f07b51a96f63b8dfb5e496bc6f704b107d' }),
      ]),
    }),
    coreRouteRequired: true,
  }),
  '2026.12.10': Object.freeze({
    entries: Object.freeze({
      projection: ['session-utils-projection-BR6yrQqV.mjs', 'i', '035d81ed04560ed1db0fbff0e2745cd1ad82133e0617f2e175d6077636b57d2b'],
      acpMeta: ['session-meta-readonly-B7how0Pk.mjs', 'r', '936c4e7e65cabef094193262cb5fc460fa8db5fd8f6025b06fb98cbe51b64736'],
      modelRef: ['plugin-sdk/model-session-runtime.js', 'resolveSessionModelRef', '00eeb88d17205ebb9e1fcc65c1dad4d669a0010c0ef6f1b6028a4172255f0c57'],
      selectedModel: ['session-utils-model-selection-V_a9Ggjc.mjs', 'n', '31c49fdc04802704d9568afa648b19f254ae1948efaa2c3c7dee9839889b4251'],
    }),
    closure: Object.freeze({
      paths: Object.freeze([...TALK_CLOSURE_DECEMBER_10_A, ...TALK_CLOSURE_DECEMBER_10_B, ...TALK_CLOSURE_DECEMBER_10_C,
        ...TALK_CLOSURE_DECEMBER_10_D, ...TALK_CLOSURE_DECEMBER_10_E]),
      accepted: Object.freeze([
        // Stock npm openclaw@2026.12.10, parser audit of the entries.
        Object.freeze({ files: 2011, digest: '6ec56dde7dfdf655a721250002b5d33244e3493e5e9f6a01ebaf46fb53806199' }),
        // The 2026.12.10 core publisher on stock.
        Object.freeze({ files: 2011, digest: '99ee0f4863014bb49c9650b5c0fc281b986ec45e97b2ceacbed7c696aa81a8d4' }),
        // Core plus the 2026.12.10 Talk publisher.
        Object.freeze({ files: 2011, digest: 'a85ff2a213de4c5680765d170a74601ce69bfa1d4c8e365e7879ef0051de799a' }),
      ]),
    }),
    coreRouteRequired: true,
  }),
  '2026.12.11': Object.freeze({
    entries: Object.freeze({
      projection: ['session-utils-projection-Dceybin_.mjs', 'i', '3e26aec2f2c49fb9a0b7c28486966d89df7834124ab362ba5f534239492b00ad'],
      acpMeta: ['session-meta-readonly-UJCyxWw8.mjs', 'r', 'aa3d0d4765dcd69011f416fb520b88c8cc85f911eaf6569fddf6d5c2d7e388bc'],
      modelRef: ['plugin-sdk/model-session-runtime.js', 'resolveSessionModelRef', 'a6bf3b9016a20f36df8e69d2291acf1f67b60ffd6282a4ed4285c9bc82d76f52'],
      selectedModel: ['session-utils-model-selection-Dimgx4zh.mjs', 'n', '3f3b6be6640fad65a6c1fcb77afc00295d2a41b4d0d9495ae0f9eb1a3f6f85c3'],
    }),
    closure: Object.freeze({
      paths: Object.freeze([...TALK_CLOSURE_DECEMBER_11_A, ...TALK_CLOSURE_DECEMBER_11_B, ...TALK_CLOSURE_DECEMBER_11_C,
        ...TALK_CLOSURE_DECEMBER_11_D, ...TALK_CLOSURE_DECEMBER_11_E]),
      accepted: Object.freeze([
        // Stock npm openclaw@2026.12.11, parser audit of the entries.
        Object.freeze({ files: 2012, digest: 'd6fa7bfbe63d58d6d80b30f4a6ef20dfc6a75a214316c4ba12ad71bf3bf11dfb' }),
        // The 2026.12.11 core publisher on stock.
        Object.freeze({ files: 2012, digest: 'ae87ea92c26b3e4801b09d56c93a02e17addde1229b9927911ced8428ac307e6' }),
        // Core plus the 2026.12.11 Talk publisher.
        Object.freeze({ files: 2012, digest: 'b2458635e8e83792d06984802a48e344bb1bcf2fbc34777b89bc9cb506c31356' }),
      ]),
    }),
    coreRouteRequired: true,
  }),
});
