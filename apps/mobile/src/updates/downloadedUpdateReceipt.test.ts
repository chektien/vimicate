import { describe, expect, it, vi } from 'vitest';
vi.mock('expo-updates', () => ({ UpdateInfoType: { NEW: 'new', ROLLBACK: 'rollback' } }));
import { downloadedUpdateReceipt } from './downloadedUpdateReceipt';

const running = { updateId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', runtimeVersion: '0.1.1' } as never;
const manifest = (extra: Record<string, unknown> = {}) => ({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', createdAt: '2026-11-15T04:03:29.745Z', runtimeVersion: '0.1.1', ...extra });
const fetched = (value: Record<string, unknown>, isNew = true) => ({ isNew, isRollBackToEmbedded: false, manifest: value }) as never;

describe('downloadedUpdateReceipt', () => {
  it('refuses malformed, mismatched or already running fetch results', () => {
    for (const bad of [manifest({ createdAt: 1731643409 }), manifest({ createdAt: 'not a date' }), manifest({ runtimeVersion: undefined }),
      manifest({ id: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA' }), manifest({ id: 42 }), manifest({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb-extra' })]) {
      expect(downloadedUpdateReceipt(fetched(bad), running)).toBeUndefined();
    }
    expect(downloadedUpdateReceipt(fetched(manifest(), false), running)).toBeUndefined();
  });

  it('normalizes a valid confirmed download to the canonical lowercase id', () => {
    expect(downloadedUpdateReceipt(fetched(manifest({ id: 'BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB' })), running)).toMatchObject({
      type: 'new', updateId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', createdAt: new Date('2026-11-15T04:03:29.745Z'),
    });
  });
});
