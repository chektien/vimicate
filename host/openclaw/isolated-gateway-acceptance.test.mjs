import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildSqlitePlugin } from './build-sqlite-plugin.mjs';
import { verifyArtifactIntegrity } from './plugin-artifact-integrity.mjs';
import { runIsolatedGateway, sandboxProfile } from './test-support/isolated-gateway/run.mjs';

// Opt in with installed-layout stock and composed trees and the core audit of the same release. Supply
// OPENCLAW_ISOLATED_PLUGIN to check a sealed artifact. Otherwise one is built from this source.
const { OPENCLAW_ISOLATED_STOCK: stock, OPENCLAW_ISOLATED_COMPOSED: composed, OPENCLAW_ISOLATED_AUDIT: audit, OPENCLAW_ISOLATED_PLUGIN: supplied, OPENCLAW_ISOLATED_REPORT: reportFile } = process.env;
const variant = process.env.OPENCLAW_ISOLATED_VARIANT ?? 'full';

test('the isolated Gateway sandbox names only its two fixture ports and its own sockets', () => {
  const profile = sandboxProfile({ root: '/private/var/fixture', home: '/Users/fixture', port: 45_001, modelPort: 45_002 });
  const allowed = profile.split('\n').filter(line => line.startsWith('(allow network'));
  assert.deepEqual([...allowed.join('\n').matchAll(/ip "([^"]+)"/g)].map(match => match[1]), ['localhost:45001', 'localhost:45001', 'localhost:45002']);
  assert.ok(profile.includes('(deny network*)') && !/localhost:\*|unix-socket/.test(profile));
  for (const ports of [{ port: 18_789, modelPort: 45_002 }, { port: 45_001, modelPort: 18_789 }, { port: '*', modelPort: 45_002 }, { port: 80, modelPort: 45_002 }]) {
    assert.throws(() => sandboxProfile({ root: '/private/var/fixture', home: '/Users/fixture', ...ports }), /fixture ports only/);
  }
});

test('a started, isolated, composed Gateway serves every Vimicate read through its real WebSocket', { skip: process.platform !== 'darwin' || !stock || !composed || !audit, timeout: 480_000 }, async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-gw-plugin-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const plugin = supplied ?? path.join(root, 'plugin');
  if (!supplied) await buildSqlitePlugin(plugin);
  const { buildId, schemaVersion } = await verifyArtifactIntegrity(plugin);
  const write = async ({ output, ...summary }) => {
    if (!reportFile) return;
    await fs.writeFile(reportFile, JSON.stringify({ buildId, schemaVersion, ...summary }, null, 1));
    await fs.writeFile(`${reportFile}.log`, output ?? '', { mode: 0o600 });
  };
  let report;
  try { report = await runIsolatedGateway({ stock, composed, audit, plugin, variant, log: line => t.diagnostic(line) }); }
  catch (error) { if (error.report) await write(error.report); throw error; }
  await write(report);
  assert.equal(Object.keys(report.checks).length, variant === 'restart' ? 4 : variant !== 'full' ? (variant.endsWith('-talk') && report.notes.talk?.stock && report.notes.talk?.loads ? 4 : 3) : { '2026.12.15': 24, '2026.12.14': 24, '2026.12.13': 24, '2026.12.11': 24, '2026.12.10': 24, '2026.12.7': 25, '2026.12.6': 24, '2026.12.5': 25, '2026.12.4': 24, '2026.12.3': 24, '2026.11.11': 23, '2026.11.7': 22 }[report.version] ?? 20);
  assert.deepEqual([report.stopped.exit, report.stopped.processesLeft, report.stopped.listenerLeft, report.stopped.brokerFoldersLeft, report.stateDeleted], [0, 0, false, 0, true]);
  console.log(JSON.stringify({ version: report.version, buildId, notes: report.notes, stopped: report.stopped, stateDeleted: report.stateDeleted }));
});
