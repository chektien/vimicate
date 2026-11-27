import { createVimicateNarrationPageViews } from "./vimicate-narration-page-views.mjs";
import {
  VIMICATE_SHARED_NARRATION_CONTRACT, DEFAULT_LIMITS, fail, requireInteger,
  requireStableSessionKey, requireSessionId, resolvedLimits, recordIdentity,
  compareRecords, validateState, narrationCandidate
} from "./vimicate-narration-validation.mjs";

export {
  VIMICATE_SHARED_NARRATION_CONTRACT, VimicateNarrationRecordError
} from "./vimicate-narration-validation.mjs";

// Capture only the bounded, validated fields used by the persisted contract.
// Other item events can contain large tool payloads and never cross the worker.
export function captureNarrationEvent(event) {
  const value = narrationCandidate(event, DEFAULT_LIMITS);
  if (!value) return undefined;
  return { stream: 'item', sessionKey: value.stableSessionKey, sessionId: value.sessionId,
    runId: value.runId, seq: value.sequence, ts: value.timestampMs,
    data: { kind: 'preamble', source: 'codex-app-server', phase: 'update',
      itemId: value.itemId, progressText: value.text } };
}

export function createVimicateNarrationRecordContract(dependencies) {
  if (typeof dependencies?.readState !== "function"
      || typeof dependencies?.commitState !== "function") {
    fail("readState and commitState dependencies are required");
  }
  const limits = resolvedLimits(dependencies.limits);
  const snapshots = createVimicateNarrationPageViews({
    fail, limits: dependencies.snapshotLimits, now: dependencies.snapshotNow
  });
  let transaction = Promise.resolve();

  function serialize(operation) {
    const result = transaction.then(operation);
    transaction = result.catch(() => {});
    return result;
  }

  async function readValidatedState() {
    return validateState(await dependencies.readState(), limits);
  }

  async function commitValidatedState(state) {
    const validated = validateState(state, limits);
    await dependencies.commitState(validated);
  }

  async function record(event) {
    const candidate = narrationCandidate(event, limits);
    if (!candidate) return "ignored";
    return serialize(async () => {
      const state = await readValidatedState();
      let segment = state.segments.find((entry) =>
        entry.stableSessionKey === candidate.stableSessionKey
          && entry.sessionId === candidate.sessionId
      );
      if (!segment) {
        segment = {
          stableSessionKey: candidate.stableSessionKey,
          sessionId: candidate.sessionId,
          lastTimestampMs: candidate.timestampMs,
          records: []
        };
        state.segments.push(segment);
      }
      const identity = `${candidate.runId.length}:${candidate.runId}`
        + `${candidate.itemId.length}:${candidate.itemId}`;
      const existing = segment.records.find((entry) =>
        recordIdentity(entry) === identity
      );
      if (existing) {
        if (candidate.sequence < existing.lastSequence) return "rejected";
        if (candidate.text === existing.text) return "unchanged";
        if (!candidate.text.startsWith(existing.text)) return "rejected";
        existing.text = candidate.text;
        existing.lastSequence = candidate.sequence;
        existing.lastTimestampMs = candidate.timestampMs;
        existing.revision += 1;
        segment.lastTimestampMs = Math.max(
          segment.lastTimestampMs,
          candidate.timestampMs
        );
        segment.records.sort(compareRecords);
        await commitValidatedState(state);
        return "replaced";
      }
      segment.records.push({
        runId: candidate.runId,
        itemId: candidate.itemId,
        text: candidate.text,
        firstSequence: candidate.sequence,
        lastSequence: candidate.sequence,
        firstTimestampMs: candidate.timestampMs,
        lastTimestampMs: candidate.timestampMs,
        revision: 1
      });
      segment.lastTimestampMs = Math.max(
        segment.lastTimestampMs,
        candidate.timestampMs
      );
      segment.records.sort(compareRecords);
      if (segment.records.length > limits.maximumRecordsPerSegment) {
        segment.records.splice(
          0,
          segment.records.length - limits.maximumRecordsPerSegment
        );
      }
      state.segments.sort((lhs, rhs) =>
        lhs.lastTimestampMs - rhs.lastTimestampMs
      );
      if (state.segments.length > limits.maximumSegments) {
        state.segments.splice(0, state.segments.length - limits.maximumSegments);
      }
      await commitValidatedState(state);
      return "inserted";
    });
  }

  async function request(params) {
    if (params?.contract !== VIMICATE_SHARED_NARRATION_CONTRACT) {
      fail("contract is unsupported");
    }
    const stableSessionKey = requireStableSessionKey(params.stableSessionKey);
    const sessionId = requireSessionId(params.sessionId);
    const cursor = requireInteger(
      params.cursor ?? 0,
      "cursor",
      0,
      Number.MAX_SAFE_INTEGER
    );
    const limit = requireInteger(
      params.limit ?? limits.maximumPageRecords,
      "limit",
      1,
      limits.maximumPageRecords
    );
    // A retained view never substitutes for a current authority/schema read.
    let state;
    try { state = await serialize(readValidatedState); }
    catch (error) { snapshots.clear(); throw error; }
    const records = state.segments.find((entry) =>
      entry.stableSessionKey === stableSessionKey
        && entry.sessionId === sessionId
    )?.records;
    return {
      contract: VIMICATE_SHARED_NARRATION_CONTRACT,
      stableSessionKey,
      sessionId,
      ...snapshots.page({ stableSessionKey, sessionId, records,
        snapshotToken: params.snapshotToken, cursor, limit })
    };
  }

  async function probe() {
    const state = await serialize(readValidatedState);
    return {
      contract: VIMICATE_SHARED_NARRATION_CONTRACT,
      schemaVersion: state.schemaVersion,
      segments: state.segments.length,
      records: state.segments.reduce(
        (total, segment) => total + segment.records.length,
        0
      ),
      bytes: Buffer.byteLength(JSON.stringify(state), "utf8")
    };
  }

  return { record, request, probe };
}
