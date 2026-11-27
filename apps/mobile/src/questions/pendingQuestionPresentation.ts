import type { QuestionRecord } from './questionTypes';
import type { WorkspaceProject } from '../workspace/workspaceTypes';

/** The broker and observed async items retain separate lifecycle authority. */
export function brokerPendingQuestionCounts(records: readonly QuestionRecord[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  const seen = new Set<string>();
  for (const record of records) {
    if (record.status !== 'pending' || record.answerDelivery || record.pendingOmitted || !record.sessionKey) continue;
    const key = JSON.stringify([record.sessionKey, record.id]);
    if (seen.has(key)) continue;
    seen.add(key);
    counts.set(record.sessionKey, (counts.get(record.sessionKey) ?? 0) + 1);
  }
  return counts;
}

export function combinedPendingQuestionCounts(...sources: ReadonlyMap<string, number>[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const source of sources) for (const [key, count] of source) counts.set(key, (counts.get(key) ?? 0) + count);
  return counts;
}

/** Derive against the full registry before rail sorting, searching or folding. The child totals are the folded roll-up source. */
export function projectsWithPendingQuestions(projects: WorkspaceProject[], counts: ReadonlyMap<string, number>): WorkspaceProject[] {
  const roots = new Set(projects.filter(project => project.kind !== 'thread').map(project => project.sessionKey));
  const children = new Map<string, { total: number; threads: number }>();
  const seen = new Set<string>();
  for (const project of projects) {
    const root = project.rootSessionKey;
    if (project.kind !== 'thread' || !root || !roots.has(root) || root === project.sessionKey || seen.has(project.sessionKey)) continue;
    seen.add(project.sessionKey);
    const count = counts.get(project.sessionKey) ?? 0;
    if (!count) continue;
    const previous = children.get(root) ?? { total: 0, threads: 0 };
    children.set(root, { total: previous.total + count, threads: previous.threads + 1 });
  }
  return projects.map(project => {
    const own = counts.get(project.sessionKey) ?? 0;
    const child = project.kind === 'thread' ? undefined : children.get(project.sessionKey);
    const total = own + (child?.total ?? 0);
    if (!total) {
      if (!project.pendingQuestions) return project;
      const { pendingQuestions: _previous, ...rest } = project;
      return rest;
    }
    const threads = child?.threads ?? 0;
    const previous = project.pendingQuestions;
    return previous?.own === own && previous.total === total && previous.threads === threads
      ? project : { ...project, pendingQuestions: { own, total, threads } };
  });
}

/** A listed subthread carries its own marker, so a root rolls children up only while they are folded away. */
export function pendingQuestionLabel(project: WorkspaceProject, threadsFolded: boolean): string {
  const pending = project.pendingQuestions;
  if (!pending) return '';
  if (!threadsFolded) return questionCountLabel(pending.own);
  if (!pending.own && pending.threads) return `Question pending in ${pending.threads} thread${pending.threads === 1 ? '' : 's'}`;
  return questionCountLabel(pending.total);
}

function questionCountLabel(count: number): string {
  if (!count) return '';
  return count === 1 ? 'Question pending' : `${count} questions pending`;
}

export type QuestionDeliveryCounts = NonNullable<WorkspaceProject['questionDelivery']>['own'];
export function brokerQuestionDeliveryCounts(records: readonly QuestionRecord[]): ReadonlyMap<string, QuestionDeliveryCounts> {
  const result = new Map<string, QuestionDeliveryCounts>();
  for (const record of records) {
    if (record.status !== 'pending' || !record.answerDelivery) continue;
    const counts = result.get(record.sessionKey) ?? { sending: 0, unconfirmed: 0, failed: 0 };
    counts[record.answerDelivery]++; result.set(record.sessionKey, counts);
  }
  return result;
}
const noDelivery = (): QuestionDeliveryCounts => ({ sending: 0, unconfirmed: 0, failed: 0 });
const hasDelivery = (counts: QuestionDeliveryCounts) => counts.sending + counts.unconfirmed + counts.failed > 0;
const addDelivery = (left: QuestionDeliveryCounts, right: QuestionDeliveryCounts): QuestionDeliveryCounts => ({ sending: left.sending + right.sending, unconfirmed: left.unconfirmed + right.unconfirmed, failed: left.failed + right.failed });

/** Own counts drive a listed card. Child totals and per-state thread counts are the folded roll-up source. */
export function projectsWithQuestionDelivery(projects: WorkspaceProject[], ...sources: ReadonlyMap<string, QuestionDeliveryCounts>[]): WorkspaceProject[] {
  const counts = new Map<string, QuestionDeliveryCounts>();
  for (const source of sources) for (const [key, value] of source) counts.set(key, addDelivery(counts.get(key) ?? noDelivery(), value));
  const roots = new Set(projects.filter(project => project.kind !== 'thread').map(project => project.sessionKey));
  const children = new Map<string, { total: QuestionDeliveryCounts; threads: QuestionDeliveryCounts }>();
  const seen = new Set<string>();
  for (const project of projects) {
    const root = project.rootSessionKey;
    if (project.kind !== 'thread' || !root || !roots.has(root) || root === project.sessionKey || seen.has(project.sessionKey)) continue;
    seen.add(project.sessionKey);
    const count = counts.get(project.sessionKey);
    if (!count || !hasDelivery(count)) continue;
    const previous = children.get(root) ?? { total: noDelivery(), threads: noDelivery() };
    children.set(root, { total: addDelivery(previous.total, count), threads: addDelivery(previous.threads, { sending: +!!count.sending, unconfirmed: +!!count.unconfirmed, failed: +!!count.failed }) });
  }
  return projects.map(project => {
    const own = counts.get(project.sessionKey) ?? noDelivery();
    const child = project.kind === 'thread' ? undefined : children.get(project.sessionKey);
    const total = addDelivery(own, child?.total ?? noDelivery());
    if (!hasDelivery(total)) { if (!project.questionDelivery) return project; const { questionDelivery: _previous, ...rest } = project; return rest; }
    return { ...project, questionDelivery: { own, total, threads: child?.threads ?? noDelivery() } };
  });
}

/** Mirrors pendingQuestionLabel. A listed card shows only its own delivery and retry, and a folded root names the thread that holds the rest. */
export function questionDeliveryMarker(project: WorkspaceProject, threadsFolded: boolean): { label: string; failed: boolean } {
  const delivery = project.questionDelivery;
  if (!delivery) return { label: '', failed: false };
  const own = ownDeliveryLabel(delivery.own);
  if (!threadsFolded) return { label: own, failed: delivery.own.failed > 0 };
  const thread = threadDeliveryLabel({ sending: delivery.total.sending - delivery.own.sending, unconfirmed: delivery.total.unconfirmed - delivery.own.unconfirmed, failed: delivery.total.failed - delivery.own.failed }, delivery.threads);
  return { label: [own, thread].filter(Boolean).join(', '), failed: delivery.total.failed > 0 };
}

function ownDeliveryLabel(delivery: QuestionDeliveryCounts) {
  if (delivery.failed) return `${delivery.failed} answer${delivery.failed === 1 ? '' : 's'} not confirmed. Open to retry`;
  if (delivery.sending) return 'Sending answer';
  return delivery.unconfirmed ? 'Answer awaiting confirmation' : '';
}

function threadDeliveryLabel(children: QuestionDeliveryCounts, threads: QuestionDeliveryCounts) {
  const where = (count: number) => `in ${count} thread${count === 1 ? '' : 's'}`;
  if (children.failed) return `Answer not confirmed ${where(threads.failed)}`;
  if (children.sending) return `Sending answer ${where(threads.sending)}`;
  return children.unconfirmed ? `Answer awaiting confirmation ${where(threads.unconfirmed)}` : '';
}
