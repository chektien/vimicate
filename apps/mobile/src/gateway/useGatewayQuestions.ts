import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import type { OpenClawClient, GatewayStatus } from './OpenClawClient';
import type { HistoryPublicationAuthority } from './historyPublicationAuthority';
import type { WorkspaceProject, WorkspaceMessage } from '../workspace/workspaceTypes';
import { retainEqualProjects } from '../workspace/projectPublicationEquality';
import { GatewayQuestionOwner, questionMessages, settledQuestionsInWindow } from './gatewayQuestions';
import { chooseQuestionOther, focusQuestionSubmit, chooseQuestionOption, emptyQuestionDraft, questionDraftAnswers, questionKey, questionEntryDraft, type QuestionEntry, type QuestionKeyResult, type QuestionDraft } from '../questions/questionDraft';
import { questionNeedsOtherSurface, type QuestionRecord } from '../questions/questionTypes';
import { questionSearchTarget } from '../questions/questionSearchText';
import type { HardwareKeyEvent } from '../../modules/vimicate-editor';
import { questionScopeNotice } from './questionScopeNotice';
import { normalizedHardwareKey } from '../keyboard/hardwareKey';
import { brokerQuestionDeliveryCounts, projectsWithQuestionDelivery, type QuestionDeliveryCounts, brokerPendingQuestionCounts, combinedPendingQuestionCounts, projectsWithPendingQuestions } from '../questions/pendingQuestionPresentation';
const noAsyncQuestions: ReadonlyMap<string, number> = new Map();
type PendingResolution = { activity: number; connection: number; epoch: number; sessionKey: string; createdAtMs: number; cancel: boolean };
export type QuestionActivity = (record: QuestionRecord, phase: 'requested' | 'answered') => void;
export function useGatewayQuestions(client: OpenClawClient, status: GatewayStatus, authority: MutableRefObject<HistoryPublicationAuthority>, messages: WorkspaceMessage[], sessionKey: string, projects: WorkspaceProject[], onActivity?: QuestionActivity, asyncCounts = noAsyncQuestions, asyncDelivery: ReadonlyMap<string, QuestionDeliveryCounts> = new Map()) {
  const alive = useRef(true); useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const owner = useMemo(() => new GatewayQuestionOwner(), []);
  owner.reconcileSessions(projects);
  const [revision, setRevision] = useState(0); const [notice, setNotice] = useState(''); const [scopeNotice, setScopeNotice] = useState('');
  const [drafts, setDrafts] = useState<Record<string, QuestionDraft>>({}); const draftsRef = useRef(drafts); draftsRef.current = drafts;
  const [busy, setBusy] = useState<string[]>([]); const busyRef = useRef(new Map<string, PendingResolution>());
  const [errors, setErrors] = useState<Record<string, string>>({}); const [textEditing, setTextEditing] = useState<string | null>(null); const [otherFocus, setOtherFocus] = useState<{ id: string; question: number; revision: number } | null>(null);
  const consumeOtherFocus = useCallback((record: QuestionRecord, revision: number) => setOtherFocus(current => current?.id === record.id && current.revision === revision ? null : current), []);
  const [interaction, setInteraction] = useState<string | null>(null); const interactionRef = useRef(interaction);
  const [returnRevision, setReturnRevision] = useState(0);
  const [targetRevision, setTargetRevision] = useState(0);
  const interact = useCallback((id: string | null) => { interactionRef.current = id; setInteraction(id); }, []);
  const leave = useCallback((id: string) => { if (interactionRef.current === id) interact(null); }, [interact]);
  useEffect(() => { interact(null); }, [sessionKey, interact]);
  const editing = useCallback((record: QuestionRecord, active: boolean) => setTextEditing(current => active ? record.id : current === record.id ? null : current), []);
  const publish = useCallback(() => setRevision(owner.revision), [owner]);
  const hydrate = useCallback(async () => {
    if (client.status !== 'connected' || !authority.current.isActive) return;
    if (!client.hasOperatorScope('operator.questions')) { setScopeNotice(client.questionScopeNotice || questionScopeNotice.required); return; }
    setScopeNotice('');
    for (const [id, pending] of busyRef.current) if (!authority.current.owns(pending.activity) || client.connectionRevision !== pending.connection) {
      if (!pending.cancel) owner.delivery(id, pending.sessionKey, 'unconfirmed');
      busyRef.current.delete(id);
    }
    setBusy([...busyRef.current.keys()]);
    const epoch = owner.epoch; const connection = client.connectionRevision; const activity = authority.current.capture(); const started = owner.revision;
    try { const payload = await client.request('question.list', {}); if (!alive.current || !authority.current.owns(activity) || client.connectionRevision !== connection || owner.epoch !== epoch) return; owner.hydrate(payload, started); owner.expire(Date.now()); publish(); setNotice(''); }
    catch (error) { if (alive.current && authority.current.owns(activity) && client.connectionRevision === connection && owner.epoch === epoch) setNotice(questionScopeNotice.loadFailed); }
  }, [authority, client, owner, publish]);
  useEffect(() => {
    if (status !== 'connected') return;
    void hydrate();
    const timer = setInterval(() => { if (authority.current.isActive) { if (owner.expire(Date.now())) publish(); setScopeNotice(client.hasOperatorScope('operator.questions') ? '' : client.questionScopeNotice || questionScopeNotice.required); } }, 1000);
    return () => clearInterval(timer);
  }, [authority, hydrate, owner, publish, status]);
  const event = useCallback((frame: { event?: unknown; payload?: unknown }) => {
    if (!alive.current || !authority.current.isActive || client.status !== 'connected') return false;
    // Hydration is intentionally activity-neutral. Only accepted live changes
    // notify the workspace, using the registry's validated scope, never selection.
    if (!owner.event(frame, (record, previous) => {
      if (frame.event === 'question.requested' && !previous && record.status === 'pending') onActivity?.(record, 'requested');
      else if (frame.event === 'question.resolved' && previous?.status === 'pending' && record.status === 'answered') {
        // Untimestamped remote resolutions may be replayed. Receipt time is
        // activity only while confirming this scene/connection's local answer.
        const pending = busyRef.current.get(record.id);
        if (pending && !pending.cancel && pending.sessionKey === record.sessionKey && pending.createdAtMs === record.createdAtMs && authority.current.owns(pending.activity) && client.connectionRevision === pending.connection && owner.epoch === pending.epoch) onActivity?.(record, 'answered');
      }
    })) return false;
    owner.expire(Date.now()); publish(); return true;
  }, [authority, client, onActivity, owner, publish]);
  const clear = useCallback(() => { interactionRef.current = null; setInteraction(null); owner.clear(); setNotice(''); setScopeNotice(''); busyRef.current.clear(); setBusy([]); setOtherFocus(null); setTextEditing(null); setDrafts({}); draftsRef.current = {}; setErrors({}); publish(); }, [owner, publish]);
  const draft = useCallback((record: QuestionRecord) => draftsRef.current[record.id] ?? emptyQuestionDraft(), []);
  const update = useCallback((record: QuestionRecord, next: QuestionDraft) => {
    if (owner.get(record.id, record.sessionKey)?.answerDelivery) return;
    draftsRef.current = { ...draftsRef.current, [record.id]: next }; setDrafts(draftsRef.current);
  }, [owner]);
  const resolve = useCallback(async (record: QuestionRecord, cancel = false) => {
    const current = owner.get(record.id, record.sessionKey);
    if (!current || current.pendingOmitted || current.status !== 'pending' || current.expiresAtMs <= Date.now() || questionNeedsOtherSurface(current) || busyRef.current.has(record.id) || client.status !== 'connected' || !authority.current.isActive) return;
    let answers = current.submittedAnswers ?? questionDraftAnswers(current, draft(current));
    if (!cancel && !answers) { setErrors(e => ({ ...e, [record.id]: 'Answer every question before submitting.' })); return; }
    const epoch = owner.epoch; const connection = client.connectionRevision; const activity = authority.current.capture(); if (!cancel && answers) answers = owner.admit(record.id, record.sessionKey, answers) ?? answers; publish(); setErrors(e => { const next = { ...e }; delete next[record.id]; return next; });
    const ticket = { activity, connection, epoch, sessionKey: current.sessionKey, createdAtMs: current.createdAtMs, cancel };
    busyRef.current.set(record.id, ticket); setBusy([...busyRef.current.keys()]);
    try {
      const result = await client.request('question.resolve', { id: record.id, ...(cancel ? { cancel: true } : { answers }), resolvedBy: 'Vimicate' });
      if (!alive.current || owner.epoch !== epoch) return;
      if (!authority.current.owns(activity) || client.connectionRevision !== connection) { if (!cancel && busyRef.current.get(record.id) === ticket) owner.delivery(record.id, record.sessionKey, 'unconfirmed'); return; }
      if (!result || typeof result !== 'object') throw new Error('Invalid question.resolve response');
      if (!owner.event({ event: 'question.resolved', payload: { ...result, id: record.id } })) throw new Error('Invalid question.resolve response');
      const confirmed = owner.get(record.id, record.sessionKey);
      // The live resolution can beat this acknowledgement. Workspace identities
      // deduplicate both confirmations, including after persisted restore.
      if (!cancel && confirmed?.status === 'answered' && confirmed.createdAtMs === current.createdAtMs) onActivity?.(confirmed, 'answered');
      publish();
      await hydrate();
    } catch (error) {
      if (alive.current && authority.current.owns(activity) && client.connectionRevision === connection && owner.epoch === epoch) { if (!cancel) owner.delivery(record.id, record.sessionKey, 'failed'); publish(); setErrors(e => ({ ...e, [record.id]: `Answer not confirmed · ${error instanceof Error ? error.message : 'Gateway refused answer'}` })); await hydrate(); }
    } finally { if (owner.epoch === epoch && (!authority.current.owns(activity) || client.connectionRevision !== connection)) { if (!cancel && busyRef.current.get(record.id) === ticket) owner.delivery(record.id, record.sessionKey, 'unconfirmed'); if (alive.current && authority.current.isActive) { publish(); await hydrate(); } }
      if (owner.epoch === epoch && busyRef.current.get(record.id) === ticket) { busyRef.current.delete(record.id); if (alive.current) setBusy([...busyRef.current.keys()]); } }
  }, [authority, client, draft, hydrate, onActivity, owner, publish]);
  const handleKey = useCallback((record: QuestionRecord, input: HardwareKeyEvent, entry?: QuestionEntry): QuestionKeyResult => {
    if (record.status !== 'pending' || record.expiresAtMs <= Date.now() || busyRef.current.has(record.id) || questionNeedsOtherSurface(record) || input.command || input.control || input.option) return false;
    const key = normalizedHardwareKey(input);
    if (entry || interactionRef.current !== record.id) { if (!entry && key !== 'enter') return false; update(record, questionEntryDraft(record, draft(record), entry ?? 'forward')); interact(record.id); return true; }
    if (key === 'escape') { interact(null); setReturnRevision(value => value + 1); setOtherFocus(null); return true; }
    if (key === 'o' && record.questions[draft(record).active]?.isOther) { update(record, chooseQuestionOther(record, draft(record))); setOtherFocus(current => ({ id: record.id, question: draft(record).active, revision: (current?.revision ?? 0) + 1 })); return true; }
    const next = questionKey(record, draft(record), key, input.shift); if (!next) { interact(null); return false; }
    if (next.action === 'before' || next.action === 'after') { interact(null); setOtherFocus(null); return next.action; }
    update(record, next.draft);
    setTargetRevision(value => value + 1);
    if (next.action === 'other') setOtherFocus(current => ({ id: record.id, question: next.draft.active, revision: (current?.revision ?? 0) + 1 }));
    else if (next.action === 'submit' || next.action === 'dismiss') { if (next.action === 'dismiss') interact(null); void resolve(record, next.action === 'dismiss'); }
    return true;
  }, [draft, interact, resolve, update]);
  useEffect(() => { const ids = owner.ids(); setDrafts(current => Object.keys(current).every(id => ids.has(id)) ? current : Object.fromEntries(Object.entries(current).filter(([id]) => ids.has(id)))); setErrors(current => Object.keys(current).every(id => ids.has(id)) ? current : Object.fromEntries(Object.entries(current).filter(([id]) => ids.has(id)))); }, [owner, revision]);
  const rows = useMemo(() => questionMessages(messages, settledQuestionsInWindow(messages, owner.forSession(sessionKey))), [messages, owner, revision, sessionKey]);
  const publishedProjects = useRef<WorkspaceProject[]>([]);
  // A badged project is rebuilt on every census. Keep each equal one, so its card has nothing to draw.
  const projectedProjects = useMemo(() => retainEqualProjects(publishedProjects.current, projectsWithQuestionDelivery(projectsWithPendingQuestions(projects, combinedPendingQuestionCounts(brokerPendingQuestionCounts(owner.snapshot()), asyncCounts)), brokerQuestionDeliveryCounts(owner.snapshot()), asyncDelivery)), [asyncCounts, asyncDelivery, owner, projects, revision]);
  useEffect(() => { publishedProjects.current = projectedProjects; }, [projectedProjects]);
  // Every transcript row sits under this value's context, and the shell renders on each keystroke. It is new only when a control changed.
  const ui = useMemo(() => ({
    drafts, busy, errors, draft, resolve, handleKey, consumeOtherFocus, textEditing, editing, otherFocus, interaction, interact, leave, returnRevision, targetRevision,
    choose: (record: QuestionRecord, question: number, option: number) => { interact(record.id); update(record, focusQuestionSubmit(record, chooseQuestionOption(record, draft(record), option, question))); },
    other: (record: QuestionRecord, question: number) => { interact(record.id); update(record, chooseQuestionOther(record, draft(record), question)); },
    activate: (record: QuestionRecord, question: number, cursor = 0) => update(record, { ...draft(record), active: question, cursor }),
    /** A transcript search that matched a card's prompt section enters it on that option, as j would. */
    focusSearchMatch: (record: QuestionRecord, query: string) => {
      const target = questionSearchTarget(record, query);
      if (!target || record.expiresAtMs <= Date.now() || busyRef.current.has(record.id)) return false;
      update(record, { ...draft(record), active: target.question, cursor: target.option }); interact(record.id); setTargetRevision(value => value + 1); return true;
    },
    text: (record: QuestionRecord, question: number, text: string) => { const q = record.questions[question]; if (q) update(record, { ...chooseQuestionOther(record, draft(record), question), text: { ...draft(record).text, [q.questionId]: text } }); },
  }), [drafts, busy, errors, draft, resolve, handleKey, consumeOtherFocus, textEditing, editing, otherFocus, interaction, interact, leave, returnRevision, targetRevision, update]);
  return { messages: rows, projects: projectedProjects, pendingSessions: owner.pendingSessions(), notice: status === 'connected' ? scopeNotice || notice : '', event, hydrate, clear, ui };
}
