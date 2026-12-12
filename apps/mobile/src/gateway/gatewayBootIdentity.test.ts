import { describe, expect, it } from 'vitest';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { GatewayBootIdentity, GatewayRestartNotice, gatewayRestartedDetail, maxPendingRestartNotices } from './gatewayBootIdentity';

const gatewayA = 'ws://gateway.test'; const gatewayB = 'ws://other-gateway.test';

const harness = () => {
  const client = { status: 'idle', profileForUpgrade: null as { endpoint: string } | null };
  const identity = new GatewayBootIdentity(); const notice = new GatewayRestartNotice(client);
  const rows: Record<string, WorkspaceMessage[]> = {}; const details: string[] = [];
  const connect = (bootId: string, endpoint = gatewayA) => { client.profileForUpgrade = { endpoint }; notice.observe(identity.connected(endpoint, { server: { bootId } })); };
  const show = (sessionKey: string, canPublish = true, status = 'connected') => { client.status = status; notice.show(sessionKey, canPublish, (key, update) => { rows[key] = update(rows[key] ?? []); }, detail => details.push(detail)); };
  const repair = (endpoint: string) => { client.profileForUpgrade = { endpoint }; client.status = 'connecting'; notice.observe('connecting'); };
  const forget = () => notice.forget();
  return { connect, show, repair, rows, details, forget };
};

describe('Gateway restart notice', () => {
  it('drops a pending restart on forget so the offline thread selected next gets no row', () => {
    const { connect, show, rows, details, forget } = harness();
    connect('boot-a'); connect('boot-b'); show('');
    forget(); show('offline', true, 'idle');
    expect(rows).toEqual({}); expect(details).toEqual([]);
  });

  it('keeps one row per restart detected with no thread selected and never replays them on a later thread', () => {
    const { connect, show, rows, details } = harness();
    for (const bootId of ['boot-a', 'boot-b', 'boot-b', 'boot-c']) { connect(bootId); show(''); }
    expect(rows).toEqual({});
    show('one');
    expect(rows.one?.map(row => [row.role, row.text, row.sessionKey])).toEqual([['command', gatewayRestartedDetail, 'one'], ['command', gatewayRestartedDetail, 'one']]);
    expect(new Set(rows.one?.map(row => row.id)).size).toBe(2);
    expect(details).toEqual([gatewayRestartedDetail]);
    show('two'); show('one');
    expect(rows.two).toBeUndefined(); expect(rows.one).toHaveLength(2); expect(details).toHaveLength(1);
  });

  it('holds restarts while the scene cannot publish, bounded to the latest few', () => {
    const { connect, show, rows, details } = harness();
    for (let index = 0; index <= maxPendingRestartNotices + 2; index += 1) { connect(`boot-${index}`); show('one', false); }
    expect(rows).toEqual({}); expect(details).toEqual([]);
    show('one');
    expect(rows.one).toHaveLength(maxPendingRestartNotices); expect(details).toEqual([gatewayRestartedDetail]);
  });

  it('owes the status line to the fresh connection when its rows are shown before the socket connects', () => {
    const { connect, show, rows, details } = harness();
    connect('boot-a'); connect('boot-b');
    show('one', true, 'idle'); show('one', true, 'connecting');
    expect(rows.one).toHaveLength(1); expect(details).toEqual([]);
    show('one', true, 'connected');
    expect(rows.one).toHaveLength(1); expect(details).toEqual([gatewayRestartedDetail]);
    show('one', true, 'connected');
    expect(details).toHaveLength(1);
  });

  it('drops an owed status line when the client re-pairs to a different Gateway before reconnecting', () => {
    const { connect, show, repair, rows, details } = harness();
    connect('boot-a'); connect('boot-b');
    show('one', true, 'idle');
    expect(rows.one).toHaveLength(1); expect(details).toEqual([]);
    repair(gatewayB); show('one', true, 'connecting');
    connect('boot-x', gatewayB); show('one', true, 'connected');
    expect(details).toEqual([]); expect(rows.one).toHaveLength(1);
  });

  it('drops pending restart rows when the client re-pairs to a different Gateway before they are shown', () => {
    const { connect, show, repair, rows, details } = harness();
    connect('boot-a'); connect('boot-b'); show('one', false);
    repair(gatewayB); connect('boot-x', gatewayB);
    show('two'); show('one');
    expect(rows).toEqual({}); expect(details).toEqual([]);
    connect('boot-y', gatewayB); show('two');
    expect(rows.two).toHaveLength(1); expect(rows.one).toBeUndefined(); expect(details).toEqual([gatewayRestartedDetail]);
  });
});
