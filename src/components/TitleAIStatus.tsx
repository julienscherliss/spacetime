import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { Capacitor } from '@capacitor/core';
import { isElectron } from '@/utils/nativePlatform';
import { useTitlePreference } from '@/lib/taskTitle';
import { macTitleAvailability } from '@/lib/titleCapture';
import { browserTitleAvailability, prepareBrowserTitleModel } from '@/lib/browserTitleModel';

const useDownload = create<{
  controller: AbortController | null;
  progress: number | null;
  failed: boolean;
  start: () => Promise<void>;
  stop: () => void;
}>((set, get) => ({
  controller: null,
  progress: null,
  failed: false,
  async start() {
    if (get().controller) return;
    const controller = new AbortController();
    set({ controller, failed: false, progress: null });
    try {
      await prepareBrowserTitleModel(controller.signal, progress => {
        if (get().controller === controller) set({ progress });
      });
    } catch {
      if (get().controller === controller) set({ failed: true });
    } finally {
      if (get().controller === controller) set({ controller: null });
    }
  },
  stop() {
    const { controller } = get();
    set({ controller: null, progress: null });
    controller?.abort();
  },
}));

export function TitleAIStatus() {
  const enabled = useTitlePreference(s => s.enabled);
  const mac = Capacitor.getPlatform() === 'electron' || isElectron();
  const native = Capacitor.getPlatform() === 'ios' || mac;
  const [macStatus, setMacStatus] = useState<Awaited<ReturnType<typeof macTitleAvailability>>>();
  useEffect(() => {
    let active = true;
    if (mac && enabled) void macTitleAvailability().then(status => { if (active) setMacStatus(status); });
    return () => { active = false; };
  }, [mac, enabled]);
  const { controller, progress, failed, start, stop } = useDownload();
  const [availability, setAvailability] = useState<Awaited<ReturnType<typeof browserTitleAvailability>>>();

  useEffect(() => {
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      if (native || !enabled) return;
      const status = await browserTitleAvailability();
      if (closed) return;
      setAvailability(status);
      if (status === 'downloading' || status === 'downloadable') timer = setTimeout(check, 2500);
    };
    void check();
    return () => { closed = true; clearTimeout(timer); };
  }, [controller, enabled, native]);

  if (!enabled) return <p className="px-3 py-2 text-sm" role="status">Title AI off · Settings</p>;
  if (mac) return <p className="px-3 py-2 text-sm" role="status">{
    macStatus === 'available' ? 'Apple Intelligence title AI ready'
      : macStatus === 'unavailable' ? 'Title shortening · local rules'
      : macStatus === 'unknown' ? 'Title shortening · local rules and AI when available'
      : 'Checking local title AI…'
  }</p>;
  if (native) return <p className="px-3 py-2 text-sm" role="status">On-device title AI · when supported</p>;

  if (availability === 'available' && !controller) {
    return <p className="px-3 py-2 text-sm" role="status">Local title AI ready</p>;
  }
  if (controller) {
    const message = progress === 100
      ? 'Finishing Chrome model setup…'
      : progress === null
        ? 'Waiting for Chrome’s model download…'
        : `Downloading Chrome model · ${progress}%`;
    return <div className="px-3 py-2 text-sm">
      <p role="status">{message}</p>
      <progress aria-label="Chrome model download" max={100} value={progress ?? undefined} className="mt-1 w-full" />
      <p>Chrome downloads the model once. You can keep using Spacetime while it runs.</p>
      <button className="underline" onClick={stop}>Stop waiting</button>
    </div>;
  }
  if (availability === 'downloadable' || availability === 'downloading') {
    return <div className="px-3 py-2 text-sm">
      <p role="status">{availability === 'downloading'
        ? 'Chrome is still downloading the title model.'
        : 'Chrome needs a one-time model download. Titles are processed on your device.'}</p>
      <button className="underline" onClick={() => void start()}>
        {availability === 'downloading' ? 'Show download progress' : 'Download Chrome model'}
      </button>
      {failed && <p role="status">Chrome couldn’t prepare its model. You can try again.</p>}
    </div>;
  }
  return <p className="px-3 py-2 text-sm" role="status">
    {availability ? 'Local title AI unavailable in this browser' : 'Checking local title AI…'}
  </p>;
}
