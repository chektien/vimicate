import { TALK_CLOSURE_DECEMBER_3_A } from './talk-closure-december3-a.mjs';
import { TALK_CLOSURE_DECEMBER_3_B } from './talk-closure-december3-b.mjs';
import { TALK_CLOSURE_DECEMBER_3_C } from './talk-closure-december3-c.mjs';
import { TALK_CLOSURE_DECEMBER_3_D } from './talk-closure-december3-d.mjs';
import { TALK_CLOSURE_DECEMBER_3_E } from './talk-closure-december3-e.mjs';

/**
 * The 2026.12.3 Talk route profile. See talk-consult-runtime-profiles.mjs for the contract.
 *
 * 2026.12.3: the three entry bodies (`resolveGatewaySessionRuntimeProjection`,
 * `readAcpSessionMetaForEntryAsync`, `resolveSessionModelRef`) are byte-identical
 * to 11.11. `resolveEffectiveAgentRuntime` gains an optional `placementRuntime`
 * that only `chat.send` passes for a worker turn, so a describe projection and
 * this direct call still name one route. The closure of 1,967 paths reaches
 * `agent-consult-tool`, which the Talk publisher edits, so stock, the core
 * composition and core plus Talk each have their own accepted digest. A later
 * Talk or core change to any of these paths needs a re-pin.
 */
export const TALK_CONSULT_PROFILE_DECEMBER_3 = Object.freeze({
  entries: Object.freeze({
    projection: ['session-utils-projection-CXNj156y.mjs', 'i', 'e4311bc65e2f7e33023391104d61b1a99653f03aff480c8f6dcaef74cc67b5af'],
    acpMeta: ['session-meta-readonly-Dbdn_tzO.mjs', 'r', 'b02db7a4e1d851d469b7f448f3d19fbe722fccc9b18c30abb87987568e7ac491'],
    modelRef: ['plugin-sdk/model-session-runtime.js', 'resolveSessionModelRef', '986549dd793f93e830845c29fc1983668b4b75a564083cabdee3adad020cb230'],
  }),
  closure: Object.freeze({
    paths: Object.freeze([...TALK_CLOSURE_DECEMBER_3_A, ...TALK_CLOSURE_DECEMBER_3_B, ...TALK_CLOSURE_DECEMBER_3_C,
      ...TALK_CLOSURE_DECEMBER_3_D, ...TALK_CLOSURE_DECEMBER_3_E]),
    accepted: Object.freeze([
      // Stock npm openclaw@2026.12.3, parser audit of the three entries.
      Object.freeze({ files: 1967, digest: '6124c838d6b880f73c7a39c9b3c3f2edb4baec9864f290133bb68fc875591761' }),
      // The 12.3 core composition (candidate r3). It changes admitted-run-context only.
      Object.freeze({ files: 1967, digest: 'af4b13165e6af757edd6ae085d399f8544e3a1acede125424ca7d3ec03992232' }),
      // Core plus the six-owner 12.3 Talk publisher, which also changes agent-consult-tool.
      Object.freeze({ files: 1967, digest: 'ade7bdc9bdfe88a9d2130db4af719ac43286085aa7181000b32ce5bf15b86451' }),
    ]),
  }),
  coreRouteRequired: true,
});
