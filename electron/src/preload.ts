require('./rt/electron-rt');
//////////////////////////////
// User Defined Preload scripts below
console.log('User Preload!');

import { execFile } from 'child_process';
import { release } from 'os';
import { dirname, join } from 'path';
import { contextBridge, ipcRenderer } from 'electron';

if (process.platform === 'darwin') {
  contextBridge.exposeInMainWorld('spacetimeGoogle', {
    open: (url: string) => ipcRenderer.invoke('spacetime:google:open', url),
    subscribe(receive: (link: string) => void) {
      let active = true;
      const take = async () => {
        const link = await ipcRenderer.invoke('spacetime:google:take');
        if (active && typeof link === 'string') receive(link);
      };
      ipcRenderer.on('spacetime:google:ready', take);
      void take();
      return () => {
        active = false;
        ipcRenderer.removeListener('spacetime:google:ready', take);
      };
    },
  });
}

// Expose only a boolean activity subscription, never the IPC event or raw IPC API.
let active = true;
const activityListeners = new Set<(active: boolean) => void>();
ipcRenderer.on('spacetime:activity', (_event, value: unknown) => {
  if (typeof value !== 'boolean') return;
  active = value;
  activityListeners.forEach(listener => listener(active));
});
contextBridge.exposeInMainWorld('spacetimeActivity', {
  subscribe(callback: (active: boolean) => void) {
    activityListeners.add(callback);
    callback(active);
    return () => { activityListeners.delete(callback); };
  },
});

// Fixed update commands only. Never expose raw IPC, feed URLs or file paths.
contextBridge.exposeInMainWorld('spacetimeUpdates', {
  subscribe(callback: (state: unknown) => void) {
    let stopped = false;
    let revision = -1;
    const accept = (value: unknown) => {
      if (stopped || typeof value !== 'object' || value === null) return;
      const next = value as { revision?: unknown };
      if (typeof next.revision !== 'number' || !Number.isInteger(next.revision) || next.revision <= revision) return;
      revision = next.revision;
      callback(value);
    };
    const listener = (_event: unknown, value: unknown) => accept(value);
    ipcRenderer.on('spacetime:update', listener);
    void ipcRenderer.invoke('spacetime:update:state').then(accept).catch(() => {});
    return () => { stopped = true; ipcRenderer.removeListener('spacetime:update', listener); };
  },
  check: () => ipcRenderer.invoke('spacetime:update:check'),
  download: () => ipcRenderer.invoke('spacetime:update:download'),
  dismiss: () => ipcRenderer.invoke('spacetime:update:dismiss'),
  restart: () => ipcRenderer.invoke('spacetime:update:restart'),
});

if (process.platform === 'darwin' && process.arch === 'arm64' &&
    Number(release().split('.')[0]) >= 25 && location.protocol === 'capacitor-electron:') {
  const helper = join(dirname(process.execPath), 'TaskTitles');
  contextBridge.exposeInMainWorld('taskTitleModelStatus', () =>
    new Promise<'available' | 'unavailable'>((resolve) => {
      execFile(helper, ['--availability'], { timeout: 5000, maxBuffer: 1024, encoding: 'utf8' },
        (error, stdout) => resolve(!error && stdout.trim() === 'available' ? 'available' : 'unavailable'));
    }));
  contextBridge.exposeInMainWorld('shortenTaskTitle', (text: string) =>
    new Promise<string | undefined>((resolve) => {
      if (typeof text !== 'string' || text.length > 500) return resolve(undefined);
      // Keep task text out of command line arguments, files and logs.
      const child = execFile(helper, [], { timeout: 30000, maxBuffer: 1024, encoding: 'utf8' },
        (error, stdout) => resolve(error ? undefined : stdout));
      child.stdin.on('error', () => resolve(undefined));
      child.stdin.end(text);
    }));
}
