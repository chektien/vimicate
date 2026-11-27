import { describe, expect, it } from 'vitest';
import { refreshProjectsAndUpdates } from './refreshProjectsAndUpdates';

describe('refreshProjectsAndUpdates status authority', () => {
  it('does not let an older overlapping refresh that settles late overwrite the newer result', async () => {
    const statuses: string[] = []; const setStatus = (message: string) => { statuses.push(message); };
    let failOlder!: (error: Error) => void;
    const older = refreshProjectsAndUpdates(() => new Promise((_, reject) => { failOlder = reject; }), async () => 'no update available', setStatus);
    await refreshProjectsAndUpdates(async () => undefined, async () => 'update downloaded', setStatus);
    expect(statuses.at(-1)).toBe('projects refreshed · update downloaded');
    failOlder(new Error('late registry failure')); await older;
    expect(statuses.at(-1)).toBe('projects refreshed · update downloaded');
  });

  it('keeps separate status sinks independent', async () => {
    const first: string[] = [], second: string[] = [];
    let finishFirst!: () => void;
    const pending = refreshProjectsAndUpdates(() => new Promise<void>(resolve => { finishFirst = resolve; }), async () => 'no update available', message => { first.push(message); });
    await refreshProjectsAndUpdates(async () => undefined, async () => 'no update available', message => { second.push(message); });
    finishFirst(); await pending;
    expect(first.at(-1)).toBe('projects refreshed · no update available');
    expect(second.at(-1)).toBe('projects refreshed · no update available');
  });
});
