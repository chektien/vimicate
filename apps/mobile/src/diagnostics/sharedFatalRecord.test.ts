import { describe, expect, it, vi } from 'vitest';
vi.mock('../../modules/vimicate-diagnostics', () => ({ latestFatalDiagnostic: () => null, recentViewportDiagnostics: () => [] }));
import { diagnosticsReportPrompt, sharedFatalRecord } from './diagnosticsCommandReport';

const running = { build: '0.1.1(202601010000)', updateId: 'u-1' };

describe('the crash record :diagnostics shares', () => {
  it('shares only that a JS fatal happened, when, and on which build', () => {
    const retained = [
      'at=1796016360000 build=0.1.1(202601010000) fatal.native Unhandled JS Exception: ConfidentialProjectException "my private draft text" Authorization: Bearer abc123',
      'private draft wording @ main.jsbundle:42:7',
      'pre-fatal context (oldest to newest):',
      'viewport.dataset thread="Q&A review" draft="secret token=short"',
    ].join('\n');
    const shared = sharedFatalRecord(retained, running);
    expect(shared).toMatch(/^retained JS fatal at 2026-11-30 \d\d:\d\d:\d\d SGT, build 0\.1\.1\(202601010000\); details stay on the device\n/u);
    for (const leak of ['private draft', 'Bearer', 'abc123', 'Q&A review', 'secret', 'token=short', 'Confidential', 'main.jsbundle']) expect(shared).not.toContain(leak);
  });

  it('says plainly when there is no JS fatal, which points at a native crash', () => {
    expect(sharedFatalRecord(null, running)).toBe('no retained fatal breadcrumb\nrunning build 0.1.1(202601010000), update u-1; JS fatals only, native crashes are not captured');
  });

  it('is never re-read as a command', () => {
    expect(diagnosticsReportPrompt('x').startsWith(':')).toBe(false);
  });
});
