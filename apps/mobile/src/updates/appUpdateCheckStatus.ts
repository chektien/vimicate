export function appUpdateUnavailableStatus(reason: string | undefined): string {
  switch (reason) {
    case 'noUpdateAvailableOnServer': return 'no update available';
    case 'updatePreviouslyFailed': return 'update blocked after a failed launch';
    case 'updateRejectedBySelectionPolicy': return 'no newer compatible update';
    case 'rollbackRejectedBySelectionPolicy': return 'rollback rejected by this build';
    case 'rollbackNoEmbeddedConfiguration': return 'rollback unavailable in this build';
    default: return 'update availability unknown';
  }
}
