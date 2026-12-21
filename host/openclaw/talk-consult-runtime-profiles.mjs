import { TALK_CONSULT_PROFILE_NOVEMBER_7 } from './talk-consult-profile-november7.mjs';
import { TALK_CONSULT_PROFILE_NOVEMBER_11 } from './talk-consult-profile-november11.mjs';
import { TALK_CONSULT_PROFILE_DECEMBER_3 } from './talk-consult-profile-december3.mjs';
import { TALK_CONSULT_PROFILE_DECEMBER_4 } from './talk-consult-profile-december4.mjs';
import { TALK_CONSULT_PROFILE_DECEMBER_5 } from './talk-consult-profile-december5.mjs';
import { TALK_CONSULT_PROFILE_DECEMBER_6 } from './talk-consult-profile-december6.mjs';
import { TALK_CONSULT_PROFILE_DECEMBER_7 } from './talk-consult-profile-december7.mjs';
import { TALK_CONSULT_PROFILE_DECEMBER_10 } from './talk-consult-profile-december10.mjs';
import { TALK_CONSULT_PROFILE_DECEMBER_11 } from './talk-consult-profile-december11.mjs';
import { TALK_CONSULT_PROFILE_DECEMBER_13 } from './talk-consult-profile-december13.mjs';
import { TALK_CONSULT_PROFILE_DECEMBER_14 } from './talk-consult-profile-december14.mjs';
import { TALK_CONSULT_PROFILE_DECEMBER_15 } from './talk-consult-profile-december15.mjs';

/**
 * The exact owners `sessions.describe` uses to report a session's model and
 * runtime, reached the audited way. `agentRuntime` on a described row is
 * `resolveGatewaySessionRuntimeProjection` over the entry, its
 * `resolveSessionModelRef` selection and its published ACP metadata. The Talk
 * consult route guard computes the same projection so the app and the gate
 * name one route.
 *
 * The boundary is each entry's whole static relative import closure, pinned
 * as a file count and one digest of the sorted name/hash list. Minified
 * releases also pin the paths from a parser audit, not the legacy line scanner.
 * Each entry has its own hash. Dynamic imports run
 * lazily and are outside it. Any version, hash, closure or export difference
 * refuses to load, and the guard then blocks every Talk consult.
 *
 * A parser-audited profile may list `accepted` closures over one path set, one
 * per audited composition of the same release. Each is an exact digest of the
 * sorted name/hash list, so accepting a composed tree never widens the stock
 * one. `coreRouteRequired` marks a release whose stock Talk path was never
 * audited for the plugin's own hook guard: there Live Voice runs only on an
 * exact core-route profile and is refused otherwise, whatever the hook grant.
 *
 * From 2026.12.5 the `selectedModel` entry is the session row's own selector
 * (`resolveSessionSelectedModelRefAsync`), which `sessions.describe` calls with
 * a reader of the stored parent. A child without its own override then reports
 * the parent's stored override, as the row does, where `resolveSessionModelRef`
 * saw only the agent default. The selector is inside both pinned closures, so
 * no digest moves, and neither 12.5 publisher changes it.
 *
 * Each release's profile and its review notes live in their own
 * `talk-consult-profile-<release>.mjs` file, which this index lists in order.
 */
export const TALK_CONSULT_RUNTIME_PROFILES = Object.freeze({
  '2026.11.7': TALK_CONSULT_PROFILE_NOVEMBER_7,
  '2026.11.11': TALK_CONSULT_PROFILE_NOVEMBER_11,
  '2026.12.3': TALK_CONSULT_PROFILE_DECEMBER_3,
  '2026.12.4': TALK_CONSULT_PROFILE_DECEMBER_4,
  '2026.12.5': TALK_CONSULT_PROFILE_DECEMBER_5,
  '2026.12.6': TALK_CONSULT_PROFILE_DECEMBER_6,
  '2026.12.7': TALK_CONSULT_PROFILE_DECEMBER_7,
  '2026.12.10': TALK_CONSULT_PROFILE_DECEMBER_10,
  '2026.12.11': TALK_CONSULT_PROFILE_DECEMBER_11,
  '2026.12.13': TALK_CONSULT_PROFILE_DECEMBER_13,
  '2026.12.14': TALK_CONSULT_PROFILE_DECEMBER_14,
  '2026.12.15': TALK_CONSULT_PROFILE_DECEMBER_15,
});
