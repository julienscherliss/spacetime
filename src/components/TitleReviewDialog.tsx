import { useEffect, useState, useRef } from 'react';
import { format } from 'date-fns';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { currentAccountEpoch } from '@/lib/accountEpoch';
import { captureTitle, suggestTitle, useTitlePreference } from '@/lib/taskTitle';
import { onDevice } from '@/lib/titleCapture';
import { applyTitleReview, collectTitleReview, type TitleReviewEntry } from '@/lib/titleReview';
import { toast } from 'sonner';

type Row = { entry: TitleReviewEntry; title: string; checked: boolean };
export function TitleReviewDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [pending, setPending] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const scan = useRef(0);
  const enabled = useTitlePreference(s => s.enabled);
  useEffect(() => {
    if (!open) return;
    const scanId = ++scan.current;
    const stopped = () => scan.current !== scanId;
    const current = currentAccountEpoch();
    setEpoch(current);
    const entries = collectTitleReview(format(new Date(), 'yyyy-MM-dd'));
    const initial = entries.map(entry => {
      const title = captureTitle(entry.item.title).title;
      return { entry, title, checked: title !== entry.item.title };
    });
    setRows(initial);
    setPending(enabled && initial.some(row => !row.checked));
    void (async () => {
      if (!enabled) return;
      for (const [index, row] of initial.entries()) {
        if (stopped() || currentAccountEpoch() !== current) break;
        if (row.checked) continue;
        // Model calls only happen on this device; no server AI service.
        const result = await suggestTitle(row.title, '', onDevice, true);
        if (stopped() || currentAccountEpoch() !== current) break;
        if (result) setRows(previous => previous.map((r, i) => i === index && r.title === row.title
          ? { ...r, title: result.title, checked: true } : r));
      }
      if (!stopped()) setPending(false);
    })();
    return () => { if (!stopped()) scan.current++; };
  }, [open, enabled]);
  const valid = (row: Row) => row.checked && row.title.trim().length > 0 && row.title.trim().length < row.entry.item.title.length;
  const ready = rows.filter(valid);
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="paper-pop paper-title-review max-w-[600px] max-h-[86dvh] flex flex-col gap-3 overflow-hidden">
      <DialogTitle>Review upcoming titles</DialogTitle>
      <DialogDescription>Shorten outstanding tasks in your schedule, Limbo and Library. The original wording stays in Details. Calendar events, recurring tasks and completed work are left alone.</DialogDescription>
      {pending && <div className="paper-title-review-status flex justify-between items-center gap-3"><span role="status">Checking titles on this device…</span><button className="underline" onClick={() => { scan.current++; setPending(false); }}>Stop checking</button></div>}
      {!rows.length && !pending && <p>No long upcoming titles to review.</p>}
      <div className="paper-title-review-rows">
        {rows.map((row, index) => <label key={row.entry.kind + row.entry.item.id} className="paper-title-review-row">
          <input type="checkbox" aria-label={'Apply to ' + row.entry.item.title} checked={row.checked} onChange={e => setRows(prev => prev.map((r, i) => i === index ? { ...r, checked: e.target.checked } : r))} />
          <div>
            <span>{row.entry.item.title}</span>
            <input aria-label={'Short title for ' + row.entry.item.title} value={row.title} onChange={e => setRows(prev => prev.map((r, i) => i === index ? { ...r, title: e.target.value, checked: true } : r))} />
          </div>
        </label>)}
      </div>
      <div className="paper-title-review-actions">
        <button onClick={() => onOpenChange(false)}>Cancel</button>
        <button className="paper-title-review-apply" disabled={!ready.length || pending} onClick={() => {
          const count = ready.filter(row => applyTitleReview(row.entry, row.title, epoch, format(new Date(), 'yyyy-MM-dd'))).length;
          toast.success(count + ' title' + (count === 1 ? '' : 's') + ' shortened' + (count < ready.length ? '; changed tasks skipped' : ''));
          onOpenChange(false);
        }}>Apply {ready.length || ''} {ready.length === 1 ? 'title' : 'titles'}</button>
      </div>
    </DialogContent>
  </Dialog>;
}
