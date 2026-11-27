import { DISPATCH_BACKFILL_CLOSURE_PINS, DISPATCH_BACKFILL_PINS } from './runtime-reach-november7-backfill.mjs';
import { DISPATCH_SUPPORT_PINS, DISPATCH_UNCACHED_PINS } from './runtime-reach-november7-dispatch.mjs';
import { SHARED_REACH_PINS } from './runtime-reach-november7.mjs';
import { NOVEMBER_7_PROFILES } from './sqlite-history-profiles-november7.mjs';
import { SQLITE_WORKER_PINS_A } from './worker-bundle-november7-sqlite-a.mjs';
import { SQLITE_WORKER_PINS_B } from './worker-bundle-november7-sqlite-b.mjs';
import { STATE_WORKER_PINS_A } from './worker-bundle-november7-state-a.mjs';
import { STATE_WORKER_PINS_B } from './worker-bundle-november7-state-b.mjs';

/**
 * 2026.11.7 dispatch reach, with the boundary stated in runtime-reach-november7.
 * It covers method routing, caller and session authorization, operator
 * visibility, row projection and presentation, database admission and worker
 * selection behind `sessions.describe`. Entries that are not in memory are read
 * in two workers, so both worker bundles are pinned whole. Drift in either
 * refuses run truth and billing. A pair is the stock bytes and the exact composed
 * bytes of a local repair.
 */
const DISPATCH_DECISION_PINS = {
  'admitted-run-context-0nydjd-r.mjs': ['62c2c1d9292ae688bf95fe5bdb2ab00e1ff12465764d93be11f7e1a0d0ad904b', '707bd2c179c8f351c0f0ff78db354eb6e46263ed9578bbe82ceec446337ed1e4'],
  'agent-run-registry-BgxXNjex.mjs': 'd51325676191e41332e11d6ca9e059c4e004506e608d7ab67545d1c6b6aecabb',
  'agent-run-registry-state-Bgd_VSls.mjs': '9fd4ee363745b438d5b3341bd05e9998edbf79d8e2071282a96069c8c0a00a37',
  'agent-scope-config-CUP1nMHH.mjs': '2127710c1b27b68071fb621ac7c122f96df5115f3df1e57354d94a34535f3896',
  'approval-gateway-runtime-methods-DlYB_jEJ.mjs': '267795fcc6e3d3490d1775f8ab909da7dea5706df29a560d1b02f3350a99f18d',
  'auth-policy-B4AfG4dM.mjs': '3cecfafe8b11893e3043f4503ab5dbf8813f9fc11bf3d6d18579acbf067099cd',
  'authorization-lifetime-qBbc4Xfj.mjs': 'c0507c98834d3ea7f0d108f740c09f24c4067fbe138b7fc07d0cc4ae505a2973',
  'combined-store-gateway-BoaXhB3_.mjs': '204ef1a126fb394136a32224b057f62ab8b055c5925447df543d3eb43460c258',
  'core-handlers-CrMyIq4b.mjs': 'd3dbce488a38e3196699718a82bdb6704ff5a14142822d02c882834d6250b1d5',
  'gateway-caller-context-Cf8_qkub.mjs': '8594b18f0cf576db75f89ee52f5481b27e4e635a3e3682f18a39d82ab326f6a0',
  'gateway-client-identity-DcnKV-sX.mjs': '86afc27ff8b4d7199af5898727b47d8da1efbdf870b3b64a63056d60d07e5aee',
  'gateway-context-binding-BdXZoMU9.mjs': '20ea6288879ba016838d4ef860897269949254b1a59f5baeafcbe5c759f50d29',
  'gateway-context-binding-owner-BGZ2bJF4.mjs': '6f49a407acc5e071b882d92066807b64a214a39480b252603f6a7ce0681ff754',
  'gateway-method-runtime-BMBlmP3B.mjs': 'fe5b58f7ee87efa3d81816b9daacc5d8d947cf68ab9aa8c5ae6f087eeea3c09f',
  'gateway-personal-caller-BBzqIoZO.mjs': 'ed9f48b920a3ee1bb8e4911e9299b5764fc524eb47ef386497e45aeb65d71a5e',
  'gateway-prewarm.js': '43dc248ade52027c79a95bb296bd3a26789c6b9673e195367983563bcfd7d8f8',
  'gateway-request-scope-CF7UIf6R.mjs': 'd4d15054fa2db5e12de60aeb400a0d86bbd22e642a1b0c733334579641acc4a6',
  'gateway-work-admission-uEyvgKf5.mjs': '24d8f5aefe72e4fbe84ebc36cba16eeaad8715812a3d8e6e3f40e38ffa456be7',
  'gateway-work-metrics-C0Yi0uXE.mjs': '5138f0f99124ef6284ad0fce377fab08a3e7243276a604dca9f80594cfd8a44b',
  'lazy-core-handlers-CzhLmFts.mjs': '724ca95a91ac425d9fd35bbc994958bf8112798f8fabf0299736838b01d7982d',
  'legacy-inherited-auth-dir-BKZB4jqO.mjs': '5eb7a80fce349d2fc4bfd78b2ffeb06a0833a553839f2168ad5aa355c3f3a9fa',
  'message-handler-C115YLbq.mjs': '5977fecfa00dc3c5614459d9395c49e4378629aa45e8034f77c710bcbba86314',
  'method-scopes-Dpyb0Ck-.mjs': 'b7f149f58dd01ddd80b1e57d234aa375f18da92cbdace59c935cc73d69127ac5',
  'model-policy-allowlist-migration-Dd1EwQdo.mjs': '47198a29f183a98e612a28d5a2ebcaf7f53b12b3e66af75a9cffe5c1ad3faaf0',
  'model-ref-profile-C7DWqVP0.mjs': 'fe825e7b81162a24b2efe572133bba55aea02546622ff2b37ec554032f7d8abd',
  'model-runtime-policy-CwxTib6v.mjs': '9f29998817379d1f1211bc37ce3c35a15e4e22578d09240480fe5add69953926',
  'oauth-shared-C91Ys8PX.mjs': '2c4c856fe480b19d5be2a9fa122572931f690de4d9ac042227de1459153bb17a',
  'operator-access-policy-DMC07wm1.mjs': 'c0c6bfbd404cc5674d5252fd986f5e478ba29abb8a2fad5694c94d949eed8e42',
  'operator-model-policy-iQtjLJMv.mjs': '9645627d2bc876351a4d979ea75fcbe74161e76f8940dada1aba99e90a6ff6af',
  'operator-model-presentation-T4j6YVSQ.mjs': '0c51c7b5f94157d8cd88b86844c438f85615e92256df1176bc79a5941eabf0e5',
  'operator-role-policy-Ba_rlzgV.mjs': '2dbec2d3afee9be4636bd0358ab71bbbe48eb28430a84d15a482df79e266fd73',
  'operator-role-source-policy-CRYRV_Bv.mjs': '3f13eed8e3313705d9e380a4b6c6a85563c5331fa6097db9ba8c665b75811125',
  'operator-run-authority-BWHWfbaI.mjs': '9b513af8ab98bc9fb7c6c618ddd6a80ccc9fc76166965477babbd3df57d1c8b8',
  'operator-run-recovery-source.codec-qx3kHk7N.mjs': 'c7b224c1042ed98c9580a77b67e8e5af7b3aaf13e6d1f93b95b9bc8d2b4d449f',
  'operator-scope-compat-CpFHu-FC.mjs': '9ad67d6a9dbff2144f4021557d3fffb0caf7c6e8ad355e5cec0c4d0c940f35c8',
  'operator-scopes-CULmYfyY.mjs': '662a9ec10b4a82f18a5921af003b6626a4fc963eb340aba659dee30b813b4401',
  'operator-tool-gateway-authority-BJCYeVPR.mjs': '5240f75b5a5e7b48610f72324fd64e2923a56cb59b9e32a9cb53e6f3a3d057e0',
  'placement-turn-authority-CM-CHhic.mjs': 'ebfaa6e65ec3ada8023025558d6fc5544a9ee418704ee1880d7beefac90156d9',
  'plugin-instance-scope-oezVdCr2.mjs': '2a720e9952fd060b4d51143b9701f3b03a1ad6fa5c25b6e7e6abe10b5a9dfdad',
  'plugin-sdk/gateway-method-runtime.js': 'ced7a9a5983ce6c4a76c530878a9b4a12790805026c79d0fee70923588ccccbd',
  'policy-Bx3uwr_B.mjs': '72f6696f9504994fd7620888b6429c0d4d41c519e3397864b303d39e521bb9d1',
  'protocol-validator-eSFGFzTX.mjs': 'c1ec32d45da54bf67d3566ea1a62241d149f111e224ed156773de4bdd79b5045',
  'provider-auth-aliases-CL2AOxUv.mjs': '20ad6c10ce363f1058b56e25245e36e6f3bf181c01df97136c8e733511ffb66f',
  'provider-registry-index-DhPtwFh_.mjs': 'a34b0080c3bf25370a336693b8ae1ebfb713701b7004064aae3c7517efc339b5',
  'registry-BD46C2jI.mjs': 'd3343ad0e064a44b601c22b71f9988dd16a3032b0662ecbb4a5fc7518bf181c7',
  'registry-Dp_VYYNS.mjs': 'd99c810f7d7a879b24ff8bff6d3495eb6f76787b12b960f93652c44778defb29',
  'request-authorization-B2cELQYF.mjs': '900dd8edfa8f063d2af68805c7e3a834dfa116b76f2fb7afd97950babae45ddd',
  'request-authorization-C5DsQU7j.mjs': 'd66537d5118c28f567382e599fab40242ff7236da17d20ca557114ff5961752d',
  'request-diagnostics-Dxit6Inc.mjs': 'c1b3abde1fd40e89c3ff3b794b32b317da81f0f461eeb21db63e9a7a3b7e759e',
  'role-policy-15uLJJ6i.mjs': 'b552ce4c67bb1ec9249fe7c9882ec46f65f289cb47c3d9064dc8230a50f80ba9',
  'runtime-cleanup-scope-D2TW-_dr.mjs': '5b857e308f78a6f4828e511e484d0917ecb99f9a57063b6393aea803d7db45d5',
  'secret-redaction-registry-Cy0acctn.mjs': '2271b0569cc93bd3c0f2cfddc717ab9c64a7d7442501000a623b6c8613ce8b4f',
  'send-policy-Dl3clYkR.mjs': 'f65c1db61eb554fe670b381c1cc0f1db3ab4fe891c4f2a38d3cdec69e5aa4105',
  'server-connection-work-DPnxUt-z.mjs': 'c93066c6cff991490c4e1f804347ce73ec4d0e529ab3cf70960c3915e41d3ff3',
  'server-cron-DKI6GAO6.mjs': '0b73dbe416f1df369bfb4196f1e4d913c2f13af24ade716939f9eec19c844e9d',
  'server-in-process-dispatch-BNCyhyCR.mjs': 'ac97bea87aec229ad78daab4934e6a558b6250b4fdf0d8acdf71c2ed067dc410',
  'server-in-process-dispatch-CtHyUQL3.mjs': '496e483262c27a5ffd89106e52c500038070f6146f8ffdd79eb125c9c1083e28',
  'server-instance-runtime-BsDTpoHx.mjs': '58a50a21e6d5894da0e6a2919de30836f3c3c957c81824a7246049c1e8d71a6b',
  'server-methods-CQRKbPQx.mjs': '58ebad9949dea14b52f290c32eb7e399a2069b36155696f44cbb950058150d04',
  'server-methods-D6OrYwUt.mjs': '236b261179cba135d9b1a94250645469d0c2e7fd61a77f18e7de4989e892efa9',
  'server-model-catalog-view-Do3gDG1F.mjs': '5d5bd8988be975dcc1c0d3b90441e50b8bac3da8bcd4b510a02f72fe52b2cfd0',
  'server-plugin-in-process-authority-0MaoJJMD.mjs': '08c29726e82466abf66ff00952ac7786a22c49267274c09a09664f1a6bc5c11f',
  'server-plugin-in-process-dispatch-5jy1XQ1d.mjs': '26d5ee3cf7afd6859deb05808732552aa310f593a011fce353618151fd9c6627',
  'server-plugin-runtime-client-Brfm9h35.mjs': 'cdad3862a2a8671b1c36a3dbfdea4ac683523324ee6c979dde06722c17463c8a',
  'server-reload-managed-CVAiv6vP.mjs': '7628e9cc3dcabd750b2c401a11f00d73d88cdf2700d69e43a6db961345a2b86c',
  'server-request-context-BCGZUpyT.mjs': '561125d16e98534b34ff2bed7888284d7315f011bfdec40b4c34405aadcf7fef',
  'server-shared-auth-generation-DRzbokmg.mjs': 'da0ddc3bc9a2ba24fbecb4bba1a8a47c825aab49008af153c0ed0b69de693dff',
  'server-worker-placement-startup-DfyQEzKr.mjs': 'bb6a57fd0f6b983c3a9c4527c03ea5681dbca7badbc8b1577ff07da15532fb57',
  'session-actor-memory-registry--2J6Yi-z.mjs': '77488462e2d9c20880da6dc5f84316c95aed959f46836092631b7c39f7140760',
  'session-list-visibility-CoDGotIh.mjs': '9993eec83f5f916c7ba32ccb51f035d62f7c750d4e6331e4c65811c3549173de',
  'session-request-agent-CpZh7MP1.mjs': 'f7c561d81813c8fc41fc799e3aefe8b86c3f1b629006e76d240008b25a485b49',
  'session-row-changes-mNLvw5Ba.mjs': '0a88c24b98f757e49870b8c53dd4cb731a4f89bcc889326f9847c7e8049a3dfc',
  'session-row-prepared-read-sWz2w5Cz.mjs': ['1b46945477dc13a9522f127226c4db0becbbe564317de70053a9a03e03761179', '3f935396d79518df254c57b9c846392938b943eedf3b298689fe5eeb7f895372'],
  'session-row-presentation-CpRi9TqP.mjs': 'dc3132b7c82756e71928430d0d71c12830128e8dc5822410a90ed41eba375184',
  'session-row-projection-DdlZe9aJ.mjs': '3997ed527b80f453aea757e0962fb1b8c74df5d555e92b0d03158221d55ca3fb',
  'session-row-projection-Y76KiAiQ.mjs': 'c845ce1ca0b2d74a1dc9acb04057f4fb84ad03dd929c560a2708f78b5646ef46',
  'session-row-projection-access-CjLImwLs.mjs': 'c3ee37f6bffa857cb846a26acfb4bf23c7e8ae456939e3fd7e55bc024ff7b2ab',
  'session-runtime-authority-BEKCIJjb.mjs': '7a98328b9f545a5a7ca114294ba64b82aabb09a81c719925b3d6cf19661a4f2e',
  'session-sharing-B1oFmlzr.mjs': '21a686c06943db699c7233c16a4e0075274c2b6af7ac47db9f5b28f5fb263eec',
  'session-sharing-authorization-async-iGMkwidZ.mjs': '33cec21b6fa6e948e773a773d4378eea69e34954464f891ed1eae53f13d822cf',
  'session-sharing-incognito-Bvu6NB_A.mjs': '3ca4451bf963a45cd7e13b445fbeaa77c7cd1c33d5e87068565fb9392885478e',
  'session-sharing-policy-BbarkIuJ.mjs': '27fc7799a00d38ba7b7750b6ba44f166780bb82fa72aa26bcf045cac12447f1e',
  'session-sharing-preparation-BfnSDoNI.mjs': '22eef3af38f9ca593dfdb1bf84e7b5499290830b99ebd13135410a9692032c04',
  'session-sharing-read-CV3WiDfE.mjs': '9fafd8305bc7a62a669543fa617845d714020753999f7dadbb6dd56323c36d00',
  'session-sharing-read-WjmADm2Y.mjs': '544e5fe16260b3d7f137cb1a8c9471b6544807932b2eaa3cace5522bda6d4e2d',
  'session-sharing-source-D03HXIwZ.mjs': '730662e0bd0ad0e72b4b4d79a695d62e0c8ca5225887a2a655eee8ef5d4d5658',
  'session-sharing-target-input-C-tMaCja.mjs': '658e601e1d6dec8f1ceac6d78541776ade2f66ec85b85d692a04d8ee54c385f9',
  'session-source-authority-TlTpfRVE.mjs': 'b599bb4efde6b8579fb70cdbcfcc5edbeac36902d8e3296a7dfbfbdc28a2e50e',
  'session-transcript-authority-DFT5vnRR.mjs': 'e1a7a9cf72cb32486510cbc8537410b3e9f1a1a85e500ff8627b349f0b76bea3',
  'sessions-read-DYhbx-G9.mjs': '63a7381bf950f68a8e7adaca89bda19a0a04f2fa822c6b66efd06818d701c10d',
  'sessions-read-_Qhbpr-r.mjs': '4724817ac7ecc26059c7060d4b71e6bfc5aa1eb1a8719a2b3ca65e9f67eeec3d',
  'structured-auth-redaction-BxP2gNsZ.mjs': 'ca92db7947f24c311010c48300bdd8d457300a25a94df3075c84eec7bca25a39',
  'subagent-registry-memory-CKDPTvDB.mjs': 'dfb6dd22e5b4e46e41301ffec1197a137ce4a03cf20d8ce0167973fee09c44cb',
  'subagent-registry-mxko-fWB.mjs': '8020dee759a12937375d4d761b47d1f51fa999313c756257ccabbd06f7674334',
  'subagent-registry-read-B-HDru9Y.mjs': 'ee16e11e5e6c7d83ef7342f87dc039d8c3d67fe51ec33c7ccbdec13dfdf5ca99',
  'subagent-registry-state-DNOzi05N.mjs': '6bd2fada59087ebb4f3c0c176c9d750f034f0c60920a3dfe7b697a7e9abe6a51',
  'subagent-session-read-scope-DwKjvV6H.mjs': '482e184d22acb7f7aa440a82ff8702693a10061b61b904123ca404278fc96c68',
  'upload-policy-Dp8z9OKP.mjs': 'd7707eb6c3d08a51cf2eb8c399bcb30fcbb91e5108011b346149e69c89cbd190',
  'user-profile-events-CWrrSm-A.mjs': 'e9b7cd8c9c8b4b180b0efd2e462168bd4cd501e51650c785945aff677d9b5b21',
  'user-profile-list-B0yAYLx1.mjs': '1a89b32f740020491597a676609ec23af1e9b9ed6fca02c3eb12839327cbf53a',
  'user-profiles-internal-VC-iL9Dr.mjs': '28f1a15df3c0e6120333207aba2d460ac4e73e54bffba547fa5c6f5b950ef4a9',
  'ws-policy-close-Cspv0w92.mjs': '938a68d5a418eebef220731f1b040ba3bbb97a5998100ccefda82bd8f39df589',
  'zod-schema.gateway-BfjwVYdf.mjs': '5c9bd9483e7467fdf748bd4538458cbbe93e4f680d5211f6f65b30c21626a1e7',
};
/** Modules that the history profile also pins. */
const HISTORY_OWNER_PINS = {
  'agent-database-admission-BLpHiStH.mjs': '3219900944fbe07ef8a511f4d98c97ba1b6d6f678d66bacd3ce7b37212933b65',
  'agent-database-readers-kAORIt-A.mjs': '18f8af51e361e436e2bffcc916d6ea20b267da5309e2652d4c9d4018c81589bd',
  'openclaw-agent-db-resources-Dp8HvLsg.mjs': 'c13b08024c5017d3e6a9f45cd6060733b0fad6133fe061a55d6518a635a77840',
  'session-actor-memory-owner-DRpZ0XX2.mjs': '938fb2da4161ee9cea7f5daa7e0d2de34ea41b2ad9d9e9dfbff14f8d5b583225',
  'session-entry-projection-ncqx2CJQ.mjs': '931c70708e059e39aeb0c96e38ca50757d7cc3b86285f91e07e6ca7bcca7228a',
  'session-entry-read-runtime-BIqqzIN4.mjs': 'bddb021c889333c3974cfecb0ddb12bb44ec3315ae91825dea8e20a948f006dc',
  'session-store-runtime-internal-DdiRNFCs.mjs': '6eef3bbcf099ff2d0dddc715468f5fb06b0bd8a0906dfb172b9be31d8e4ebc45',
  'session-transcript-worker-resources-DPiiGx2Q.mjs': 'd0cdd4bad3e0a4f4b525b472001991fd0950b09875a18464589778ab1c654330',
  'session-transcript-worker-runtime-DtmYd76H.mjs': '23177c96bbb9aced245e031c9fa8187127f0d38f543a0b0698b14ee598572207',
  'transcript-target-binding-BOTl_4d5.mjs': 'b86b0dd8bafe389c60deba5d1cfc2f9d08ebb2efcaf359edb89b3628bde25985',
};

/** The whole transcript worker bundle, as the history profile pins it. */
const TRANSCRIPT_WORKER_PINS = Object.fromEntries(Object.entries(NOVEMBER_7_PROFILES['2026.11.7'].pins).filter(([name]) => name.startsWith('config/sessions/')));
const STATE_WORKER_PINS = Object.fromEntries(Object.entries({ ...STATE_WORKER_PINS_A, ...STATE_WORKER_PINS_B }).map(([name, hash]) => [`state/${name}`, hash]));

export const NOVEMBER_7_DISPATCH_PINS = { ...SHARED_REACH_PINS, ...HISTORY_OWNER_PINS, ...DISPATCH_DECISION_PINS, ...DISPATCH_SUPPORT_PINS,
  ...DISPATCH_UNCACHED_PINS, ...DISPATCH_BACKFILL_PINS, ...DISPATCH_BACKFILL_CLOSURE_PINS, ...SQLITE_WORKER_PINS_A, ...SQLITE_WORKER_PINS_B,
  ...TRANSCRIPT_WORKER_PINS, ...STATE_WORKER_PINS };
