import { CLAUDE_HISTORY_CLOSURE_PINS } from './sqlite-history-profiles-november6-closure.mjs';

/**
 * Exact 2026.11.6 reader owners. 11.6 inlines the response-page helpers into
 * chat-history-pages and gives the transcript worker its own bundle under
 * config/sessions/transcript-*. Both reachable copies of every audited owner
 * are pinned: the main-thread graph from the bound modules and the worker
 * graph from config/sessions/session-transcript.worker.js.
 *
 * transcript-cli-session-history is the target of the claude-history and
 * claude-cli-import-system-prefix local repairs. It admits the pristine bytes
 * (stock support) and the exact composed bytes those repairs produce
 * (openclaw-runtime-20261106-audit.json), and nothing else.
 */
export const NOVEMBER_6_PROFILES = {
  '2026.11.6': {
    nativeIdentity: true,
    pins: {
      // Every module the composed Claude history worker reaches (its full static closure).
      ...Object.fromEntries(Object.entries(CLAUDE_HISTORY_CLOSURE_PINS).map(([name, hash]) => [`config/sessions/${name}`, hash])),
      // Dependencies the claude-history and claude-cli-import-system-prefix repairs reach
      // Also reached by the composed comparator, metadata stripper and row builder (found in review).
      'config/sessions/transcript-chat-display-projection.canvas-V5uMvKcr.mjs': '30eda60631588e7f47119cb1387299ea6afa9c6a04cd7f751d34d5881b94ea2e',
      'config/sessions/transcript-internal-runtime-context-C23WIc16.mjs': 'c3a062472da4899c632179093fe4fc46096b0ea8d64f61d39cb01b427d57227a',
      'config/sessions/transcript-url-protocol-CnQQ1MsG.mjs': '3c20a525ec130edb721a78c88bb87a1c370ecc2f8cdad4c6359c96f8a4d37fe1',
      // (update prep round 3 import scan, readiness doc commit d443b74), at pristine bytes.
      'config/sessions/transcript-json-coercion-Cy9rPWP2.mjs': '02935d4fa5a96f63d9dd27d67b2c0bf721edc306d96d9054d319ef7551e78c47',
      'config/sessions/transcript-kysely-sync-CcHk_Ip-.mjs': 'd29530553eb761d63b37cf880b16ace763bf85fcdd5dda881431b517d1e400c1',
      'config/sessions/transcript-kysely-sync-cache-state-D3Eq5AHl.mjs': '1210db58c723b723d622351a46b33a35b837ca9e45bb80684e173aabd18b14bc',
      'config/sessions/transcript-number-coercion-Bu0-7jv_.mjs': '1fe998de58188340ea97a919353b69e97c8c6b834300491d6fa936e97c7bca88',
      'config/sessions/transcript-record-coerce-CPLgmAk9.mjs': 'cf64647742a97f34c170bbd07efb08ccb36c74e194a1ac83b6759106860bc26c',
      'config/sessions/transcript-session-transcript-projection-error-BJpBXQR9.mjs': '0efbcd9a284f271729bb9ffcd8468cb9ab13ce6c4b08ea98980cc50ce870c994',
      'config/sessions/transcript-sqlite-post-commit-CuHlZCOV.mjs': '8259d91171dbc02f50befafdb986d39c147ec7fb04b9c9a9df35ae89e02b85ff',
      'config/sessions/transcript-string-coerce-DTk-8HSr.mjs': '7c03ee79d0f4b7f8b426c5970caadacb65e12337b212c7ad6041a0cd5da023e3',
      'config/sessions/transcript-tool-call-xml-B3d_c5Sm.mjs': 'c8859144f8e576dbf3daeca08b68f23a41a071929f3a52f71ad8959f7bd40af3',
      'config/sessions/transcript-tool-content-DtMBDv21.mjs': '0b40bf31a7ca0e10de6c79735498bb70565e0fe4fae9853c0dafffb7dbca442b',
      // Read-path owners: route-to-generation check, worker offset paging and history projection.
      'session-accessor.sqlite-exact-read-DKnrD25b.mjs': '6d57c5f3710a6664ea6ad5b7bee123c6fe09197dac7a32d075593cadaa4d5816',
      'config/sessions/transcript-session-transcript-read-kernel-D3xZbkmt.mjs': 'fff4a36cb49e34282fbb56f5cbf5f31d59c9cd5029ac480aa08fad4506954000',
      'config/sessions/transcript-session-accessor.sqlite-history-projection.worker-DvxbigDG.mjs': '32c58a09546b7f295c9cfb828a08764064c1292f40fc32c1942aa2f0116c7831',
      'chat-history-budget-Bpjc3wRj.mjs': '67e1ddad2c2bda9fa3beff7dd13f1b1cc8e21d1ac73cc11b3ff462e17ab3d65c',
      'chat-history-pages-CO7zt0Zq.mjs': 'fdf5168bf21bb255c83ba691c5401889eff01d413373a7a3bad9911be1acf401',
      'chat-history-reply-messages-DThzavbB.mjs': '164889622e37ee452ed973235b4d5ce5cf7ef8488b61683ff06b136c91c79282',
      'config/sessions/session-transcript.worker.js': '80b6105dfc2a2b72ffc719d9c26821faad4562074982d7af3dc78220033f2224',
      'config/sessions/transcript-chat-history-budget-CUbC1GP6.mjs': 'dd660c733888aaba3b8d5fc0a874128fa92a25abe386995184d98c8fa54a3e6f',
      'config/sessions/transcript-chat-history-page-kernel-DYrCQ3HX.mjs': 'dfa37a8f4fbcffcc6792eb14894609013932782b632c9d7ba2be1d2ff57ece12',
      'config/sessions/transcript-chat-history-reply-messages-BxmbU3Rc.mjs': '2d12f708aa1f89bfc27aa2e192b54ca29ff8366a4c492849fd1f2f19e3252d2f',
      'config/sessions/transcript-chat-history-reply-messages-T54NeT7F.mjs': 'ce2cebc1218714adb1fd6143d27f921991d892953789f2e9a3c2da417115e551',
      'config/sessions/transcript-chat-history-response-page-B1QjDxYx.mjs': '8cb0b70fe1a632d40e8002aa11f755a3730aff0b77f2e343c7e7d16ada15be86',
      'config/sessions/transcript-chat-history-response-page-CY7B-ieR.mjs': 'b22a31e4089893ed7ffca302215af46493f5223f7e0193e9e5b272b411d42440',
      'config/sessions/transcript-cli-session-history-NZRv6SgL.mjs': ['a685de29a41ae6fa411d00d75f9dfd776e9715b6fa50751f4676b5843a854195', 'd96d17533cf24b05cf2b3977967bc7286d856d821492596e9b62d7e208ab8ec3'],
      'config/sessions/transcript-openclaw-agent-db-readonly-CnB2DxtU.mjs': 'e9a4de049b2b71f0b74f9015716369dba1fe1b63c5dc7a8f82fe0c0b5ab03763',
      'config/sessions/transcript-openclaw-agent-db-readonly-Dn6YzkCy.mjs': '7046c27a69b8cc9e6a5459a8dea7101ca3689f6ef8d1df9931b7af09301b90eb',
      'config/sessions/transcript-openclaw-agent-db-readonly-open-D0PmCtOb.mjs': '4c68ccf7387afa4693fb309482337a0a3ef53eeab9aa28f70e308c47548a4d79',
      'config/sessions/transcript-openclaw-agent-db-readonly-scope-BtUrtGBH.mjs': 'f1e8f2c1bfdec7c48425d16b034d653b8d533dd6ef6433d91bd3cb03a8e2371d',
      'config/sessions/transcript-openclaw-agent-db-readonly-scope-CUoqBe_C.mjs': 'b2a0cc19966597fd17b0f1ec28928a4bd891f2c6a23958f84652cd5e7116557b',
      'config/sessions/transcript-session-accessor.sqlite-entry-list.read-C92uUFGQ.mjs': '0439c1bc9b3855f9bd7fea3627a147ecfe32fb218f44fb00698f2fde028ee1a7',
      'config/sessions/transcript-session-accessor.sqlite-entry-list.read-CrA9TMSW.mjs': '5fd8892be14482bcfb1f41a55d7e6b30ef9f11031676ec005a096f89c72defae',
      'config/sessions/transcript-session-accessor.sqlite-entry-read-rNXf1w-d.mjs': 'd49bc3b9d722f8e3dabb25c8e19496717a71703203cae4313ef67a4759a2c691',
      'config/sessions/transcript-session-accessor.sqlite-read-scope-CkYlXfG-.mjs': '9bb989b37779ae95ea1ef044ba391ad9884bfd3cdb1406013d597f9ec1193e55',
      'config/sessions/transcript-session-accessor.sqlite-read-scope-CzSx9F7i.mjs': '75d4e17e4158d95c503828cfecc11441d30da5bf148fa5ccd2ba2cd75f8bc1c8',
      'config/sessions/transcript-session-accessor.sqlite-transcript-watermark-Bh0V5mdo.mjs': '8e4e95d2ad1500d1fd4c800affdc37c99d14ade1372712c580329ffc19e76ed6',
      'config/sessions/transcript-session-accessor.sqlite-transcript-watermark-DzoBoAl6.mjs': 'eaebc7cf0a57c414553358acf3e9749a65426ad6f05b7c9778b3a5b37ed89e3b',
      'config/sessions/transcript-session-accessor.sqlite-transcript-watermark-read-B2ZgAbWI.mjs': '27bb94a8555afc6fe817d819bd4549f16d78909f74f74da144de937d898596fe',
      'config/sessions/transcript-session-cold-storage-state-C0pH0xD1.mjs': '8e431c42c1a7a877491cdf4089f81a92e3b622931426bf1cb63b6adc772f0933',
      'config/sessions/transcript-session-history-worker-reader-BAneq5Y9.mjs': 'f825a2e8c77190fb8d60e660a3b60965a74e67dbfb8ec65058caf220620bc053',
      'config/sessions/transcript-session-transcript-worker-runtime-Bt-bYkpP.mjs': '05a379e2e16d4762eacf6c587fe40b4d08b90e6431f35eae8ee53531bf2a58cb',
      'openclaw-agent-db-readonly-BCGOxPi_.mjs': 'f8c5944fd9c0ed2eaabe4a28ef2363957da1b5885655bf2c59609d88d9e546d7',
      'openclaw-agent-db-readonly-b8tssDp5.mjs': 'c26c42ccdaf6480c8524401400381202b5729bec6bfd14a3fb546c1c3cba5054',
      'openclaw-agent-db-readonly-open-CZWXpYaN.mjs': '483b5618c23c696330273f90fd444d4828a45b200580e8f683855e5b70629d2d',
      'openclaw-agent-db-readonly-scope-DqkNd_F9.mjs': '98b78926546546f6f450d1a13c7c0e7db8db1825ba31f71fd6ff7f4e0523cfd1',
      'plugin-sdk/session-store-runtime.js': '54e6deabae2a1b82b60b824859240f59372de995cede273c116257dbe83dc823',
      'runtime-process-entrypoints-B7gUp0Rn.mjs': '737f3b831725fe0869417bb3c940e3e503063b84697198f36e1ce71363d93439',
      'session-accessor.sqlite-entry-BpMtmecE.mjs': '47f3b3f1b16df0373a8bf7b18bb9ed783d0972e739078ba46b528cac58c62ec9',
      'session-accessor.sqlite-entry-list.read-BAl_AgKe.mjs': '29e3dae8fbce262b699aab5f2977dfacbb14eb890accc79724cc829dafab8b80',
      'session-accessor.sqlite-entry-read-BZcYhPD9.mjs': '1e524e379f944120c2092a5ae80be427e7c127ecb7f1df488b7691de420a4da5',
      'session-accessor.sqlite-read-scope-Tznhv8TF.mjs': 'b1be5083904f70dcbf97b6a6ce8d5b070fb14ed6dac5769931317ea0e14ca2e0',
      'session-accessor.sqlite-transcript-watermark-CZL3fh2U.mjs': 'fe98f56b7cf7037d490b8559a895b5f0f48a2d99116d8535c18e8f38b5c91253',
      'session-actor-memory-owner-Co-OHKqw.mjs': '77dc15c5caaf82be85a7db5c47dd23172e7829c9076921c04d3bebf8f5def0fd',
      'session-actor-transcript-read-B5PdbRQW.mjs': '4910dbc50d1321f7930bed0ca158be76e7683b4fcc24cc9d9661fcda1d3ed951',
      'session-cold-storage-state-DNzkl3uz.mjs': 'e33eccc761afa2398e1bd0d9207d35c67f883b915e2e96246928b36f6761e4b2',
      'session-entry-projection-CDxZuLE_.mjs': '2de3aa34608537396bde635e208e07e1183d218f0b5c29da9b4f505e0a630038',
      'session-history-worker-runtime-BLX9wovk.mjs': '07270f1d35c515535f330cf6bb519abffaea77ae9ddcc0154f136a8316177ca5',
      'session-history-worker-runtime-Ds_KG_ib.mjs': 'efc84f2563acaaa529fa51839d820b48d0771d5483be77ff5319eafcd82b75b2',
      'session-store-runtime-BphHvh2V.mjs': 'fe591cf3dca682463cdb021b3c72fdeb58c564cd707fadebf1ddb101fd1d5972',
      'session-store-runtime-internal-BLa8fWeO.mjs': '622655e431cb09227a120cccb833c2d221a430afc4b98843754a0c8adae393cd',
      'session-transcript-memory-reader-P5ETk27n.mjs': '71747dfcb918bb777a4b4581249d031688f03e6d023a7c80908568c457cc13d8',
      'session-transcript-readers-CjrA8LXk.mjs': '70ee40157d04000f4986e6cfd52d23e26ca1ac9567f78a8fc984242b8a6dae63',
      'session-transcript-readers-CwBUNIJl.mjs': '238e15e07285941ea6923c76b3d34d2744e4e0567d6ad3f5ef5b74c10b578bdf',
      'session-transcript-worker-runtime-D03NiT_x.mjs': '9a4b505242398e399c8afc3dc4e7e8795c306104c63e4f0ef07c9e4870f06f0c',
      'session-transcript-worker-runtime-QukpyJhW.mjs': '104e7338d08dce7d1685181cb26f00baaf41389e6445ad78aa3968b052a1bdec',
      'session-utils.fs-DampBltq.mjs': 'f9f94abde41c2538070de3e5b8e862ddb357ecc546da08340546f44083b18318',
      'transcript-image-artifacts-CcmdOg97.mjs': '80eaf29f536ffbe40e3aabfcd253ec5193196532096d7c8de96433ad8e681956',
    },
    loads: ['chat-history-pages-CO7zt0Zq.mjs', 'chat-history-budget-Bpjc3wRj.mjs', 'session-utils.fs-DampBltq.mjs',
      'transcript-image-artifacts-CcmdOg97.mjs', 'session-accessor.sqlite-transcript-watermark-CZL3fh2U.mjs'],
    entrypoints: ['runtime-process-entrypoints-B7gUp0Rn.mjs', 'n'],
    bindings: {
      chat: {
        i: ['chat-history-pages-CO7zt0Zq.mjs', 'n'],
        r: ['chat-history-pages-CO7zt0Zq.mjs', 'r'],
        c: ['chat-history-budget-Bpjc3wRj.mjs', 'l'],
      },
      preparePage: ['chat-history-pages-CO7zt0Zq.mjs', 'i'],
      readers: ['session-utils.fs-DampBltq.mjs', 't'],
      display: ['transcript-image-artifacts-CcmdOg97.mjs', 'i'],
      accessor: ['session-accessor.sqlite-transcript-watermark-CZL3fh2U.mjs', 't'],
    },
  },
};
