import { expect, it } from 'vitest';
import { retainEqualProjects, sameProjectPublication } from './projectPublicationEquality';
import type { WorkspaceProject } from './workspaceTypes';

const project: WorkspaceProject = { id: 'one', sessionKey: 'one', name: 'One', path: '', branch: '', starred: false, threadCount: 1, state: 'idle', pendingQuestions: { own: 0, total: 1, threads: 1 } };
it('accepts equal projected values including independently allocated pending counts', () => {
  expect(sameProjectPublication([project], [{ ...project, pendingQuestions: { ...project.pendingQuestions! } }])).toBe(true);
});
it.each<Partial<WorkspaceProject>>([
  { unread: true }, { markedUnreadAt: 200 }, { updatedAt: 300 }, { state: 'running', runPhase: 'running' },
  { sessionId: 'replacement' }, { sessionStartedAtMs: 400 }, { model: 'new-model' }, { totalTokens: 2000 },
  { pendingQuestions: { own: 1, total: 1, threads: 0 } }, { name: 'Renamed' },
  { questionDelivery: { own: { sending: 1, unconfirmed: 0, failed: 0 }, total: { sending: 1, unconfirmed: 0, failed: 0 }, threads: { sending: 0, unconfirmed: 0, failed: 0 } } },
])('preserves real census changes %j', change => {
  expect(sameProjectPublication([project], [{ ...project, ...change }])).toBe(false);
});
it('does not hide membership or ordering changes', () => {
  const other = { ...project, id: 'two', sessionKey: 'two' };
  expect(sameProjectPublication([project], [project, other])).toBe(false);
  expect(sameProjectPublication([project, other], [other, project])).toBe(false);
});
it('compares own, total and thread delivery counts independently', () => {
  const counts = (failed: number) => ({ sending: 0, unconfirmed: 0, failed });
  const listed = { ...project, questionDelivery: { own: counts(0), total: counts(1), threads: counts(1) } };
  expect(sameProjectPublication([listed], [{ ...listed, questionDelivery: { own: counts(0), total: counts(1), threads: counts(1) } }])).toBe(true);
  expect(sameProjectPublication([listed], [{ ...listed, questionDelivery: { own: counts(1), total: counts(1), threads: counts(0) } }])).toBe(false);
  expect(sameProjectPublication([listed], [{ ...listed, questionDelivery: { own: counts(0), total: counts(2), threads: counts(1) } }])).toBe(false);
  expect(sameProjectPublication([listed], [{ ...listed, questionDelivery: { own: counts(0), total: counts(1), threads: counts(2) } }])).toBe(false);
});

it('retains every equal project through a changed, added, removed or reordered publication', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(id => ({ ...project, id, sessionKey: id })) as [WorkspaceProject, WorkspaceProject, WorkspaceProject];
  const previous = [a, b, c];
  const fresh = (value: WorkspaceProject, change: Partial<WorkspaceProject> = {}) => ({ ...value, pendingQuestions: { ...value.pendingQuestions! }, ...change });
  expect(retainEqualProjects(previous, [fresh(a), fresh(b), fresh(c)])).toBe(previous);
  const renamed = fresh(b, { name: 'Renamed' });
  const changed = retainEqualProjects(previous, [fresh(a), renamed, fresh(c)]);
  expect(changed[0]).toBe(a); expect(changed[1]).toBe(renamed); expect(changed[2]).toBe(c);
  const added = fresh(a, { id: 'd', sessionKey: 'd' });
  const reordered = retainEqualProjects(previous, [fresh(c), added, fresh(a)]);
  expect(reordered[0]).toBe(c); expect(reordered[1]).toBe(added); expect(reordered[2]).toBe(a); expect(reordered).toHaveLength(3);
});
it('never retains a project whose id was reused by another session', () => {
  const replacement = { ...project, sessionKey: 'two' };
  expect(retainEqualProjects([project], [replacement])[0]).toBe(replacement);
});
it('compares the registry workspace host, so a changed machine publishes and an equal one is retained', () => {
  const hosted = { ...project, workspaceHost: 'work-mac' };
  expect(sameProjectPublication([hosted], [{ ...hosted }])).toBe(true);
  expect(sameProjectPublication([hosted], [{ ...hosted, workspaceHost: 'studiomac' }])).toBe(false);
  expect(sameProjectPublication([hosted], [project])).toBe(false);
});
