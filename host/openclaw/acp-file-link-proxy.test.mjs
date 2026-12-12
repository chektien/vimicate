import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { AcpFileLinkFilter, FileLinkRewriter, rewriteFileLinks } from './acp-file-link-proxy.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = process.env.OPENCLAW_PACKAGE_ROOT || '';

const SAMPLE = [
  'Here is the review of `~/repos/app` at `01234567`.',
  '',
  '### What is working well',
  '- Zero circular imports, and [TranscriptCursorRow.tsx](file:///Users/example/repos/app/src/transcript/TranscriptCursorRow.tsx) plus [TranscriptSourceRow.tsx](file:///Users/example/repos/app/src/transcript/TranscriptSourceRow.tsx) already decouple cursor movement.',
  'Device evidence in [CURRENT_STATUS.md](file:///Users/example/repos/app/docs/CURRENT_STATUS.md#L136-L140) recorded 172 stalls. The root cause sits in [AppShell.tsx](file:///Users/example/repos/app/src/app/AppShell.tsx) and [useGatewayWorkspace.ts](file:///Users/example/repos/app/src/gateway/useGatewayWorkspace.ts).',
  '- None of the panes ([TranscriptPane.tsx](file:///Users/example/repos/app/src/TranscriptPane.tsx), [PromptPane.tsx](file:///Users/example/repos/app/src/PromptPane.tsx)) are wrapped in `React.memo`.',
  '- **Fix** — see [`route.ts`](file:///Users/example/repos/app/src/(group)/route%20one.ts#L3) for the pattern.',
].join('\n');

const EXPECTED = SAMPLE.replaceAll('](file:///', '](/');

const chunk = (text, kind = 'agent_message_chunk', sessionId = 's1') =>
  JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: { sessionUpdate: kind, content: { type: 'text', text } } } });
const textOf = line => JSON.parse(line).params.update.content.text;

test('rewrites prose file: links while leaving code, images and non-file links unchanged', () => {
  const same = text => assert.equal(rewriteFileLinks(text), text, text);
  const becomes = (text, expected) => assert.equal(rewriteFileLinks(text), expected, text);

  assert.equal(rewriteFileLinks(SAMPLE), EXPECTED);
  assert.ok(!/\]\(file:/i.test(rewriteFileLinks(SAMPLE)));

  becomes('[a](file:///x/y.ts)', '[a](/x/y.ts)');
  becomes('[a](FILE:///x/y.ts#L1-L2)', '[a](/x/y.ts#L1-L2)');
  becomes('[a](file://localhost/x/y.ts)', '[a](/x/y.ts)');
  becomes('[a](file:/x/y.ts)', '[a](/x/y.ts)');
  becomes('[Brewfile](file://Brewfile#L1-L10)', '[Brewfile](Brewfile#L1-L10)');
  becomes('[a]( <file:///x/my file.ts> "t")', '[a]( </x/my file.ts> "t")');
  becomes('**[a](file:///x)** and [b[0]](file:///y)', '**[a](/x)** and [b[0]](/y)');
  becomes('- [ ] todo [a](file:///x)', '- [ ] todo [a](/x)');
  becomes('[![shot](file:///a.png)](file:///b.md)', '[![shot](file:///a.png)](/b.md)');

  same('[a](https://example.com/file:///x)');
  same('[a](./relative/file.ts) and [b](/abs/file.ts#L2)');
  same('![shot](file:///x/shot.png)');
  same('bare file:///x/y.ts and array[0](file:///x)'.replace('array[0]', 'array]'));
  same('inline `[a](file:///x)` code');
  same('```md\n[a](file:///x)\n```');
  same('~~~\n[a](file:///x)\n~~~\n');
  becomes('```md\n[a](file:///x)\n```\n[b](file:///y)', '```md\n[a](file:///x)\n```\n[b](/y)');
  same('text ] ( file: ) [unclosed](file');
  same('');
});

test('streaming rewriter is invariant across arbitrary chunk splits', () => {
  for (let cut = 0; cut <= SAMPLE.length; cut += 1) {
    const rewriter = new FileLinkRewriter();
    const out = rewriter.push(SAMPLE.slice(0, cut)) + rewriter.push(SAMPLE.slice(cut)) + rewriter.flush();
    assert.equal(out, EXPECTED, `split at ${cut}`);
  }
  let seed = 20261210;
  const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let round = 0; round < 300; round += 1) {
    const rewriter = new FileLinkRewriter();
    let out = '';
    for (let at = 0; at < SAMPLE.length;) {
      const size = 1 + Math.floor(random() * 23);
      out += rewriter.push(SAMPLE.slice(at, at + size));
      at += size;
    }
    assert.equal(out + rewriter.flush(), EXPECTED, `round ${round}`);
  }
  const rewriter = new FileLinkRewriter();
  assert.equal(rewriter.push('plain words [label'), 'plain words [label');
  assert.equal(rewriter.push(']'), '');
  assert.equal(rewriter.push('(fi'), '');
  assert.equal(rewriter.push('le:///x) tail'), '](/x) tail');
});

test('AcpFileLinkFilter preserves stream ordering and isolates thought and answer streams', () => {
  const acp = new AcpFileLinkFilter();
  const untouched = chunk('no links here');
  assert.deepEqual(acp.handle(untouched), [untouched]);

  assert.deepEqual(acp.handle(chunk('see [a]')).map(textOf), ['see [a']);
  assert.deepEqual(acp.handle(chunk('(file:///x/a.ts) done')).map(textOf), ['](/x/a.ts) done']);

  assert.deepEqual(acp.handle(chunk('tail [b]')).map(textOf), ['tail [b']);
  const tool = JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'tool_call', toolCallId: 't1', title: '[x](file:///kept)' } } });
  const released = acp.handle(tool);
  assert.equal(released.length, 2);
  assert.equal(textOf(released[0]), ']');
  assert.equal(released[1], tool);

  assert.deepEqual(acp.handle(chunk('think [t](file:', 'agent_thought_chunk')).map(textOf), ['think [t']);
  const answer = acp.handle(chunk('answer'));
  assert.deepEqual(answer.map(textOf), ['](file:', 'answer']);
  assert.equal(JSON.parse(answer[0]).params.update.sessionUpdate, 'agent_thought_chunk');

  acp.handle(chunk('\n```\nopen fence [c]'));
  const response = JSON.stringify({ jsonrpc: '2.0', id: 4, result: { stopReason: 'end_turn' } });
  assert.deepEqual(acp.handle(response), [response]);
  assert.deepEqual(acp.handle(chunk('[d](file:///x/d.ts).')).map(textOf), ['[d](/x/d.ts).']);

  assert.deepEqual(acp.handle('not json'), ['not json']);
  const resource = JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'resource_link', uri: 'file:///x', name: 'x' } } } });
  assert.deepEqual(acp.handle(resource), [resource]);
  assert.deepEqual(acp.end(), []);
});

test('stdio proxy rewrites split agent links while passing client traffic and exit code through', async () => {
  const agent = `
    const rl = require('node:readline').createInterface({ input: process.stdin });
    const say = text => console.log(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } }));
    rl.on('line', line => {
      const request = JSON.parse(line);
      say('In [App.tsx](fi'); say('le:///r/App.tsx#L1-L2) and [b]');
      console.log(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: { echoed: request.params } }));
    });
    rl.on('close', () => process.exit(7));
  `;
  const child = spawn(process.execPath, [path.join(here, 'acp-file-link-proxy.mjs'), '--', process.execPath, '-e', agent], { stdio: ['pipe', 'pipe', 'inherit'] });
  let stdout = '';
  child.stdout.on('data', data => { stdout += data; });
  const request = { jsonrpc: '2.0', id: 1, method: 'session/prompt', params: { prompt: [{ type: 'text', text: '[kept](file:///client/side)' }] } };
  child.stdin.write(`${JSON.stringify(request)}\n`);
  child.stdin.end();
  const code = await new Promise(resolve => child.on('exit', resolve));
  assert.equal(code, 7);
  const lines = stdout.trim().split('\n').map(line => JSON.parse(line));
  const text = lines.filter(line => line.method === 'session/update').map(line => line.params.update.content.text).join('');
  assert.equal(text, 'In [App.tsx](/r/App.tsx#L1-L2) and [b]');
  const response = lines.at(-1);
  assert.equal(response.id, 1);
  assert.deepEqual(response.result.echoed, request.params);
});

test('rewritten citations attach nothing in the installed OpenClaw reply parser', { skip: !packageRoot }, async () => {
  const dist = path.join(packageRoot, 'dist');
  const name = fs.readdirSync(dist).find(file => /^parse-[\w-]+\.mjs$/.test(file) && fs.readFileSync(path.join(dist, file), 'utf8').includes('//!src/media/parse.ts'));
  assert.ok(name, 'reply media parser chunk found');
  const module = await import(pathToFileURL(path.join(dist, name)).href);
  const splitMediaFromOutput = Object.values(module).find(value => typeof value === 'function' && value.name === 'splitMediaFromOutput');
  assert.ok(splitMediaFromOutput, 'splitMediaFromOutput exported');

  const before = splitMediaFromOutput(SAMPLE, {});
  assert.equal(before.mediaUrls?.length, 8);
  assert.ok(!before.text.includes('AppShell.tsx'));
  const rewritten = rewriteFileLinks(SAMPLE);
  const after = splitMediaFromOutput(rewritten, {});
  assert.equal(after.mediaUrls?.length ?? 0, 0);
  assert.equal(after.text, rewritten);
});
