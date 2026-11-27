import { expect, it } from 'vitest';
import { workspaceStatusPosition } from './workspaceStatusPosition';

const files = { open: true, region: 'list' as const, selectedIndex: 4, previewNavigation: { cursor: { row: 2, column: 7 } } };
const cursor = { row: 9, column: 0 };
const prompt = { line: 3, column: 12 };

it('reports the focused pane\'s own cursor', () => {
  expect(workspaceStatusPosition(true, files, 'prompt', cursor, prompt)).toBe('5');
  expect(workspaceStatusPosition(true, { ...files, region: 'preview' }, 'prompt', cursor, prompt)).toBe('3:8');
  expect(workspaceStatusPosition(true, { ...files, open: false }, 'transcript', cursor, prompt)).toBe('10:1');
  expect(workspaceStatusPosition(false, files, 'transcript', cursor, prompt)).toBe('10:1');
  expect(workspaceStatusPosition(false, files, 'prompt', cursor, prompt)).toBe('3:12');
});
