# OpenClaw integration

This directory contains Vimicate's host-side OpenClaw plugin, its build tools
and tests. It connects the Vimicate agent surface to the Gateway, providing
project discovery, session history, progress updates and project-file access. OpenClaw remains responsible
for running the agent and storing its transcripts.

OpenClaw itself is installed separately. Cloning this repository or starting
the app does not install or activate the plugin.

## Install and connect

Follow the [contributor setup guide](../../docs/CONTRIBUTOR_SETUP.md#prepare-an-independent-stock-host)
to install OpenClaw, prepare the plugin in a new state directory, start a
Gateway and pair the app. The recipe targets stock `openclaw@2026.12.10`, with
stock 2026.12.7 also supported. It does not need existing history or another
installation's configuration.

`prepare-contributor-host.mjs` takes three absolute paths.

```sh
node host/openclaw/prepare-contributor-host.mjs \
  /absolute/path/to/openclaw-package \
  /absolute/path/to/new-prepared-directory \
  /absolute/path/to/project
```

Run from the repository root. The package and project directories must exist,
as must the destination's parent directory. The destination itself must be new.
Use the setup guide's environment variables for a complete copyable example.

The command builds the plugin, registers an Example project, creates fresh
private history metadata and writes a configuration fragment. It prints the
resulting paths. It does not modify the installed package, merge a live
configuration or start a Gateway. Keep generated state and credentials outside
the source checkout.

## Find the implementation

| File | Responsibility |
| --- | --- |
| `sqlite-gateway-plugin.mjs` | Composes the project, history, progress and file APIs |
| `prepare-contributor-host.mjs` | Prepares a new standalone host configuration |
| `build-sqlite-plugin.mjs` | Builds the installable plugin artifact |
| `sqlite-history-runtime.mjs` | Loads a compatible OpenClaw history runtime |
| `session-run-truth.mjs` | Validates session and run identity |
| `project-files.mjs` | Handles authorized project-file access |
| `session-billing.mjs` | Reads session billing state and optional Antigravity CLI (`agy`) quota |
| `history-proof.mjs` | Answers a per-session history completeness proof, so the app can skip a read whose result cannot have changed |
| `acp-file-link-proxy.mjs` | Optional ACP stdio proxy that rewrites `file:` Markdown citations to local paths |
| `talk-consult-route.mjs` | Keeps Live Voice consult work on the thread's own model, or refuses it, and stands down on a core or stock session route |
| `test-support/stock-talk-route-probe` | Runs one OpenClaw package's own Talk consult code in a sandbox, to check where a spoken request would run before a release is listed for the stock session route |

OpenClaw owns session generations, SQLite transcripts, resets and the run
lifecycle. The plugin does not keep a second transcript or use a JSONL fallback.
Its registry, import proof, history secret and bounded progress sidecar stay
in the selected private state directory.

Shared narration uses one owned Node worker for its file reads, whole-state
JSON validation, atomic writes and page snapshots. This keeps that work off
the Gateway event loop. The worker keeps the existing file authority checks
and data format. Read admission is bounded, a single coalesced health probe
and the serialized writer have reserved capacity, and service shutdown drains
admitted writes before terminating the worker. A terminal worker failure
removes narration readiness. A temporary read-capacity refusal does not.

The registry uses one set of verified native session generations for each
read. Concurrent reads with the same options share that work. The census
yields between batches of exact SQLite lookups so history and send requests
can make progress during a registry refresh.

## Compatibility

Runtime adapters verify exact package fingerprints before importing OpenClaw
internals. A version number alone is not enough. A newer or modified package
may be rejected until its compatibility is reviewed.

Session-scoped calls must identify a concrete session generation and pass the relevant
authority checks. Missing or changed identity must not fall back to the selected
project or another session. When extending compatibility, add a regression test
and check the actual package rather than weakening the fingerprint or identity
checks. Keep the plugin's integrity manifest aligned with its source.

## Test changes

From the repository root, run

```sh
node --test host/openclaw/*.test.mjs
```

These tests use synthetic files and sessions. Some installed-runtime checks
skip without a selected OpenClaw package. See
[package-dependent checks](../../CONTRIBUTING.md#run-checks) for those commands,
then use the [pairing checklist](../../docs/CONTRIBUTOR_SETUP.md#pair-and-check-a-complete-interaction)
to check your provider's behavior. See [known limitations](../../docs/KNOWN_LIMITATIONS.md)
for what still needs broader testing.

After a Gateway update, also run the opt-in live guard on a host whose
`openclaw` CLI reaches the Gateway.

```sh
VIMICATE_LIVE_INJECTED_CONTEXT_GUARD=1 \
  node --test host/openclaw/claude-cli-injected-context.test.mjs
```

It reads recent claude-cli session history without changing it and fails if a
user row starts with context the Gateway injects into a Claude CLI turn, such
as the resume notice. Failures name only a short sha256 digest of each session
key and the marker. The run is inconclusive and fails when no claude-cli session
or user row was covered or a response is malformed. Each Gateway call is killed
after 60 seconds. Without the variable the live check is skipped.

## Updating OpenClaw

Keep OpenClaw pinned to the version in the setup guide. Do not replace it with
`latest` or update a working installation in place just to try another version.
The repository includes a compatibility checker, not an automatic updater.

From the repository root, with the [host environment](../../docs/CONTRIBUTOR_SETUP.md#set-the-host-environment)
loaded, check the selected plugin against an exact target version.

```sh
node host/openclaw/check-update-compatibility.mjs \
  "$OPENCLAW_CONFIG_PATH" --tag 2026.12.10
```

This reads the Vimicate plugin's compatibility metadata and verifies its
artifact integrity. It does not install anything, change configuration,
restart the Gateway or prove that the target package will work.

The checker first decides whether OpenClaw would load the plugin at all, using
the loader's own activation rules (read from `config-state` in 2026.11.7,
2026.11.11, 2026.12.3 to 2026.12.7, 2026.12.10, 2026.12.11, 2026.12.13, 2026.12.14 and 2026.12.15, where they are the same). In
order, `plugins.enabled: false`, the ID in `plugins.deny`, the entry's `enabled: false` and a nonempty
`plugins.allow` without the ID each stop it from loading. Otherwise a build on
`plugins.load.paths` loads, with or without an entry. IDs are compared trimmed
and lowercased. A configuration with two entry keys for the plugin, or a memory
or context-engine slot naming it, is refused. `plugins.load.paths` entries must
be absolute, because OpenClaw resolves `~` and relative entries against its
own home and working directory.

An active plugin must then get through what the loader and the plugin check
before registration, with the loader's or the plugin's own refusal text.

- The entry point is resolved from `package.json` as the loader resolves it.
  It must be the single declared extension `./index.mjs`, with no setup entry,
  runtime extension or plugin API range, and its bytes must be this
  checkout's. A declaration the loader rejects gives the loader's text. Any
  other entry is refused, because OpenClaw would load code the checker did not
  verify.
- Discovery refuses a missing, symbolic-link or hard-linked entry point, an
  entry outside the build directory or whose real path leaves it, and a build
  directory or entry that is world-writable or owned by anyone other than the
  Gateway's user or root. Run the checker as the Gateway's user, since that is
  whose ID is compared.
- The entry's `config` (absent or `null` counts as `{}`) must match the
  selected build's manifest schema. That schema needs `packageRoot`,
  `stateDir`, `vimicateDir`, `manifestPath` and `secretPath` as nonempty
  strings and allows nothing else. A build with a different schema is refused
  rather than guessed at.
- The plugin then refuses any of the five that is not absolute. It also
  refuses a `vimicateDir` that does not exist, is not its own real path or does
  not belong to the Gateway's user. The checker runs that same check from this
  checkout, so the build's registration code must be this checkout's.

If OpenClaw would not register the plugin, the checker prints the reason and
checks nothing else. Add
`--require-history` (or `--require-live-voice`) when the update must keep
Vimicate working. Either flag then fails instead of skipping. Neither flag can
be used on a release whose activation rules were not read.

To check an unpacked candidate package before switching to it, add
`--package /absolute/path/to/candidate-openclaw`. The candidate must have the
exact target version, and its history and run-truth modules must match one
accepted composition for that release byte for byte. The checker only hashes
the candidate's files and never imports them. It also requires the selected
plugin build to carry this checkout's audited profiles, so run it from the
checkout that built the plugin. A locally modified package that no profile
accepts is refused here, before the Gateway restarts, rather than by the plugin
afterwards. A release with no audited history or run-truth profile is refused
rather than passed on zero hashes.

A named candidate must exist and have the target version even when OpenClaw
would not load the Vimicate plugin. In that case the checker says that the
candidate's boundary was not checked and never reports a boundary pass, and
`--require-live-voice` and `--require-history` fail.

With `--package`, the checker also reports whether the selected build will admit
Live Voice on that candidate (`Live Voice admitted: core-session-route`,
`Live Voice admitted: stock-session-route` or `Live Voice blocked: <reason>`).
Add `--require-live-voice` when the installation is meant to carry Live Voice.
The check then fails unless the candidate's Talk route closure is accepted and,
on 2026.11.11 and every later supported release, every core-route owner matches
or the release keeps the [stock session route](#stock-session-route). 2026.11.7 has no mandatory
core route. Its legacy closure is checked with the plugin's own static-import scan, still
without importing anything. Exact core owners report `core-session-route`.
Other accepted bytes report `plugin-hook-route` only with the hook grant below
and `hook-grant-missing` without it. The stock npm 2026.11.7 tree reports
`talk-closure-unaccepted`, as the plugin itself refuses it. Its 1,736 paths and
entry hashes match, but its digest differs from the pin, which was taken from an
installed 2026.11.7.

Stock 2026.11.11 to 2026.12.6 report `Live Voice blocked: core-route-unverified`.
Stock 2026.12.7 and 2026.12.10, the setup guide's releases, and stock
2026.12.11, 2026.12.13, 2026.12.14 and 2026.12.15 report `Live Voice admitted: stock-session-route`. See
[stock session route](#stock-session-route) and
[core-route compositions](#core-route-compositions).

When Vimicate documents support for another release, evaluate it in a new host
directory using that exact version. Keep your working installation and its
state intact. Run the [package-dependent tests](../../CONTRIBUTING.md#run-checks)
and the [interaction checklist](../../docs/CONTRIBUTOR_SETUP.md#pair-and-check-a-complete-interaction)
with your provider before switching. Back up your working configuration and
history before changing an installation that contains real conversations.

If compatibility or runtime fingerprint checks fail, stop and use the supported
version. Do not edit compatibility metadata or bypass the checks to force an
upgrade. The contributor setup creates fresh state and is not a history-migration
tool.

## Live Voice consult route

OpenClaw 2026.11.7 runs work that a Live Voice (Talk) conversation hands to the
agent without the thread's model or runtime, so it would run on the agent
default. The plugin's route guard has one enforcement point,
`before_model_resolve`, registered at the highest priority.

- A thread on the embedded `openclaw` runtime, with no pinned auth profile and
  no locked model selection, always gets its own provider and model for
  consult runs, with model fallback disabled.
- Every other case (for example `claude-cli`, `codex`, ACP, a pinned auth
  profile, a reset thread, or a guard that could not load) gets a reserved
  route, `vimicate-live-voice/blocked-<reason>`, that fails in model
  resolution before any provider is contacted. The voice model hears a
  generic failure, and the app shows the accurate reason. The thread's
  selection never changes.

The guard does not use `before_agent_run`. That hook would act only after model
resolution, and one enforcement point keeps the decision in one place. The
hook fails open in OpenClaw, so the handler never throws and the pinned
runtime loads at service start. Do not configure a `hooks.timeoutMs` for this
plugin, because a timed-out hook also fails open.

`vimicate.talk.route.read {sessionKey}` reports the same decision under
`delegation` and whether it is enforced under `enforcement`. Enforcement is
active only with the hook registered, the grant below configured, the pinned
runtime loaded, and the thread's model selection not locked (OpenClaw skips
model hooks for locked threads). The guard reads OpenClaw's own session
runtime projection, pinned by version, entry hashes and import-closure digest
in `talk-consult-runtime.mjs`.

### Stock session route

Since openclaw/openclaw#199379, whose merge is an ancestor of the v2026.12.7
tag, stock OpenClaw runs a Talk consult as a typed turn of the bound session.
The Gateway calls its agent command inside that session's turn with
`allowModelOverride: false`, so the consult uses the thread's provider, model,
runtime, pinned auth profile and fallback chain. The stock route probe ran
the shipped Talk code in a sandbox against stand-in providers through both
the session runtime and the host consult runner. It covered stock 2026.12.7
and 2026.12.10 on 13 December, 2026.12.11 on 14 December, 2026.12.13 on
17 December, 2026.12.14 on 18 December and 2026.12.15 on 19 December 2026.
The default, pinned
embedded, auth-pinned, Claude CLI and Codex-runtime threads each ran on their
own route, and nothing fell back to the agent default. The Codex case checked
runtime selection only, with no Codex app-server loaded. The probe does not
cover ACP-bound threads, because the plugin refuses Live Voice on them.

`TALK_CONSULT_STOCK_ROUTE_PROFILES` lists the releases checked that way with
their Talk route owner. The plugin recognises a stock session route only on a
listed release, and only while that owner keeps the audited shape
(`talkConsultStockRouteShape`), never by version alone. The shape needs one
session runtime that reads the agent, session key and session id from its
prepared target and never rebinds them. It makes one `withSessionTurn` call for
those three, and inside that call's callback, and nowhere else, it calls the
agent command once with the same three, `allowModelOverride: false` and no
provider, model, runtime or auth profile of its own. The call's options must
be plain unique keys, with no spread and no quoted or computed key. The agent
command must come from the `agent-command` chunk and the turn from the
session-controller admission chunk. One host consult runner must hand that
runtime to the consult and run nothing else itself. It is a structural check,
not a digest, so the maintainer's Talk changes to the same owner keep it too.
Exact core-route owners still take precedence.

The shape check is a tripwire for a regressed or reshaped owner, not a proof.
It reads only the owner file, so it says nothing about the `agent-command` chunk
that honours `allowModelOverride` or the realtime harness that calls the
runtime, and it is not designed to resist a deliberate edit of the owner. On
an unmodified npm tree those files are the bytes the behavioural probe ran.

The check is bounded in time. It takes about 2 ms on a real owner. A runtime or
runner region over 32 KB is refused before any pattern scans it, a destructuring
binding list over 1 KB is refused rather than read, and every remaining scan
is linear. So a large crafted owner, up to the 8 MiB file limit, is refused or
read within about 20 ms and cannot stall the plugin's load.

On a stock session route the hook returns no override for consult runs, and
`route.read` reports `enforcement: { active: true, reason: "stock-session-route" }`
for embedded, CLI and harness threads, including those with a pinned auth
profile. For the remaining threads the read reports enforcement inactive and
the delegation reason, and the app refuses the whole call. An ACP-bound thread reports `acp-session`, a locked one
`model-selection-locked` and an unresolved one `unresolved`.

The isolated Gateway's `stock-talk` control seeds a thread bound to an ACP
agent, stored as OpenClaw stores the binding, and checks that the stock
Gateway itself projects it onto the ACP runtime and that `route.read` reports
`acp-session` with enforcement inactive. The refusal is a check the app makes
once, before a call starts. To list another
release, run the behavioural probe in `test-support/stock-talk-route-probe` on
its stock package (see the README there), add the release and its route owner
to the profile, and run the route, update and isolated Gateway tests on its
stock tree.

### Core-route compositions

A core that runs the consult as the thread's own turn changes this. The
profiles below name three kinds of tree for each release. **Stock** is the
unmodified npm package. **Core** and **core plus Talk** are the maintainer's
locally patched OpenClaw builds, the second with changes to the Talk route.
Those patches are not part of this repository, so a contributor can install
only the stock tree. The plugin recognises each composed tree by exact digest
so the maintainer's Gateway passes the same checks.

The 2026.11.7 core-route change is recognised only by the exact patched bytes
of its seven owners (`TALK_CONSULT_CORE_ROUTE_PROFILES`, exported from
`talk-consult-runtime.mjs`). Every profile pins exact owner hashes, and a
version number alone never qualifies. On such a core the hook returns no
override for consult runs, so the thread keeps its own model, runtime, auth
profile and fallback chain. `route.read` reports
`enforcement: { active: true, reason: "core-session-route" }`. Its
`delegation` is available for embedded, CLI (for example `claude-cli`) and
harness (for example `codex`) threads. It is not available for ACP threads,
which the core refuses (`runtime-unsupported`), or for model-selection-locked
threads (`model-selection-locked`).

Any other bytes, including stock 2026.11.7 and a patched owner with one
changed byte, keep the fail-closed guard above. Install this guard and the
core change together, and roll them back together.

2026.11.11 admits Live Voice only through its core route. Its profile pins
nine owners, and every one must match. Stock or mixed 11.11 owners refuse
every consult, and the read reports enforcement `runtime-unavailable` and
delegation `core-route-unverified`, whether or not the hook grant below is
configured. From 11.11 onwards the route guard neither needs nor honours that
grant. The 11.11 Talk runtime closure (1,885 files) accepts the stock tree and
the maintainer's composed tree, each by exact digest. Any other tree fails
closed.

2026.12.3 follows the same rule. Its core route has six owners, and all six
must match. The Talk runtime closure (1,967 files) contains one of them,
`agent-consult-tool`, so stock, core and core plus Talk each have their own
accepted digest. A later change to a Talk route owner needs a re-pin of this
closure, the six core-route hashes and the host read closure. A change to a
core owner inside the host read closure needs a re-pin of its core and core
plus Talk digests.

2026.12.4 follows the 12.3 rule with six owners, four of which keep their 12.3
names and bytes. The Talk runtime closure again has 1,967 files with
`agent-consult-tool` inside, and the host read closure has 4,153. Each has
three accepted digests (stock, core, core plus Talk). A later change to a core
or Talk owner inside either closure needs a re-pin. The host read closure was
checked against measured reach on isolated 12.4 Gateways. That covers the
modules the measured read scenarios executed above a no-op baseline in every
sample, with worker calls summed per pool. It does not prove that every module
a read can execute is pinned. Main-thread modules seen in only some samples are
reported but not asserted.
12.4 also checks the realtime and transcription model against the caller's
operator model policy before a Talk session starts (#212347). That happens in
the Talk handlers, which the core route pins, and not on the consult route the
plugin resolves. A caller whose role policy denies the Talk model gets
`FORBIDDEN` from the Gateway before Live Voice starts.

2026.12.5 maps the 12.4 host read closure and Talk runtime closure file for
file (4,153 and 1,967 paths). Each again has three accepted digests (stock,
core, core plus Talk). The core route has six owners. Four keep their 12.4
names and bytes, and the handlers owner keeps the #212347 model admission.
Stock and core only refuse Live Voice as `core-route-unverified`. The host read
closure was checked against measured reach on an isolated stock 12.5 Gateway in
the same way as 12.4. 12.5 also ends a session's public sharing when it is
reset (#212899). The isolated Gateway publishes the family session whose
archives were seeded, resets it and checks that the share is gone, that the old
generation and its token are refused, and that the census, the archived rows,
run truth, billing and the registry follow the new generation.

2026.12.6 is a rewrite release. Its host read closure (4,254 paths) is the
parser audit of the 12.5 roots mapped to their 12.6 owners, plus the 118-byte
re-export through which the stock prewarm loads the session row projection.
It accepts three digests (stock, core, core plus Talk). The 12.6 Talk route
profile (1,979 paths) accepts the same three compositions. Live Voice needs all
six 12.6 core-route owners, which only core plus Talk carries. Stock and core
only report `Live Voice blocked: core-route-unverified`, and
`--require-live-voice` fails on them. 12.6 rewrote the chat history page owner,
but the plugin's offset reads still reach the same kernel and keep every export
it binds, so the adapter is unchanged. 12.6 `sessions.describe` no longer
returns `sessionStartedAt`. The plugin never read it there, and the isolated
Gateway now takes the native start time from the stored entry.

2026.12.7 is a small release next to 12.6. Its host read closure (4,255 paths)
is the parser audit of the 12.6 roots, each mapped to the one 12.7 chunk of its
stem with the same top-level functions, and the prewarm's projection re-export
stays a measured root. The five bound history owners are equal to 12.6 apart
from chunk names, so the adapter is unchanged. The host read closure accepts
five digests, stock plus two successive generations of the core composition,
each with and without the Talk changes. The 12.7 Talk route profile (1,977
paths) keeps the four entries equal to 12.6 apart from chunk names and accepts
stock, core and core plus Talk. As on 12.6, only core plus Talk carries all six
core-route owners. Stock and core only report
`Live Voice admitted: stock-session-route` (before the stock session route was
recognised they reported `core-route-unverified`). Plugin schema 22 adds the 12.7 files.
Plugin schema 23 adds `acp-identity.mjs`, the read-only `vimicate.acp.identity`
method that names a spawned ACP child's harness model from its ACP metadata and
the acpx run record bound to its current backend session. It is a stopgap for
openclaw/openclaw#218142, where OpenClaw reports an ACP child's parent model as
inherited. At each OpenClaw update, check whether that issue is fixed (an ACP child
row reports its own `acp-*` model without `inherited`). If it is, retire the method
and the app's `useAcpChildIdentities` overlay, because the app already prefers the
Gateway's own `acp-*` model. It also adds
`question-context-order.mjs`, a `before_tool_call` hook on `ask_user` that refuses
a question card once per turn when the turn has not yet shown its decision context
as visible text, then allows the retry. The text is read from the agent event
stream and kept only in memory for runs in progress.

2026.12.10 (4,283 paths, Talk 2,011) maps the 12.7 roots the same way, with its
review in `runtime-closure-december10.mjs`. The host read closure and the Talk
route profile each accept stock, core and core plus Talk. Live Voice again needs
all six core-route owners for `core-session-route`, which only core plus Talk
carries. A fresh stock `openclaw@2026.12.10` install passes `--require-history`
and `--require-live-voice` and reports `Live Voice admitted: stock-session-route`.
Core only keeps the stock Talk owner, so it reports the same. On 13 December
2026 the behavioural probe ran on the 12.10 core-only tree with the same
result as stock, so the plugin's stock policy is the right one there. The same
conclusion for 12.7 core only rests on reading its code. Plugin schema 25 adds it.

2026.12.11 (4,282 paths, Talk 2,012) maps the 12.10 roots one to one, with its
review in `runtime-closure-december11.mjs`. Stock, the 12.11 core publisher's
tree and core plus its Talk publisher are accepted, and core plus Talk carries
the 12.11 core route (`core-session-route`). A fresh stock
`openclaw@2026.12.11` install passes `--require-history` and
`--require-live-voice` and reports `Live Voice admitted: stock-session-route`.
Stock 12.11 keeps the 12.10 GPT-Live delegation controller and capability
catalog byte for byte, so its Talk publisher carries the launch acknowledgment
layer. The 12.11 composed step accepts only those two outputs, the ones without
the spoken launch note, one hash each. Plugin schema 26 adds it.

2026.12.13 (4,326 paths, Talk 2,022) maps the 12.11 roots one to one, with its
review in `runtime-closure-december13.mjs`. It is cut from newer main than 12.11,
so 753 of its paths hold changed statements, and the owners that history, run
truth, billing, the history proof and the Talk route depend on were read for
meaning. Stock, the 12.13 core publisher's tree and core plus its Talk publisher
are accepted, and core plus Talk carries the 12.13 core route
(`core-session-route`). Stock and core only report
`Live Voice admitted: stock-session-route`. The 12.13 composed step pins all five
Talk outputs, one hash each. Plugin schema 27 adds it and keeps every earlier
release's files, so one build serves 2026.12.11, 2026.12.13 and a rollback.

On 2026.12.13 a native ACP thread stores the tool calls and results of a
completed turn in the transcript, so history shows them as tool activity.

2026.12.14 (4,338 paths, Talk 2,027) maps the 12.13 roots one to one, with its
review in `runtime-closure-december14.mjs`. Of the 12.13 paths 2,004 keep their
bytes, 2,147 are equal apart from chunk names and 175 changed, and 83 of those
hold changed statements once moved code is set aside. The owners that history,
run truth, billing, the history proof and the Talk route depend on were read for
meaning. The history handler, the failure notice helpers and the four Talk entry
functions are unchanged. The stock session route probe passed on stock 12.14
with its route owner `handlers-Dzn8Ye2M.mjs`. The 12.14 composed step pins all
five Talk outputs, one hash each. Plugin schema 28 adds 12.14 and the per-release
Talk profile files, and keeps every earlier release's files, so one build serves
2026.12.13, 2026.12.14 and a rollback.

OpenClaw 2026.12.15 has 4,397 paths in the host closure and 2,051 in the
Talk closure. Schema 29 adds these profiles and keeps the 2026.12.14
profiles for rollback. The history reader still uses the same seven
functions. When reading a retained transcript, OpenClaw now leaves out
pending input and in-flight snapshots from the current session.

The stock Talk probe passed with `handlers-BTy0oT0k.mjs`. Stock and core
alone use the stock session route. The core route requires all five Talk
outputs and the matching agent command. Selecting an `acp-antigravity`
model directly on a regular chat leaves that chat eligible for Live Voice.
A thread bound to an ACP agent remains ineligible.

`talk-consult-runtime-profiles.mjs` is an index. Each release's Talk route
profile and its review notes are in `talk-consult-profile-<release>.mjs`, and
`audit-composed-release.mjs --apply` writes a release's Talk digests there.

`run-composed-check.mjs` is the final composed step of a release. It clones the
stock, core and core plus Talk trees into an empty scratch directory, runs
`audit-composed-release.mjs` (with `--apply` it writes the digests, the
core-route owners and the profile test's `PUBLISHED` block into this checkout),
runs the release profile, update and Talk tests on each composition, builds a
plugin from the checkout, runs the isolated Gateway on core plus Talk and ends
with `check-update-compatibility --require-history --require-live-voice`. Pass
`--core-audit` and `--talk-patch` to check the Gateway's pins against the core
audit and Talk manifest that produced the composed trees. Those inputs belong to
the maintainer's patched builds and are not included here. Run it in a clean
environment under a memory and time watchdog, and allow about 90 minutes.

```sh
env -i HOME=/absolute/path/to/scratch/home TMPDIR=/absolute/path/to/scratch/tmp PATH=/opt/homebrew/bin:/usr/bin:/bin \
  /absolute/path/to/watchdog -- node host/openclaw/run-composed-check.mjs --apply \
  --stock /absolute/path/to/stock --core /absolute/path/to/core \
  --core-talk /absolute/path/to/core-talk --core-audit /absolute/path/to/audit.json \
  --talk-patch /absolute/path/to/talk.json --scratch /absolute/path/to/empty-directory
```

### Hook grant

On 2026.11.7 the route guard runs only with conversation access granted in
the Gateway configuration. `prepare-contributor-host.mjs` writes the grant into
its fragment. For an existing host, merge it into the plugin's entry yourself.

```json
{ "plugins": { "entries": { "vimicate-history-family": {
  "hooks": { "allowConversationAccess": true } } } } }
```

Without it on 2026.11.7 the hook does not run, consult work keeps OpenClaw's
default route, and the route read reports `hook-grant-missing`. The app then
refuses to start a call. From 2026.11.11 onwards the route guard ignores the
grant, and Live Voice depends on the core route or the stock session route
instead. Leave the grant from the setup fragment in place.

## Remote project folders

The optional registry-owned `file-roots` section exposes read-only SSH folders
through the existing Files RPCs. Without it, a project uses its Gateway-local
`repo`. An explicit set replaces that fallback entirely.

```markdown
## Example
- id: example
- repo: ~/repos/example/
- file-roots:
  - repo@work-mac: ~/repos/example/
  - research@gateway: ~/repos/example-research/
```

`gateway` means the Gateway machine. Other host names must already be registered
SSH aliases with batch authentication and verified host keys. Clients cannot
supply arbitrary hosts or filesystem roots. Each project accepts one to sixteen
uniquely named roots. The first root is primary for repository-relative links.
Qualified links use paths such as `repo@work-mac/docs/guide.md`.

When every `repo` root of a project is on a host other than `gateway`, the app
names that machine in each prompt's project context and in a new thread's first
message, so an agent does not treat the missing local path as absence.

Files initially lists host-labelled folders without contacting their hosts.
Opening one sends the packaged read-only helper over SSH stdin. No remote agent,
mount or persistent helper is installed. Symlink confinement, type and byte
limits, unchanged-file checks and versioned transfers apply on the owning host.
An invalid mapping or offline host fails without a stale local fallback.

Build the plugin from this source and complete the documented compatibility
checks before selecting it. Preserve the prior plugin and registry together for
rollback. Verify list, read, link resolution and original-file transfer using
synthetic data before using real project content. An older plugin may ignore
`file-roots`, so restoring only the plugin does not restore its access policy.
