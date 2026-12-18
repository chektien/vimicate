import { TALK_CLOSURE_DECEMBER_14_A } from './talk-closure-december14-a.mjs';
import { TALK_CLOSURE_DECEMBER_14_B } from './talk-closure-december14-b.mjs';
import { TALK_CLOSURE_DECEMBER_14_C } from './talk-closure-december14-c.mjs';
import { TALK_CLOSURE_DECEMBER_14_D } from './talk-closure-december14-d.mjs';
import { TALK_CLOSURE_DECEMBER_14_E } from './talk-closure-december14-e.mjs';

/**
 * The 2026.12.14 Talk route profile. See talk-consult-runtime-profiles.mjs for the contract.
 *
 * 2026.12.14 keeps the export letters and the function bodies of all four
 * entries (`resolveGatewaySessionRuntimeProjection`,
 * `readAcpSessionMetaForEntryAsync`, `resolveSessionModelRef` and
 * `resolveSessionSelectedModelRefAsync`), so the route read still names the
 * model and runtime `sessions.describe` reports. The closure has 2,027 paths.
 * The five new ones hold code moved out of 12.13 modules (model catalog route,
 * remote config, session input actor, pending input history and runtime
 * ownership). The one closure owner with a new statement change outside the
 * host closure is the model switch's runtime normalization (openclaw#180830).
 * Part of it sits on the route read's path, and `sessions.describe` uses the
 * same function, so the route read still matches what describe reports.
 * Stock, the 12.14 core publisher's tree
 * and core plus its Talk publisher are accepted, with the same routes as on 12.13.
 */
export const TALK_CONSULT_PROFILE_DECEMBER_14 = Object.freeze({
  entries: Object.freeze({
    projection: ['session-utils-projection-3qcVCRvH.mjs', 'i', 'e7447be13f02a23638f02109894276c5c7ac3a6ce5103b0c1847c644beff26a6'],
    acpMeta: ['session-meta-readonly-DsqaJ_CP.mjs', 'r', '75bbc9cb2b0af4931a9998c11b20fcd79e05d7af0b4450e25e916c6d90a587b2'],
    modelRef: ['plugin-sdk/model-session-runtime.js', 'resolveSessionModelRef', 'e24c23430b9bf6d19be9f596d373fe49fbca952e60cae5c631e62eafd08e3bd2'],
    selectedModel: ['session-utils-model-selection-Ce_d8F07.mjs', 'n', 'ca59f3a0f2bbcf67f65df954fbd4201a4666281f348ca414065e229d866f4298'],
  }),
  closure: Object.freeze({
    paths: Object.freeze([...TALK_CLOSURE_DECEMBER_14_A, ...TALK_CLOSURE_DECEMBER_14_B, ...TALK_CLOSURE_DECEMBER_14_C,
      ...TALK_CLOSURE_DECEMBER_14_D, ...TALK_CLOSURE_DECEMBER_14_E]),
    accepted: Object.freeze([
      // Stock npm openclaw@2026.12.14, parser audit of the entries.
      Object.freeze({ files: 2027, digest: 'e51d36bd5bbbdf04098c26ed4389fceb643a785c83bd27ff1d8f6a6591d68276' }),
      // The 2026.12.14 core publisher on stock.
      Object.freeze({ files: 2027, digest: '066d90f7b6e2b58213d64fdcd86638b9e8def9391227bd46b3e3dc25ee2ec96d' }),
      // Core plus the 2026.12.14 Talk publisher.
      Object.freeze({ files: 2027, digest: '2104598821abb518dece22c97a6a88fe4d9337636d2f54b8726f3a0f301b8922' }),
    ]),
  }),
  coreRouteRequired: true,
});
