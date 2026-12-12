import { describe, expect, it } from 'vitest';
import { transcriptLinkTarget } from '../transcript/transcriptMarkdown';
import { lineFragmentStart } from './lineFragment';
import { resolveProjectFileLink } from './projectFileLink';

describe('line fragments in file links', () => {
  it('opens a GitHub-style range at its first line', () => {
    expect(lineFragmentStart('#L12')).toBe(12);
    expect(lineFragmentStart('#L136-L140')).toBe(136);
    expect(lineFragmentStart('#l136-140')).toBe(136);
    expect(lineFragmentStart('#L7-L7')).toBe(7);
  });

  it('names no line for a reversed, zero or unrelated fragment', () => {
    for (const fragment of ['#L140-L136', '#L0', '#L0-L4', '#L12-', '#L12-L', '#section', '#L12:4', '']) expect(lineFragmentStart(fragment)).toBe(0);
  });

  it('carries the start of a range on the absolute and file URL targets Antigravity writes', () => {
    expect(transcriptLinkTarget('/repo/vimicate/apps/mobile/src/app/AppShell.tsx#L136-L140')).toEqual({
      kind: 'local-file', path: '/repo/vimicate/apps/mobile/src/app/AppShell.tsx', rawTarget: '/repo/vimicate/apps/mobile/src/app/AppShell.tsx#L136-L140', line: 136,
    });
    expect(transcriptLinkTarget('file:///repo/vimicate/README.md#L5-9')).toMatchObject({ kind: 'local-file', path: '/repo/vimicate/README.md', line: 5 });
    expect(transcriptLinkTarget('docs/guide.md#L31-L40')).toMatchObject({ path: 'docs/guide.md', line: 31 });
    expect(transcriptLinkTarget('docs/guide.md#L40-L31')).not.toHaveProperty('line');
  });

  it('resolves a ranged absolute or relative link inside the project to project Files at the first line', () => {
    const root = '/repo/vimicate';
    expect(resolveProjectFileLink('/repo/vimicate/apps/mobile/src/app/AppShell.tsx#L136-L140', root)).toEqual({ path: 'apps/mobile/src/app/AppShell.tsx', line: 136 });
    expect(resolveProjectFileLink('file:///repo/vimicate/docs/guide.md#L9-12', root)).toEqual({ path: 'docs/guide.md', line: 9 });
    expect(resolveProjectFileLink('/elsewhere/AppShell.tsx#L1-L2', root)).toBeNull();
  });
});
