import { z } from 'zod';
import { questionNeedsOtherSurface, type QuestionAnswers, type QuestionRecord } from '../questions/questionTypes';
import type { WorkspaceProject, WorkspaceMessage } from '../workspace/workspaceTypes';
const identity = z.string().trim().min(1).max(512);
const questionId = z.string().regex(/^[a-z][a-z0-9_]*$/).max(128);
const answersSchema = z.object({ answers: z.record(questionId, z.array(z.string().max(65536)).max(4)) });
const questionSchema = z.object({
  questionId, header: z.string().max(12), question: z.string().min(1).max(65536),
  options: z.array(z.object({ label: z.string().min(1).max(65536), description: z.string().max(65536).optional() })).max(4),
  multiSelect: z.boolean().optional(), isOther: z.boolean().optional(), isSecret: z.boolean().optional(), url: z.string().min(1).max(2048).optional(),
  secretStore: z.object({ name: z.string().regex(/^[A-Z][A-Z0-9_]{0,127}$/), kind: z.enum(['secret', 'env']), allowedHosts: z.array(z.string().min(1).max(253)).max(128).optional(), reason: z.string().max(200).optional() }).optional(),
});
const recordSchema = z.object({
  id: identity, sessionKey: identity, runId: identity.optional(), agentId: identity.optional(),
  questions: z.array(questionSchema).min(1).max(3), createdAtMs: z.number().int().nonnegative(), expiresAtMs: z.number().int().nonnegative(),
  status: z.enum(['pending', 'answered', 'cancelled', 'expired']), answers: answersSchema.optional(), resolvedBy: identity.optional(),
});
const resolvedSchema = z.discriminatedUnion('status', [
  z.object({ id: identity, status: z.literal('answered'), answers: answersSchema }),
  z.object({ id: identity, status: z.literal('cancelled') }), z.object({ id: identity, status: z.literal('expired') }),
]);
export function questionRecordFromPayload(value: unknown): QuestionRecord | null {
  const result = recordSchema.safeParse(value);
  if (!result.success) return null;
  const record = result.data;
  if (new Set(record.questions.map(q => q.questionId)).size !== record.questions.length || record.expiresAtMs < record.createdAtMs) return null;
  if (record.status === 'answered' && !record.answers || record.status !== 'answered' && record.answers) return null;
  return record.status === 'answered' && questionNeedsOtherSurface(record) ? { ...record, answers: { answers: {} } } : record;
}
/** One connection-owned bounded registry; resolved events have no session field. */
export class GatewayQuestionOwner {
  private records = new Map<string, { record: QuestionRecord; revision: number }>();
  private sessions = new Map<string, string>();
  private sessionStarts = new Map<string, number>();
  private retired = new Set<string>();
  revision = 0; epoch = 0;
  reconcileSessions(projects: WorkspaceProject[]) {
    for (const project of projects) {
      if (!project.sessionId) continue;
      if (project.sessionStartedAtMs) this.sessionStarts.set(project.sessionKey, project.sessionStartedAtMs);
      const old = this.sessions.get(project.sessionKey);
      this.sessions.set(project.sessionKey, project.sessionId);
      if (old && old !== project.sessionId) for (const [id, value] of this.records) if (value.record.sessionKey === project.sessionKey) { this.records.delete(id); this.retired.add(id); this.revision++; }
      if (project.sessionStartedAtMs) for (const [id, value] of this.records) if (value.record.sessionKey === project.sessionKey && value.record.createdAtMs < project.sessionStartedAtMs) { this.records.delete(id); this.retired.add(id); this.revision++; }
    }
    while (this.retired.size > 128) this.retired.delete(this.retired.values().next().value!);
    while (this.sessions.size > 512) { const key = this.sessions.keys().next().value!; this.sessions.delete(key); this.sessionStarts.delete(key); }
  }
  admit(id: string, sessionKey: string, answers: QuestionAnswers) { const record = this.get(id, sessionKey); if (record?.status !== 'pending' || record.pendingOmitted) return; const submittedAnswers = record.submittedAnswers ?? answers; this.put({ ...record, submittedAnswers, answerDelivery: 'sending' }); return submittedAnswers; }
  delivery(id: string, sessionKey: string, state: 'failed' | 'unconfirmed') { const record = this.get(id, sessionKey); if (record?.status === 'pending' && record.answerDelivery) this.put({ ...record, answerDelivery: state }); }

  ids() { return new Set(this.records.keys()); }
  snapshot() { return [...this.records.values()].map(value => value.record); }
  clear() { this.records.clear(); this.sessions.clear(); this.sessionStarts.clear(); this.retired.clear(); this.epoch++; this.revision++; }
  forSession(sessionKey: string) { return [...this.records.values()].map(v => v.record).filter(q => q.sessionKey === sessionKey); }
  pendingSessions() { return new Set([...this.records.values()].filter(v => v.record.status === 'pending' && !v.record.answerDelivery && !v.record.pendingOmitted).map(v => v.record.sessionKey)); }
  get(id: string, sessionKey: string) { return this.forSession(sessionKey).find(q => q.id === id); }
  private put(record: QuestionRecord) {
    this.records.set(record.id, { record, revision: ++this.revision });
    while (this.records.size > 128) {
      const oldest = [...this.records].find(([, value]) => value.record.status !== 'pending')?.[0] ?? this.records.keys().next().value;
      if (oldest) this.records.delete(oldest); else break;
    }
  }
  event(frame: { event?: unknown; payload?: unknown }, accepted?: (record: QuestionRecord, previous?: QuestionRecord) => void) {
    if (frame.event === 'question.requested') {
      const record = questionRecordFromPayload(frame.payload); if (!record || this.retired.has(record.id) || record.createdAtMs < (this.sessionStarts.get(record.sessionKey) ?? 0)) return false;
      const previous = this.records.get(record.id)?.record;
      if (previous && (previous.sessionKey !== record.sessionKey || previous.status !== 'pending')) return false;
      this.put(previous?.answerDelivery ? { ...record, answerDelivery: previous.answerDelivery, submittedAnswers: previous.submittedAnswers } : record); accepted?.(record, previous); return true;
    }
    if (frame.event !== 'question.resolved') return false;
    const result = resolvedSchema.safeParse(frame.payload); if (!result.success) return false;
    const previous = this.records.get(result.data.id)?.record; if (!previous) return false;
    const record = { ...previous, ...result.data, answerDelivery: undefined, submittedAnswers: undefined, pendingOmitted: undefined, recoveredElsewhere: undefined, ...(result.data.status === 'answered' && questionNeedsOtherSurface(previous) ? { answers: { answers: {} } } : {}) };
    this.put(record); accepted?.(record, previous); return true;
  }
  hydrate(payload: unknown, startedRevision: number) {
    const parsed = z.object({ questions: z.array(z.unknown()).max(1024) }).safeParse(payload);
    if (!parsed.success) throw new Error('Invalid Gateway question.list response');
    const records = parsed.data.questions.map(questionRecordFromPayload).filter((q): q is QuestionRecord => Boolean(q));
    if (records.length !== parsed.data.questions.length) throw new Error('Invalid Gateway question.list record');
    const found = new Set(records.map(q => q.id));
    for (const record of records) {
      if (this.retired.has(record.id) || record.createdAtMs < (this.sessionStarts.get(record.sessionKey) ?? 0)) continue;
      const previous = this.records.get(record.id);
      if (previous && (previous.revision > startedRevision || previous.record.sessionKey !== record.sessionKey
        || previous.record.status !== 'pending' && record.status === 'pending')) continue;
      this.put(previous?.record.answerDelivery && record.status === 'pending' ? { ...record, answerDelivery: previous.record.answerDelivery, submittedAnswers: previous.record.submittedAnswers } : record);
    }
    for (const [id, previous] of this.records) {
      if (previous.revision <= startedRevision && previous.record.status === 'pending' && !found.has(id)) this.put({ ...previous.record, pendingOmitted: true, ...(previous.record.answerDelivery ? { answerDelivery: 'unconfirmed' } : {}) });
    }
  }
  expire(now: number) {
    let changed = false;
    for (const value of this.records.values()) if (value.record.status === 'pending' && value.record.expiresAtMs <= now) { this.put({ ...value.record, status: 'expired', answerDelivery: undefined, submittedAnswers: undefined, pendingOmitted: undefined }); changed = true; }
    return changed;
  }
}
/** A settled question from before the loaded rows waits for its part of the
 * history. Every one of them used to collect above the first row. A question
 * that still needs an answer, or whose answer is unconfirmed, always shows. */
export function settledQuestionsInWindow(messages: WorkspaceMessage[], records: QuestionRecord[]) {
  if (!records.some(record => record.status !== 'pending' && !record.answerDelivery)) return records;
  // The prompt above an omitted part is not where the loaded rows begin.
  const omission = messages.find(message => message.historyOmission)?.historyOmission;
  const loaded = messages.filter(message => !message.question && message.id !== omission?.promptMessageId);
  const times = loaded.flatMap(message => questionPlacementTime(message.timestamp) ?? []);
  if (!times.length) return records;
  const earliest = times.reduce((least, time) => Math.min(least, time));
  return records.filter(record => record.status === 'pending' || record.answerDelivery || record.createdAtMs >= earliest);
}
export function questionMessages(messages: WorkspaceMessage[], records: QuestionRecord[]) {
  if (!records.length) return messages;
  const base = messages.filter(message => !message.question);
  const slots = new Map<number, WorkspaceMessage[]>();
  const ordered = [...records].sort((a, b) => a.createdAtMs - b.createdAtMs || a.sessionKey.localeCompare(b.sessionKey) || a.id.localeCompare(b.id));
  for (const question of ordered) {
    const answer = !questionNeedsOtherSurface(question) && question.answers ? Object.values(question.answers.answers).map(values => values.join(', ')).join(' · ') : '';
    const text = question.pendingOmitted ? question.answerDelivery ? 'Answer submitted · confirmation unavailable' : 'Question no longer pending' : question.answerDelivery === 'sending' ? 'Sending answer…' : question.answerDelivery === 'unconfirmed' ? 'Answer awaiting confirmation' : question.answerDelivery === 'failed' ? 'Answer not confirmed · retry this answer' : question.status === 'pending' ? 'Waiting for your answer' : question.recoveredElsewhere ? 'Question resolved elsewhere' : `Question ${question.status}${answer ? ` · ${answer}` : ''}`;
    const row: WorkspaceMessage = { id: `question:${question.sessionKey}:${question.id}`, role: 'approval', text, sessionKey: question.sessionKey, ...(question.runId ? { runId: question.runId } : {}), timestamp: String(question.createdAtMs), source: 'live', state: question.status === 'pending' ? 'streaming' : 'complete', question };
    const index = questionInsertionIndex(base, question);
    const slot = slots.get(index) ?? [];
    slot.push(row); slots.set(index, slot);
  }
  return base.flatMap((message, index) => [...(slots.get(index) ?? []), message]).concat(slots.get(base.length) ?? []);
}

/** Questions have creation time but no native position. Insert into the base
 * vector without sorting it or allowing other question rows to become anchors. */
function questionInsertionIndex(messages: WorkspaceMessage[], question: QuestionRecord) {
  const compatible = (message: WorkspaceMessage) => !message.sessionKey || message.sessionKey === question.sessionKey;
  const owns = (message: WorkspaceMessage) => compatible(message) && Boolean(question.runId) && message.runId === question.runId;
  const start = messages.findIndex(owns);
  let end = messages.length;
  if (start >= 0) {
    for (let i = start + 1; i < messages.length; i++) {
      const message = messages[i]!;
      if (!compatible(message)) continue;
      // A later replay of this run cannot pull an old question past a new turn
      // or across a generation boundary, even with missing/skewed clocks.
      if (message.role === 'boundary' || message.runId && message.runId !== question.runId) { end = i; break; }
    }
  }
  // The explicit owning prompt is a causal floor, not a clock comparison.
  const from = start < 0 ? 0 : start + (messages[start]?.role === 'user' ? 1 : 0);
  let after = start < 0 ? messages.length : from;
  for (let i = from; i < end; i++) {
    const message = messages[i]!;
    if (!compatible(message)) continue;
    const time = questionPlacementTime(message.timestamp);
    if (time !== null && time > question.createdAtMs) return i;
    // Unknown timestamps stay in native order as potential supporting context.
    after = i + 1;
  }
  return after;
}
function questionPlacementTime(value: string | undefined) {
  if (!value?.trim()) return null;
  const numeric = Number(value);
  const time = Number.isFinite(numeric) ? numeric : Date.parse(value);
  return Number.isFinite(time) ? time : null;
}
