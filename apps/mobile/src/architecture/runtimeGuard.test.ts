import { expect, it } from 'vitest';
// @ts-expect-error Vitest's Node runtime provides this test-only module.
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

it('drops a render queued by a runtime that is being replaced (BUG-344)', () => {
  const config = JSON.parse(read('modules/vimicate-runtime-guard/expo-module.config.json')) as { apple: { appDelegateSubscribers: string[] } };
  const [subscriber] = config.apple.appDelegateSubscribers;
  expect(read(`modules/vimicate-runtime-guard/ios/${subscriber}.swift`)).toMatch(/didFinishLaunchingWithOptions[\s\S]*VimicateRuntimeGuard\.install\(\)/);
  expect(read('modules/vimicate-runtime-guard/ios/VimicateRuntimeGuard.mm')).toMatch(/ReactNativeFeatureFlagsOverridesOSSStable \{[\s\S]*enableSchedulerDelegateInvalidation\(\) override\s*\{\s*return true;/);
  // The guard replaces the flags of the stable release level, so another level would lose its own.
  expect(JSON.stringify(JSON.parse(read('app.json')))).not.toContain('ReactNativeReleaseLevel');
  expect(read('App.tsx')).toMatch(/<RestartScreen><AppShell [^\n]*<\/RestartScreen>/);
});
