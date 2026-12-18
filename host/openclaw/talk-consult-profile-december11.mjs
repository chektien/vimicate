import { TALK_CLOSURE_DECEMBER_11_A } from './talk-closure-december11-a.mjs';
import { TALK_CLOSURE_DECEMBER_11_B } from './talk-closure-december11-b.mjs';
import { TALK_CLOSURE_DECEMBER_11_C } from './talk-closure-december11-c.mjs';
import { TALK_CLOSURE_DECEMBER_11_D } from './talk-closure-december11-d.mjs';
import { TALK_CLOSURE_DECEMBER_11_E } from './talk-closure-december11-e.mjs';

/**
 * The 2026.12.11 Talk route profile. See talk-consult-runtime-profiles.mjs for the contract.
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
 */
export const TALK_CONSULT_PROFILE_DECEMBER_11 = Object.freeze({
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
});
