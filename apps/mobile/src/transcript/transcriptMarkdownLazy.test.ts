import { beforeEach, expect, it, vi } from 'vitest';

const parse = vi.hoisted(() => vi.fn());
vi.mock('./transcriptFileCitation', async (original) => {
  const real = await original<typeof import('./transcriptFileCitation')>();
  parse.mockImplementation(real.parseCodexFileCitation);
  return { ...real, parseCodexFileCitation: parse };
});
import { compileTranscriptMarkdown, resetTranscriptMarkdownCache } from './transcriptMarkdown';

beforeEach(() => { resetTranscriptMarkdownCache(); parse.mockClear(); });

it('formats the characters of a line only when that line is read', () => {
  const source = Array.from({ length: 400 }, (_, index) => `- **Step ${index}** uses \`code\` and [a link](https://example.com/${index})`)
    .concat('', '| **A** | B |', '| --- | --- |', '| *one* | two |').join('\n');
  const lines = compileTranscriptMarkdown(source);
  expect(lines).toHaveLength(404);
  expect(lines[7]).toMatchObject({ kind: 'bullet', marker: '•', indent: 0 });
  parse.mockClear();
  compileTranscriptMarkdown(source + '\nMore *text*');
  // Nothing was drawn, so nothing was formatted.
  expect(parse).not.toHaveBeenCalled();
  const glyphs = lines[7]!.glyphs;
  expect(glyphs.map(glyph => glyph.char).join('')).toBe('Step 7 uses code and a link');
  const calls = parse.mock.calls.length;
  expect(calls).toBeGreaterThan(0);
  expect(lines[7]!.glyphs).toBe(glyphs);
  expect(parse).toHaveBeenCalledTimes(calls);
  expect(lines[403]!.table!.cells.map(cell => cell.glyphs.map(glyph => glyph.char).join(''))).toEqual(['one', 'two']);
  expect(lines[403]!.table!.cells[0]!.glyphs).toBe(lines[403]!.table!.cells[0]!.glyphs);
});

it('copies a line with its characters', () => {
  const [line] = compileTranscriptMarkdown('Some **bold** text');
  expect({ ...line! }.glyphs).toBe(line!.glyphs);
  expect(JSON.parse(JSON.stringify(line)).glyphs).toHaveLength('Some bold text'.length);
});

it('keeps the characters of recently read lines only', () => {
  const lines = compileTranscriptMarkdown(Array.from({ length: 1_200 }, (_, index) => `Line ${index} with *text*`).join('\n'));
  const first = lines[0]!.glyphs;
  for (const line of lines.slice(1, 400)) void line.glyphs;
  expect(lines[0]!.glyphs).toBe(first);
  for (const line of lines.slice(400)) void line.glyphs;
  // Every visited thread used to keep one object per character it had ever drawn.
  expect(lines[0]!.glyphs).not.toBe(first);
  expect(lines[0]!.glyphs).toEqual(first);
  expect(lines[1_199]!.glyphs).toBe(lines[1_199]!.glyphs);
});

it('spends no kept line on one without characters', () => {
  const [line, ...empty] = compileTranscriptMarkdown(['Some *text*', ...Array.from({ length: 1_200 }, (_, index) => index % 2 ? '---' : '')].join('\n'));
  const glyphs = line!.glyphs;
  expect(empty.every(other => other.glyphs.length === 0)).toBe(true);
  expect(line!.glyphs).toBe(glyphs);
});
