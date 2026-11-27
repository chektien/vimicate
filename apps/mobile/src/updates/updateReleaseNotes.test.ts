import { describe, expect, it } from 'vitest';
import { MAX_UPDATE_FIX_LENGTH, MAX_UPDATE_FIXES, MAX_UPDATE_TITLE_LENGTH, updateReleaseNotesFromManifest } from './updateReleaseNotes';

describe('OTA update release notes', () => {
  it('preserves the ordered notes of a synthetic update', () => {
    const notes = { title: 'Sample update', fixes: ['Keep sample history visible', 'Retain sample progress markers'] };
    expect(updateReleaseNotesFromManifest({ extra: { vimicateUpdate: notes } })).toEqual(notes);
  });
  it('reads notes from a modern update manifest', () => {
    expect(updateReleaseNotesFromManifest({
      extra: {
        vimicateUpdate: {
          title: 'Stable transcript row layout',
          fixes: [' Keep wrapped replies and tool rows separated after history updates '],
        },
      },
    })).toEqual({
      title: 'Stable transcript row layout',
      fixes: ['Keep wrapped replies and tool rows separated after history updates'],
    });
  });

  it('reads app config extra nested in the EAS expoClient manifest', () => {
    expect(updateReleaseNotesFromManifest({
      extra: {
        expoClient: {
          extra: {
            vimicateUpdate: {
              title: 'Chronology repair',
              fixes: ['Keeps replies beside their originating prompt'],
            },
          },
        },
      },
    })).toEqual({
      title: 'Chronology repair',
      fixes: ['Keeps replies beside their originating prompt'],
    });
  });

  it('rejects empty or malformed notes and bounds the visible fixes', () => {
    expect(updateReleaseNotesFromManifest({ extra: { vimicateUpdate: { title: ' ', fixes: [] } } })).toBeNull();
    expect(updateReleaseNotesFromManifest({ extra: { vimicateUpdate: {
      fixes: ['one', 'two', 'three', 'four', 'five'],
    } } })).toEqual({
      title: 'Vimicate update',
      fixes: ['one', 'two', 'three', 'four'],
    });
  });

  it('bounds an oversized title and each fix without touching authored-length notes', () => {
    const long = 'x'.repeat(5_000);
    const authored = 'y'.repeat(153);
    const notes = updateReleaseNotesFromManifest({ extra: { vimicateUpdate: { title: long, fixes: [long, authored, ...Array.from({ length: 120 }, (_, index) => `fix ${index}`)] } } });
    expect(notes?.title).toHaveLength(MAX_UPDATE_TITLE_LENGTH);
    expect(notes?.title.endsWith('…')).toBe(true);
    expect(notes?.fixes).toHaveLength(MAX_UPDATE_FIXES);
    expect(notes?.fixes[0]).toHaveLength(MAX_UPDATE_FIX_LENGTH);
    expect(notes?.fixes[1]).toBe(authored);
  });

  it('does not invent release notes for a contributor build', () => {
    expect(updateReleaseNotesFromManifest({
      updates: { enabled: false },
      extra: { appFlavor: 'vimicate-contributor', storageNamespace: 'org.vimicate.contributor' },
    })).toBeNull();
  });
});
