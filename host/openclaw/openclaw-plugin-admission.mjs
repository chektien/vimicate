import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { createProjectFiles } from './project-files.mjs';

/**
 * The five integration paths. `registerVimicateSqliteGateway` refuses to register unless each is
 * an absolute path, and the build's manifest declares them as required nonempty strings.
 */
export const VIMICATE_CONFIG_FIELDS = Object.freeze(['packageRoot', 'stateDir', 'vimicateDir', 'manifestPath', 'secretPath']);
export const VIMICATE_CONFIG_SCHEMA = Object.freeze({ type: 'object', additionalProperties: false,
  required: VIMICATE_CONFIG_FIELDS,
  properties: Object.freeze(Object.fromEntries(VIMICATE_CONFIG_FIELDS.map(name => [name, Object.freeze({ type: 'string', minLength: 1 })]))) });

/** The extension entry every Vimicate build declares, and the only one the checker verifies. */
export const VIMICATE_PLUGIN_ENTRY = './index.mjs';
/** The generated plugin entry. The builder writes exactly these bytes. */
export const VIMICATE_PLUGIN_INDEX = `import { registerVimicateSqliteGateway } from './sqlite-gateway-plugin.mjs';
export default { id: 'vimicate-history-family', name: 'Vimicate integration',
  register(api) { registerVimicateSqliteGateway(api, api.pluginConfig); } };
`;
/**
 * The payload files whose code decides whether `register` succeeds for a valid config. The checker
 * models them from this checkout, so a build whose copies differ cannot be vouched for.
 */
export const REGISTRATION_SOURCES = Object.freeze(['index.mjs', 'sqlite-gateway-plugin.mjs', 'project-files.mjs',
  'project-file-primitives.mjs', 'vimicate-narration-plugin-runtime.mjs']);

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const inside = (root, target) => {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
};
const posixMode = mode => (mode & 0o777).toString(8).padStart(3, '0');
const currentUid = () => (process.platform === 'win32' || typeof process.getuid !== 'function' ? null : process.getuid());
// The loader's `normalizeOptionalString`: a trimmed nonempty string, otherwise nothing.
const optionalString = value => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
const TYPESCRIPT_ENTRY = /\.(?:ts|tsx|mts|cts)$/iu;
const notCanonical = detail => new Error(`Selected Vimicate build does not declare the verified extension entry ${VIMICATE_PLUGIN_ENTRY} (${detail}), so OpenClaw would load code this checkout did not verify; rebuild it`);

/**
 * The extension entry OpenClaw would load from this build, resolved from the `package.json` fields
 * the loader reads and in its order (`discoverPluginDirectory`, `resolvePackageExtensionEntries`,
 * `resolvePackageSetupSource` and `resolvePackageRuntimeExtensions`, identical in npm 2026.11.7,
 * 2026.11.11, 2026.12.3, 2026.12.4, 2026.12.5, 2026.12.6, 2026.12.7, 2026.12.10 and 2026.12.11.
 * 2026.12.13, 2026.12.14 and 2026.12.15 keep the order and the outcomes and only report an unreadable path separately). A declaration the loader rejects returns its diagnostic. Any branch that
 * would select something other than one declared JavaScript entry is not followed and throws, as
 * does an entry that resolves anywhere but this build's own `index.mjs`.
 */
function declaredEntry(metadata) {
  const openclaw = isRecord(metadata) ? metadata.openclaw : undefined;
  // Without a declaration the loader falls back to bundle manifests or the first of index.ts, index.js, index.mjs and index.cjs.
  if (openclaw === undefined || openclaw === null) throw notCanonical('package.json declares no openclaw extensions');
  if (!isRecord(openclaw)) return { refusal: 'package.json openclaw must be an object' };
  // The plugin API range can skip discovery before extensions are read.
  if (Object.hasOwn(openclaw, 'compat')) throw notCanonical('package.json declares openclaw.compat');
  const { extensions } = openclaw;
  if (extensions === undefined || extensions === null) throw notCanonical('package.json declares no openclaw extensions');
  if (!Array.isArray(extensions)) return { refusal: 'package.json openclaw.extensions must be an array' };
  const entries = [];
  for (const [index, value] of extensions.entries()) {
    const entry = optionalString(value);
    if (!entry) return { refusal: `package.json openclaw.extensions[${index}] must be a non-empty string` };
    entries.push(entry);
  }
  if (entries.length === 0) return { refusal: 'package.json openclaw.extensions is empty' };
  // A setup entry or a runtime extension replaces what is loaded, and several entries are several plugins.
  for (const key of ['setupEntry', 'runtimeSetupEntry', 'runtimeExtensions']) {
    if (Object.hasOwn(openclaw, key)) throw notCanonical(`package.json declares openclaw.${key}`);
  }
  if (entries.length !== 1) throw notCanonical(`package.json declares ${entries.length} extension entries`);
  // For a configured path the loader prefers compiled output over a TypeScript entry.
  if (TYPESCRIPT_ENTRY.test(entries[0])) throw notCanonical(`declared entry ${entries[0]} is TypeScript`);
  return { entry: entries[0] };
}

/**
 * The checks OpenClaw's discovery applies to a `plugins.load.paths` directory before it admits the
 * candidate (`resolvePackageEntrySource`, `checkSourceEscapesRoot` and `checkPathStatAndPermissions`
 * from `addCandidate`, identical in npm 2026.11.7, 2026.11.11, 2026.12.3, 2026.12.4, 2026.12.5, 2026.12.6, 2026.12.7, 2026.12.10 and 2026.12.11. 2026.12.13,
 * 2026.12.14 and 2026.12.15 also accept another owner inside a trusted Nix store root, which this check still refuses). It opens the extension
 * entry inside the plugin root, rejecting symbolic links and hard links. It then refuses an entry
 * whose real path leaves the root, and for the root and the entry an unreadable path, a
 * world-writable mode or an owner other than the Gateway's user or root. `package.json` and
 * `openclaw.plugin.json` are opened the same way, and the artifact integrity check already refuses
 * any payload file that is not a single-link regular file. `uid` is the Gateway's user, which is
 * this process's user when the checker runs as that user. Reads metadata only.
 * The entry is resolved as the loader resolves it (`declaredEntry`), and admission also requires it
 * to be this build's own `index.mjs`, whose bytes the caller verifies against this checkout.
 * Returns the loader's refusal message, or undefined when discovery would admit the build.
 */
export async function loaderPathRefusal(buildDir, { uid = currentUid() } = {}) {
  const root = await fs.realpath(buildDir);
  const metadata = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const declared = declaredEntry(metadata);
  if (declared.refusal) return declared.refusal;
  const entryPath = declared.entry;
  const entry = path.resolve(root, entryPath);
  // The loader refuses an entry outside the package directory, whether or not it exists, as declared.
  if (!inside(root, entry)) return `extension entry escapes package directory: ${entryPath}`;
  const entryStat = await fs.lstat(entry).catch(() => undefined);
  // The loader names a missing entry by its normalized relative path and an unsafe one as declared.
  if (!entryStat) return `extension entry not found: ${path.relative(root, entry).replaceAll(path.sep, '/')}`;
  if (!entryStat.isFile() || entryStat.nlink !== 1) return `extension entry escapes package directory: ${entryPath}`;
  const realEntry = await fs.realpath(entry);
  if (!inside(root, realEntry)) return `blocked plugin candidate: source escapes plugin root (${entry} -> ${realEntry}; root=${root})`;
  for (const target of [root, entry]) {
    const stat = await fs.stat(target).catch(() => undefined);
    if (!stat) return `blocked plugin candidate: cannot stat path (${target})`;
    if (stat.mode & 0o002) return `blocked plugin candidate: world-writable path (${target}, mode=${posixMode(stat.mode)})`;
    if (uid !== null && stat.uid !== uid && stat.uid !== 0) {
      return `blocked plugin candidate: suspicious ownership (${target}, uid=${stat.uid}, expected uid=${uid} or root)`;
    }
  }
  // The loader would load this entry. Only the canonical one is verified against this checkout.
  if (entry !== path.join(root, 'index.mjs')) throw notCanonical(`it declares ${entryPath}`);
  return undefined;
}

/**
 * The loader's `prepareRuntimePluginConfig` validation of the effective entry's `config` against
 * the selected manifest's schema, then the plugin's own registration guard. The value is the
 * normalized entry's `config` (absent or null become `{}`), and the error texts follow the
 * release validator for this schema (`loader-shared` and `schema-validator` are equal in 12.3 and
 * 12.4 apart from chunk names). Any other schema is refused rather than guessed.
 * The caller must first establish that the build's `REGISTRATION_SOURCES` are this checkout's.
 * Returns the reason registration would not happen, or undefined.
 */
export function vimicateConfigRefusal(manifest, config) {
  if (!manifest?.configSchema) return 'missing config schema';
  if (!isDeepStrictEqual(JSON.parse(JSON.stringify(manifest.configSchema)), JSON.parse(JSON.stringify(VIMICATE_CONFIG_SCHEMA)))) {
    throw new Error('Selected Vimicate build declares a configuration schema this checkout cannot evaluate; check it with the checkout that built it');
  }
  const value = config ?? {};
  if (!isRecord(value)) return 'invalid config: <root>: must be object';
  const errors = VIMICATE_CONFIG_FIELDS.filter(name => !Object.hasOwn(value, name)).map(name => `${name}: must have required property '${name}'`);
  const extra = Object.keys(value).filter(name => !VIMICATE_CONFIG_FIELDS.includes(name));
  if (extra.length) errors.push(`<root>: must not have additional properties: ${extra.map(name => JSON.stringify(name)).join(', ')}`);
  for (const name of VIMICATE_CONFIG_FIELDS.filter(name => Object.hasOwn(value, name))) {
    if (typeof value[name] !== 'string') errors.push(`${name}: must be string`);
    else if (value[name].length < 1) errors.push(`${name}: must not have fewer than 1 characters`);
  }
  if (errors.length) return `invalid config: ${errors.join(', ')}`;
  // `registerVimicateSqliteGateway` throws before registering anything.
  if (VIMICATE_CONFIG_FIELDS.some(name => !path.isAbsolute(value[name]))) return 'registration would fail: explicit absolute gateway integration paths required';
  // During registration it opens the fixed registry directory, which must exist, be its own real
  // path and belong to the Gateway's user. This runs that same check, which opens and closes it.
  try { createProjectFiles({ vimicateDir: value.vimicateDir }); }
  catch (error) { return `registration would fail: ${error.message}`; }
  return undefined;
}
