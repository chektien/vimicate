import { TALK_CLOSURE_NOVEMBER_11_A } from './talk-closure-november11-a.mjs';
import { TALK_CLOSURE_NOVEMBER_11_B } from './talk-closure-november11-b.mjs';
import { TALK_CLOSURE_NOVEMBER_11_C } from './talk-closure-november11-c.mjs';
import { TALK_CLOSURE_NOVEMBER_11_D } from './talk-closure-november11-d.mjs';

/**
 * The 2026.11.11 Talk route profile. See talk-consult-runtime-profiles.mjs for the contract.
 *
 * 2026.11.11: the entries keep their 11.7 functions and exports. The new
 * `runtimeResolution` argument that session rows pass is a per-request memo
 * (`session-runtime-resolution-CDkuJZmv.mjs`) over the same
 * `resolveCurrentSessionAgentRuntimeMetadata` and effective-runtime owners. Its
 * cache key omits the session key, which the owners ignore under the prepared
 * agent scope both paths use (`model-runtime-policy-C-9JqdiW.mjs`), so the
 * direct call names the route `sessions.describe` reports. The stock and
 * integrated cores have separate accepted digests of those same 1,885 paths.
 */
export const TALK_CONSULT_PROFILE_NOVEMBER_11 = Object.freeze({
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
});
