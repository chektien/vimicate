import { describe, expect, it } from 'vitest';
import { archivedThreadSendNotice } from './promptDeliveryNotice';
import { archivedTargetNotice, noThreadNotice } from './submissionCommandInput';

const archive = { isArchived: (key: string) => key === 'archived' };

describe('submission target notices', () => {
  it('asks for a thread before a colon command with no target', () => {
    expect(noThreadNotice(':status', false, ' ')).toBe('Select a thread before running :status');
    expect(noThreadNotice('hello', false, '')).toBe('');
    expect(noThreadNotice(':status', false, 'archived')).toBe('');
  });

  it('refuses gateway-bound input to a natively archived thread with a reason, keeping local commands', () => {
    expect(archivedTargetNotice('hello', false, 'archived', archive)).toBe(archivedThreadSendNotice);
    expect(archivedTargetNotice('answer', true, 'archived', archive)).toBe(archivedThreadSendNotice);
    expect(archivedTargetNotice('/compact', false, 'archived', archive)).toBe(archivedThreadSendNotice);
    expect(archivedTargetNotice(':interrupt now', false, 'archived', archive)).toBe(archivedThreadSendNotice);
    expect(archivedTargetNotice(':close-thread', false, 'archived', archive)).toBe('');
    expect(archivedTargetNotice(':status', false, 'archived', archive)).toBe('');
    expect(archivedTargetNotice('hello', false, 'listed', archive)).toBe('');
    expect(archivedThreadSendNotice).toContain('archived in OpenClaw. Restore it there to continue.');
  });
});
