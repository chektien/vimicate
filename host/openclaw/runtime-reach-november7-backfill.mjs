/**
 * The row backfill native core schedules after a dispatched describe or billing
 * read of a session that is not in memory and whose row facts are not stored.
 * It writes the row preview and terminal model in the SQLite store worker, which
 * shares main-thread chunks, and a later read can return the result. These
 * are the modules measured executing, among them the generic worker and engine
 * code, and the closure of the preview projection.
 */
export const DISPATCH_BACKFILL_PINS = {
  'adapters-DoBZJqmX.mjs': '71febbf4bb78d94c707441b04c39c680dd0d489aa253dc07b4f2450aaad5fe5e',
  'agent-run-terminal-reply-DXju8G9G.mjs': '8ea7beb126e60792bfe766607a63d85c1c316f88c57ebc86f1300d003bebe6a5',
  'assistant-display-content-CBuMU4m5.mjs': '6c70c525d85c6de56d60fd9d718adfa0cebb9c424aebf203aecbf9c08d4948b4',
  'chat-display-projection.canvas-XAAIxHM8.mjs': '499a282b60710c37c9fe019977dd20bf07af7fe971b433ce93d7095fa1439cea',
  'chat-display-projection.sanitize-DYNE5Y5I.mjs': '3014fec4f5ec98934f19f5f446ebb70ad4498a2f6225d6b8fc40b36649d90cfd',
  'chat-message-content-DNUdbbJ8.mjs': 'e7dd1c099fb843bb6caa887e0e26c39b7103aa1af352db4174737c7d4deffca1',
  'code-points-DU5oEp0F.mjs': '33bbe87d439569f4a22380872e79d4a637e3104dcd1ff8a82758d66c7e8a4343',
  'code-ranges-2XaqsF-S.mjs': 'f95dcb428a313b9a133f8c327c4d140341c4991f9b30d2a8e9a9718cb2c9067d',
  'directive-tags-batch-D0CxS-zY.mjs': '73ec6baaab7d9305308bd1fcecb0a4d18726c59b356bee63b9ccdcd957c0bdef',
  'gateway-lock-CnWRRwYe.mjs': '5039848ffe96a8a27a529107fc9193bf1b57158212f16ef84b34790e6b5bfb70',
  'grammar-BX_b9bJA.mjs': 'c0e2f7d3231d979dcc5abb4c76b6081ca9bd2a1cabdd978304fc25ba28a0baf6',
  'heartbeat-DHK32_6H.mjs': 'b046c706080b23bf197a7850c2ccc2cecc4db5f0e1c6cfa794184caa7efb308a',
  'inbound-media-uri-DpK4_BLW.mjs': '8af201ffe25f5906373ca01bae1d8fef3ee482592a23d81e1f1af36f6ecd60b9',
  'incognito-session-key-DKs3d4Ba.mjs': '78f32b5a7f00e455b1113c0bf0b51075e2c7c362c8c6cbc1f323240e0ffa4ab6',
  'infra/gateway-state-owner-heartbeat.worker.js': '000a68b1d8b9e699aee16be0dc8c8502c8bb0c6c7a2cba7a9676dc0f5a319a1e',
  'input-provenance-DupvvURj.mjs': '026006d89f13c4cb6e5fe898e8e0d66f653d4db4ee2516a5dd1d1468e001788c',
  'internal-runtime-context-BEUlDNuI.mjs': '36953b6bdc57b5413923dd9f1761cf31d69214be4e7c0d34728c9e43557db606',
  'ip-BUyyYvdK.mjs': 'c222d59c09a04ff5a988453a8b4555130c54271b43c85820def24eb9a32c575c',
  'json-values-DaT3vVBf.mjs': '82d867410199366c03d696f7f24190f9ed17161e95933a21e5c0460a5f503bf9',
  'kysely-sync-Cj0RRS3m.mjs': '86267842a73e72adca5792d6e5bfd3639937526f3f47a4348000657eec9e08ea',
  'kysely-sync-cache-state-Bb1gOqQO.mjs': 'f5648e4f19d5c081bfe8bcb12b964d44e031ddcc1c7385d7353606ee56624de6',
  'map-size-BBr20tbc.mjs': '02c9ceba5a8f71e5732a3f93a5204a0b64775e41a82ddf2031016b5d28922796',
  'markdown-code-regions-CUsfah9M.mjs': '4660de92d19fd3a841b61e8b9927bdc351a96acd7945d0510a882991c00c94ba',
  'markdown-plain-text-B3XtgPwD.mjs': 'b41fc8f839c94b324fe1f0f17ed574f19b69dd9fb745b2adf6dd35a856e0223e',
  'mixed-silent-reply-tokens-5vt94DeG.mjs': '8429323b447a27f4354d7dd08c2c5764bd03858665a0d053a6cb66e08b0379e8',
  'normalization-core/agent-id.js': 'f915451da6e0b2590cd8bb4276813a50a64ceb51d68f1820b8f4168d64101cc8',
  'openclaw-agent-db-borrower-ChoXmWOL.mjs': 'cf3d9a66ee5971df57b483725c92c7730d0c928e59166938da8dbbd49a961051',
  'openclaw-agent-db-engine-LtxnqgCi.mjs': 'f82c39309a8ca03db15d15dced2ecdc9e4937a40fa76fa4f3ec082559aaaf9e7',
  'openclaw-agent-db-lease-C-mWV1Sd.mjs': 'dd6e33116a979d74016e5a79c9e087b09d0e26a8a95cdf797fbbf1eba19c9728',
  'openclaw-agent-db-lifecycle-Be0V7Qo1.mjs': '6a106c15f5a97ac39df09d00d1b95b1050f7fd044e5333dd66f09a519efe88ad',
  'parse-output-BsYrumRW.mjs': 'd73972185c6cf2b7d63722508cde92a0cd379793dbe1346fa3e7480a7bec8124',
  'pool-state-CmEL_mgq.mjs': '35de2d1ac20cdae280f59cce65bbef6104144bf97d03866abd3e4ecc0c841d76',
  'preprocess-CrIuhpzj.mjs': 'e742564615b79f32b02afc107ea4fd798a40ed84d6543e1177c64634a96a372c',
  'regexp-dj3rRPbj.mjs': '30c760c25f1cfb9c3cf6f194724a248cb47166268bba965424fd403e41d2a2d4',
  'registry-Dd7FIY0t.mjs': 'fb03776c6af15bcba9e99af24b2fd9f46b857891cd4daefe24de90db13d6147f',
  'rolldown-runtime-C_OpTf0N.mjs': '8ec1a546cc21f214b5d8af4d1f1b37d86e79d21827cf2b5d42edd66b4d6ad01c',
  'session-accessor.sqlite-active-events-read-D_0NTjl7.mjs': 'a9bb85a4bde2806d0d8584839f706968cdeb0f42ef2a990f76b5a3941bd157eb',
  'session-accessor.sqlite-active-projection-h1ZER9_H.mjs': '5dce03186918799070401be70843150e55a98bde60ad275f5768ffa520ba62da',
  'session-accessor.sqlite-entry-cache-CNXQmhDr.mjs': '6372c21eee06057f91c787554b208b8f6fc11abbbb83a842a7c3f2ae151e12d1',
  'session-accessor.sqlite-projection-read-TEdVCKjS.mjs': 'd1d83e80e8ca727f73db510b428f3e198cbee14a7bafe27567d0064af121b16d',
  'session-accessor.sqlite-read-scope-C_GNnfPJ.mjs': '51c351e7e6969acaa1a47d81d941749b9295b5607bac42e527096dc9c2eed1e2',
  'session-accessor.sqlite-reset-window-CB3CYjzR.mjs': '9c42a08f7590d56871e6e4ac2a40d1890de242d4a15cf5be5143c87dd678b900',
  'session-accessor.sqlite-scope-CMHLPJ-E.mjs': '4165d62b0a15f2e1befa9b2d4cc5ad55f83fc1ff1cf33cf6cc211b19a89bdcd8',
  'session-accessor.sqlite-scope-helpers-D6qwZxA3.mjs': '37a32a4972d57019de6ebf0e1fb2ee090602ddaaa99279cc2331b3a3887a0120',
  'session-actor-command-Pemf18Ss.mjs': '6f4e39d2e56be4e7e7dc51c0121004daec13a25b8190fb3129dec190f00a30dd',
  'session-actor-transaction-i617cVmj.mjs': '9c028ff81c7d75c38c36a4192b65ad49d90aa69bd58c4d4b319fafdd6ca80c89',
  'session-agent-work-admission-DwGkLOZq.mjs': 'e63f8df3741c3f8ce8d7523f860b00d8c422447c84e09035a1ac7083f6e2bd07',
  'session-display-projection-Gw_AmJmJ.mjs': 'e85d250fc68ec45bd100ff84c30eb4a610085bee00a3bf8ac05967f47581206b',
  'session-history-worker-errors-uXCeSKbh.mjs': '744ced058cd6cf2eb37b8b40ad255403f8f257659cc95637c70109527e8eb49c',
  'session-row-transcript-backfill.worker-Lgqkh6rX.mjs': '5761a735264786ea0fc2e5ffe79e27ed05686be4197b56ac71de6cf469b48c88',
  'session-sqlite-target-BRIar08Z.mjs': '024692a6e12f9ca0f69fd730b9353d32e8594fb16956d2129bad884aeb4bdb0e',
  'session-transcript-authority-D6uueTrY.mjs': 'b0e308aff597a96abdc96d12df341e75c64e34a26ba1d4576f2054f7acb791af',
  'session-transcript-context-facts-DqrXR8rQ.mjs': '46886691b15705c494720a2bc5afd816a17061b1624d4ae866696f5833534a4d',
  'session-transcript-entry-message-B2sM5h8a.mjs': '97e3bbb383aec63398dec76815cd1089de5102a80fbf578dd8d11ab8d8d39155',
  'session-worker-execution-source-CT1To1FH.mjs': 'd3e31b0b507e5551d4a9ce61f1edf9a36daa0ef371e4e70f1b359d766c34224d',
  'sql-connection-Beiyg5Dt.mjs': '4f729778c96b0f1c93c198a08872ee441bd14d5defd0ce7be4106acbf3e5310c',
  'sqlite-database-admission-BbFl31N0.mjs': 'bdfddec58efdb5f808ee603b88048de5ae2a31c020e90062e5f07f9fd52cddfe',
  'sqlite-integrity-DzOLYfQE.mjs': '29c7025f4ff95282bd46a16e5d1cb457b74ccfa36db60b5fb46636b724b32f7d',
  'sqlite-post-commit-2vTpOORP.mjs': 'f5562c7ac6c0608937aa1ddd264ed50f76094387f58d00740a11afb233699e85',
  'sqlite-reader-lifecycle-Cug3fDqm.mjs': 'b2b6a6f6071cbdb4767307fd396e1b58a33bd5325a2f99668621016133f33382',
  'sqlite-schema-facts-DC38oJ0G.mjs': 'd49bfb3a0eefe2f565ddeb7e2ac4aab7ed4dc43804865b6a4761501ece7289b4',
  'sqlite-transaction-DOsBGxoW.mjs': '22a7ef37ceccb8ac92d55c4d2908ca21c8a34f7045f6b3f3e5dc5beac09f096c',
  'sqlite-wal-C0C_jPfO.mjs': '0ff777a9fa757f224150292295d0e4d61d4ba068d06f8700d755c7ed7dc23760',
  'sqlite-worker-identity-DdZ3HD1e.mjs': '4faefbddf74b1f1460a4c05b85dea338b83b5991102770e1e2d03dc8af081432',
  'sqlite-worker-operation-settlement-BRofdTm9.mjs': 'c1dc0cb3bc59009aaa8dd4fd45d707aa748cb4d735acd6e4157ddf1d07cf003f',
  'sqlite-worker-request-custody-ZC2aFr6n.mjs': '722d25c3589300d14b56eb7f950982ece2f6927539989f56879fe6028995ba01',
  'sqlite-worker-state-context-CR8h__Vh.mjs': '4cd63133dd3cc04d9f8d973e01de94523409e78a593894b4fcb6c55215647bb7',
  'sqlite-worker-store-B38UlOyR.mjs': '279fd7a0edfa2954c0e957c240f00d6e500d3a5af3bfcdcbf9c7025e2bfe663e',
  'state/openclaw-agent-execution.worker.js': '43ca2d07f46f8b34f53e372020ead99ed796758b3fb64865b822ccb443f1be0c',
  'store-writer-queue-B36_RXST.mjs': 'a31a7d460d6aa5de1c27bb1df63b70c5d08b29c2d2e4c97f26020a5782fbe903',
  'syntax-QOMXoaW7.mjs': '5deea471d91fb86fe3b6ffda8a23d8dc559bb4c0017a66f7691ad331399cbbe8',
  'tokens-CcE6ESvH.mjs': '01108e9e15bbcc69bfe41235b0530ed8372464da825e384a2a5d61d506916006',
  'tool-block-contract-BsnlYLrK.mjs': 'ff8c3f95c69a6e3da02e22a0586a293d55244f04d447260ff3f99735194e2aef',
  'transcript-model-DRGmnGZ9.mjs': 'a624cc0d6520e4970eb57055ba364a985c9b2faf766c8419464f4fae27da3bb2',
  'transcript-payload-read-Cypb1bpC.mjs': 'ac5f5a032cbb2ebfb67b932a92721ba8cb9ab1cda855f3ce75a98082f85f1de5',
  'transcript-visible-record-DrIs_ynU.mjs': '5633464d47170ae336af5f9e7d6d9413d3647555c3faa65cd3303fd782170d6f',
  'types-iq-cNLsd.mjs': '29f0b18856aebd3d3203d39400205191c6687ca92844649fe1babc34ec7eb496',
  'url-protocol-DXxSDuQZ.mjs': '235976670f61f1bca7d5c7649d3b2aeb57d8b7eae3e0cb141b7f9e786874b9c0',
  'worker-idle-gc-BeytP_-2.mjs': 'fa0faa6ac6c323cc97717307f91b812fdc5537cb2ce44030f0bb2afd3178a4d9',
  'worker-operation-registry-DziQDvVs.mjs': 'b6286ad5edc7805614e4aa51a059fe8d7f5663b291fa6e7d7418258bfdbf0cf8',
  'worker-transfer-bytes-CoxxqDpw.mjs': '17f7ce762debdb824c78463bd24175a86c59285966309d59e8ed5716ade73958',
};

/**
 * The rest of the static function closure of
 * `backfillSessionRowTranscriptFieldsInDatabase`, so a path that no measured
 * transcript takes, such as a compressed event, is verified too. The walk follows
 * every function the backfill names to read, size, decode, project or store the
 * facts, through every module, and stops only where it enters one of these pinned
 * owners of generic work (database open, database location, admission, transaction,
 * post-commit, reader lifecycle and schema facts):
 * openclaw-agent-db, session-sqlite-target, sqlite-database-admission,
 * sqlite-transaction, sqlite-post-commit, sqlite-reader-lifecycle and
 * sqlite-schema-facts. It also stops at openclaw-agent-db-readonly and
 * session-transcript-reconcile. The backfill always passes its own transaction, so
 * it never takes those two branches, and both modules are pinned here anyway.
 */
export const DISPATCH_BACKFILL_CLOSURE_PINS = {
  'home-dir-zhqynwRJ.mjs': '78d00e1183c47f99e3d390107a869351f97359791399914de68966a7f5f9de52',
  'model-context-message-ZI8TXwRg.mjs': '0af6da3fe211c36f8d22083f6da16067e0b07a0714d3ad7b0fb91b2289d73245',
  'node-version-CYJ7qOPD.mjs': '32c69acca0431ac1a83d9fc8f2cfcced225e38529f7ad2a180598484cb62bf50',
  'openclaw-agent-db-readonly-8IcG99EH.mjs': '4f66b9e9174fd218140098cd2293df27fb597faca7b6c970f8c42947c0ae474a',
  'profile-utils-d6OWXWRX.mjs': 'c138127ae470009afab5b166a8c62c9cba774029cf1add6358e28a64f9f40c48',
  'scalar-B99y-ypk.mjs': '442612135dc0d21a9b160eb5930b8747aed5b2f51bb9023dffc1c08b76f02772',
  'session-accessor.sqlite-entry-cache-state-gxYo0CBk.mjs': '64c56d56ac579ff5cc59593850db6b28a6d47bcf05b2e86fc50dcbade7399358',
  'session-accessor.sqlite-visible-cursor-BKIsjRgi.mjs': '20a16f464f00b9445dc5e862fbf618b25b3849931b348ae26d8121276350088a',
  'session-transcript-cold-error-zvtkWn39.mjs': 'f4dbeaea2515ab4f39e54f79fb4e7d7681369fde1ca19716850657aa962ba738',
  'session-transcript-projection-error-D8lfGKCW.mjs': '6618c9eee80008fd820402231bdcfd8c4f619796bd5eb5c091a6e337bfaf2051',
  'session-transcript-read-bytes-ydKFlbIA.mjs': 'e7150cb09bf447c2a0cc4147bb07b57baa06077f76d169c6d5a758d22c866a90',
  'session-transcript-reconcile-DdiYsUge.mjs': '07c25bd2f2d1e762cbf0516a2540fd6fcfbb85090007fa246f49db4fd215868b',
  'session-transcript-report-facts-BAj6PkEy.mjs': 'ef2b271d28d4501046b5d60abb7623466d4db1d82b22a432afb3760ed0ab1fe3',
  'transcript-payload-B_ce92u8.mjs': '08839cab85a41be48b1f2defc76ae0a9fd5bd7ccf622f4814bfe4a1bc1a9f16d',
  'zstd-codec-DyrkXXaa.mjs': '01b0418ae615f46bca185041f97498e0a712b9a8dc2a347161cbe50724d8dc9b',
};
