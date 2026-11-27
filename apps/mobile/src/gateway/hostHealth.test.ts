import { describe, expect, it } from 'vitest';
import { hostHealthDetailRows, hostHealthSegment, INITIAL_HOST_HEALTH, nextHostHealth, parseHostHealth, type HostHealthSnapshot, type HostHealthState } from './hostHealth';

const wire = (overrides: Record<string, unknown> = {}) => ({
  schemaVersion: 1, sampledAt: 1, hostName: 'studiomac', load: [48.2, 39.4, 22.1], cores: 14, memoryPressure: 'critical',
  gatewayStallMaxMs5m: 3100, historyP90Ms5m: 2400, historySamples5m: 30,
  top: [{ name: 'Simulator', cpuPercent: 210, count: 1 }, { name: 'node', cpuPercent: 380, count: 14 }, { name: 'mds', cpuPercent: 160, count: 1 }],
  stale: false, ...overrides,
});
const reading = (load5: number, p90: number | null = null, samples = 30, load1 = load5): HostHealthSnapshot =>
  parseHostHealth(wire({ load: [load1, load5, 10], historyP90Ms5m: p90, historySamples5m: samples }))!;
const run = (readings: (HostHealthSnapshot | null)[], start: HostHealthState = INITIAL_HOST_HEALTH) => {
  const levels: string[] = [];
  readings.reduce((state, next) => { const after = nextHostHealth(state, next); levels.push(after.level); return after; }, start);
  return levels;
};

describe('host health payload', () => {
  it('accepts the plugin schema and keeps only bounded display fields', () => {
    const parsed = parseHostHealth(wire({ top: [{ name: 'a/b\u0007c', cpuPercent: 12.6, count: 2.9 }, ...wire().top] }))!;
    expect(parsed.load).toEqual([48.2, 39.4, 22.1]);
    expect(parsed.top).toHaveLength(3);
    expect(parsed.top[0]).toEqual({ name: 'abc', cpuPercent: 13, count: 2 });
    expect(parsed.memoryPressure).toBe('critical');
  });

  it.each([
    ['wrong schema', wire({ schemaVersion: 2 })],
    ['short load', wire({ load: [1, 2] })],
    ['negative load', wire({ load: [1, -2, 3] })],
    ['non-integer cores', wire({ cores: 1.5 })],
    ['bad stall', wire({ gatewayStallMaxMs5m: 'slow' })],
    ['bad p90', wire({ historyP90Ms5m: -1 })],
    ['array', []],
    ['null', null],
  ])('rejects %s', (_, value) => { expect(parseHostHealth(value)).toBeNull(); });

  it('tolerates unknown pressure, missing host name and malformed consumers', () => {
    const parsed = parseHostHealth(wire({ memoryPressure: 'purple', hostName: 7, top: [{ name: '', cpuPercent: 1, count: 1 }, 'x'] }))!;
    expect(parsed.memoryPressure).toBe('unknown');
    expect(parsed.hostName).toBe('host');
    expect(parsed.top).toEqual([]);
  });
});

describe('host health level', () => {
  it('stays hidden when healthy and escalates on the first reading over a threshold', () => {
    expect(run([reading(10), reading(40)])).toEqual(['healthy', 'healthy']);
    expect(run([reading(41)])).toEqual(['warning']);
    expect(run([reading(81)])).toEqual(['critical']);
    expect(run([reading(5, 2001)])).toEqual(['warning']);
    expect(run([reading(5, 5001)])).toEqual(['critical']);
    expect(run([reading(41), reading(90)])).toEqual(['warning', 'critical']);
  });

  it('ignores a p90 drawn from too few reads', () => {
    expect(run([reading(5, 9000, 4)])).toEqual(['healthy']);
  });

  it('does not flicker while load hovers around the threshold', () => {
    expect(run([reading(42), reading(38), reading(41), reading(36), reading(39), reading(40)]))
      .toEqual(['warning', 'warning', 'warning', 'warning', 'warning', 'warning']);
  });

  it('clears only after two consecutive readings below 80% of the threshold', () => {
    expect(run([reading(42), reading(30), reading(35), reading(30), reading(31)]))
      .toEqual(['warning', 'warning', 'warning', 'warning', 'healthy']);
    expect(run([reading(5, 2500), reading(5, 1500), reading(5, 1500)])).toEqual(['warning', 'warning', 'healthy']);
  });

  it('steps critical down to warning, not straight to healthy', () => {
    expect(run([reading(100), reading(60), reading(60), reading(60)])).toEqual(['critical', 'critical', 'warning', 'warning']);
    // One low reading cannot skip warning: the calm run must clear warning's own band too.
    expect(run([reading(100), reading(60), reading(20), reading(20), reading(20)])).toEqual(['critical', 'critical', 'warning', 'warning', 'healthy']);
    expect(run([reading(100), reading(20), reading(20), reading(20), reading(20)])).toEqual(['critical', 'critical', 'healthy', 'healthy', 'healthy']);
  });

  it('holds through one unreadable reading, then stops claiming anything', () => {
    expect(run([reading(50), null])).toEqual(['warning', 'warning']);
    expect(run([reading(50), null, null])).toEqual(['warning', 'warning', 'healthy']);
    expect(run([reading(50), null, reading(50), null])).toEqual(['warning', 'warning', 'warning', 'warning']);
    // A miss breaks a calm run; clearing still needs two consecutive calm readings.
    expect(run([reading(50), reading(30), null, reading(30)])).toEqual(['warning', 'warning', 'warning', 'warning']);
    expect(run([reading(50), reading(30), null, reading(30), reading(30)])).toEqual(['warning', 'warning', 'warning', 'warning', 'healthy']);
  });
});

describe('host health wording', () => {
  const at = (snapshot: HostHealthSnapshot) => hostHealthSegment(nextHostHealth(INITIAL_HOST_HEALTH, snapshot));

  it('names load with its direction, or a slow Gateway when load is not the cause', () => {
    expect(at(reading(48, null, 0, 60))).toEqual({ text: 'load 48 ▲', tone: 'warning', label: 'Warning: studiomac load 48, rising' });
    expect(at(reading(90, null, 0, 70))).toMatchObject({ text: 'load 90 ▼', tone: 'critical' });
    expect(at(reading(5, 2400))).toEqual({ text: 'gw slow', tone: 'warning', label: 'Warning: Gateway history reads are slow' });
    expect(at(reading(5))).toBeNull();
    expect(at(reading(45, 2400))).toMatchObject({ text: 'load 45' });
    expect(at(reading(48))).toEqual({ text: 'load 48', tone: 'warning', label: 'Warning: studiomac load 48, steady' });
    // Slow reads drove critical, so the red segment names them, not the merely warm load.
    expect(at(reading(41, 6000))).toMatchObject({ text: 'gw slow', tone: 'critical' });
    expect(at(reading(90, 2400))).toMatchObject({ text: 'load 90', tone: 'critical' });
    // Only history reached critical's entry threshold, so red names slow reads even with load near critical.
    expect(at(reading(79, 5100))).toMatchObject({ text: 'gw slow', tone: 'critical' });
    // Held by hysteresis, the cause stays what set the level.
    const readsHeld = nextHostHealth(nextHostHealth(INITIAL_HOST_HEALTH, reading(10, 5100)), reading(70, 4500));
    expect(hostHealthSegment(readsHeld)).toMatchObject({ text: 'gw slow', tone: 'critical' });
    // Stepping critical down to warning names the reading that held warning, not the last, healthy one.
    const stepped = [reading(5, 5100), reading(5, 1800), reading(5, 1000)].reduce(nextHostHealth, INITIAL_HOST_HEALTH);
    expect(hostHealthSegment(stepped)).toMatchObject({ text: 'gw slow', tone: 'warning' });
    // Held during cool-down: load eased under the exit band but slow reads were never the cause.
    const held = nextHostHealth(nextHostHealth(INITIAL_HOST_HEALTH, reading(50)), reading(30, null, 0, 25));
    expect(hostHealthSegment(held)?.text).toBe('load 30 ▼');
  });

  it('lays out the three detail rows', () => {
    expect(hostHealthDetailRows(parseHostHealth(wire())!)).toEqual([
      { label: 'studiomac', value: 'load 48 / 39 / 22 (14 cores)   memory: high pressure' },
      { label: 'Gateway', value: 'longest freeze 3.1 s (5 min)   history p90 2.4 s' },
      { label: 'top', value: 'Simulator 210%  node×14 380%  mds 160%' },
    ]);
    const quiet = hostHealthDetailRows(parseHostHealth(wire({ memoryPressure: 'unknown', gatewayStallMaxMs5m: null, historyP90Ms5m: 9000, historySamples5m: 2, top: [] }))!);
    expect(quiet).toEqual([
      { label: 'studiomac', value: 'load 48 / 39 / 22 (14 cores)' },
      { label: 'Gateway', value: 'longest freeze — (5 min)   history p90 —' },
      { label: 'top', value: 'unavailable' },
    ]);
    expect(hostHealthDetailRows(parseHostHealth(wire({ topStale: true }))!)[2]).toEqual({ label: 'top', value: 'Simulator 210%  node×14 380%  mds 160%  (earlier listing)' });
  });
});
