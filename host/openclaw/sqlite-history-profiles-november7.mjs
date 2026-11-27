import { CLAUDE_HISTORY_CLOSURE_PINS } from './sqlite-history-profiles-november7-closure.mjs';
import { SANITATION_PINS } from './runtime-reach-november7-display.mjs';
import { HISTORY_REACH_PINS, SHARED_REACH_PINS } from './runtime-reach-november7.mjs';
import { TRANSCRIPT_WORKER_PINS_A } from './worker-bundle-november7-transcript-a.mjs';
import { TRANSCRIPT_WORKER_PINS_B } from './worker-bundle-november7-transcript-b.mjs';

/**
 * Exact 2026.11.7 reader owners, in the 11.6 layout: response-page helpers are
 * inlined into chat-history-pages, and the transcript worker keeps its own
 * bundle under config/sessions/transcript-*. Each duplicated stem is one
 * implementation plus a dynamic-import namespace facade over it, and both are
 * pinned where the runtime reaches them. The audit that maps every owner to
 * 11.6 is OPENCLAW_2026_11_7_HOST_AUDIT_2026-11-24.md.
 */

export const NOVEMBER_7_PROFILES = {
  '2026.11.7': {
    nativeIdentity: true,
    pins: {
      ...SHARED_REACH_PINS, ...HISTORY_REACH_PINS, ...SANITATION_PINS,
      // The rest of the transcript worker bundle. With the tables here it is pinned whole.
      ...Object.fromEntries(Object.entries({ ...CLAUDE_HISTORY_CLOSURE_PINS, ...TRANSCRIPT_WORKER_PINS_A, ...TRANSCRIPT_WORKER_PINS_B }).map(([name, hash]) => [`config/sessions/${name}`, hash])),
      // Pristine bytes, and the composed bytes of the claude-history and
      // claude-cli-import-system-prefix repairs. The composed module is
      // function-for-function equivalent to the accepted 11.6 composition
      // apart from 11.7's own projects-directory change.
      'config/sessions/transcript-cli-session-history-C7UKuswt.mjs': ['f5251444fd4747627e93abf3142313bb0330e7e4c8f979993a813f261091a059', 'f2b33e0f65bd1bec1f0c6102bfdc846ee5ed5c6354a43516e4ed6ee6bec83ff4'],
      // The 11.6 owners' 11.7 counterparts.
      'chat-history-budget-DJl_F25V.mjs': 'db8e632ed686cbaad8b9c0d6f8c6fb9fdc5a41875feb91d8a33a80f96faf3bb7',
      'chat-history-pages-MvIurjv5.mjs': 'db8b451701c17baa890226a4a246f4bb3f19672ac2f1766a091901bb1f7a544c',
      'chat-history-reply-messages-D_MtgsP1.mjs': '6e27e86912caaacc33da182721c49474a34d5b8558c797f0aecbdd1b17b114fe',
      'config/sessions/session-transcript.worker.js': 'aa2072fac760940d6f7e1f2c15f03fa623aed576fa1ccefe189c2040fb6102e3',
      'config/sessions/transcript-chat-history-budget-CATa_8y6.mjs': '266055b3927d6af79370511fb78fe0a6d6d3e4d554b72e6b719fe0b4a9fa794c',
      'config/sessions/transcript-chat-history-page-kernel-CNpphNpU.mjs': '899f13dc934eabee015ebc0d84b670f96e6ca3251af4206c39a047f4233a0d1f',
      'config/sessions/transcript-chat-history-reply-messages-Cl2t5ZLX.mjs': 'ff0734c7c48d653c4ab0ba01e08369fd27cdc2da17f42a17cd904e6471925bd9',
      'config/sessions/transcript-chat-history-reply-messages-ClYRcHVH.mjs': '8ef205265316350d6eea1b00f1a252c0426f7d9052c501ad4b9937264e43be9f',
      'config/sessions/transcript-chat-history-response-page-6EWn1bMn.mjs': '9d503b33ffae003e48008ebe2d86320b398a1190f7d067534c7b20d41633467d',
      'config/sessions/transcript-chat-history-response-page-B7PMbJ1a.mjs': '8d96e9431a0fce9ef8e268dedd1b9de32711c8af63a0d03cc80061fed81e1782',
      'config/sessions/transcript-openclaw-agent-db-readonly-CW9obh_W.mjs': '117b0397042053eb589f7206d70883d15bd8134c51b9c657e850cf68746a51c8',
      'config/sessions/transcript-openclaw-agent-db-readonly-DaisRYG7.mjs': '1bebe708cdc0cd583981c6375d8bef4544ff24c65224bc29c7453138421f3f53',
      'config/sessions/transcript-openclaw-agent-db-readonly-open-Dv_3T_P6.mjs': 'e57019ea3b3a5337b1e9afb136ee2f39163fed5ee117a13ed2f4800d1666fa66',
      'config/sessions/transcript-openclaw-agent-db-readonly-scope-BNelNV2F.mjs': '48e70b14e32d3f7f3cbe8c1eff3f6084b17d7d0b5fb2e9eb5ea6722120e30c52',
      'config/sessions/transcript-openclaw-agent-db-readonly-scope-TnC6UEvy.mjs': '5bf70d0b89191196f66273636169afed1acfb8402ca03082463432d736cbe0d5',
      'config/sessions/transcript-session-accessor.sqlite-entry-list.read-C11vGM9Z.mjs': '84e24410ab21c4e5d61260d32053bad98015034166be14fb6924e563bf993b7b',
      'config/sessions/transcript-session-accessor.sqlite-entry-list.read-COElhw7t.mjs': 'faa194cd497a3d86e1a54e1abbc6d8f2e3b0214d29f14386587cd1595dc0a476',
      'config/sessions/transcript-session-accessor.sqlite-entry-read-CxWSm3LG.mjs': 'abc5ed839afffc5fa0fb0461f92fc227f006edae403bd39a8159017b2cdf0788',
      'config/sessions/transcript-session-accessor.sqlite-history-projection.worker-CAfL4Lr9.mjs': '7e73f322ddcf9475c23a0e9f7ecd6d5f9ea16d004df5132c02fb3cd451ccae4c',
      'config/sessions/transcript-session-accessor.sqlite-read-scope-CaQA2aCR.mjs': 'f243039e048aa6208cd4d32c1c0c08d2c78ac51996b333a06454580c3a800102',
      'config/sessions/transcript-session-accessor.sqlite-read-scope-CvFNS8IZ.mjs': 'f58c5fd8c7b3a24725d0cf2d72043073d35f29586d46559d19265f8859620814',
      'config/sessions/transcript-session-accessor.sqlite-transcript-watermark-3jKgBNQM.mjs': '35ed0c99b9828e29597285fe60760599e9e8bb704d047fe202abdb1844a38495',
      'config/sessions/transcript-session-accessor.sqlite-transcript-watermark-DAhYfWUq.mjs': '2104d97ba1371544794ea2cb9781f3692094a183230cde3a0bc1b29389db3ec4',
      'config/sessions/transcript-session-cold-storage-state-C4qmhOSK.mjs': '530865d6fbf643ad458d2ccc811c6c2ab5ab32bda535c6aa6580fb2ae99020e7',
      'config/sessions/transcript-session-history-worker-reader-CRD87UDL.mjs': '8f41d03fdf0e8034540f28390605a8d9a0621eba0f20ebb9b872eb22455c1022',
      'config/sessions/transcript-session-transcript-worker-runtime-BEMndo6k.mjs': 'c30d007a10b2ff32f554ef606de1a0203172435e07885001fc5860e52a8105d3',
      'openclaw-agent-db-readonly-8IcG99EH.mjs': '4f66b9e9174fd218140098cd2293df27fb597faca7b6c970f8c42947c0ae474a',
      'openclaw-agent-db-readonly-B3AXzpi-.mjs': 'e041a93ddf895f9b78fb5547d0fb5baeda8888e0a719caa4eb379a3fbec326dd',
      'openclaw-agent-db-readonly-open-DbMesjZ2.mjs': 'a0521b231440493a8e523c44d5374a2c9f118c367e9ae34f0bd7f72e11efa56a',
      'openclaw-agent-db-readonly-scope-DuKDs8Er.mjs': 'ce5be596a06328bd1a4d954a4269d5cc4775588b1c27cb29e142683d2f3c64e1',
      'plugin-sdk/session-store-runtime.js': '00c9012c597adc22a8693f5c06f0c9c44efeb3451b84b272ca510c32f90a48e6',
      'runtime-process-entrypoints-Blm_vyJm.mjs': '8fc8b4b41ae540e1a7c4c13c5b5a15781825835ee466d14ec7ed54c023ac712f',
      'session-accessor.sqlite-entry-BORN_8PM.mjs': 'd8da0001f5105de6156b219e9df11bf784fcfb5cffb9519c117c680cae9e9934',
      'session-accessor.sqlite-entry-list.read-DyGgyqTZ.mjs': '86b1f2b39f7d072f9756c889e79f56bda95d9d76409d7d2a343eef5c7d593804',
      'session-accessor.sqlite-entry-read-B9sR5TFF.mjs': 'dac25446b7abdeb5fb33960555259057593b3ba7dbd83f7f58b8270b048e6920',
      'session-accessor.sqlite-exact-read-C6hnvhlt.mjs': '0d9bd5015fb65b29988298b4205500409d6c9a94a0b19754a24df1c3f6894ce4',
      'session-accessor.sqlite-read-scope-C_GNnfPJ.mjs': '51c351e7e6969acaa1a47d81d941749b9295b5607bac42e527096dc9c2eed1e2',
      'session-accessor.sqlite-transcript-watermark-DvPLwYtq.mjs': '3b3c4142582a61e4a2ce87bbfae289fb8f2748b901901f4f9297ddb427bac211',
      'session-actor-memory-owner-DRpZ0XX2.mjs': '938fb2da4161ee9cea7f5daa7e0d2de34ea41b2ad9d9e9dfbff14f8d5b583225',
      'session-actor-transcript-read-ud81pG4a.mjs': '42a64be6201c48a139b3aa20e4d22337f34ce0bd1f4dc78c93c063108adb2863',
      'session-cold-storage-state-CUr3MKTw.mjs': '9f642ca781c831264be9b6d50b40b616f7f67146720a989ec3f6995df1f24005',
      'session-entry-projection-ncqx2CJQ.mjs': '931c70708e059e39aeb0c96e38ca50757d7cc3b86285f91e07e6ca7bcca7228a',
      'session-history-worker-runtime-Db_Tgegw.mjs': '60af91fcd7a66125cf68667d358cd86d14864cedfa438d9805d2b21c07898ed7',
      'session-history-worker-runtime-ZYCSwqe-.mjs': 'd2d382b4ee3b8253651ef06fdd4567c98765c0bdc1dc2014b81c9ed11db910ad',
      'session-store-runtime-CznME_7w.mjs': '4e5fb7e26cd50c989893a3a5fdaccc7e0c61602d1c5d959e8d61d5f85bbf23fc',
      'session-store-runtime-internal-DdiRNFCs.mjs': '6eef3bbcf099ff2d0dddc715468f5fb06b0bd8a0906dfb172b9be31d8e4ebc45',
      'session-transcript-memory-reader-BcxxwSnB.mjs': '352fb59daa54d5c49cb6e38f46dbdca86b456b7c0bbc1a333e4d0dd5fccac48e',
      'session-transcript-readers-BkIsjHaS.mjs': '1af921fbe20841f98a94ce531ea5ede1dcd6d95e5b6019b1fcc7071d73ad9bf2',
      'session-transcript-readers-Dk9hsNSw.mjs': 'ad168bfc4134fe07521036830e1f86ee58ac0815c45342ff3097a19672fb0d13',
      'session-transcript-worker-runtime-DtmYd76H.mjs': '23177c96bbb9aced245e031c9fa8187127f0d38f543a0b0698b14ee598572207',
      'session-transcript-worker-runtime-OB71X1F3.mjs': '689d5ad719944e9e51c8236876a43fe16f951ce3e892899db9446050568e8ee3',
      'session-utils.fs-bIf8ZZfW.mjs': '52e72614bd294ea2b9d37d35792708163b70d5bbccbdc5930d7674f7a120f882',
      'transcript-image-artifacts-CcmdOg97.mjs': '80eaf29f536ffbe40e3aabfcd253ec5193196532096d7c8de96433ad8e681956',
      // Read-path owners 11.7 adds or the runtime trace shows our reads loading.
      'agent-database-admission-BLpHiStH.mjs': '3219900944fbe07ef8a511f4d98c97ba1b6d6f678d66bacd3ce7b37212933b65',
      'agent-database-readers-kAORIt-A.mjs': '18f8af51e361e436e2bffcc916d6ea20b267da5309e2652d4c9d4018c81589bd',
      'agent-deletion-journal-status-jn5XipxT.mjs': '0d0ccdb151078cd432381b66a02f68c1bf9bc891954b94367bb17a6c873fa9c5',
      'chat-display-projection.core-BSOFbjve.mjs': 'd6c1f46fa343a8cccf0931adefae318dfb94a423d74c6a3778f87be2aa1e1cf5',
      'chat-display-projection.history-D5oblcFC.mjs': '774e59f57ac2486460d171c5e36cf301ec804df3d6a49b5a99f404dd2d35e775',
      'config/sessions/transcript-agent-creation-claim-DOcIYT3k.mjs': '76ecdb9a177b3d64e0fe4167e19cdac581acda6ed14c9c8f16efeeae454bd68d',
      'config/sessions/transcript-agent-deletion-journal-status-CbQ49XdK.mjs': '6113349e1b3fee733a5cb61c07c7221ddcf4a78f92b13cf8d3d8884c36ccb293',
      'config/sessions/transcript-chat-display-projection.core-C3dcvE0S.mjs': 'd8f4e600b850a434d2b7e4ee1e2dff72fe205b90766dd7566de2c92a90f81b98',
      'config/sessions/transcript-chat-display-projection.history-DeQEXPSc.mjs': '0a76a2903ad4b859b3f4bb45246916f2ae79bc2dbb5a3531bac614029391da66',
      'config/sessions/transcript-cli-session-binding-Clb62W6k.mjs': '6ff4f1ea4a2fdbb29a61d9b89900502060ae878c9b6e345a86eb64e1b9d30431',
      'config/sessions/transcript-openclaw-agent-db-borrower-OWR3_KQ5.mjs': '18de581fa9b73c321d7a969d0f61f04b9a9c6e250f239abb45adb692737f9969',
      'config/sessions/transcript-openclaw-agent-db-resources-C3oPTViJ.mjs': 'e67586b361bde21c13bcf06d60649b0b12f0b4ff9c7cf68b4f86e067490991bb',
      'config/sessions/transcript-paths-C2G0CHVG.mjs': '0bf01378424ae1ee41addf97b6ef215827c446c017371767f89258e1afe766e8',
      'config/sessions/transcript-sender-identity-Dq9Nb8q7.mjs': 'fc88e7de41f555480637d2722235881399d01a65d5eecc12e21e125f7fc9ad4a',
      'config/sessions/transcript-session-accessor.sqlite-entry-facts.worker-DatAam6T.mjs': '69342b2ae4df9a0952fc8194b19873dc50818744f96fa9a3327b67d4db20f987',
      'config/sessions/transcript-session-accessor.sqlite-exact-read-JtOSQ8K0.mjs': 'baf2f4ee2f20d439f32fde421be24d195e8f94a8ae77980c33b669ec4155ebcd',
      'config/sessions/transcript-session-entry-list.worker-hPSRHeTh.mjs': 'd7e277f6dcfd998a930c313b7feda0427a6b6f1f3ad52c809421f24d4209f670',
      'config/sessions/transcript-session-entry-read-result.worker-DbyKV9_a.mjs': 'ad012711de7df1db113be71bc822cef3c827935537b4e6155d4e501cb514d160',
      'config/sessions/transcript-session-entry-read.worker-BQqRDsQO.mjs': '156da80d30e269ebf0f1451be21c645bdb115083ec8d87afcb5d57816d432195',
      'config/sessions/transcript-session-runtime-target-read.worker-BUmSLDP1.mjs': 'ca66a60751b64c3736ee4a638763de02639a35b5c044a46f53a793e9881e9c91',
      'config/sessions/transcript-session-store-target.worker-79qiR_Xf.mjs': 'ebe3051dfa743cf87e13d3fcf4762416c07dd3b4ed1cc7b973b7853f34636530',
      'config/sessions/transcript-session-transcript-read-fence-BJvZlLKN.mjs': 'c113b29a5fd1bafa47a62d33a573de33558c1283b9dab8e674774c2c1a282ae3',
      'config/sessions/transcript-src-CXuw9ooz.mjs': '9485dd75b2c53cc8fd518ee47efb37e7fba57f9597ee7be3d8f736effaf86a4d',
      'openclaw-agent-db-resources-Dp8HvLsg.mjs': 'c13b08024c5017d3e6a9f45cd6060733b0fad6133fe061a55d6518a635a77840',
      'session-accessor.transcript-target-m3A5qmX9.mjs': '525c2ea7c588a9d417aacd9e820fa550b0113fcb399b20e1dc3bb7572d7b2748',
      'session-entry-read-runtime-BIqqzIN4.mjs': 'bddb021c889333c3974cfecb0ddb12bb44ec3315ae91825dea8e20a948f006dc',
      'session-transcript-worker-resources-DPiiGx2Q.mjs': 'd0cdd4bad3e0a4f4b525b472001991fd0950b09875a18464589778ab1c654330',
      'transcript-target-binding-BOTl_4d5.mjs': 'b86b0dd8bafe389c60deba5d1cfc2f9d08ebb2efcaf359edb89b3628bde25985',
    },
    loads: ['chat-history-pages-MvIurjv5.mjs', 'chat-history-budget-DJl_F25V.mjs', 'session-utils.fs-bIf8ZZfW.mjs',
      'transcript-image-artifacts-CcmdOg97.mjs', 'session-accessor.sqlite-transcript-watermark-DvPLwYtq.mjs'],
    entrypoints: ['runtime-process-entrypoints-Blm_vyJm.mjs', 'n'],
    bindings: {
      chat: {
        i: ['chat-history-pages-MvIurjv5.mjs', 'n'],
        r: ['chat-history-pages-MvIurjv5.mjs', 'r'],
        c: ['chat-history-budget-DJl_F25V.mjs', 'l'],
      },
      preparePage: ['chat-history-pages-MvIurjv5.mjs', 'i'],
      readers: ['session-utils.fs-bIf8ZZfW.mjs', 't'],
      display: ['transcript-image-artifacts-CcmdOg97.mjs', 'i'],
      accessor: ['session-accessor.sqlite-transcript-watermark-DvPLwYtq.mjs', 't'],
    },
  },
};
