import { useGatewayWorkspace } from '../gateway/useGatewayWorkspace';
import { useCommitActivity } from '../diagnostics/useCommitActivity';
import type { AppShellFixtureProps } from './appShellFixtures';
import { useFixtureAsyncQuestions } from './useFixtureAsyncQuestions';

/** Local UI fixtures must not import a paired project's transport/run authority. */
export function useAppShellGateway(fixture: AppShellFixtureProps) {
  useCommitActivity('commit shell');
  const local = Boolean(fixture.fixtureMessages || fixture.fixtureGatewayStatus || fixture.fixtureProviderQuota
    || fixture.fixturePromptAttachments || fixture.fixtureUpdateNotice || fixture.fixtureProjectRailStartup
    || fixture.fixtureProjectRail || fixture.fixtureProjectFiles);
  const workspace = useGatewayWorkspace({ restorePersisted: !local });
  const fixtureAsyncQuestions = useFixtureAsyncQuestions(fixture.fixtureMessages);
  const gateway = fixtureAsyncQuestions ? { ...workspace, asyncQuestions: fixtureAsyncQuestions } : workspace;
  return { gateway, displayedRunActive: local ? Boolean(fixture.fixtureRunActive) : gateway.sending };
}
