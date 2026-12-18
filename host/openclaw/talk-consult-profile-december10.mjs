import { TALK_CLOSURE_DECEMBER_10_A } from './talk-closure-december10-a.mjs';
import { TALK_CLOSURE_DECEMBER_10_B } from './talk-closure-december10-b.mjs';
import { TALK_CLOSURE_DECEMBER_10_C } from './talk-closure-december10-c.mjs';
import { TALK_CLOSURE_DECEMBER_10_D } from './talk-closure-december10-d.mjs';
import { TALK_CLOSURE_DECEMBER_10_E } from './talk-closure-december10-e.mjs';

/**
 * The 2026.12.10 Talk route profile. See talk-consult-runtime-profiles.mjs for the contract.
 *
 * 2026.12.10 keeps every entry function equal to 12.7 apart from chunk and
 * minified names (`resolveGatewaySessionRuntimeProjection`,
 * `readAcpSessionMetaForEntryAsync`, `resolveSessionModelRef` and
 * `resolveSessionSelectedModelRefAsync`), with the same export letters. The
 * model selection chunk adds the runtime ownership reader beside them. The
 * closure has 2,011 paths. Stock, the core publisher and core plus Talk each have
 * an accepted digest. Live Voice takes the core route on the 12.10 core-route
 * owners, and any other tree only through the stock session route.
 */
export const TALK_CONSULT_PROFILE_DECEMBER_10 = Object.freeze({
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
});
