import { app, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';

const callback = 'com.spacetimelabs.spacetime://auth/callback';
const authorize = 'https://zzoeywmurqiqticikyaf.supabase.co/auth/v1/authorize';

// Register before app.ready. A Mac launched by the return URL can receive it
// before either the BrowserWindow or the account screen has been created.
export function installDesktopGoogle(getWindow: () => BrowserWindow | null, scheme: string, activate: () => Promise<void>) {
  let pending: string | undefined;
  function trusted(event: IpcMainInvokeEvent) {
    const win = getWindow();
    if (!win || win.isDestroyed() || event.sender !== win.webContents ||
        !event.senderFrame || event.senderFrame !== win.webContents.mainFrame) return false;
    const frame = new URL(event.senderFrame.url);
    return frame.protocol === scheme + ':' && frame.host === '-' && !frame.username && !frame.password;
  }

  ipcMain.handle('spacetime:google:open', async (event, link: unknown) => {
    if (!trusted(event) || typeof link !== 'string') throw new Error('Unavailable sign-in window');
    const url = new URL(link);
    const params = url.searchParams;
    if (url.href.split('?')[0] !== authorize || params.get('provider') !== 'google' ||
        params.get('redirect_to') !== callback || !params.get('code_challenge') ||
        params.get('code_challenge_method')?.toLowerCase() !== 's256') {
      throw new Error('Unexpected sign-in destination');
    }
    await shell.openExternal(url.href);
  });
  ipcMain.handle('spacetime:google:take', event => {
    if (!trusted(event)) return;
    const link = pending;
    pending = undefined;
    return link;
  });
  app.on('open-url', (event, link) => {
    if (link.split(/[?#]/)[0] !== callback) return;
    event.preventDefault();
    const url = new URL(link);
    const codes = url.searchParams.getAll('code');
    const code = codes.length === 1 && !url.searchParams.has('error') && !url.hash && codes[0];
    // Signal only availability over IPC. A trusted main frame must pull the
    // single-use code. Keep no file, browser history, or log of the URL.
    pending = code ? callback + '?code=' + encodeURIComponent(code) : callback + '?error=cancelled';
    void activate().then(() => {
      const win = getWindow();
      if (win && !win.isDestroyed()) win.webContents.send('spacetime:google:ready');
    }).catch(() => { /* A new window will check for a pending return on mount. */ });
  });
}
