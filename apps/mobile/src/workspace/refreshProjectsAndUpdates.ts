// Latest refresh per status sink. A WeakMap keeps the authority scoped to each
// shell's stable status setter instead of a global counter.
const latestRefresh = new WeakMap<(message: string) => void, object>();

/** Project transport must never gate the independent Expo update check. */
export async function refreshProjectsAndUpdates(
  refreshProjects: () => Promise<unknown>,
  checkUpdate: () => Promise<string>,
  setStatus: (message: string) => void,
) {
  const generation = {};
  latestRefresh.set(setStatus, generation);
  let projects = 'refreshing projects';
  let update = 'checking updates…';
  // An older overlapping refresh that settles late must not overwrite the newer one.
  const publish = () => { if (latestRefresh.get(setStatus) === generation) setStatus(`${projects} · ${update}`); };
  publish();
  await Promise.all([
    Promise.resolve().then(refreshProjects).then(
      () => { projects = 'projects refreshed'; },
      () => { projects = 'project refresh failed'; },
    ).then(publish),
    Promise.resolve().then(checkUpdate).then(
      (message) => { update = message; },
      () => { update = 'update check failed'; },
    ).then(publish),
  ]);
}
