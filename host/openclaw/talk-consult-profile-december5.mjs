import { TALK_CLOSURE_DECEMBER_5_A } from './talk-closure-december5-a.mjs';
import { TALK_CLOSURE_DECEMBER_5_B } from './talk-closure-december5-b.mjs';
import { TALK_CLOSURE_DECEMBER_5_C } from './talk-closure-december5-c.mjs';
import { TALK_CLOSURE_DECEMBER_5_D } from './talk-closure-december5-d.mjs';
import { TALK_CLOSURE_DECEMBER_5_E } from './talk-closure-december5-e.mjs';

/**
 * The 2026.12.5 Talk route profile. See talk-consult-runtime-profiles.mjs for the contract.
 *
 * In 2026.12.5 the closure keeps 1,967 paths. Against stock 12.4, 1,528 files
 * are byte identical, 410 are equal after chunk names are normalized and 29
 * have other changes. Those 29 include the #212899 reset kernel and the SQLite
 * entry store, which now clears a public share on reset. The digest pins all of
 * them, and the three entries are equal to 12.4 apart from chunk names
 * (`session-meta-readonly` keeps its 12.4 bytes). Stock, the 12.5 core
 * composition and core plus Talk each have their own accepted digest, measured
 * on the agent repo's 12.5 publishers.
 */
export const TALK_CONSULT_PROFILE_DECEMBER_5 = Object.freeze({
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
});
