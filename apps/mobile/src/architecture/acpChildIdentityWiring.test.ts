import { describe, expect, it } from 'vitest';
// @ts-expect-error Vitest's Node runtime provides this test-only module.
import { readFileSync } from 'node:fs';

describe('ACP child identity wiring', () => {
  it('shows the plugin-resolved identity in the displayed rows only, never in the rows commands and submission read', () => {
    const workspace = readFileSync(new URL('../gateway/useGatewayWorkspace.ts', import.meta.url), 'utf8');
    expect(workspace).toContain("const displayedProjects = useAcpChildIdentities(client, status, scenePublicationAuthority, profile?.endpoint ?? '', selectedKey, questions.projects);");
    // Each new statement sits on its own line, not packed onto an existing one.
    expect(workspace).toMatch(/^  const displayedProjects = useAcpChildIdentities\(.*\);$/mu);
    expect(workspace).toMatch(/^import \{ useAcpChildIdentities \} from '\.\/useAcpChildIdentities';$/mu);
    const returned = workspace.slice(workspace.lastIndexOf('return {'));
    expect(returned).toContain('projects: displayedProjects,');
    expect(returned).not.toContain('projects: questions.projects');
    // The header, billing chip and quota all read the displayed rows.
    const shell = readFileSync(new URL('../app/AppShell.tsx', import.meta.url), 'utf8');
    expect(shell).toContain('gateway.projects');
    expect(shell).toContain('providerChrome(gateway.providerUsage, project,');
    expect(shell).toContain('<WorkspaceHeader project={project}');
  });
});
