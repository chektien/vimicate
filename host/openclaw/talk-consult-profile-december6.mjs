import { TALK_CLOSURE_DECEMBER_6_A } from './talk-closure-december6-a.mjs';
import { TALK_CLOSURE_DECEMBER_6_B } from './talk-closure-december6-b.mjs';
import { TALK_CLOSURE_DECEMBER_6_C } from './talk-closure-december6-c.mjs';
import { TALK_CLOSURE_DECEMBER_6_D } from './talk-closure-december6-d.mjs';
import { TALK_CLOSURE_DECEMBER_6_E } from './talk-closure-december6-e.mjs';

/**
 * The 2026.12.6 Talk route profile. See talk-consult-runtime-profiles.mjs for the contract.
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
 */
export const TALK_CONSULT_PROFILE_DECEMBER_6 = Object.freeze({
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
});
