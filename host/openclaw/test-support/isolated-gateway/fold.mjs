import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { HOST_CLOSURE_ROOTS, HOST_CLOSURE_DYNAMIC, HOST_CLOSURE_BUNDLES, HOST_CLOSURE_TABLES } from '../../runtime-closure-november11.mjs';
import { HOST_CLOSURE_DECEMBER_3_ROOTS, HOST_CLOSURE_DECEMBER_3_DYNAMIC, HOST_CLOSURE_DECEMBER_3_BUNDLES,
  HOST_CLOSURE_DECEMBER_3_TABLES } from '../../runtime-closure-december3.mjs';
import { HOST_CLOSURE_DECEMBER_4_ROOTS, HOST_CLOSURE_DECEMBER_4_DYNAMIC, HOST_CLOSURE_DECEMBER_4_BUNDLES,
  HOST_CLOSURE_DECEMBER_4_TABLES } from '../../runtime-closure-december4.mjs';
import { HOST_CLOSURE_DECEMBER_5_ROOTS, HOST_CLOSURE_DECEMBER_5_DYNAMIC, HOST_CLOSURE_DECEMBER_5_BUNDLES,
  HOST_CLOSURE_DECEMBER_5_TABLES } from '../../runtime-closure-december5.mjs';
import { HOST_CLOSURE_DECEMBER_6_ROOTS, HOST_CLOSURE_DECEMBER_6_DYNAMIC, HOST_CLOSURE_DECEMBER_6_BUNDLES,
  HOST_CLOSURE_DECEMBER_6_TABLES } from '../../runtime-closure-december6.mjs';
import { HOST_CLOSURE_DECEMBER_7_ROOTS, HOST_CLOSURE_DECEMBER_7_DYNAMIC, HOST_CLOSURE_DECEMBER_7_BUNDLES,
  HOST_CLOSURE_DECEMBER_7_TABLES } from '../../runtime-closure-december7.mjs';
import { HOST_CLOSURE_DECEMBER_10_ROOTS, HOST_CLOSURE_DECEMBER_10_DYNAMIC, HOST_CLOSURE_DECEMBER_10_BUNDLES,
  HOST_CLOSURE_DECEMBER_10_TABLES } from '../../runtime-closure-december10.mjs';
import { HOST_CLOSURE_DECEMBER_11_ROOTS, HOST_CLOSURE_DECEMBER_11_DYNAMIC, HOST_CLOSURE_DECEMBER_11_BUNDLES,
  HOST_CLOSURE_DECEMBER_11_TABLES } from '../../runtime-closure-december11.mjs';
import { HOST_CLOSURE_DECEMBER_13_ROOTS, HOST_CLOSURE_DECEMBER_13_DYNAMIC, HOST_CLOSURE_DECEMBER_13_BUNDLES,
  HOST_CLOSURE_DECEMBER_13_TABLES } from '../../runtime-closure-december13.mjs';
import { HOST_CLOSURE_DECEMBER_14_ROOTS, HOST_CLOSURE_DECEMBER_14_DYNAMIC, HOST_CLOSURE_DECEMBER_14_BUNDLES,
  HOST_CLOSURE_DECEMBER_14_TABLES } from '../../runtime-closure-december14.mjs';
import { HOST_CLOSURE_DECEMBER_15_ROOTS, HOST_CLOSURE_DECEMBER_15_DYNAMIC, HOST_CLOSURE_DECEMBER_15_BUNDLES,
  HOST_CLOSURE_DECEMBER_15_TABLES } from '../../runtime-closure-december15.mjs';

/**
 * Measured roots per release, and the one root whose removal must turn the reach check red.
 * The control root was chosen from a measured run because some executed module is reached
 * through it alone. A control may also name the re-export stubs of that root, which are
 * measured roots that the trace cannot see (a stub has no body) and are dropped with it.
 */
export const FOLDING = Object.freeze({
  '2026.11.11': { roots: HOST_CLOSURE_ROOTS, dynamic: HOST_CLOSURE_DYNAMIC, bundles: HOST_CLOSURE_BUNDLES, tables: HOST_CLOSURE_TABLES },
  '2026.12.3': { roots: HOST_CLOSURE_DECEMBER_3_ROOTS, dynamic: HOST_CLOSURE_DECEMBER_3_DYNAMIC, bundles: HOST_CLOSURE_DECEMBER_3_BUNDLES,
    tables: HOST_CLOSURE_DECEMBER_3_TABLES, control: 'session-row-projection-CR8rM-hq.mjs' },
  '2026.12.4': { roots: HOST_CLOSURE_DECEMBER_4_ROOTS, dynamic: HOST_CLOSURE_DECEMBER_4_DYNAMIC, bundles: HOST_CLOSURE_DECEMBER_4_BUNDLES,
    tables: HOST_CLOSURE_DECEMBER_4_TABLES, control: 'session-row-projection-x9InEavn.mjs' },
  '2026.12.5': { roots: HOST_CLOSURE_DECEMBER_5_ROOTS, dynamic: HOST_CLOSURE_DECEMBER_5_DYNAMIC, bundles: HOST_CLOSURE_DECEMBER_5_BUNDLES,
    tables: HOST_CLOSURE_DECEMBER_5_TABLES, control: 'session-row-projection-DIdWwUDR.mjs' },
  '2026.12.6': { roots: HOST_CLOSURE_DECEMBER_6_ROOTS, dynamic: HOST_CLOSURE_DECEMBER_6_DYNAMIC, bundles: HOST_CLOSURE_DECEMBER_6_BUNDLES,
    tables: HOST_CLOSURE_DECEMBER_6_TABLES, control: ['session-row-projection-E9NfyoyE.mjs', 'session-row-projection-BBw_dNuw.mjs'] },
  '2026.12.7': { roots: HOST_CLOSURE_DECEMBER_7_ROOTS, dynamic: HOST_CLOSURE_DECEMBER_7_DYNAMIC, bundles: HOST_CLOSURE_DECEMBER_7_BUNDLES,
    tables: HOST_CLOSURE_DECEMBER_7_TABLES, control: ['session-row-projection-A-9xUa5A.mjs', 'session-row-projection-CA02uVj0.mjs'] },
  '2026.12.10': { roots: HOST_CLOSURE_DECEMBER_10_ROOTS, dynamic: HOST_CLOSURE_DECEMBER_10_DYNAMIC, bundles: HOST_CLOSURE_DECEMBER_10_BUNDLES,
    tables: HOST_CLOSURE_DECEMBER_10_TABLES, control: ['session-row-projection-BaXKMM9b.mjs', 'session-row-projection-DJtb2NC0.mjs'] },
  '2026.12.11': { roots: HOST_CLOSURE_DECEMBER_11_ROOTS, dynamic: HOST_CLOSURE_DECEMBER_11_DYNAMIC, bundles: HOST_CLOSURE_DECEMBER_11_BUNDLES,
    tables: HOST_CLOSURE_DECEMBER_11_TABLES, control: ['session-row-projection-5hMmbBjV.mjs', 'session-row-projection-Dv3FCXct.mjs'] },
  '2026.12.13': { roots: HOST_CLOSURE_DECEMBER_13_ROOTS, dynamic: HOST_CLOSURE_DECEMBER_13_DYNAMIC, bundles: HOST_CLOSURE_DECEMBER_13_BUNDLES,
    tables: HOST_CLOSURE_DECEMBER_13_TABLES, control: ['session-row-projection-hMna59IN.mjs', 'session-row-projection-CzwBsfCN.mjs'] },
  '2026.12.14': { roots: HOST_CLOSURE_DECEMBER_14_ROOTS, dynamic: HOST_CLOSURE_DECEMBER_14_DYNAMIC, bundles: HOST_CLOSURE_DECEMBER_14_BUNDLES,
    tables: HOST_CLOSURE_DECEMBER_14_TABLES, control: ['session-row-projection-c6hDVT9c.mjs', 'session-row-projection-Dn1m0sQY.mjs'] },
  '2026.12.15': { roots: HOST_CLOSURE_DECEMBER_15_ROOTS, dynamic: HOST_CLOSURE_DECEMBER_15_DYNAMIC, bundles: HOST_CLOSURE_DECEMBER_15_BUNDLES,
    tables: HOST_CLOSURE_DECEMBER_15_TABLES, control: ['session-row-projection-Bx5CW9tS.mjs', 'session-row-projection-DJfkkIez.mjs'] },
});

const audit = path.join(import.meta.dirname, '..', '..', 'audit-rooted-closure.mjs');

/** Parser closure of `roots` with the release's dynamic, bundle and table rules. Nothing is evaluated. */
export async function closureOf(dist, fold, roots) {
  const args = ['--experimental-vm-modules', audit, '--static', '--host-bound', ...fold.dynamic.map(name => `--dynamic=${name}`),
    ...fold.bundles.map(name => `--bundle=${name}`), ...fold.tables.map(name => `--table=${name}`), dist, ...new Set(roots)];
  const { stdout } = await promisify(execFile)(process.execPath, args, { maxBuffer: 64 * 1024 * 1024, timeout: 300_000 });
  return new Set(JSON.parse(stdout).paths);
}

/**
 * Every module a measured read repeatably executed, by where it ran: `main`, a worker URL, or
 * `fresh:<url>` for a worker started for the read. Main-thread modules seen in only some samples are
 * excluded, as in the 11.11 method. Most are held turns and timers, but they are not proven to be
 * outside every read path, so folding covers the repeatable measured paths only.
 */
export function executedSites(reach, fresh = {}) {
  const sites = new Map();
  const add = (name, site) => (sites.get(name) ?? sites.set(name, new Set()).get(name)).add(site);
  for (const { main, workers } of Object.values(reach)) {
    for (const name of main) add(name, 'main');
    for (const [url, names] of Object.entries(workers)) for (const name of names) add(name, url);
  }
  for (const { url, evaluated } of Object.values(fresh)) for (const name of evaluated) add(name, `fresh:${url}`);
  return sites;
}

/**
 * Folding report. `unfolded` is what escaped the history and dispatch roots alone (what the
 * measured roots had to fold in), `folded` must be empty, and `control` drops one measured
 * root, which must leave something executed outside.
 */
export async function foldReach({ dist, version, reach, fresh }) {
  const fold = FOLDING[version];
  if (!fold) return undefined;
  const sites = executedSites(reach, fresh);
  const outside = closure => [...sites.keys()].filter(name => !closure.has(name)).sort();
  const bySite = names => {
    const counts = {};
    for (const name of names) for (const site of sites.get(name)) counts[site] = (counts[site] ?? 0) + 1;
    return counts;
  };
  const { measured = [], ...unmeasured } = fold.roots;
  const [unfolded, folded] = await Promise.all([closureOf(dist, fold, Object.values(unmeasured).flat()), closureOf(dist, fold, Object.values(fold.roots).flat())]);
  const all = Object.values(fold.roots).flat();
  const result = {
    executed: sites.size,
    unfolded: { files: unfolded.size, escapes: outside(unfolded), bySite: bySite(outside(unfolded)) },
    folded: { files: folded.size, escapes: outside(folded) },
    measuredRoots: measured.length,
    measuredRootsExecuted: measured.filter(name => sites.has(name)).sort(),
  };
  if (fold.control) {
    const dropped = [fold.control].flat();
    const closure = await closureOf(dist, fold, all.filter(name => !dropped.includes(name)));
    result.control = { dropped: dropped.join(' with '), executed: sites.has(dropped[0]), files: closure.size, escapes: outside(closure) };
  }
  return result;
}
