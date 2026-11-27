import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import type { TranscriptRenderRow } from './transcriptRenderRows';
import { opaqueDatasetID, type TranscriptViewportDiagnosticEvent, type TranscriptViewportDiagnosticFields } from './transcriptViewportDiagnostics';
import { sameTranscriptRenderRow } from './transcriptVisibleRows';

/*
 * TEMPORARY BUG-328 tail-paint breadcrumb. Remove this owner, its hook and its
 * TranscriptPane wiring once BUG-328 (native transcript blanking) is resolved.
 *
 * It records only anomalies about the selected session's newest prose rows:
 * a collapsed measured cell, re-keyed tail rows and an unexplained scroll jump.
 * Each record names the JavaScript layer (layout, key churn or viewport). When
 * a reported blank leaves no record, the cause sits below React commit and
 * layout. Records hold lengths, counts, heights and hashed keys, never text.
 */

export type TailPaintKind = 'layout' | 'key' | 'data' | 'scroll';
export type TailPaintContext = Readonly<{ fontScale: number; hasNewerHistory: boolean }>;
export type TailPaintList = {
  getLayout(index: number): { height: number; isHeightMeasured?: boolean } | undefined;
  getWindowSize(): { width: number; height: number };
};

const KIND_INTERVAL_MS = 30_000; // one record per anomaly kind per 30 s
const LIFETIME_RECORD_LIMIT = 12; // the persisted ledger keeps only 40 lines
const TRANSITION_WINDOW_MS = 2_000;
const TRANSITION_LIMIT = 6;
const ANNOTATION_LIMIT = 4;
const INPUT_WINDOW_MS = 1_000;
const WRITE_LIMIT = 8;
const ENTRY_SETTLE_MS = 2_000;
const TAIL_ROWS = 3;
const PROSE_SEARCH_LIMIT = 24;
const MATCH_SEARCH_LIMIT = 64;
const LANDING_TOLERANCE = 32;
const NON_PROSE_KINDS = new Set(['blank', 'fence', 'rule', 'image']);
// Software keyboard frames and pane geometry move the viewport legitimately.
const INPUT_TRANSITIONS = new Set(['kb-show', 'kb-hide', 'resize', 'width', 'font']);

type ProseBaseline = { key: string; index: number; length: number; identity: string; height: number };
type ScrollSample = { offset: number; contentHeight: number; viewportHeight: number };
type ViewportWrite = { at: number; offset?: number | undefined; tail?: true };

/** Newest visible text row, bounded to the last rows of the committed list. */
export function newestTranscriptProseIndex(rows: readonly TranscriptRenderRow[]) {
  for (let index = rows.length - 1; index >= Math.max(0, rows.length - PROSE_SEARCH_LIMIT); index -= 1) {
    const row = rows[index]!;
    if (row.presentation.conversation && !row.fold && !row.questionCardOnly && !NON_PROSE_KINDS.has(row.compiled.kind)) return index;
  }
  return -1;
}

function keySuffix(row: TranscriptRenderRow) {
  const prefix = `${row.message.id}:`;
  return row.key.startsWith(prefix) ? row.key.slice(prefix.length) : row.key;
}

/** Same message under a possibly different ID: exact, proven live alias or a same-run, same-length copy. */
function stableMessageMatch(previous: WorkspaceMessage, next: WorkspaceMessage) {
  if (previous.id === next.id) return 'id';
  if (next.absorbedLiveIdentity?.messageId === previous.id || previous.absorbedLiveIdentity?.messageId === next.id) return 'alias';
  return previous.runId && previous.runId === next.runId && previous.role === next.role
    && previous.text.length === next.text.length ? 'run' : null;
}

function rowShape(row: TranscriptRenderRow) {
  const line = row.compiled;
  const message = row.message;
  // Structural inputs that may legitimately change a cell's height. Never recorded.
  return [line.kind, line.headingLevel ?? '', line.indent ?? '', line.marker ?? '', line.table ? 1 : 0,
    row.firstInMessage ? 1 : 0, row.lastInMessage ? 1 : 0, message.attachments?.length ?? 0,
    message.approval ? message.approval.resolved ? 2 : 1 : 0, message.recovery?.state ?? '',
    message.question || message.asyncQuestion ? 1 : 0].join(':');
}

function bounded(value: number) {
  return Math.max(-9_999_999, Math.min(9_999_999, Math.round(value)));
}

export function createTranscriptTailPaintBreadcrumb(sink: (line: string) => void, now: () => number = Date.now) {
  let lifetime: object | null = null;
  let datasetKey = '';
  let rows: readonly TranscriptRenderRow[] | null = null;
  let context: TailPaintContext | null = null;
  let prose: ProseBaseline | null = null;
  let scroll: ScrollSample | null = null;
  let width: number | null = null;
  let viewportHeight: number | null = null;
  // The viewport's last reported on-screen range. Geometry is read only inside it.
  let visible: { first: number; last: number } | null = null;
  // The list from the latest settled layout, so a range reported after layout can take its baseline.
  let list: TailPaintList | null = null;
  let entryAt = -Infinity;
  let touchAt = -Infinity;
  const writes: ViewportWrite[] = [];
  const transitions: { label: string; at: number }[] = [];
  const lastAt = new Map<TailPaintKind, number>();
  let recorded = 0;

  // Geometry baselines belong to one mounted dataset. Committed rows are kept,
  // because the viewport's own dataset notice follows the rows it describes.
  const clearGeometry = () => {
    prose = null; scroll = null; width = null; viewportHeight = null; visible = null; list = null;
    writes.length = 0; entryAt = now(); touchAt = -Infinity;
  };
  const clearDataset = () => { rows = null; context = null; clearGeometry(); };

  const mark = (label: string) => {
    transitions.push({ label, at: now() });
    if (transitions.length > TRANSITION_LIMIT) transitions.splice(0, transitions.length - TRANSITION_LIMIT);
  };

  const record = (kind: TailPaintKind, detail: string) => {
    const at = now();
    if (recorded >= LIFETIME_RECORD_LIMIT || at - (lastAt.get(kind) ?? -Infinity) < KIND_INTERVAL_MS) return;
    lastAt.set(kind, at); recorded += 1;
    const recent = transitions.filter((entry) => at - entry.at <= TRANSITION_WINDOW_MS).slice(-ANNOTATION_LIMIT)
      .map((entry) => `${entry.label}@${((at - entry.at) / 1_000).toFixed(1)}s`).join(',');
    try { sink(`${kind} ds=${opaqueDatasetID(datasetKey)} ${detail}${recent ? ` recent=${recent}` : ''}`); } catch { /* observation only */ }
  };

  const tailChurn = (previous: readonly TranscriptRenderRow[], next: readonly TranscriptRenderRow[]) => {
    const floor = Math.max(0, next.length - MATCH_SEARCH_LIMIT);
    for (let position = 1; position <= Math.min(TAIL_ROWS, previous.length); position += 1) {
      const prior = previous[previous.length - position]!;
      let same: TranscriptRenderRow | undefined;
      for (let index = next.length - 1; index >= floor && !same; index -= 1) if (next[index]!.key === prior.key) same = next[index];
      if (same) {
        // Equal rows are retained by identity; a fresh equal object is churn.
        if (same !== prior && sameTranscriptRenderRow(prior, same)) record('data', `row=${opaqueDatasetID(prior.key)} pos=-${position} n=${next.length}`);
        continue;
      }
      // Appends, prepends, streaming and fold changes keep each row's key.
      // A new key for the same message line remounts its tail cell.
      const suffix = keySuffix(prior);
      for (let index = next.length - 1; index >= floor; index -= 1) {
        const row = next[index]!;
        const via = keySuffix(row) === suffix ? stableMessageMatch(prior.message, row.message) : null;
        if (!via) continue;
        record('key', `row=${opaqueDatasetID(prior.key)} to=${opaqueDatasetID(row.key)} via=${via} pos=-${position} n=${next.length}`);
        break;
      }
    }
  };

  const explainedJump = (at: number, sample: ScrollSample, prior: ScrollSample) => {
    if (at - entryAt < ENTRY_SETTLE_MS || at - touchAt < INPUT_WINDOW_MS || prior.viewportHeight !== sample.viewportHeight) return true;
    if (transitions.some((entry) => INPUT_TRANSITIONS.has(entry.label) && at - entry.at < INPUT_WINDOW_MS)) return true;
    const end = Math.max(0, sample.contentHeight - sample.viewportHeight);
    return writes.some((write) => at - write.at < INPUT_WINDOW_MS && (write.offset === undefined && !write.tail
      || Math.abs(sample.offset - (write.tail ? end : Math.max(0, Math.min(end, write.offset!)))) <= LANDING_TOLERANCE));
  };

  const scrollSample = (fields: TranscriptViewportDiagnosticFields) => {
    const { offset, contentHeight, viewportHeight: height } = fields;
    if (!Number.isFinite(offset) || !Number.isFinite(contentHeight) || !Number.isFinite(height)) return;
    const at = now();
    if (fields.userScroll) touchAt = at;
    const sample = { offset: offset!, contentHeight: contentHeight!, viewportHeight: height! };
    const prior = scroll; scroll = sample;
    if (!prior || sample.viewportHeight <= 0) return;
    const moved = sample.offset - prior.offset;
    // A shift matching the content-size change is the list keeping its anchor
    // (older-page prepend) or clamping to a shorter end. Neither is a jump.
    if (Math.abs(moved) <= sample.viewportHeight || Math.abs(moved - (sample.contentHeight - prior.contentHeight)) <= sample.viewportHeight) return;
    if (explainedJump(at, sample, prior)) return;
    record('scroll', `o=${bounded(prior.offset)}->${bounded(sample.offset)} h=${bounded(prior.contentHeight)}->${bounded(sample.contentHeight)} vh=${bounded(sample.viewportHeight)} f=${fields.tail ? 1 : 0}`);
  };


  const readTailGeometry = () => {
    if (!lifetime || !rows || !list || !context) return;
    try {
      const index = newestTranscriptProseIndex(rows);
      // FlashList's getLayout() estimates any unmeasured cell, which would
      // change list geometry. Read only a row inside the on-screen range,
      // whose measured layout FlashList's own viewability already reads.
      // An offscreen tail cannot be seen blanking, so it needs no baseline.
      if (index < 0 || !visible || index < visible.first || index > visible.last) { prose = null; return; }
      const row = rows[index]!;
      const nextWidth = list.getWindowSize().width;
      if (width !== null && Math.abs(width - nextWidth) > 0.5) mark('width');
      width = nextWidth;
      const layout = list.getLayout(index);
      if (!layout?.isHeightMeasured || !Number.isFinite(layout.height)) return;
      const length = row.compiled.source.length;
      const identity = [row.key, index, length, rowShape(row), rows[index + 1]?.key ?? '', index === rows.length - 1 ? 1 : 0,
        Math.round(nextWidth), context.fontScale, context.hasNewerHistory ? 1 : 0].join('|');
      const prior = prose;
      prose = { key: row.key, index, length, identity, height: layout.height };
      if (!prior || prior.key !== row.key || prior.length !== length || prior.index !== index) return;
      const collapsed = layout.height <= 0.5 && prior.height > 0.5;
      const halved = prior.identity === identity && layout.height < prior.height / 2;
      if (collapsed || halved) record('layout', `row=${opaqueDatasetID(row.key)} idx=${index}/${rows.length} len=${length} h=${bounded(prior.height)}->${bounded(layout.height)}`);
    } catch { /* A disposed native list must not turn telemetry into a crash. */ }
  };

  const observeEvent = (event: TranscriptViewportDiagnosticEvent, fields: TranscriptViewportDiagnosticFields) => {
    if (event === 'scroll') { scrollSample(fields); return; }
    if (event === 'layout') {
      const height = fields.viewportHeight;
      if (height === undefined || !Number.isFinite(height)) return;
      if (viewportHeight !== null && Math.abs(viewportHeight - height) > 0.5) mark('resize');
      viewportHeight = height;
      return;
    }
    if (event !== 'writer') return;
    // Every programmatic transcript scroll records one of these first.
    const write: ViewportWrite | null = fields.action === 'run-tail' ? { at: now(), tail: true }
      : fields.action === 'indexed-offset' || fields.action === 'older-anchor' ? { at: now(), offset: fields.offset }
        : fields.action === 'indexed-fallback' ? { at: now() } : null;
    if (!write) return;
    writes.push(write);
    if (writes.length > WRITE_LIMIT) writes.splice(0, writes.length - WRITE_LIMIT);
  };

  return {
    /** One lifetime per committed mount. Cleanup is terminal for that lifetime. */
    activate() {
      const owner = {};
      lifetime = owner; clearDataset(); transitions.length = 0;
      return () => {
        if (lifetime !== owner) return;
        lifetime = null; clearDataset(); transitions.length = 0;
      };
    },
    /** Session switch: forget every baseline of the outgoing dataset. */
    reset(nextDatasetKey: string) {
      if (nextDatasetKey === datasetKey) return;
      datasetKey = nextDatasetKey;
      if (lifetime) clearDataset();
    },
    transition(label: string) {
      if (lifetime) mark(label);
    },
    /** Committed rows, before child layout callbacks of the same commit. */
    sourceCommit(next: readonly TranscriptRenderRow[], nextContext: TailPaintContext) {
      if (!lifetime) return;
      if (context && context.fontScale !== nextContext.fontScale) mark('font');
      context = nextContext;
      if (next === rows) return;
      const previous = rows; rows = next;
      if (previous?.length && next.length) tailChurn(previous, next);
    },
    /** FlashList's settled-layout callback. Reads geometry, never writes it. */
    layoutCommit(next: TailPaintList | null) {
      if (!lifetime) return;
      list = next;
      readTailGeometry();
    },
    /** Structured viewport diagnostics, seen before their rate limit. */
    observeViewport(event: TranscriptViewportDiagnosticEvent, fields: TranscriptViewportDiagnosticFields) {
      if (!lifetime) return;
      if (event === 'dataset') { clearGeometry(); return; }
      const { first, last } = fields;
      if (typeof first === 'number' && typeof last === 'number' && Number.isInteger(first) && Number.isInteger(last) && first <= last
        && (visible?.first !== first || visible.last !== last)) {
        visible = { first, last };
        // A fresh transcript reports its range only after the layout settles.
        // Take a missing on-screen baseline then, or the first collapse is
        // lost. Comparisons stay with settled layout commits, so a range
        // reported mid-commit can never compare against a stale height.
        if (!prose) readTailGeometry();
      }
      observeEvent(event, fields);
    },
  };
}

export type TranscriptTailPaintBreadcrumb = ReturnType<typeof createTranscriptTailPaintBreadcrumb>;
