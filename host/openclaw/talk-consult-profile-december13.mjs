import { TALK_CLOSURE_DECEMBER_13_A } from './talk-closure-december13-a.mjs';
import { TALK_CLOSURE_DECEMBER_13_B } from './talk-closure-december13-b.mjs';
import { TALK_CLOSURE_DECEMBER_13_C } from './talk-closure-december13-c.mjs';
import { TALK_CLOSURE_DECEMBER_13_D } from './talk-closure-december13-d.mjs';
import { TALK_CLOSURE_DECEMBER_13_E } from './talk-closure-december13-e.mjs';

/**
 * The 2026.12.13 Talk route profile. See talk-consult-runtime-profiles.mjs for the contract.
 *
 * 2026.12.13 keeps the export letters and the functions behind them. The
 * projection can also take a prepared auth store from a list read, which the
 * direct call does not pass. The session row's own selector now falls back to the
 * channel's configured model (`channels.modelByChannel`) before the agent default
 * for a thread with no override. The plugin calls that same selector with the same
 * config and entry, so the route read still names the model `sessions.describe`
 * reports. The closure has 2,022 paths. Stock, the 12.13 core publisher's tree and
 * core plus its Talk publisher are accepted, with the same routes as on 12.11.
 */
export const TALK_CONSULT_PROFILE_DECEMBER_13 = Object.freeze({
  entries: Object.freeze({
    projection: ['session-utils-projection-BIPMXJtA.mjs', 'i', 'd5d308aa1411bb412a1f8ef7bbe0e3911e922f44eb66075d2c76e850567f33b0'],
    acpMeta: ['session-meta-readonly-BPVP3BTV.mjs', 'r', '3471a808e295fa6f5d37870ef98e80dd92750d9b808faecb8ffe8bc82fc913c7'],
    modelRef: ['plugin-sdk/model-session-runtime.js', 'resolveSessionModelRef', 'ed92612359c69890a4de48dabd5e29d7d221865c8379ac52fca052fa6265af57'],
    selectedModel: ['session-utils-model-selection-KtZ8ugXI.mjs', 'n', '6437f2e2a2dda144f3aa970a07f0b46b3ceaccdad263885947a3932dbd4a3454'],
  }),
  closure: Object.freeze({
    paths: Object.freeze([...TALK_CLOSURE_DECEMBER_13_A, ...TALK_CLOSURE_DECEMBER_13_B, ...TALK_CLOSURE_DECEMBER_13_C,
      ...TALK_CLOSURE_DECEMBER_13_D, ...TALK_CLOSURE_DECEMBER_13_E]),
    accepted: Object.freeze([
      // Stock npm openclaw@2026.12.13, parser audit of the entries.
      Object.freeze({ files: 2022, digest: 'f887e154b95a61219bf69cc1e02be1ae6003c5755e678fb6bb77d39e7632c849' }),
      // The 2026.12.13 core publisher on stock.
      Object.freeze({ files: 2022, digest: 'd898ea35eafb0ead71d5a08c9d1866b6b2f8518472a8d69c8e1615066d8cf38a' }),
      // Core plus the 2026.12.13 Talk publisher.
      Object.freeze({ files: 2022, digest: '6224a4fe4660e317645c9086ad4372cf70d15fb468abcbde6d1b5d83ea3a285e' }),
    ]),
  }),
  coreRouteRequired: true,
});
