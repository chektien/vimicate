/**
 * Cores that run a native Talk consult as the bound session's own turn (its model,
 * runtime, auth profile and fallbacks), deliver CLI answers, refuse ACP sessions and
 * still refuse model-selection-locked sessions. Identified only by exact audited bytes:
 * the owners the 2026.11.7 `talk-consult-session-route` backport produces (hashes from
 * `openclaw-runtime-20261107-audit.json`). Every profile pins a nonempty set of owner
 * hashes; a version alone never qualifies, and any other bytes keep the fail-closed route
 * guard. An owner value is one exact hash, or a frozen list of distinct exact hashes where
 * that owner has more than one audited output (`talkConsultCoreRouteHashes`). On 11.11 the outer consult owner checks the target and spawned parent
 * locks before dispatch, preserving the refusal even though the lower-level
 * controller no longer checks them.
 */
export const TALK_CONSULT_CORE_ROUTE_PROFILES = Object.freeze({
  '2026.11.7': Object.freeze({
    'handlers-CyY86NUR.mjs': '6cf3b58422d86cc748cd01b0c162dde25bb6eebdde3ecffce1ec55227f621886',
    'attempt-execution.runtime-B5TVqesF.mjs': '10d5cb1db820c4d03de94f0591ed87cb4aa4571444bd4856d175a9f7ad392e00',
    'runs-gOqxEzsW.mjs': '91b78d7a182d470efd81ce66f39b26cfcf03cd8aa032bbcf82c697d64be6c181',
    'agent-command-BEVhUJeH.mjs': 'ce4cb83d2d95971de7530b12059c3185d5afff51577a0efc65ea7540fb5ad783',
    'prepare-Dql-UIr7.mjs': '2bfeb296d7d5b7281ea0548b99085745b719c349c342dae83e0991629d0a4ae9',
    'realtime-quicksilver-delegation-controller-TnkiJ62_.mjs': '404e81bb299b59e30a5910528062d108de2e353e43711183ea5c05a40077177d',
    'extensions/openai/capability-catalog.js': '9f7e72768f119e1f3d9e57b02e0a145fbf0e74b96bc46c3c50e50ff2ecd48199',
  }),
  // PROVISIONAL until the sealed Voice installer and its disposable-Gateway pass: the nine
  // owners of the stock-Voice review draft v4 (official npm paths, `after` hashes; each
  // `before` matches the stock npm bytes). All nine must match; stock or any mix refuses.
  '2026.11.11': Object.freeze({
    'agent-command-DGBN9SIu.mjs': '996b0fff1408ab76a834069d32a589e31c853323776705e33c6f4e290b72fc14',
    'agent-command-execution-identity-PMt3ZhXh.mjs': '3a1493a45f0b1ee18b72dbc3f39c95aa2c0238788f3d73e8946bf16c8607f276',
    'agent-consult-tool-CCU5qa7O.mjs': 'f6252e8331fbc0071e371212ec8d9250b10ee12fa54568217152a83907559a98',
    'attempt-execution.runtime-KZfVFdUi.mjs': 'c192e410784a978e49a3a56df2ff24b413f2ea3eb80fc37c5a2cee6f08aad354',
    'extensions/openai/capability-catalog.js': 'dbbedc2dac2e10de0bebfe7756721022a93d1963efe2928b7fedebdb64a9cfb5',
    'handlers-DGJojO7U.mjs': 'a65116cad6714584375aa840d2ff230b9a60b0a41010a921c9f61c1b910aafcc',
    'plugin-sdk/realtime-voice-provider.js': '28c8d9079daa25cf87a4845cb5a07d4e19ed4919165fd963c450213953ae930d',
    'realtime-quicksilver-delegation-controller-DkeaYdq9.mjs': '802ed959b388513d01247f2159c1e021786ba8a35ef27fb64ab0fb654acf57dd',
    'runs-CR9ARPeu.mjs': '609d1542257389410a8d8adba91958ea985240835ca5c78de1cacb62e877af25',
  }),
  // The six owners of the 12.3 Talk publisher (`patches/talk-consult-20261203.json`, `after`).
  // 12.3 stock already claims CLI consult completions and resolves the CLI runtime, so the
  // 11.11 runs, attempt-execution and execution-identity edits are not carried. All six must
  // match. Stock, core only or any mix refuses.
  '2026.12.3': Object.freeze({
    'agent-consult-tool-CCU5qa7O.mjs': 'f6252e8331fbc0071e371212ec8d9250b10ee12fa54568217152a83907559a98',
    'plugin-sdk/realtime-voice-provider.js': '4a7c69f54da2df2a972b221f37b49d1d045202c2cf79a766bdbe299e964279f2',
    'agent-command-CyCw9j4V.mjs': 'f675bdfce8b97175f6a4adaa6cc211c33239b9278586c41d863225e8ba199a7c',
    'handlers-0m6tcUqn.mjs': '3fec9f5643d1b5f1ef69d04c3e93447de5ba951b8283e243c6dd83be5a582aea',
    'realtime-quicksilver-delegation-controller-CtlubxSI.mjs': '29f3c286548f983c176aaddd5b29a01c46087095e699e1c7bdd9e052bc344e62',
    'extensions/openai/capability-catalog.js': '7e6c277c030950f90ba4dee84846fba671eb2b1e6e059199da6b4f2f34194d51',
  }),
  // The six owners of the 12.4 Talk publisher (`patches/talk-consult-20261204.json`, `after`). Four keep their
  // 12.3 names and give the 12.3 after bytes. agent-command and handlers take the 12.3 anchors on their 12.4 code,
  // and the handlers owner keeps the #212347 model admission. All six must match. Stock, core only or any mix
  // refuses.
  '2026.12.4': Object.freeze({
    'agent-consult-tool-CCU5qa7O.mjs': 'f6252e8331fbc0071e371212ec8d9250b10ee12fa54568217152a83907559a98',
    'plugin-sdk/realtime-voice-provider.js': '4a7c69f54da2df2a972b221f37b49d1d045202c2cf79a766bdbe299e964279f2',
    'agent-command-uHjvtVqD.mjs': 'e0ac587fd081b90a4586c5efde03ba525262ed6c37a307c90f38ddf149391b64',
    'handlers-M3tgXhcE.mjs': 'd755f6eb9cc7747fb18bf30acf2da8c14bfc480ff2d1dabd4e490208dddd905d',
    'realtime-quicksilver-delegation-controller-CtlubxSI.mjs': '29f3c286548f983c176aaddd5b29a01c46087095e699e1c7bdd9e052bc344e62',
    'extensions/openai/capability-catalog.js': '7e6c277c030950f90ba4dee84846fba671eb2b1e6e059199da6b4f2f34194d51',
  }),
  // The six owners of the 12.5 Talk publisher (`patches/talk-consult-20261205.json`, `after`). Four keep their
  // names and the 12.4 after bytes. agent-command and handlers take the 12.4 anchors on their 12.5 code, and the
  // handlers owner keeps the #212347 model admission. All six must match. Stock, core only or any mix refuses.
  '2026.12.5': Object.freeze({
    'agent-consult-tool-CCU5qa7O.mjs': 'f6252e8331fbc0071e371212ec8d9250b10ee12fa54568217152a83907559a98',
    'plugin-sdk/realtime-voice-provider.js': '4a7c69f54da2df2a972b221f37b49d1d045202c2cf79a766bdbe299e964279f2',
    'agent-command-DSvmqJ-R.mjs': 'b26b91116529aff264f83a7b68df1f70218ccbdedd8f2fb0c78582dd194f952d',
    'handlers-ajCY8bPK.mjs': '9734f6f94fa0a6a0e2beced0a98af74fa9ccc4eeea724ad5131700fec52bc608',
    'realtime-quicksilver-delegation-controller-CtlubxSI.mjs': '29f3c286548f983c176aaddd5b29a01c46087095e699e1c7bdd9e052bc344e62',
    'extensions/openai/capability-catalog.js': '7e6c277c030950f90ba4dee84846fba671eb2b1e6e059199da6b4f2f34194d51',
  }),
  // The five owners of the 12.6 Talk publisher (`patches/talk-consult-20261206.json`, `after`) and the core-owned
  // agent-command, whose Talk hunk (the ACP refusal) the 12.6 core builder composes as the native row
  // talk-consult-session-route. The handlers owner keeps the #212347 model admission. All six must match. Stock,
  // core only (agent-command alone) or any mix refuses.
  '2026.12.6': Object.freeze({
    'agent-consult-tool-CCU5qa7O.mjs': 'f6252e8331fbc0071e371212ec8d9250b10ee12fa54568217152a83907559a98',
    'extensions/openai/capability-catalog.js': 'ecf0b87bd35c7ecf344a5ae8938fc393358ea1a4a3ef62eea69e30d7b02e1b8c',
    'handlers-D1LH5QH5.mjs': 'a274d41e73b64a2d75032d3504521aba458f779b32537f8b859dc9c17e527eb9',
    'plugin-sdk/realtime-voice-provider.js': 'f7cabb4fd4e0e9b7c4af2c47d524524bed87c03563512403840a0b09e79688eb',
    'realtime-quicksilver-delegation-controller-Be8sJLFn.mjs': '904a8c1277475564f8d94e16ee1355a9a6776c981888a849e45fed027f0e3d5a',
    'agent-command-CECqu_GB.mjs': '43d628755e0ae079687f11aa464af33da56dc728cb0827ca68647c8c835489d4',
  }),
  // The 5 owners of the 2026.12.7 Talk publisher (`after`) and the core-owned agent-command-CsfZ6y8P.mjs. All must match for the core route.
  // Stock, core only or any mix is not the core route. It gets Live Voice only if TALK_CONSULT_STOCK_ROUTE_PROFILES lists 2026.12.7.
  '2026.12.7': Object.freeze({
    'agent-consult-tool-CCU5qa7O.mjs': 'f6252e8331fbc0071e371212ec8d9250b10ee12fa54568217152a83907559a98',
    'extensions/openai/capability-catalog.js': '2c16000ae8785b6edb5cb4a7ad7a5f8510206950f281fe71c575b717c867f7cf',
    'handlers-BxGKYs_M.mjs': '876ba823bca287b4e83440dc65e837ddc16e14f25b9c3ab0d7679df9f6ae94c4',
    'plugin-sdk/realtime-voice-provider.js': 'f7cabb4fd4e0e9b7c4af2c47d524524bed87c03563512403840a0b09e79688eb',
    'realtime-quicksilver-delegation-controller-Be8sJLFn.mjs': '904a8c1277475564f8d94e16ee1355a9a6776c981888a849e45fed027f0e3d5a',
    'agent-command-CsfZ6y8P.mjs': '92aa46e25b2ef96be7a0ae3f18427827322017ba17e984f183ba734da2af60bd',
  }),
  // The 5 owners of the 2026.12.10 Talk publisher (`after`) and the core-owned agent-command-0wI2Z9vE.mjs. All must match for the core route.
  // Stock, core only or any mix is not the core route. It gets Live Voice only if TALK_CONSULT_STOCK_ROUTE_PROFILES lists 2026.12.10.
  // The two GPT-Live delegation controller copies each accept two audited outputs: the first Talk output, and the
  // later one that sends no spoken launch acknowledgment. One plugin build therefore serves either Talk output and a
  // rollback between them. Every other owner keeps one exact hash.
  '2026.12.10': Object.freeze({
    'agent-consult-tool-CCU5qa7O.mjs': 'f6252e8331fbc0071e371212ec8d9250b10ee12fa54568217152a83907559a98',
    'extensions/openai/capability-catalog.js': Object.freeze([
      'd11c9f3ce7d1679857c165d3859378829d59c0da11020bba1fc3975db5ecb5d8',
      'c2a25121c021a0344fdb7f463a7a8f48f9fa467e00bd1c1e0aa224e52002ce13',
    ]),
    'handlers-DCAI00R7.mjs': '102d8acc81d031953a5f9084bd87562a40cccd6d5a7a0d9d5c8173ba0c5b20f1',
    'plugin-sdk/realtime-voice-provider.js': 'f7cabb4fd4e0e9b7c4af2c47d524524bed87c03563512403840a0b09e79688eb',
    'realtime-quicksilver-delegation-controller-CsG1umTh.mjs': Object.freeze([
      'ed471c68193eb38c7a61cfb64f05de1881b1c9fb6b34c395a70444794e40beca',
      '3303bcbfce72e15dafff612f1486f7b32b733559d7cf97273d9354408f057234',
    ]),
    'agent-command-0wI2Z9vE.mjs': '8da6c2fa6bbb439f791668c18cea72607c902dd87b7aa8ed61ba6b7285fc8018',
  }),
  // The 5 owners of the 2026.12.11 Talk publisher (`after`) and the core-owned agent-command-pBLkHEgY.mjs. All must match for the core route.
  // Stock, core only or any mix is not the core route. It gets Live Voice only if TALK_CONSULT_STOCK_ROUTE_PROFILES lists 2026.12.11.
  '2026.12.11': Object.freeze({
    'agent-consult-tool-CCU5qa7O.mjs': 'f6252e8331fbc0071e371212ec8d9250b10ee12fa54568217152a83907559a98',
    'extensions/openai/capability-catalog.js': 'c2a25121c021a0344fdb7f463a7a8f48f9fa467e00bd1c1e0aa224e52002ce13',
    'handlers-DztDytir.mjs': 'cdc974eb34d4ede97b0b5cdf5bc5f7822a46a42fe5e1b6a18c7b18a02cd60763',
    'plugin-sdk/realtime-voice-provider.js': 'f7cabb4fd4e0e9b7c4af2c47d524524bed87c03563512403840a0b09e79688eb',
    'realtime-quicksilver-delegation-controller-CsG1umTh.mjs': '3303bcbfce72e15dafff612f1486f7b32b733559d7cf97273d9354408f057234',
    'agent-command-pBLkHEgY.mjs': 'b9a61cea2a20e52cfe5c5277edb90d63640ffb9d261edfb2a149ba3e0494b2d3',
  }),
  // The 5 owners of the 2026.12.13 Talk publisher (`after`) and the core-owned agent-command-DFHEyEPh.mjs. All must match for the core route.
  // Stock, core only or any mix is not the core route. It gets Live Voice only if TALK_CONSULT_STOCK_ROUTE_PROFILES lists 2026.12.13.
  '2026.12.13': Object.freeze({
    'agent-consult-tool-BQkI9mvM.mjs': '434ae0bb098a0c4ca61f3c2de9652e07af00a05bb02dbca64f948cc6bb5581ae',
    'extensions/openai/capability-catalog.js': 'c2a25121c021a0344fdb7f463a7a8f48f9fa467e00bd1c1e0aa224e52002ce13',
    'handlers-DO5mAKKc.mjs': '34dcef8daa5f5cda6e2d376c5d2e7c306a5316971dc428b014de1580ca1b1d88',
    'plugin-sdk/realtime-voice-provider.js': '67e8fb117fd208ca1d2ea443ebead043c0cad3efad0c6a7d11a23350249ecdc0',
    'realtime-quicksilver-delegation-controller-CtnM4q_y.mjs': '3a6286ab46b9059f80104475e67e51a64cffed20905061a37cea6531cb91632f',
    'agent-command-DFHEyEPh.mjs': 'ff09f2abb8d400565e252b88cd1bf80b0a4a526c4968d833c4dfbc1ea2cde8c8',
  }),
  // The 5 owners of the 2026.12.14 Talk publisher (`after`) and the core-owned agent-command-lvLGo6WX.mjs. All must match for the core route.
  // Stock, core only or any mix is not the core route. It gets Live Voice only if TALK_CONSULT_STOCK_ROUTE_PROFILES lists 2026.12.14.
  '2026.12.14': Object.freeze({
    'agent-consult-tool-BQkI9mvM.mjs': '434ae0bb098a0c4ca61f3c2de9652e07af00a05bb02dbca64f948cc6bb5581ae',
    'extensions/openai/capability-catalog.js': 'c2a25121c021a0344fdb7f463a7a8f48f9fa467e00bd1c1e0aa224e52002ce13',
    'handlers-Dzn8Ye2M.mjs': '96225053c31fc6cc44bb6126ce96adcb97d97fed41cba4acc390956717a918e9',
    'plugin-sdk/realtime-voice-provider.js': '67e8fb117fd208ca1d2ea443ebead043c0cad3efad0c6a7d11a23350249ecdc0',
    'realtime-quicksilver-delegation-controller-CtnM4q_y.mjs': '3a6286ab46b9059f80104475e67e51a64cffed20905061a37cea6531cb91632f',
    'agent-command-lvLGo6WX.mjs': '6f15d6f9c3c1f839f62a229131dde582c5def3c87a422704be9932114e8f1ad5',
  }),
  // The 5 owners of the 2026.12.15 Talk publisher (`after`) and the core-owned agent-command-ClyjM7q8.mjs. All must match for the core route.
  // Stock, core only or any mix is not the core route. It gets Live Voice only if TALK_CONSULT_STOCK_ROUTE_PROFILES lists 2026.12.15.
  '2026.12.15': Object.freeze({
    'agent-consult-tool-BQkI9mvM.mjs': '434ae0bb098a0c4ca61f3c2de9652e07af00a05bb02dbca64f948cc6bb5581ae',
    'extensions/openai/capability-catalog.js': 'c2a25121c021a0344fdb7f463a7a8f48f9fa467e00bd1c1e0aa224e52002ce13',
    'handlers-BTy0oT0k.mjs': 'd92e4977daf2b44fc65d7f55afa2258096c41931e6a00765c51a360a72e9cb1c',
    'plugin-sdk/realtime-voice-provider.js': '6f643caa6ba2f9a498ef4ea84747a402a14330cf520f3772a708538b8f0b90a2',
    'realtime-quicksilver-delegation-controller-R73f9W5u.mjs': '15c4d7def90209c61167dddaf98a5d0a5a8fbefc21276840ba6901151f2b47dc',
    'agent-command-ClyjM7q8.mjs': 'bb3d98c48a40b6337eedf0e318021acc88b3686ea2dac0ce68ef297f6a85f285',
  }),
});

/**
 * Stock cores whose native Talk consult already runs as a typed turn of the bound session
 * (openclaw#199379, whose merge is an ancestor of the v2026.12.7 and later tags). The consult goes through
 * `agentCommandFromGatewayIngress` with `allowModelOverride: false` inside the session's own turn, so
 * it uses the thread's provider, model, runtime and pinned auth profile as a typed message would. A
 * behavioural probe of the stock npm packages on 13 December 2026 (2026.12.7 and 2026.12.10), 14 December
 * (2026.12.11), 17 December (2026.12.13), 18 December (2026.12.14) and 19 December (2026.12.15) confirmed that for embedded, Claude CLI, Codex-runtime and auth-pinned threads, through both the
 * session runtime and the host consult runner. The plugin reports an ACP-bound thread on these releases as `acp-session`, and the app
 * refuses Live Voice there.
 *
 * A version qualifies only when it is listed here with its route owner, and the owner must still have
 * the audited shape (`talkConsultStockRouteShape`), not an exact digest, so the agent repo's core and
 * Talk publishers, which rewrite the same owner, keep the stock route as well. An unlisted, older or
 * newer version never qualifies.
 */
export const TALK_CONSULT_STOCK_ROUTE_PROFILES = Object.freeze({
  '2026.12.7': Object.freeze({ owner: 'handlers-BxGKYs_M.mjs' }),
  '2026.12.10': Object.freeze({ owner: 'handlers-DCAI00R7.mjs' }),
  '2026.12.11': Object.freeze({ owner: 'handlers-DztDytir.mjs' }),
  '2026.12.13': Object.freeze({ owner: 'handlers-DO5mAKKc.mjs' }),
  '2026.12.14': Object.freeze({ owner: 'handlers-Dzn8Ye2M.mjs' }),
  '2026.12.15': Object.freeze({ owner: 'handlers-BTy0oT0k.mjs' }),
});
