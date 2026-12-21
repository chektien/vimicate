# Known limitations

Vimicate is an experimental agent surface for iPad and iPhone, released as a
source alpha. It is for people comfortable building an iOS app and operating
their own OpenClaw Gateway. It is not a ready-to-install app
or a supported production deployment.

## Platform and setup

- iPad and iPhone are the client targets. Android and web are not supported
  release targets, even if framework configuration contains defaults for them.
- Expo Go cannot load the local native modules. Use a native development or
  Release build.
- The [setup guide](CONTRIBUTOR_SETUP.md) targets stock OpenClaw 2026.12.10.
  Stock 2026.12.7 is also supported. The integration checks exact package
  contents, so newer or modified packages may be rejected even if their version
  looks compatible.
- You supply your own model access and Gateway. Physical-device builds also
  need your own Apple development signing and a reachable, authenticated host.
- Contributor builds have OTA updates disabled. Native changes require a new
  app build even when using your own OTA configuration.
- Live Voice can start on stock OpenClaw 2026.12.7, 2026.12.10, 2026.12.11,
  2026.12.13, 2026.12.14 and 2026.12.15. Spoken requests run on the thread's
  own model. The app refuses a call in a thread
  bound to an external ACP agent, in a thread whose model selection is locked
  and in a thread whose model the plugin cannot confirm. That check runs once,
  when a call starts. The routing was checked by running
  OpenClaw's own Talk code against stand-in providers. A complete call against
  a stock Gateway has not yet been checked on a device.
  The app is built for a GPT-Live realtime voice model on the Gateway. The
  maintainer's model, `gpt-live-1.1-codex`, needs a ChatGPT sign-in in OpenClaw.
  iOS may still ask for microphone access when you first try a call, but the
  microphone opens only after the Gateway starts one. See
  [Live Voice](CONTRIBUTOR_SETUP.md#live-voice).

## The maintainer's Gateway is not stock

The maintainer runs OpenClaw 2026.12.10 with additional local patches. They
are not included in this repository. The plugin recognizes those patched
builds by exact fingerprint, but the public setup and checks cover stock
OpenClaw only.

Some behavior seen on the maintainer's devices depends on those patches.

- **Live Voice in ACP threads.** The patched Gateway refuses a spoken request
  in a thread bound to an ACP agent by itself, so a call there can still be
  used for conversation. With stock OpenClaw the app refuses the whole call in
  such a thread.
- **Starter files from a spoken request.** With stock OpenClaw, the first
  spoken request in an agent workspace that OpenClaw has not set up yet creates
  OpenClaw's starter files there (`AGENTS.md`, `BOOTSTRAP.md`, `SOUL.md`,
  `IDENTITY.md` and `USER.md`), as its normal workspace setup does. The patched
  Gateway leaves that to the next typed message. Setting OpenClaw's
  `agents.defaults.skipBootstrap` to `true` stops it creating those files, for
  typed messages as well.
- **Long Antigravity turns.** A long silent ACP turn, such as a command the
  agent leaves running in the background for several minutes, can be stopped
  by OpenClaw's reply watchdog on stock. The patched Gateway keeps those turns
  alive until the command reports back.
- **Spoken acknowledgements.** When you steer or queue work during a Live Voice
  call, stock OpenClaw reads out fixed status sentences about the active run.
  The patched Gateway instead asks the voice model to acknowledge briefly in
  its own words.

Other Gateway-side behavior may also differ on stock. Not every feature has
been checked against an unpatched Gateway.

## Behavior to check on your installation

Automated tests and simulator checks cover synthetic interactions. They do not
establish fresh-machine installation or a complete interaction with every real
provider. Physical iPad testing is partial, not an exhaustive device matrix.

In particular, check transcript visibility after reconnecting or changing
projects, attribution of updates to the correct session, and structured-question
answer/resume behavior with your chosen provider. Intermittent transcript
blanking and these live integration paths still need broader verification.
Do not use this alpha as the only archive of irreplaceable conversations or
rely on it for unattended work without checking those paths yourself.

PDF preview keyboard fixes require a newly built native app. An OTA cannot add
them to an older binary. Keyboard, focus, paste and layout behavior should be
checked on the physical device and keyboard you use.

## If something goes wrong

Keep the Gateway's history and backups. A display problem is not a reason to
delete a conversation, reset a session or reinstall the app.

Use the [setup troubleshooting table](CONTRIBUTOR_SETUP.md#troubleshooting) for
connection and build problems. For reproducible bugs, follow
[the bug-report guide](../CONTRIBUTING.md#report-a-bug). Share a synthetic example
and the relevant versions, not private transcripts or credentials.

Send security-sensitive reports through [Security reporting](../SECURITY.md).
