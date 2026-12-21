import { TALK_CLOSURE_DECEMBER_15_A } from './talk-closure-december15-a.mjs';
import { TALK_CLOSURE_DECEMBER_15_B } from './talk-closure-december15-b.mjs';
import { TALK_CLOSURE_DECEMBER_15_C } from './talk-closure-december15-c.mjs';
import { TALK_CLOSURE_DECEMBER_15_D } from './talk-closure-december15-d.mjs';
import { TALK_CLOSURE_DECEMBER_15_E } from './talk-closure-december15-e.mjs';

/**
 * The 2026.12.15 Talk route profile. See talk-consult-runtime-profiles.mjs for the contract.
 *
 * 2026.12.15 keeps the export letters and the function bodies of all four
 * entries (`resolveGatewaySessionRuntimeProjection`,
 * `readAcpSessionMetaForEntryAsync`, `resolveSessionModelRef` and
 * `resolveSessionSelectedModelRefAsync`), so the route read still names the
 * model and runtime `sessions.describe` reports. The closure has 2,051 paths.
 * Stock 12.15 is accepted on the stock session route after the behavioural
 * probe passed on `handlers-BTy0oT0k.mjs`, and composed digests are added by
 * `audit-composed-release.mjs --apply`.
 */
export const TALK_CONSULT_PROFILE_DECEMBER_15 = Object.freeze({
  entries: Object.freeze({
    projection: ['session-utils-projection-CZM2pnzT.mjs', 'i', 'c301f2b4862b20b9385df18d3be31ccf5056e42424a46f033aecd1482413bcb7'],
    acpMeta: ['session-meta-readonly-DauHDKvb.mjs', 'r', '0ec46f6a8ba0a07f86bcc6f2f882d7f4cc734e35243a926595093ee04c8b5dac'],
    modelRef: ['plugin-sdk/model-session-runtime.js', 'resolveSessionModelRef', '67dd9042a9c86e566451b225b909266d3dbebf23745455511f812cf115a6db10'],
    selectedModel: ['session-utils-model-selection-nzVIHuiY.mjs', 'n', '44ccc6578a7547dda2923a95ea5f4b9e216640681aa3aa7c35bce03349f27f80'],
  }),
  closure: Object.freeze({
    paths: Object.freeze([...TALK_CLOSURE_DECEMBER_15_A, ...TALK_CLOSURE_DECEMBER_15_B, ...TALK_CLOSURE_DECEMBER_15_C,
      ...TALK_CLOSURE_DECEMBER_15_D, ...TALK_CLOSURE_DECEMBER_15_E]),
    accepted: Object.freeze([
      // Stock npm openclaw@2026.12.15, parser audit of the entries.
      Object.freeze({ files: 2051, digest: 'e17bb1a23d6848ccf8dba441f2d20e3f45e51b0fe249b00003352621a9a6576b' }),
      // The 2026.12.15 core publisher on stock.
      Object.freeze({ files: 2051, digest: '27011b8867107761ee8c7295beb698cb9f278b8d810d0223a287dbb6aaa33587' }),
      // Core plus the 2026.12.15 Talk publisher.
      Object.freeze({ files: 2051, digest: '24836777653fcc341efcb80603d57c7bc194561d312ba9a0a9bdebadd1ce9bb6' }),
    ]),
  }),
  coreRouteRequired: true,
});
