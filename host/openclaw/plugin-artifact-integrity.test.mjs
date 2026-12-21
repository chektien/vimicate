import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  ACCEPTED_PAYLOAD_FILES, PLUGIN_PAYLOAD_FILES, PLUGIN_SCHEMA_VERSION, verifyArtifactIntegrity, writeArtifactIntegrity,
} from './plugin-artifact-integrity.mjs';

const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const listDigest = list => `${list.length}:${sha256(JSON.stringify(list))}`;

// Every payload list a schema has ever accepted. Shipped builds carry these exact key sets.
// If this test fails because PLUGIN_PAYLOAD_FILES changed, do not edit an existing entry. Bump
// PLUGIN_SCHEMA_VERSION and freeze the previous list under its old schema, then pin the new one.
// Schema 19 holds two lists only because 2026.12.4 joined it after the 83-file builds of
// 7 December (2026.11.11 ea1c7c9e and 2026.12.3 ebb90bc4) had shipped. The 99-file list is
// the 2026.12.4 build cad50d33. Schema 20 is the 115-file list that adds 2026.12.5, and schema 21
// the 133-file list that adds the 2026.12.6 host closure, history profile and Talk closure plus the two
// Talk profile files split out of talk-consult-runtime.mjs. Schema 22 is the 149-file list that adds the
// 2026.12.7 host closure, history profile and stock Talk closure. Schema 23 is the 151-file list that adds
// acp-identity.mjs, the read-only ACP child identity method, and the ask_user context-order guard. It became
// 151 files before any schema 23 build was recorded, so the staged 150-file ACP candidate 441e7bd5 is not accepted.
// Schema 24 is the 152-file list that adds history-proof.mjs, the read-only history completeness proof.
// Schema 25 is the 168-file list that adds the 2026.12.10 host closure, history profile and stock Talk closure.
// Schema 26 is the 184-file list that adds the 2026.12.11 host closure, history profile and stock Talk closure.
// Schema 27 is the 200-file list that adds the 2026.12.13 host closure, history profile and stock Talk closure.
// Schema 28 is the 227-file list that adds the 2026.12.14 host closure, history profile and stock Talk closure, and the
// eleven per-release Talk profile files split out of talk-consult-runtime-profiles.mjs.
// Schema 29 is the 244-file list that adds the 2026.12.15 host closure, history profile, stock Talk closure and Talk profile file.
const PINNED = {
  1: ['23:cb17aa69a200ac6501db58f69b1acb123ee840fb0ed53ffed2b26abf1bb3ce65'],
  2: ['25:8a9451a201b3208fe516cd69396b8a294a136cfb7967404166b45a32b788d57a'],
  3: ['28:2ff6eb6324354479adc028750e480d39d2ab3d16d8d6641a2d958f4d53cdc47c'],
  4: ['29:68d690580b612972b1e5b29a9c401fba0069469c485729f271c76df100252539'],
  5: ['30:38c3f94b1100d862183f15760a1a5cad28d475714278b5da1a5850fb75584d9a'],
  6: ['31:bdc2d9db32e439cd6fa29122162bc0b0f452d4c228028d55f93a71d718dabb8b'],
  7: ['32:9d313d6f504ff4068829ed3697c537ec23d865c484d22fdc3d80adb9c7272b62'],
  8: ['34:6254beb8dba83e33810ad2a972fbd2593e061e8f01b06c16272417eba59b8cfc'],
  9: ['35:69568ebe7bc6cb3bb5477d8382bfd590deafb5b5bafd083973cd3d1263a5707a'],
  10: ['36:618843e478facda29f5e4766901c18e64869792e97d57e6ecf552e40d1127ae9'],
  11: ['37:d82c3ea5965961bd9e161b8f36476d04b8c761e0fbca3904907cc233bb2716f7'],
  12: ['42:ca000948cec91535c574303bc2881520d560d497337afebcab0b39cf80cc7e75'],
  13: ['47:aa283911dda686bb60d7e34969603665e1ce54c532126f11c53b687f4f74d5ea'],
  14: ['49:cc7bb3938c0bb7069b3ed3fe606583ff8e9651127819aab20e643471f23059d1'],
  15: ['51:9302303844f363a3330f71d11c78e7f418a5f93f3d644dd0923b6f925538a21c'],
  16: ['55:685676b4945621d1b0798e5a785b1d7fd57408b697593fa5e3985a4413b30d30'],
  17: ['64:e4d45bd09400d8e3eb4094ebb4520a760111986521ae954256b7c9b524cc8672'],
  18: ['67:56fc93ec5373eeeb040a73d8558e1d7efe4ac92c9c4745032d2c8e4f1966716f'],
  19: ['83:a93b1cba7e6db1a889d77f56da7ac3303ea21f3d03c1a41f1910c231c814a75b',
    '99:7b4b027ce251d426b2d1ea878a991e3d931cf3c747aa056631fcc10596fa40f4'],
  20: ['115:17561a5b04ab1b5e323438fb3df642aa3b34893868f1372cb54c353d854d2e45'],
  21: ['133:23198fe26761b75a5e6505b91917b1b760a6587002ed9e2b94c946d9b1e10bde'],
  22: ['149:dfba5efa5bb456e3f273eb8635fccd4ec32fcb2307ed80650c491564c621baf0'],
  23: ['151:07206f3890762be86b7e7dbfbc852a26a0d39eb6d943f6e10013c88266ca7251'],
  24: ['152:fac3fdf6cb84f64ba45b666ea69de61bc213bd1299e59e7b953f205f6e1ec693'],
  25: ['168:4def370eeb4466f315fab780ce87e2a427723f68e21dbe60563cfae7b7e3b664'],
  26: ['184:47c063b01c92c97bb1e2fd91bcdd6016035dd5292b3c0635901a8bc95e29f0ce'],
  27: ['200:582aba16d65bdf27993353f9a9ef3585813d757515fa7de42108dafdfbbce649'],
  28: ['227:32e0d6f812b32fe9ebad2cee4590e76397ed5f752c21b02894266afec7bbaaf1'],
  29: ['244:f2244de2c1b7b4331c4fe85c796ab04f5b94214843f90e435ca75cfff80c156c'],
};
const [V19_83, V19_99] = ACCEPTED_PAYLOAD_FILES[19];
const [V20_115] = ACCEPTED_PAYLOAD_FILES[20];
const [V21_133] = ACCEPTED_PAYLOAD_FILES[21];
const [V22_149] = ACCEPTED_PAYLOAD_FILES[22];
const [V23_151] = ACCEPTED_PAYLOAD_FILES[23];
const [V24_152] = ACCEPTED_PAYLOAD_FILES[24];
const [V25_168] = ACCEPTED_PAYLOAD_FILES[25];
const [V26_184] = ACCEPTED_PAYLOAD_FILES[26];
const [V27_200] = ACCEPTED_PAYLOAD_FILES[27];
const [V28_227] = ACCEPTED_PAYLOAD_FILES[28];
const [V29_244] = ACCEPTED_PAYLOAD_FILES[29];
const DECEMBER4 = V19_99.filter(name => !V19_83.includes(name));
const DECEMBER5 = V20_115.filter(name => !V19_99.includes(name));
const DECEMBER6 = V21_133.filter(name => !V20_115.includes(name));
const DECEMBER7 = V22_149.filter(name => !V21_133.includes(name));
const DECEMBER10 = V25_168.filter(name => !V24_152.includes(name));
const DECEMBER11 = V26_184.filter(name => !V25_168.includes(name));
const DECEMBER13 = V27_200.filter(name => !V26_184.includes(name));
const DECEMBER14 = V28_227.filter(name => !V27_200.includes(name));
const DECEMBER15 = V29_244.filter(name => !V28_227.includes(name));

test('every accepted payload list is pinned and the current list is the newest list of the current schema', () => {
  const actual = Object.fromEntries(Object.entries(ACCEPTED_PAYLOAD_FILES).map(([schema, lists]) => [schema, lists.map(listDigest)]));
  assert.deepEqual(actual, Object.fromEntries(Object.entries(PINNED).map(([schema, lists]) => [schema, lists])),
    'a shipped payload list changed: bump PLUGIN_SCHEMA_VERSION and freeze the old list instead');
  assert.equal(PLUGIN_SCHEMA_VERSION, Math.max(...Object.keys(ACCEPTED_PAYLOAD_FILES).map(Number)));
  assert.equal(ACCEPTED_PAYLOAD_FILES[PLUGIN_SCHEMA_VERSION].at(-1), PLUGIN_PAYLOAD_FILES);
  for (const lists of Object.values(ACCEPTED_PAYLOAD_FILES)) {
    assert.ok(Object.isFrozen(lists));
    for (const list of lists) {
      assert.ok(Object.isFrozen(list));
      assert.deepEqual([...list], [...new Set(list)].sort());
    }
  }
  assert.ok(Object.isFrozen(ACCEPTED_PAYLOAD_FILES));
  assert.equal(DECEMBER4.length, 16);
  assert.ok(DECEMBER4.every(name => name.includes('december4')));
  assert.ok(V19_83.every(name => V19_99.includes(name)));
  assert.equal(DECEMBER5.length, 16);
  assert.ok(DECEMBER5.every(name => name.includes('december5')));
  assert.ok(V19_99.every(name => V20_115.includes(name)));
  assert.equal(DECEMBER6.length, 18);
  assert.deepEqual(DECEMBER6.filter(name => !name.includes('december6')), ['talk-consult-runtime-core-profiles.mjs', 'talk-consult-runtime-profiles.mjs']);
  assert.ok(V20_115.every(name => V21_133.includes(name)));
  assert.equal(DECEMBER7.length, 16);
  assert.ok(DECEMBER7.every(name => name.includes('december7')));
  assert.ok(V21_133.every(name => V22_149.includes(name)));
  assert.deepEqual(V23_151.filter(name => !V22_149.includes(name)), ['acp-identity.mjs', 'question-context-order.mjs']);
  assert.ok(V22_149.every(name => V23_151.includes(name)));
  assert.deepEqual(V24_152.filter(name => !V23_151.includes(name)), ['history-proof.mjs']);
  assert.ok(V23_151.every(name => V24_152.includes(name)));
  assert.equal(DECEMBER10.length, 16);
  assert.ok(DECEMBER10.every(name => name.includes('december10')));
  assert.ok(V24_152.every(name => V25_168.includes(name)));
  assert.equal(DECEMBER11.length, 16);
  assert.ok(DECEMBER11.every(name => name.includes('december11')));
  assert.ok(V25_168.every(name => V26_184.includes(name)));
  assert.equal(DECEMBER13.length, 16);
  assert.ok(DECEMBER13.every(name => name.includes('december13')));
  assert.ok(V26_184.every(name => V27_200.includes(name)));
  assert.equal(DECEMBER14.length, 27);
  assert.equal(DECEMBER14.filter(name => name.includes('december14')).length, 17);
  assert.deepEqual(DECEMBER14.filter(name => !name.includes('december14')).map(name => /^talk-consult-profile-(?:november|december)\d+\.mjs$/u.test(name)),
    Array(10).fill(true));
  assert.ok(V27_200.every(name => V28_227.includes(name)));
  assert.equal(DECEMBER15.length, 17);
  assert.ok(DECEMBER15.every(name => name.includes('december15')));
  assert.ok(V28_227.every(name => V29_244.includes(name)));
});

async function fixture(t, names, overrides = {}) {
  const exact = list => names.length === list.length && names.every(name => list.includes(name));
  const schemaVersion = exact(V29_244) ? 29 : exact(V28_227) ? 28 : exact(V27_200) ? 27 : exact(V26_184) ? 26 : exact(V25_168) ? 25 : exact(V24_152) ? 24 : exact(V23_151) ? 23 : exact(V22_149) ? 22 : exact(V21_133) ? 21 : exact(V20_115) ? 20 : 19;
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-s19-integrity-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const files = {};
  for (const name of names) {
    const bytes = `fixture ${name}`;
    await fs.writeFile(path.join(root, name), bytes);
    files[name] = sha256(bytes);
  }
  const buildId = sha256(JSON.stringify(Object.entries(files).sort(([a], [b]) => a.localeCompare(b))));
  const manifest = { schemaVersion, buildId, sourceRevision: 'c'.repeat(40), sourceDirty: false, files, ...overrides };
  await fs.writeFile(path.join(root, 'vimicate-build.json'), JSON.stringify(manifest));
  return { root, manifest };
}
const rewrite = (root, manifest) => fs.writeFile(path.join(root, 'vimicate-build.json'), JSON.stringify(manifest));

for (const [label, names, schema] of [['83-file (11.11 and 12.3)', () => V19_83, 19], ['99-file (12.4)', () => V19_99, 19], ['115-file (12.5)', () => V20_115, 20],
  ['133-file (12.6)', () => V21_133, 21], ['149-file (12.7)', () => V22_149, 22],
  ['151-file (ACP identity and context-order guard)', () => V23_151, 23], ['152-file (history proof)', () => V24_152, 24],
  ['168-file (12.10)', () => V25_168, 25]]) {
  test(`schema ${schema} accepts the exact ${label} list and still verifies every hash and the build ID`, async t => {
    const { root, manifest } = await fixture(t, names());
    assert.equal((await verifyArtifactIntegrity(root)).buildId, manifest.buildId);
    await rewrite(root, { ...manifest, sourceRevision: null, sourceDirty: null });
    assert.equal((await verifyArtifactIntegrity(root)).buildId, manifest.buildId);
    const changed = names()[0];
    await rewrite(root, { ...manifest, files: { ...manifest.files, [changed]: '0'.repeat(64) } });
    await assert.rejects(verifyArtifactIntegrity(root), /integrity mismatch/);
    await rewrite(root, { ...manifest, buildId: '0'.repeat(64) });
    await assert.rejects(verifyArtifactIntegrity(root), /integrity mismatch/);
    await rewrite(root, manifest);
    await fs.appendFile(path.join(root, changed), 'tampered');
    await assert.rejects(verifyArtifactIntegrity(root), /integrity mismatch/);
  });
}

const refusals = [
  ['the 83-file list plus one 12.4 file', () => [...V19_83, DECEMBER4[0]]],
  ['the 99-file list without one 12.4 file', () => V19_99.filter(name => name !== DECEMBER4.at(-1))],
  ['the 83-file list plus an unknown file', () => [...V19_83, 'unlisted.mjs']],
  ['the 99-file list plus an unknown file', () => [...V19_99, 'unlisted.mjs']],
  ['the 83-file list without one file', () => V19_83.slice(1)],
  ['the schema 18 list', () => ACCEPTED_PAYLOAD_FILES[18][0]],
  ['the 99-file list plus one 12.5 file', () => [...V19_99, DECEMBER5[0]]],
];
for (const [label, names] of refusals) {
  test(`schema 19 refuses ${label} even when every hash is consistent`, async t => {
    const { root } = await fixture(t, names(), { schemaVersion: 19 });
    await assert.rejects(verifyArtifactIntegrity(root), /invalid plugin build manifest/);
  });
}

test('schema 20 refuses the 115-file list without one 12.5 file, plus an unknown file, and every v19 list', async t => {
  for (const names of [V20_115.filter(name => name !== DECEMBER5.at(-1)), [...V20_115, 'unlisted.mjs'], V19_83, V19_99]) {
    const { root } = await fixture(t, names, { schemaVersion: 20 });
    await assert.rejects(verifyArtifactIntegrity(root), /invalid plugin build manifest/);
  }
});

test('schema 21 refuses the 133-file list without one 12.6 file, plus an unknown file, and the v20 list', async t => {
  for (const names of [V21_133.filter(name => name !== DECEMBER6.at(-1)), [...V21_133, 'unlisted.mjs'], V20_115,
    [...V20_115, ...DECEMBER6.slice(1)]]) {
    const { root } = await fixture(t, names, { schemaVersion: 21 });
    await assert.rejects(verifyArtifactIntegrity(root), /invalid plugin build manifest/);
  }
  const { root } = await fixture(t, [...V20_115, DECEMBER6[0]], { schemaVersion: 20 });
  await assert.rejects(verifyArtifactIntegrity(root), /invalid plugin build manifest/);
});

test('schema 22 refuses the 149-file list without one 12.7 file, plus an unknown file, and the v21 list', async t => {
  for (const names of [V22_149.filter(name => name !== DECEMBER7.at(-1)), [...V22_149, 'unlisted.mjs'], V21_133,
    [...V21_133, ...DECEMBER7.slice(1)]]) {
    const { root } = await fixture(t, names, { schemaVersion: 22 });
    await assert.rejects(verifyArtifactIntegrity(root), /invalid plugin build manifest/);
  }
  const { root } = await fixture(t, [...V21_133, DECEMBER7[0]], { schemaVersion: 21 });
  await assert.rejects(verifyArtifactIntegrity(root), /invalid plugin build manifest/);
});

test('schema 23 refuses the list without either new module, plus an unknown file, and the v22 list', async t => {
  for (const names of [V23_151.filter(name => name !== 'acp-identity.mjs'), V23_151.filter(name => name !== 'question-context-order.mjs'),
    [...V23_151, 'unlisted.mjs'], V22_149, [...V22_149, 'unlisted.mjs']]) {
    const { root } = await fixture(t, names, { schemaVersion: 23 });
    await assert.rejects(verifyArtifactIntegrity(root), /invalid plugin build manifest/);
  }
  const { root } = await fixture(t, V23_151, { schemaVersion: 22 });
  await assert.rejects(verifyArtifactIntegrity(root), /invalid plugin build manifest/);
});

test('schema 24 refuses the list without the history proof, plus an unknown file, and the v23 list', async t => {
  for (const names of [V24_152.filter(name => name !== 'history-proof.mjs'), [...V24_152, 'unlisted.mjs'], [...V23_151, 'unlisted.mjs']]) {
    const { root } = await fixture(t, names, { schemaVersion: 24 });
    await assert.rejects(verifyArtifactIntegrity(root), /invalid plugin build manifest/);
  }
  const { root } = await fixture(t, V24_152, { schemaVersion: 23 });
  await assert.rejects(verifyArtifactIntegrity(root), /invalid plugin build manifest/);
});

test('schema 25 refuses the list without one 12.10 file, plus an unknown file, and the v24 list', async t => {
  for (const names of [V25_168.filter(name => name !== 'host-closure-december10-i.mjs'), V25_168.filter(name => name !== 'talk-closure-december10-e.mjs'),
    [...V25_168, 'unlisted.mjs'], V24_152]) {
    const { root } = await fixture(t, names, { schemaVersion: 25 });
    await assert.rejects(verifyArtifactIntegrity(root), /invalid plugin build manifest/);
  }
});

test('schema 26 accepts its own list, refuses it without one 12.11 file or with an unknown file, and refuses the v25 list', async t => {
  const { root: current } = await fixture(t, V26_184, { schemaVersion: 26 });
  assert.equal((await verifyArtifactIntegrity(current)).schemaVersion, 26);
  for (const names of [V26_184.filter(name => name !== 'host-closure-december11-i.mjs'), V26_184.filter(name => name !== 'talk-closure-december11-e.mjs'),
    V26_184.filter(name => name !== 'sqlite-history-profiles-december11.mjs'), [...V26_184, 'unlisted.mjs'], V25_168]) {
    const { root } = await fixture(t, names, { schemaVersion: 26 });
    await assert.rejects(verifyArtifactIntegrity(root), /invalid plugin build manifest/);
  }
});

test('schema 27 accepts its own list, refuses it without one 12.13 file or with an unknown file, and refuses the v26 list', async t => {
  const { root: current } = await fixture(t, V27_200, { schemaVersion: 27 });
  assert.equal((await verifyArtifactIntegrity(current)).schemaVersion, 27);
  for (const names of [V27_200.filter(name => name !== 'host-closure-december13-i.mjs'), V27_200.filter(name => name !== 'talk-closure-december13-e.mjs'),
    V27_200.filter(name => name !== 'sqlite-history-profiles-december13.mjs'), [...V27_200, 'unlisted.mjs'], V26_184]) {
    const { root } = await fixture(t, names, { schemaVersion: 27 });
    await assert.rejects(verifyArtifactIntegrity(root), /invalid plugin build manifest/);
  }
});

test('schema 28 accepts its own list, refuses it without one 12.14 or Talk profile file or with an unknown file, and refuses the v27 list', async t => {
  const { root: current } = await fixture(t, V28_227, { schemaVersion: 28 });
  assert.equal((await verifyArtifactIntegrity(current)).schemaVersion, 28);
  for (const names of [V28_227.filter(name => name !== 'host-closure-december14-i.mjs'), V28_227.filter(name => name !== 'talk-closure-december14-e.mjs'),
    V28_227.filter(name => name !== 'sqlite-history-profiles-december14.mjs'), V28_227.filter(name => name !== 'talk-consult-profile-november7.mjs'),
    [...V28_227, 'unlisted.mjs'], V27_200]) {
    const { root } = await fixture(t, names, { schemaVersion: 28 });
    await assert.rejects(verifyArtifactIntegrity(root), /invalid plugin build manifest/);
  }
});

test('schema 29 accepts its own list, refuses it without one 12.15 file or with an unknown file, and refuses the v28 list', async t => {
  const { root: current } = await fixture(t, V29_244, { schemaVersion: 29 });
  assert.equal((await verifyArtifactIntegrity(current)).schemaVersion, 29);
  for (const names of [V29_244.filter(name => name !== 'host-closure-december15-i.mjs'), V29_244.filter(name => name !== 'talk-closure-december15-e.mjs'),
    V29_244.filter(name => name !== 'sqlite-history-profiles-december15.mjs'), V29_244.filter(name => name !== 'talk-consult-profile-december15.mjs'),
    [...V29_244, 'unlisted.mjs'], V28_227]) {
    const { root } = await fixture(t, names, { schemaVersion: 29 });
    await assert.rejects(verifyArtifactIntegrity(root), /invalid plugin build manifest/);
  }
});

test('the v19 to v29 lists are not accepted under another or a malformed schema version', async t => {
  for (const [names, versions] of [[V19_83, [18, 20, '19', 19.5, null]], [V19_99, [18, 20, '19', 19.5, null]], [V20_115, [19, 21, '20', 20.5, null]],
    [V21_133, [20, 22, '21', 21.5, null]], [V22_149, [21, 23, '22', 22.5, null]],
    [V23_151, [22, 24, '23', 23.5, null]], [V24_152, [23, 25, '24', 24.5, null]],
    [V25_168, [24, 26, '25', 25.5, null]], [V26_184, [25, 27, '26', 26.5, null]],
    [V27_200, [26, 28, '27', 27.5, null]], [V28_227, [27, 29, '28', 28.5, null]], [V29_244, [28, 30, '29', 29.5, null]]]) {
    for (const schemaVersion of versions) {
      const { root } = await fixture(t, names, { schemaVersion });
      await assert.rejects(verifyArtifactIntegrity(root), /invalid plugin build manifest/);
    }
  }
});

test('new builds are written with the current schema and the current list', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-s19-write-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const name of PLUGIN_PAYLOAD_FILES) await fs.writeFile(path.join(root, name), `fixture ${name}`);
  const written = await writeArtifactIntegrity(root);
  assert.equal(written.schemaVersion, PLUGIN_SCHEMA_VERSION);
  assert.deepEqual(Object.keys(written.files).sort(), [...PLUGIN_PAYLOAD_FILES]);
  assert.equal((await verifyArtifactIntegrity(root)).buildId, written.buildId);
});
