// The SDK may finish processing a recovery URL before React mounts. Remember
// only the verified account in this page, never the link, code or session.
let recovered: string | null = null;
export function observeRecovery(event: string, userId: string | undefined) {
  if (event === 'PASSWORD_RECOVERY' && location.pathname === '/reset-password') {
    recovered = userId ?? null;
  } else if (!userId || userId !== recovered || event === 'USER_UPDATED') {
    recovered = null;
  }
}
export function takeRecoveryOwner() {
  const owner = recovered;
  recovered = null;
  return owner;
}
