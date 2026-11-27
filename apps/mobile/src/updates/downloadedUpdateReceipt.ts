import { UpdateInfoType, type CurrentlyRunningInfo, type UpdateFetchResult, type UpdateInfo } from 'expo-updates';

/** Only a successful native fetch, never a check-only manifest, proves a download. */
export function downloadedUpdateReceipt(result: UpdateFetchResult, running: CurrentlyRunningInfo): UpdateInfo | undefined {
  if (!result.isNew || !result.manifest) return undefined;
  const manifest = result.manifest;
  const id = typeof manifest.id === 'string' ? manifest.id.toLowerCase() : '';
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(id) || id === running.updateId?.toLowerCase()) return undefined;
  if (running.runtimeVersion && (!('runtimeVersion' in manifest) || manifest.runtimeVersion !== running.runtimeVersion)) return undefined;
  const createdAt = new Date('createdAt' in manifest && typeof manifest.createdAt === 'string' ? manifest.createdAt : '');
  if (!Number.isFinite(createdAt.getTime())) return undefined;
  return { type: UpdateInfoType.NEW, updateId: id, createdAt, manifest };
}

export function latestDownloadedUpdate(native: UpdateInfo | undefined, receipt: UpdateInfo | undefined): UpdateInfo | undefined {
  if (!receipt || native?.type === UpdateInfoType.ROLLBACK) return native;
  if (!native || receipt.createdAt.getTime() > (native.createdAt?.getTime() ?? 0)) return receipt;
  return native;
}
