export const VIMICATE_SHARED_NARRATION_CONTRACT = "shared-narration-v1";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STABLE_SESSION_KEY_PATTERN = /^agent:[A-Za-z0-9_-]+:[^\r\n]+$/;
const OPAQUE_ID_PATTERN = /^[\x21-\x7e]{1,256}$/;
export const DEFAULT_LIMITS = Object.freeze({
  maximumSegments: 160,
  maximumRecordsPerSegment: 2_048,
  maximumPageRecords: 128,
  maximumTextBytes: 64 * 1024,
  maximumStateBytes: 16 * 1024 * 1024
});

export class VimicateNarrationRecordError extends Error {
  constructor(message) {
    super(`vimicate shared narration: ${message}`);
    this.name = "VimicateNarrationRecordError";
  }
}

export function fail(message) {
  throw new VimicateNarrationRecordError(message);
}

export function requireInteger(value, label, minimum, maximum) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    fail(`${label} is outside its accepted bounds`);
  }
  return value;
}

function requireTimestamp(value, label) {
  if (typeof value !== "number"
      || !Number.isFinite(value)
      || value < 0
      || value > Number.MAX_SAFE_INTEGER) {
    fail(`${label} is outside its accepted bounds`);
  }
  return value;
}

export function requireStableSessionKey(value) {
  if (typeof value !== "string") fail("stableSessionKey is required");
  const trimmed = value.trim();
  if (!STABLE_SESSION_KEY_PATTERN.test(trimmed)) {
    fail("stableSessionKey is invalid");
  }
  return trimmed;
}

export function requireSessionId(value) {
  if (typeof value !== "string" || !UUID_PATTERN.test(value.trim())) {
    fail("sessionId is not a UUID");
  }
  return value.trim().toLowerCase();
}

function requireOpaqueId(value, label) {
  if (typeof value !== "string" || !OPAQUE_ID_PATTERN.test(value.trim())) {
    fail(`${label} is invalid`);
  }
  return value.trim();
}

function requireText(value, maximumBytes) {
  if (typeof value !== "string") fail("progressText is required");
  const trimmed = value.trim();
  if (!trimmed) fail("progressText is empty");
  if (Buffer.byteLength(trimmed, "utf8") > maximumBytes) {
    fail("progressText exceeds its byte bound");
  }
  return trimmed;
}

export function resolvedLimits(overrides = {}) {
  const result = {};
  for (const [name, defaultValue] of Object.entries(DEFAULT_LIMITS)) {
    result[name] = requireInteger(
      overrides[name] ?? defaultValue,
      name,
      1,
      defaultValue
    );
  }
  return Object.freeze(result);
}

function emptyState() {
  return {
    schemaVersion: 1,
    contract: VIMICATE_SHARED_NARRATION_CONTRACT,
    segments: []
  };
}

export function recordIdentity(record) {
  return `${record.runId.length}:${record.runId}${record.itemId.length}:${record.itemId}`;
}

export function compareRecords(lhs, rhs) {
  if (lhs.runId === rhs.runId && lhs.firstSequence !== rhs.firstSequence) {
    return lhs.firstSequence - rhs.firstSequence;
  }
  if (lhs.firstTimestampMs !== rhs.firstTimestampMs) {
    return lhs.firstTimestampMs - rhs.firstTimestampMs;
  }
  if (lhs.firstSequence !== rhs.firstSequence) {
    return lhs.firstSequence - rhs.firstSequence;
  }
  return recordIdentity(lhs).localeCompare(recordIdentity(rhs));
}

function validateRecord(raw, limits) {
  const record = {
    runId: requireOpaqueId(raw?.runId, "runId"),
    itemId: requireOpaqueId(raw?.itemId, "itemId"),
    text: requireText(raw?.text, limits.maximumTextBytes),
    firstSequence: requireInteger(
      raw?.firstSequence,
      "firstSequence",
      1,
      Number.MAX_SAFE_INTEGER
    ),
    lastSequence: requireInteger(
      raw?.lastSequence,
      "lastSequence",
      1,
      Number.MAX_SAFE_INTEGER
    ),
    firstTimestampMs: requireTimestamp(
      raw?.firstTimestampMs,
      "firstTimestampMs"
    ),
    lastTimestampMs: requireTimestamp(
      raw?.lastTimestampMs,
      "lastTimestampMs"
    ),
    revision: requireInteger(
      raw?.revision,
      "revision",
      1,
      Number.MAX_SAFE_INTEGER
    )
  };
  if (record.lastSequence < record.firstSequence
      || record.lastTimestampMs < record.firstTimestampMs) {
    fail("record order regressed");
  }
  return record;
}

export function validateState(raw, limits) {
  if (raw == null) return emptyState();
  if (raw?.schemaVersion !== 1
      || raw?.contract !== VIMICATE_SHARED_NARRATION_CONTRACT
      || !Array.isArray(raw?.segments)) {
    fail("state schema is invalid");
  }
  if (raw.segments.length > limits.maximumSegments) {
    fail("state segment count exceeds its bound");
  }
  const seenSegments = new Set();
  const segments = raw.segments.map((candidate) => {
    const stableSessionKey = requireStableSessionKey(
      candidate?.stableSessionKey
    );
    const sessionId = requireSessionId(candidate?.sessionId);
    const segmentIdentity = `${stableSessionKey}\n${sessionId}`;
    if (seenSegments.has(segmentIdentity)) {
      fail("state repeats a session segment");
    }
    seenSegments.add(segmentIdentity);
    if (!Array.isArray(candidate?.records)
        || candidate.records.length > limits.maximumRecordsPerSegment) {
      fail("state record count exceeds its bound");
    }
    const records = candidate.records.map((record) =>
      validateRecord(record, limits)
    );
    const seenRecords = new Set();
    for (const record of records) {
      const identity = recordIdentity(record);
      if (seenRecords.has(identity)) fail("state repeats a narration identity");
      seenRecords.add(identity);
    }
    records.sort(compareRecords);
    return {
      stableSessionKey,
      sessionId,
      lastTimestampMs: requireTimestamp(
        candidate?.lastTimestampMs,
        "segment lastTimestampMs"
      ),
      records
    };
  });
  const state = {
    schemaVersion: 1,
    contract: VIMICATE_SHARED_NARRATION_CONTRACT,
    segments
  };
  if (Buffer.byteLength(JSON.stringify(state), "utf8") > limits.maximumStateBytes) {
    fail("state exceeds its byte bound");
  }
  return state;
}

export function narrationCandidate(event, limits) {
  if (event?.stream !== "item"
      || event?.data?.kind !== "preamble"
      || event?.data?.source !== "codex-app-server"
      || event?.data?.phase !== "update") {
    return undefined;
  }
  try {
    return {
      stableSessionKey: requireStableSessionKey(event.sessionKey),
      sessionId: requireSessionId(event.sessionId),
      runId: requireOpaqueId(event.runId, "runId"),
      itemId: requireOpaqueId(event.data.itemId, "itemId"),
      sequence: requireInteger(
        event.seq,
        "event sequence",
        1,
        Number.MAX_SAFE_INTEGER
      ),
      timestampMs: requireTimestamp(event.ts, "event timestamp"),
      text: requireText(event.data.progressText, limits.maximumTextBytes)
    };
  } catch {
    return undefined;
  }
}
