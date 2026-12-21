# Stock Talk route probe

`probe.mjs` checks where one OpenClaw package runs a Live Voice consult. It is
the behavioural check behind `TALK_CONSULT_STOCK_ROUTE_PROFILES`. Run it on a
new release's stock package before listing that release, and again whenever the
listed route owner changes.

The probe runs the package's own Talk consult code through its real imports.
It does not start a Gateway, a voice call or a realtime provider. Everything
runs under macOS `sandbox-exec` with a private home, temporary folder, state
directory and config, a loopback stand-in for an OpenAI-compatible provider
and a stand-in `claude` command. The sandbox denies network access beyond that
loopback port and denies reads of the account's OpenClaw, Claude, Codex and
Vimicate folders. The probe works on a copy of the package and deletes its
scratch folder when it ends.

## Run it

The package root must be an OpenClaw package folder with its dependencies in
its own `node_modules`. Unpack the tarball from `npm pack openclaw@<version>`
into an empty folder and run `npm install --omit=dev --legacy-peer-deps` inside
the unpacked `package` folder. A plain `npm install` stops with a peer
dependency conflict (ERESOLVE). npm may also list install scripts it did not
run, and the probe does not need them. The probe copies only that folder, so
dependencies hoisted above it would be missing. Check the tarball's sha512
against `npm view openclaw@<version> dist.integrity` first if the result will
be cited.

```sh
node host/openclaw/test-support/stock-talk-route-probe/probe.mjs \
  /absolute/path/to/openclaw-package \
  /absolute/path/to/result.json
```

A run takes about half a minute. The probe finds the Talk route owner and two
helper chunks by their content, so it needs no table entry for a new release.
It fails if any of them is missing or ambiguous.

## What it checks

Each case runs once through the session runtime and once through the host
consult runner that a Live Voice session drives, as a read-only Talk caller.

| Case | Thread | Expected on a stock session route |
| --- | --- | --- |
| `default` | no override | one provider call on the agent default, `fake-default` |
| `embedded` | user override `fakeai/fake-pinned` | one provider call on `fake-pinned` |
| `auth` | the same override plus a pinned second key | one call on `fake-pinned` with that key |
| `cli` | `anthropic/claude-opus-5-5` on the Claude CLI runtime | the stand-in `claude` started with that model, no provider call |
| `codex` | `openai/gpt-6.3-astra` on the Codex runtime, no Codex plugin | an unavailable-runtime error, no provider or CLI call |

The `default` case shows that the receipts follow the model, so the other cases
mean something. The `codex` case checks runtime selection only. No Codex
app-server runs.

A case also counts as a difference if its consult starts an ACP turn, since
none of these threads is bound to an ACP agent.

The probe exits 0 and reports `"stockSessionRoute": true` when every case
matched, and exits 1 with the differences in `deviations` otherwise. It also
reports the owner's name and SHA-256 and the chunks it used. `seeded` lists the
starter files each consult created in a workspace that had none.

ACP-bound threads are outside the probe. On a stock session route the plugin
refuses Live Voice in a thread bound to an external ACP agent, and the isolated
Gateway's `stock-talk` control checks that refusal.

## Results so far

On 13 December 2026 stock 2026.12.7 and 2026.12.10 and the maintainer's 12.10
core-only build each reported `stockSessionRoute: true`. On 14 December a fresh
stock 2026.12.10 tree, prepared exactly as above with npm 12.2.1 and Node
26.12.1, gave the same result. Stock 2026.12.11, prepared the same way, reported
`stockSessionRoute: true` with no deviations on 14 December 2026, its route
owner `handlers-DztDytir.mjs`. Stock 2026.12.13 did the same on 17 December 2026
with `handlers-DO5mAKKc.mjs`, and stock 2026.12.14 on 18 December 2026 with
`handlers-Dzn8Ye2M.mjs`. On 19 December 2026 stock 2026.12.15 reported
`stockSessionRoute: true` with no deviations for `handlers-BTy0oT0k.mjs`.
