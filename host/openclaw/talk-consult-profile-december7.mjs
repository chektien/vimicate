import { TALK_CLOSURE_DECEMBER_7_A } from './talk-closure-december7-a.mjs';
import { TALK_CLOSURE_DECEMBER_7_B } from './talk-closure-december7-b.mjs';
import { TALK_CLOSURE_DECEMBER_7_C } from './talk-closure-december7-c.mjs';
import { TALK_CLOSURE_DECEMBER_7_D } from './talk-closure-december7-d.mjs';
import { TALK_CLOSURE_DECEMBER_7_E } from './talk-closure-december7-e.mjs';

/**
 * The 2026.12.7 Talk route profile. See talk-consult-runtime-profiles.mjs for the contract.
 *
 * 2026.12.7 keeps the four entries equal to 12.6 apart from chunk names, and
 * `plugin-sdk/model-session-runtime.js` only renames its chunk imports. The
 * closure has 1,977 paths. The consult owner and the core's admitted run context
 * are inside it, so the core composition and core plus Talk need their own
 * digests. Stock, the agent repo's core publisher and core plus Talk each have
 * one. Live Voice takes the core route on the 12.7 core-route owners, and any
 * other tree only through the stock session route
 * (`TALK_CONSULT_STOCK_ROUTE_PROFILES`).
 */
export const TALK_CONSULT_PROFILE_DECEMBER_7 = Object.freeze({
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
});
