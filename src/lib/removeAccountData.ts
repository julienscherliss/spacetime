import { CURRENT_OWNED_CACHE_PREFIX, PREVIOUS_OWNED_CACHE_PREFIX } from './authoritativeBootstrap';
import { closeOwnedCache, currentOwnedCacheOwner } from './ownedDeviceCache';

// Only after a confirmed deletion. Shared browsers can have more than one
// offline workspace, including work which hasn't reached the server yet.
export function removeDeletedAccountData(storage: Storage, owner: string) {
  if (!owner) throw new Error('No account selected');
  if (currentOwnedCacheOwner() === owner) closeOwnedCache();
  for (const prefix of [
    CURRENT_OWNED_CACHE_PREFIX, PREVIOUS_OWNED_CACHE_PREFIX,
    'spacetime:hunt:v1:', 'spacetime:continuity:v1:', 'spacetime.tagReminders.',
    'spacetime.dayWindow.', 'spacetime.views.', 'spacetime-check-ins:v1:', 'do-color-scheme-backup:',
  ]) storage.removeItem(prefix + owner);
  if (storage.getItem('spacetime.taskPushConsent') === owner) storage.removeItem('spacetime.taskPushConsent');
  const installation = 'spacetime.taskPushInstallation.v1';
  const revocation = 'spacetime.taskPushRevocationPending';
  const belongsToOwner = (key: string) => {
    try { return JSON.parse(storage.getItem(key) ?? 'null')?.accountId === owner; }
    catch { return false; }
  };
  if (belongsToOwner(revocation)) storage.removeItem(revocation);
  if (belongsToOwner(installation)) {
    storage.removeItem(installation);
    storage.removeItem('spacetime.taskPushOwnership.v1');
    storage.removeItem('spacetime.taskPushRevocationConfirmed');
  }
}
