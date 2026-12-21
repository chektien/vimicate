export const VIMICATE_PLUGIN_ID = 'vimicate-history-family';

/**
 * Releases whose plugin activation owner was read for this checker. Its rules for this
 * path are the same in all twelve: npm 2026.11.7 `config-state-DV4F9ZGi.mjs`, 2026.11.11
 * `config-state-DH-oBLcG.mjs`, 2026.12.3 `config-state-B2xuaIus.mjs`, 2026.12.4
 * `config-state-Tu_yoELc.mjs` (every function equal to 12.3 apart from chunk names) and
 * 2026.12.5 `config-state-DWEiAm77.mjs` (equal to 12.4 apart from chunk names) and 2026.12.6
 * `config-state-BQi3kGXZ.mjs` (only the context engine owner lookup changed) and 2026.12.7
 * `config-state-Btt1vMXX.mjs` (equal to 12.6 apart from chunk names) and 2026.12.10
 * `config-state-DUK-p8MZ.mjs` (equal to 12.7 apart from chunk and minified names) and 2026.12.11
 * `config-state-DlVTpBsr.mjs` (equal to 12.10 apart from chunk names) and 2026.12.13
 * `config-state-BTIzOqs2.mjs` (the same statements as 12.11 with other import letters), 2026.12.14
 * `config-state-CujJFdZf.mjs` (the same statements as 12.13) and 2026.12.15
 * `config-state-qxINDpz8.mjs` (equal to 12.14 apart from chunk names). The last eleven lie inside the audited host closure, so a candidate that passes the boundary check carries exactly these bytes.
 */
export const ACTIVATION_AUDITED_RUNTIMES = Object.freeze(['2026.11.7', '2026.11.11', '2026.12.3', '2026.12.4', '2026.12.5', '2026.12.6', '2026.12.7', '2026.12.10', '2026.12.11', '2026.12.13', '2026.12.14', '2026.12.15']);

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const trimmed = value => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
// `normalizePluginPolicyId` after the built-in alias table, which names no Vimicate ID.
const policyId = value => trimmed(value)?.toLowerCase();
const policyList = value => (Array.isArray(value) ? value.map(policyId).filter(Boolean) : []);

/**
 * Whether OpenClaw's loader would activate a Vimicate build found on an explicit
 * `plugins.load.paths` entry, read from configuration alone. This follows
 * `normalizePluginsConfigWithResolverCore` and `resolvePluginActivationStateShared` for a
 * candidate of origin `config` whose manifest declares no channels and no kind, in the
 * loader's order.
 *
 * 1. `plugins.enabled` falsy (absent means true) gives "plugins disabled".
 * 2. The ID in `plugins.deny` gives "blocked by denylist".
 * 3. The entry's `enabled: false` gives "disabled in config".
 * 4. A memory or context-engine slot naming the plugin would enable it ahead of the
 *    allowlist. Vimicate fills neither slot, so such a configuration is refused here
 *    rather than modelled.
 * 5. A nonempty `plugins.allow` without the ID gives "not in allowlist".
 * 6. Otherwise it is enabled. A non-bundled plugin with no entry is enabled by default.
 *
 * IDs are trimmed and lowercased as the loader does. The loader merges entry keys that
 * normalise to one ID, which the plugin's own grant check (an exact key) does not, so more
 * than one such key is refused as ambiguous.
 */
export function resolveVimicateActivation(config) {
  const plugins = isRecord(config?.plugins) ? config.plugins : {};
  const keys = isRecord(plugins.entries) ? Object.keys(plugins.entries).filter(key => policyId(key) === VIMICATE_PLUGIN_ID) : [];
  if (keys.length > 1) throw new Error(`OpenClaw configuration has ${keys.length} entries for the Vimicate plugin (${keys.join(', ')}); keep exactly one`);
  const raw = keys.length ? plugins.entries[keys[0]] : undefined;
  const entry = isRecord(raw) ? raw : raw === undefined ? undefined : {};
  const entryEnabled = typeof entry?.enabled === 'boolean' ? entry.enabled : undefined;
  const slots = isRecord(plugins.slots) ? plugins.slots : {};
  for (const slot of ['memory', 'contextEngine']) {
    if (policyId(slots[slot]) === VIMICATE_PLUGIN_ID) throw new Error(`plugins.slots.${slot} names the Vimicate plugin, which fills no slot; remove it before checking`);
  }
  // `normalizePluginEntries` keeps `config` from a record entry as is, so it is what the loader validates.
  const state = { entry: entry !== undefined, entryEnabled, config: isRecord(raw) && 'config' in raw ? raw.config : undefined,
    grant: keys[0] === VIMICATE_PLUGIN_ID && entry?.hooks?.allowConversationAccess === true };
  const allow = policyList(plugins.allow);
  if (!(plugins.enabled ?? true)) return { ...state, enabled: false, reason: 'plugins disabled' };
  if (policyList(plugins.deny).includes(VIMICATE_PLUGIN_ID)) return { ...state, enabled: false, reason: 'blocked by denylist' };
  if (entryEnabled === false) return { ...state, enabled: false, reason: 'disabled in config' };
  if (allow.length > 0 && !allow.includes(VIMICATE_PLUGIN_ID)) return { ...state, enabled: false, reason: 'not in allowlist' };
  return { ...state, enabled: true, reason: entryEnabled === true ? 'enabled in config' : allow.length > 0 ? 'selected in allowlist' : 'enabled by default' };
}

/** `plugins.load.paths` as the loader normalises it: strings only, trimmed, nonempty. */
export function configuredLoadPaths(config) {
  const paths = config?.plugins?.load?.paths;
  return Array.isArray(paths) ? paths.map(trimmed).filter(Boolean) : [];
}
