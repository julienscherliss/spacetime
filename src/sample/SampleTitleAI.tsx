import { useEffect, useState } from 'react';
import { browserTitleAvailability, prepareBrowserTitleModel } from './browserTitleModel';

export function SampleTitleAI() {
  const [availability, setAvailability] = useState<Awaited<ReturnType<typeof browserTitleAvailability>>>();
  const [preparing, setPreparing] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => { void browserTitleAvailability().then(setAvailability); }, []);

  const prepare = async () => {
    setPreparing(true);
    setFailed(false);
    try {
      await prepareBrowserTitleModel();
      setAvailability(await browserTitleAvailability());
    } catch {
      setFailed(true);
    } finally {
      setPreparing(false);
    }
  };

  if (preparing) return <p className="px-3 py-2 text-sm" role="status">Preparing local title AI…</p>;
  if (availability === 'available') return <p className="px-3 py-2 text-sm">Local title AI ready</p>;
  if (availability === 'downloadable' || availability === 'downloading') {
    return <div className="px-3 py-2 text-sm">
      <p>Chrome needs a one-time model download. Titles are processed on your device.</p>
      <button className="underline" onClick={() => void prepare()}>
        {availability === 'downloading' ? 'Wait for Chrome model' : 'Download Chrome model'}
      </button>
      {failed && <p role="status">Chrome couldn’t prepare its model. You can try again.</p>}
    </div>;
  }
  return <p className="px-3 py-2 text-sm">{availability ? 'Local title AI unavailable in this browser' : 'Checking local title AI…'}</p>;
}
