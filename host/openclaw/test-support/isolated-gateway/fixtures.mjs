/** The fixture owners of each audited release, used by run.mjs, one entry per release. */
export const FIXTURES = {
  // 12.15 renames the 12.14 fixture owners and keeps their exports.
  '2026.12.15': { io: 'io.runtime-BCxZjSsg.mjs', accessor: 'session-accessor-jNOF1aNv.mjs', events: 'agent-events-C2qYxkS1.mjs', drift: 'transcript-payload-read-fZhooXTJ.mjs', shareReset: true },
  // 12.14 renames the 12.13 fixture owners and keeps their exports.
  '2026.12.14': { io: 'io.runtime-t6Lf3OBy.mjs', accessor: 'session-accessor-CpQuiIBP.mjs', events: 'agent-events-BWATZ47K.mjs', drift: 'transcript-payload-read-DQ16ttQA.mjs', shareReset: true },
  // 12.13 renames the 12.11 fixture owners, keeps their exports and has no fresh-worker case either.
  '2026.12.13': { io: 'io.runtime-CKEZmeQ3.mjs', accessor: 'session-accessor-DrPE2ZAm.mjs', events: 'agent-events-8LnF9qk4.mjs', drift: 'transcript-payload-read-Ds3teWOt.mjs', shareReset: true },
  // 12.11 keeps the 12.10 fixture owners equal apart from chunk names and has no fresh-worker case either.
  '2026.12.11': { io: 'io.runtime-Be2SFHT_.mjs', accessor: 'session-accessor-CCcjunAF.mjs', events: 'agent-events-CdvRulqO.mjs', drift: 'transcript-payload-read-EpAMrmLT.mjs', shareReset: true },
  // 12.10 keeps the 12.7 reset that ends public sharing (#212899). It has no fresh-worker case: describe no longer
  // backfills a cold row in an agent database worker. The shared worker host's entry read computes the preview
  // without writing (`readSessionRowTranscriptFieldsInDatabase`), and only background maintenance stores it.
  '2026.12.10': { io: 'io.runtime-iAbrhnzv.mjs', accessor: 'session-accessor-JPwEUR21.mjs', events: 'agent-events-DUnwsgE2.mjs', drift: 'transcript-payload-read-Z1ambyra.mjs', shareReset: true },
  // 12.7 keeps the 12.6 reset that ends public sharing (#212899).
  '2026.12.7': { io: 'io.runtime-B2R6fWIh.mjs', accessor: 'session-accessor-BypTQLo9.mjs', events: 'agent-events-CE52QY_T.mjs', fresh: ['runs.read', 'billing.read'], drift: 'transcript-payload-read-5m5Unnye.mjs', shareReset: true },
  // 12.6 keeps the 12.5 reset that ends public sharing (#212899).
  '2026.12.6': { io: 'io.runtime-DApfpscg.mjs', accessor: 'session-accessor-C-tehOx2.mjs', events: 'agent-events-CKgAR_Cj.mjs', fresh: ['runs.read', 'billing.read'], drift: 'transcript-payload-read-DnlF9O46.mjs', shareReset: true },
  // 12.5 also publishes the reset session first, so the reset takes the #212899 branch that ends public sharing.
  '2026.12.5': { io: 'io.runtime-Cgay-QbM.mjs', accessor: 'session-accessor-BQRwnFhY.mjs', events: 'agent-events-DtfOk3we.mjs', fresh: ['runs.read', 'billing.read'], drift: 'transcript-payload-read-By46ieb8.mjs', shareReset: true },
  '2026.12.4': { io: 'io.runtime-CPysqZS6.mjs', accessor: 'session-accessor-DSnv1O5M.mjs', events: 'agent-events-DtfOk3we.mjs', fresh: ['runs.read', 'billing.read'], drift: 'transcript-payload-read-By46ieb8.mjs' },
  '2026.12.3': { io: 'io.runtime-DSOqaQbE.mjs', accessor: 'session-accessor-BizF2kjr.mjs', events: 'agent-events-K7JvBFQH.mjs', fresh: ['runs.read', 'billing.read'], drift: 'transcript-payload-read-CO9wpr-Z.mjs' },
  '2026.11.11': { io: 'io.runtime-Dx4-ZN3b.mjs', accessor: 'session-accessor-B3k42Sk-.mjs', events: 'agent-events-D3onoL-i.mjs', fresh: ['runs.read', 'billing.read'], drift: 'transcript-payload-read-CZsHbK7Y.mjs' },
  '2026.11.7': { io: 'io.runtime-DY5QIR7w.mjs', accessor: 'session-accessor-BMTF_qR9.mjs', events: 'agent-events-3a2tUhir.mjs', fresh: ['runs.read', 'billing.read'] },
  '2026.11.6': { io: 'io.runtime-BA4ZFwhg.mjs', accessor: 'session-accessor-Dsz7Y7Ct.mjs', events: 'agent-events-D4f1SVjv.mjs' },
};
