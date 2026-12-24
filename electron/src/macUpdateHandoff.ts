import { app, autoUpdater as nativeUpdater } from 'electron';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ShipIt runs after the old process has exited and released its instance lock.
// A Dock launch during the bundle swap can cause SQRLInstallerErrorDomain -9.
// Only suppress the outgoing version, and only for the first few seconds.
const swapWindowMs = 6000;

export function beginMacLaunch(): 'start' | 'skip' | 'interrupted' {
  if (!app.requestSingleInstanceLock()) return 'skip';
  const file = join(app.getPath('userData'), 'mac-update-handoff.json');
  const version = app.getVersion();
  let interrupted = false;
  try {
    const previous = JSON.parse(readFileSync(file, 'utf8'));
    const elapsed = Date.now() - previous.time;
    if (previous.version === version && Number.isFinite(elapsed) && elapsed >= 0) {
      if (elapsed < swapWindowMs) return 'skip';
      interrupted = true;
    }
    unlinkSync(file);
  } catch { /* Missing or unreadable bookkeeping must never prevent startup. */ }

  // Record only a native install quit, never a download, a failed save or Cmd+Q.
  nativeUpdater.on('before-quit-for-update', () => {
    try {
      writeFileSync(file, JSON.stringify({ version, time: Date.now() }), { mode: 0o600 });
    } catch { /* A read-only profile can still install the update. */ }
  });
  return interrupted ? 'interrupted' : 'start';
}
