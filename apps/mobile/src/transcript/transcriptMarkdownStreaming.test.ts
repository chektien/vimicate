import { beforeEach, expect, it, vi } from 'vitest';
import { compileTranscriptMarkdown, resetTranscriptMarkdownCache, transcriptMarkdownCacheSnapshot } from './transcriptMarkdown';

beforeEach(() => resetTranscriptMarkdownCache());

const fresh = (source: string) => { resetTranscriptMarkdownCache(); return compileTranscriptMarkdown(source); };

it('keeps the finished lines of a growing answer instead of compiling them again', () => {
  const before = compileTranscriptMarkdown('# Title\n\nA **bold** line.\n- item one\n```ts\nconst a = 1;\nconst b');
  const after = compileTranscriptMarkdown('# Title\n\nA **bold** line.\n- item one\n```ts\nconst a = 1;\nconst b = 2;\n```\nDone');
  for (const index of [0, 1, 2, 3, 4, 5]) expect(after[index]).toBe(before[index]);
  expect(after.map(line => line.kind)).toEqual(['heading', 'blank', 'paragraph', 'bullet', 'fence', 'code', 'code', 'fence', 'paragraph']);
});

it('compiles table rows again once a later line makes them a table or widens it', () => {
  const steps = ['| a | b |', '| a | b |\n|---|---|', '| a | b |\n|---|---|\n| 1 | 2 |', '| a | b |\n|---|---|\n| 1 | 2 |\n| much longer | 3 |\n\nafter'];
  const streamed = steps.map(step => compileTranscriptMarkdown(step));
  expect(streamed).toEqual(steps.map(fresh));
  expect(streamed[0]![0]!.kind).toBe('paragraph');
  expect(streamed[3]![0]!.table?.header).toBe(true);
});

it('matches a fresh compile at every prefix of mixed Markdown', () => {
  const pieces = ['# h\n', 'plain text https://example.com/a. ', '**b** _e_ ~~s~~ `c`', '\n', '\n\n', '```\n', '~~~\n', '| a | b |\n', '|--|--|\n', '|---|:-:|\n', '- [x] t\n', '1. one\n',
    '> q\n', '---\n', '<!-- c -->\n', '[l](/tmp/a.ts:3)', '![i](x.png)\n', 'a<br>b', '\\*', '😀', ':codex-file-citation{path="/tmp/x.ts"}', ':::', 'h', 'http', '_'];
  let seed = 7; const random = (limit: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % limit; };
  for (let round = 0; round < 60; round += 1) {
    let source = ''; const sources: string[] = [];
    for (let step = 0; step < 14; step += 1) { source += pieces[random(pieces.length)]; sources.push(source, source += 'x '.slice(0, random(3))); }
    resetTranscriptMarkdownCache();
    const streamed = sources.map(value => compileTranscriptMarkdown(value));
    expect(streamed).toEqual(sources.map(fresh));
  }
});

it('scans plain prose without trying every inline pattern at each character', () => {
  const match = vi.spyOn(String.prototype, 'match');
  try {
    compileTranscriptMarkdown('plain words only '.repeat(60));
    expect(match.mock.calls.length).toBeLessThan(80);
  } finally { match.mockRestore(); }
});

it('holds one cache entry for a growing answer, so a long reply cannot evict the other messages', () => {
  compileTranscriptMarkdown('another message');
  let source = 'answer';
  for (let index = 0; index < 200; index += 1) compileTranscriptMarkdown(source += ` word ${index}`);
  expect(transcriptMarkdownCacheSnapshot().entries).toBe(2);
});

it('grows from the longest earlier copy, not a newer empty message', () => {
  const before = compileTranscriptMarkdown('one\ntwo\nthr');
  compileTranscriptMarkdown('');
  expect(compileTranscriptMarkdown('one\ntwo\nthree')[0]).toBe(before[0]);
});
