import type { WorkspaceProject } from './workspaceTypes';

type RegistryProject = { id: string; name: string; group: string; path: string; backend: string; sessionKey: string; repoHosts: string[] };
type RegistryThread = {
  threadID: string;
  label: string;
  parentProjectID: string;
  state: string;
  order: number;
  stableSessionKey: string;
  lastSeenAtSeconds: number;
  explicitlyCreatedAtSeconds: number;
  removedAtSeconds: number;
  bindingKeys: string[];
};

type SessionOwner = Pick<RegistryThread, 'threadID' | 'stableSessionKey' | 'explicitlyCreatedAtSeconds'>;

/**
 * OpenClaw lists only sessions that are not archived, so a registry thread
 * absent from the census may be archived there. `archivedSessionKeys` names the
 * absent ones OpenClaw confirmed archived. They are hidden, never tombstoned,
 * and a listed session always shows, so restoring it there brings it back.
 */
export function reconcileRegistryPayload(sessionProjection: WorkspaceProject[], payload: Record<string, unknown>, allLiveSessions: WorkspaceProject[] = sessionProjection, archivedSessionKeys: ReadonlySet<string> = new Set()): WorkspaceProject[] {
  const registryProjects = registeredProjects(payload);
  if (!registryProjects.length) return sessionProjection;
  const { threads: registryThreads, active: activeThreads } = registeredThreads(payload);
  const liveRoots = sessionProjection.filter((project) => project.kind !== 'thread');
  const liveThreads = sessionProjection.filter((project) => project.kind === 'thread');
  const liveByKey = new Map(allLiveSessions.map((project) => [project.sessionKey, project]));
  const tombstones = registryThreads.filter((thread) => thread.state === 'removed');
  // Registry-owned historical bindings must not reappear as adopted live children
  // when a same-name recreation replaces a tombstone with an active entry.
  const registeredBindings = new Set(registryThreads.flatMap((thread) => thread.bindingKeys));
  const visibleRegistryThreads = activeThreads
    .filter((thread) => liveByKey.has(thread.stableSessionKey) || !archivedSessionKeys.has(thread.stableSessionKey));
  const consumedThreads = new Set<string>();

  const projected = openClawProjects(registryProjects).flatMap((registryProject) => {
    const host = remoteRepoHost(registryProject.repoHosts);
    const root = liveRoots.find((candidate) => candidate.sessionKey === registryProject.sessionKey || projectID(candidate) === registryProject.id);
    const sessionKey = root?.sessionKey || registryProject.sessionKey || inferredRootKey(registryProject.id);
    const base = root ?? emptyProject(sessionKey, registryProject.id);
    const registryChildren = visibleRegistryThreads.filter((thread) => thread.parentProjectID === registryProject.id)
      .sort((left, right) => left.order - right.order)
      .map((thread) => {
        const live = liveByKey.get(thread.stableSessionKey);
        if (live) consumedThreads.add(live.sessionKey);
        // The registry owns durable identity, order and parentage. The exact
        // bound live session owns its current explicit display label: OpenClaw
        // rename updates can reach sessions.list before the registry writer.
        // A missing/derived live label still falls back to the registry.
        return { ...withHost(live ?? emptyThread(thread.stableSessionKey, thread.label), host), id: thread.threadID || thread.stableSessionKey, name: live?.backendLabel || thread.label || live?.name || 'thread', kind: 'thread' as const, rootSessionKey: sessionKey, parentSessionKey: sessionKey, projectName: registryProject.name, path: registryProject.path, group: registryProject.group, threadCount: 0, ...(live?.updatedAt ? {} : thread.lastSeenAtSeconds ? { updatedAt: thread.lastSeenAtSeconds * 1000 } : {}) };
      });
    const adoptedChildren = liveThreads.filter((thread) => thread.rootSessionKey === base.sessionKey
      && !consumedThreads.has(thread.sessionKey)
      && !registeredBindings.has(thread.sessionKey)
      && !liveThreadBlockedByTombstone(thread, registryProject.id, tombstones))
      .map((thread) => ({ ...withHost(thread, host), rootSessionKey: sessionKey, projectName: registryProject.name, path: registryProject.path, group: registryProject.group }));
    adoptedChildren.forEach((thread) => consumedThreads.add(thread.sessionKey));
    const children = [...registryChildren, ...adoptedChildren];
    return [{ ...withHost(base, host), id: registryProject.id, sessionKey, name: registryProject.name, path: registryProject.path, group: registryProject.group, kind: 'project' as const, rootSessionKey: sessionKey, threadCount: children.length + 1 }, ...children];
  });

  // Once a valid projects.md snapshot exists it is the top-level authority.
  // Unregistered live roots remain backend sessions, not surprise project
  // cards. Their sessions can become visible only after a registry update.
  return projected;
}

/** The session keys of the active registry threads a projection would show, before archive filtering. */
export function registryThreadSessionKeys(payload: Record<string, unknown>): string[] {
  const projectIDs = new Set(openClawProjects(registeredProjects(payload)).map((project) => project.id));
  return registeredThreads(payload).active
    .filter((thread) => projectIDs.has(thread.parentProjectID))
    .map((thread) => thread.stableSessionKey);
}

/** Every refresh projects the registry twice from the same text, which rarely changes. Results are read-only. */
function latestParse<T>(parse: (source: string) => T) {
  let held: { source: string; value: T } | undefined;
  return (source: string) => (held?.source === source ? held : held = { source, value: parse(source) }).value;
}
const projectsIn = latestParse(parseProjectRegistry);
const threadsIn = latestParse((json: string) => {
  const threads = parseThreadRegistry(json);
  return { threads, active: activeRegistryThreads(threads) };
});

function registeredProjects(payload: Record<string, unknown>) {
  const markdown = record(payload.projects).markdown;
  return projectsIn(typeof markdown === 'string' ? markdown : '');
}

function openClawProjects(projects: RegistryProject[]) {
  return uniqueRegistryProjects(projects.filter((project) => !project.backend || project.backend === 'openclaw'));
}

function registeredThreads(payload: Record<string, unknown>) {
  const json = record(payload.threads).json;
  return threadsIn(typeof json === 'string' ? json : '');
}

function activeRegistryThreads(threads: RegistryThread[]) {
  const tombstones = threads.filter((thread) => thread.state === 'removed');
  return uniqueSessionOwners(threads.filter((thread) => thread.state !== 'removed' && thread.stableSessionKey && !threadBlockedByTombstone(thread, tombstones)));
}

export function parseProjectRegistry(markdown: string): RegistryProject[] {
  const result: RegistryProject[] = [];
  let current: Partial<RegistryProject> | null = null;
  let inRoots = false;
  const finish = () => {
    if (current?.id && current.name) result.push({ id: current.id, name: current.name, group: current.group ?? '', path: current.path ?? '', backend: current.backend ?? '', sessionKey: current.sessionKey ?? '', repoHosts: current.repoHosts ?? [] });
  };
  for (const rawLine of markdown.split(/\r?\n/)) {
    const heading = rawLine.match(/^##\s+(.+?)\s*$/);
    if (heading) { finish(); current = { name: heading[1]?.trim() ?? '' }; inRoots = false; continue; }
    if (!current) continue;
    // `file-roots` lists indented `name@host: path` entries; the `repo` root locates the workspace root.
    if (/^-\s+file-roots:\s*$/i.test(rawLine)) { inRoots = true; continue; }
    if (/^\S/.test(rawLine)) inRoots = false;
    const root = inRoots ? rawLine.match(/^\s+-\s+([A-Za-z0-9][A-Za-z0-9._-]*)@([A-Za-z0-9][A-Za-z0-9._-]*):\s/) : null;
    if (root) { if (root[1] === 'repo' && root[2]) current.repoHosts = [...(current.repoHosts ?? []), root[2]]; continue; }
    const field = rawLine.match(/^\s*-\s+(id|group|repo|backend|session):\s*(.*?)\s*$/i);
    if (!field) continue;
    const key = field[1]?.toLowerCase(); const value = field[2]?.trim() ?? '';
    if (key === 'id') current.id = value;
    if (key === 'group') current.group = value;
    if (key === 'repo') current.path = value.replace(/\/$/, '');
    if (key === 'backend') current.backend = value;
    if (key === 'session') current.sessionKey = value;
  }
  finish();
  return result;
}

export function parseThreadRegistry(json: string): RegistryThread[] {
  try {
    const root = JSON.parse(json) as unknown;
    const rows = Array.isArray(record(root).threads) ? record(root).threads as unknown[] : [];
    return rows.flatMap((value) => {
      const thread = record(value); const currentBinding = record(thread.currentBinding);
      const bindings = Array.isArray(thread.bindings) ? thread.bindings.map(record) : [];
      const binding = text(currentBinding.stableSessionKey)
        ? currentBinding
        : bindings.find((item) => text(item.state) === 'current' && text(item.stableSessionKey)) ?? {};
      const stableSessionKey = text(binding.stableSessionKey);
      const threadID = text(thread.threadID);
      if (!threadID && !stableSessionKey) return [];
      const bindingKeys = [...new Set([stableSessionKey, ...bindings.map((item) => text(item.stableSessionKey))].filter(Boolean))];
      return [{
        threadID,
        label: text(thread.label),
        parentProjectID: text(thread.parentProjectID),
        state: text(thread.state) || 'active',
        order: number(thread.order),
        stableSessionKey,
        lastSeenAtSeconds: number(binding.lastSeenAtSeconds) || number(thread.firstSeenAtSeconds),
        explicitlyCreatedAtSeconds: number(thread.explicitlyCreatedAtSeconds),
        removedAtSeconds: number(thread.removedAtSeconds),
        bindingKeys,
      }];
    });
  } catch { return []; }
}

function uniqueRegistryProjects(projects: RegistryProject[]) {
  const ids = new Set<string>();
  const sessionKeys = new Set<string>();
  return projects.filter((project) => {
    const id = project.id.toLowerCase();
    const sessionKey = project.sessionKey.toLowerCase();
    if (ids.has(id) || (sessionKey && sessionKeys.has(sessionKey))) return false;
    ids.add(id);
    if (sessionKey) sessionKeys.add(sessionKey);
    return true;
  });
}

// One session is one thread, in one project. A registry can still hold two
// active rows for a session after an older host's rename or a manual edit, and
// both would render, highlight together and share a list identity. The row
// named after its session wins, then the newest explicit creation, then the
// earlier registry row, which is the one a host write for that session reaches.
function uniqueSessionOwners(threads: RegistryThread[]) {
  const owners = new Map<string, RegistryThread>();
  for (const thread of threads) {
    const held = owners.get(thread.stableSessionKey);
    if (!held || outranksSessionOwner(thread, held)) owners.set(thread.stableSessionKey, thread);
  }
  return threads.filter((thread) => owners.get(thread.stableSessionKey) === thread);
}

/** The one rule for which of two active rows bound to a session is the thread. Equal rows keep registry order. */
export function outranksSessionOwner(candidate: SessionOwner, held: SessionOwner) {
  const namedAfterSession = (thread: SessionOwner) => thread.threadID === thread.stableSessionKey;
  if (namedAfterSession(candidate) !== namedAfterSession(held)) return namedAfterSession(candidate);
  return candidate.explicitlyCreatedAtSeconds > held.explicitlyCreatedAtSeconds;
}

function threadBlockedByTombstone(thread: RegistryThread, tombstones: RegistryThread[]) {
  return tombstones.some((tombstone) => {
    const sameBinding = thread.bindingKeys.some((key) => tombstone.bindingKeys.includes(key));
    const sameParentAndLabel = tombstone.parentProjectID === thread.parentProjectID
      && normalizedLabel(tombstone.label) === normalizedLabel(thread.label);
    if (!sameBinding && !sameParentAndLabel) return false;
    return !thread.explicitlyCreatedAtSeconds || thread.explicitlyCreatedAtSeconds <= tombstone.removedAtSeconds;
  });
}

function liveThreadBlockedByTombstone(thread: WorkspaceProject, parentProjectID: string, tombstones: RegistryThread[]) {
  return tombstones.some((tombstone) => tombstone.parentProjectID === parentProjectID
    && normalizedLabel(tombstone.label) === normalizedLabel(thread.name));
}

function normalizedLabel(value: string) { return value.trim().toLowerCase().replace(/\s+/g, ' '); }

/**
 * The machine holding the workspace root, set only when the project has `repo@host`
 * roots and none is `gateway`. Other host names mean other machines, so the local
 * path may be absent on the Gateway. Projects without such roots keep no field.
 */
function remoteRepoHost(repoHosts: string[]) {
  const hosts = [...new Set(repoHosts.map((host) => host.trim()).filter((host) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(host)))];
  return hosts.length && !hosts.some((host) => host.toLowerCase() === 'gateway') ? hosts.join(', ') : undefined;
}
/** The registry, not a previously projected row, owns the workspace host on every pass. */
function withHost(project: WorkspaceProject, host: string | undefined): WorkspaceProject {
  const { workspaceHost: _previous, ...rest } = project;
  return host ? { ...rest, workspaceHost: host } : rest;
}
function projectID(project: WorkspaceProject) { return project.sessionKey.match(/:direct:vimicate-ios:project:([^:]+)$/)?.[1] || (project.sessionKey === 'agent:main:direct:vimicate-ios' ? 'vimicate' : project.name.toLowerCase()); }
function inferredRootKey(id: string) { return id === 'vimicate' ? 'agent:main:direct:vimicate-ios' : `agent:main:direct:vimicate-ios:project:${id}`; }
function emptyProject(sessionKey: string, name: string): WorkspaceProject { return { id: sessionKey, sessionKey, name, path: '', branch: '—', starred: false, threadCount: 1, state: 'idle', kind: 'project', rootSessionKey: sessionKey }; }
function emptyThread(sessionKey: string, name: string): WorkspaceProject { return { id: sessionKey, sessionKey, name, path: '', branch: '—', starred: false, threadCount: 0, state: 'idle', kind: 'thread' }; }
function record(value: unknown): Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function text(value: unknown) { return typeof value === 'string' ? value.trim() : ''; }
function number(value: unknown) { return typeof value === 'number' && Number.isFinite(value) ? value : 0; }
