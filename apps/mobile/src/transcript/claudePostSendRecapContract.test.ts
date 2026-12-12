import { describe, expect, it } from 'vitest';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { unresultedPostSendRecap } from './claudePostSendRecap';
import { project, recap, runId } from './claudePostSendRecapFixture';

// The presentation owner passes one projected delivery group. The branch
// refuses on its own when that group is not exactly one positioned mirror.
describe('the no-result branch contract', () => {
  const rows = project();
  const mirror = rows.find(row => row.id === 'mirror')!;
  const with_ = (patch: { [K in keyof WorkspaceMessage]?: WorkspaceMessage[K] | undefined }) => { const changed = { ...mirror, ...patch } as WorkspaceMessage; return [rows.map(row => row === mirror ? changed : row), changed] as const; };
  it('accepts the projected group', () => {
    expect(unresultedPostSendRecap(rows, [mirror])?.text).toBe(recap);
  });
  it.each<[string, () => readonly [WorkspaceMessage[], WorkspaceMessage]]>([
    ['not an assistant row', () => with_({ role: 'narration' })],
    ['unpositioned', () => with_({ displayPosition: undefined })],
    ['run-less', () => with_({ runId: '', idempotencyKey: ':message-tool:x' })],
    ['a result row', () => with_({ deliveryProvenance: { kind: 'cli-result', runId } })],
  ])('refuses a mirror that is %s', (_name, change) => {
    const [messages, changed] = change();
    expect(unresultedPostSendRecap(messages, [changed])).toBeUndefined();
  });
  it('refuses a group of more than one mirror', () => {
    expect(unresultedPostSendRecap(rows, [mirror, { ...mirror, id: 'mirror-2' }])).toBeUndefined();
  });
});
