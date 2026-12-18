import { TALK_CLOSURE_DECEMBER_4_A } from './talk-closure-december4-a.mjs';
import { TALK_CLOSURE_DECEMBER_4_B } from './talk-closure-december4-b.mjs';
import { TALK_CLOSURE_DECEMBER_4_C } from './talk-closure-december4-c.mjs';
import { TALK_CLOSURE_DECEMBER_4_D } from './talk-closure-december4-d.mjs';
import { TALK_CLOSURE_DECEMBER_4_E } from './talk-closure-december4-e.mjs';

/**
 * The 2026.12.4 Talk route profile. See talk-consult-runtime-profiles.mjs for the contract.
 *
 * In 2026.12.4 the entries and every top-level function of the route owners
 * (`thinking-runtime`, `agent-runtime-metadata`, `session-model-ref`) are equal
 * to 12.3 apart from chunk names, over the same 1,967 paths. The core changes
 * `admitted-run-context` and the Talk publisher `agent-consult-tool`, so each
 * composition again has its own digest. 12.4 also admits the realtime and
 * transcription model against the caller's operator model policy (#212347) in
 * the Talk handlers, before a session starts. That is not the consult route,
 * which this profile resolves, and the pinned 12.4 handlers owner carries it.
 */
export const TALK_CONSULT_PROFILE_DECEMBER_4 = Object.freeze({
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
});
