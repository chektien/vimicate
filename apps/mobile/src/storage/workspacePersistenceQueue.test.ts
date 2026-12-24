import { describe, expect, it, vi } from 'vitest';
import { WorkspacePersistenceQueue } from './workspacePersistenceQueue';

describe('workspace persistence queue', () => {
  it('serializes native writes', async () => {
    const queue = new WorkspacePersistenceQueue();
    const events: string[] = [];
    let releaseFirst: (() => void) | undefined;
    const first = queue.enqueue('first', async () => {
      events.push('first:start');
      await new Promise<void>((resolve) => { releaseFirst = resolve; });
      events.push('first:end');
    });
    const second = queue.enqueue('second', async () => { events.push('second'); });
    await Promise.resolve();
    expect(events).toEqual(['first:start']);
    releaseFirst?.();
    await Promise.all([first, second]);
    expect(events).toEqual(['first:start', 'first:end', 'second']);
  });

  it('holds writes while inactive and coalesces a key to its newest value', async () => {
    const queue = new WorkspacePersistenceQueue();
    const values: string[] = [];
    queue.setActive(false);
    const older = queue.enqueue('draft:one', async () => { values.push('older'); });
    const newer = queue.enqueue('draft:one', async () => { values.push('newer'); });
    await Promise.resolve();
    expect(values).toEqual([]);
    queue.setActive(true);
    await Promise.all([older, newer]);
    expect(values).toEqual(['newer']);
  });

  it('orders a foreground read barrier after writes queued while inactive', async () => {
    const queue = new WorkspacePersistenceQueue();
    const events: string[] = [];
    queue.setActive(false);
    const write = queue.enqueue('state:selection', async () => { events.push('selected-thread'); });
    const barrier = queue.barrier().then(() => { events.push('read'); });
    await Promise.resolve();
    expect(events).toEqual([]);

    queue.setActive(true);
    await Promise.all([write, barrier]);
    expect(events).toEqual(['selected-thread', 'read']);
  });

  it('continues after a rejected write', async () => {
    const queue = new WorkspacePersistenceQueue();
    const events: string[] = [];
    const failed = queue.enqueue('failed', async () => { throw new Error('write failed'); });
    const recovered = queue.enqueue('next', async () => { events.push('next'); });
    await expect(failed).rejects.toThrow('write failed');
    await recovered;
    expect(events).toEqual(['next']);
  });

  it('leases an in-flight write through suspension and starts no later write until active', async () => {
    const events: string[] = [];
    const queue = new WorkspacePersistenceQueue(async (task) => {
      events.push('lease:start');
      try {
        await task();
      } finally {
        events.push('lease:end');
      }
    });
    let finishFirst: (() => void) | undefined;
    const first = queue.enqueue('first', async () => {
      events.push('first:start');
      await new Promise<void>((resolve) => { finishFirst = resolve; });
      events.push('first:end');
    });
    await Promise.resolve();
    queue.setActive(false);
    const second = queue.enqueue('second', async () => { events.push('second'); });
    expect(events).toEqual(['lease:start', 'first:start']);

    finishFirst?.();
    await first;
    expect(events).toEqual(['lease:start', 'first:start', 'first:end', 'lease:end']);

    queue.setActive(true);
    await second;
    expect(events).toEqual([
      'lease:start',
      'first:start',
      'first:end',
      'lease:end',
      'lease:start',
      'second',
      'lease:end',
    ]);
  });

  it('finishes everything queued when the app leaves the screen, holding one lease from that moment until the last write', async () => {
    const events: string[] = []; let leases = 0; let held = 0;
    const queue = new WorkspacePersistenceQueue(async (task) => {
      leases += 1; held += 1;
      try { await task(); } finally { held -= 1; }
    });
    let release: (() => void) | undefined;
    const first = queue.enqueue('unread', () => new Promise<void>(resolve => { release = () => { events.push('unread'); resolve(); }; }));
    const failed = expect(queue.enqueue('failing', async () => { events.push(`failing under ${held}`); throw new Error('disk full'); })).rejects.toThrow('disk full');
    const last = queue.enqueue('thread', async () => { events.push(`thread under ${held}`); });
    await vi.waitFor(() => expect(release).toBeDefined());
    queue.setActive(false); // A lock follows at once: the first write is still inside SQLite.
    expect(leases).toBe(2);
    queue.setActive(false); // Now in the background.
    const later = queue.enqueue('later', async () => { events.push('later'); });
    release?.();
    await Promise.all([first, failed, last]); await queue.settled();
    // Every one of them ran under the lease taken before the app left, besides its own.
    expect(events).toEqual(['unread', 'failing under 2', 'thread under 2']);
    await vi.waitFor(() => expect(held).toBe(0));
    queue.setActive(true); await later;
    expect(events.at(-1)).toBe('later');
  });

  it('leaves a read that waits behind those writes until the app is active', async () => {
    const queue = new WorkspacePersistenceQueue(); const events: string[] = [];
    let release: (() => void) | undefined;
    void queue.enqueue('running', () => new Promise<void>(resolve => { release = resolve; }));
    const read = queue.barrier().then(() => { events.push('read'); });
    const write = queue.enqueue('thread', async () => { events.push('thread'); });
    queue.setActive(false); release?.(); await write; await queue.settled();
    expect(events).toEqual(['thread']);
    queue.setActive(true); await read;
    expect(events).toEqual(['thread', 'read']);
  });

  it('starts no more of them when the lease for leaving is refused', async () => {
    let refuse = false; const events: string[] = [];
    const queue = new WorkspacePersistenceQueue(async (task) => { if (refuse) { refuse = false; throw new Error('no time left'); } await task(); });
    let release: (() => void) | undefined;
    const running = queue.enqueue('running', () => new Promise<void>(resolve => { release = resolve; }));
    const held = queue.enqueue('thread', async () => { events.push('thread'); });
    refuse = true; queue.setActive(false); await Promise.resolve(); await Promise.resolve();
    release?.(); await running; await queue.settled();
    expect(events).toEqual([]);
    queue.setActive(true); await held;
    expect(events).toEqual(['thread']);
  });

  it('starts nothing that was queued after the app left, however often it is told', async () => {
    const queue = new WorkspacePersistenceQueue(); const events: string[] = [];
    queue.setActive(false);
    const held = queue.enqueue('held', async () => { events.push('held'); });
    queue.setActive(false); await queue.settled();
    expect(events).toEqual([]);
    queue.setActive(true); await held;
    expect(events).toEqual(['held']);
  });

  it('always releases the native activity lease when a write rejects', async () => {
    const events: string[] = [];
    const queue = new WorkspacePersistenceQueue(async (task) => {
      events.push('lease:start');
      try {
        await task();
      } finally {
        events.push('lease:end');
      }
    });
    const failed = queue.enqueue('failed', async () => {
      events.push('write');
      throw new Error('native write failed');
    });
    await expect(failed).rejects.toThrow('native write failed');
    expect(events).toEqual(['lease:start', 'write', 'lease:end']);
  });

  it('starts fail-closed so cold-launch schema work waits for an active scene', async () => {
    const events: string[] = [];
    const queue = new WorkspacePersistenceQueue(async (task) => {
      events.push('lease:start');
      try { await task(); } finally { events.push('lease:end'); }
    }, false);

    const initialized = queue.enqueue('database:init', async () => { events.push('schema'); });
    await Promise.resolve();
    expect(events).toEqual([]);

    queue.setActive(true);
    await initialized;
    expect(events).toEqual(['lease:start', 'schema', 'lease:end']);
  });
});
