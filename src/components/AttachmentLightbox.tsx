import { X, ChevronLeft, ChevronRight, Download, ExternalLink } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { resolveAttachmentUrl } from '@/lib/attachmentUrl';
import { attachmentMimeType } from '@/lib/attachmentFiles';
import { toast } from 'sonner';

interface Attachment { name: string; url?: string; type: string; path?: string }
interface AttachmentLightboxProps {
  attachments: Attachment[];
  currentIndex: number;
  onClose: () => void;
  onNavigate: (index: number) => void;
}

export function AttachmentLightbox({ attachments, currentIndex, onClose, onNavigate }: AttachmentLightboxProps) {
  const att = attachments[currentIndex];
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const hasAttachment = Boolean(att);

  // A native modal lives in the browser top layer, above *all* CSS stacking
  // contexts, including task editor portals and Electron's app shell.
  useLayoutEffect(() => {
    if (!hasAttachment) return;
    const dialog = dialogRef.current!;
    const previousFocus = document.activeElement as HTMLElement | null;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', ''); // jsdom / older embedded browsers
    closeButtonRef.current?.focus({ preventScroll: true });
    return () => {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [hasAttachment]);

  useEffect(() => {
    if (!hasAttachment) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation(); onClose();
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        const next = currentIndex + (event.key === 'ArrowLeft' ? -1 : 1);
        event.preventDefault(); event.stopPropagation();
        if (next >= 0 && next < attachments.length) onNavigate(next);
      } else if (event.key === 'Tab') {
        // Native dialog traps focus; fallback for older browser engines.
        const controls = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], iframe') || []);
        if (!controls.length) return;
        const first = controls[0], last = controls[controls.length - 1];
        if (!dialogRef.current?.contains(document.activeElement) ||
            (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
          event.preventDefault(); (event.shiftKey ? last : first).focus();
        }
        event.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [hasAttachment, currentIndex, attachments.length, onClose, onNavigate]);

  useEffect(() => {
    let active = true;
    setResolvedUrl(null); setFailed(false);
    if (att) void resolveAttachmentUrl(att, retry > 0).then(url => {
      if (active) { setResolvedUrl(url); setFailed(!url); }
    });
    return () => { active = false; };
  }, [att?.path, att?.url, retry]);

  if (!att) return null;
  const type = attachmentMimeType(att);
  const isImage = type.startsWith('image/');
  const isPdf = type === 'application/pdf';
  const isLink = att.type === 'link' && !!resolvedUrl && /^https?:\/\//i.test(resolvedUrl);

  const download = async () => {
    if (!resolvedUrl || downloading) return;
    setDownloading(true);
    try {
      // A download attribute on cross-origin signed HTTPS URLs is ignored by
      // Chromium. Download an actual blob without launching a second window.
      const url = await resolveAttachmentUrl(att, true);
      if (!url) throw new Error('Unavailable attachment');
      const response = await fetch(url);
      if (!response.ok) throw new Error('Download failed');
      const objectUrl = URL.createObjectURL(await response.blob());
      const anchor = document.createElement('a');
      anchor.href = objectUrl; anchor.download = att.name;
      document.body.appendChild(anchor); anchor.click(); anchor.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    } catch {
      toast.error('Could not download the attachment. Try again.');
    } finally { setDownloading(false); }
  };

  return createPortal(
    <dialog ref={dialogRef} aria-modal="true" aria-label="Attachment preview"
      data-attachment-preview className="attachment-preview fixed inset-0 z-[11000] bg-background text-foreground"
      onCancel={event => { event.preventDefault(); onClose(); }}
      onClick={event => {
        event.stopPropagation();
        if (event.target === event.currentTarget) onClose();
      }}>
      <div className="absolute top-0 left-0 right-0 flex items-center justify-between px-4 py-3 z-10">
        <span className="text-[11px] font-mono text-foreground/70 truncate max-w-[65%]">{att.name}</span>
        <div className="flex items-center gap-2">
          {isLink ? <a href={resolvedUrl!} target="_blank" rel="noopener noreferrer" aria-label="Open link" className="p-2"><ExternalLink size={16}/></a>
            : <button type="button" disabled={!resolvedUrl || downloading} aria-label="Download attachment" onClick={() => void download()} className="p-2 disabled:opacity-30"><Download size={16}/></button>}
          <button ref={closeButtonRef} type="button" aria-label="Close attachment preview" onClick={onClose} className="p-2"><X size={16}/></button>
        </div>
      </div>
      {currentIndex > 0 && <button aria-label="Previous attachment" onClick={() => onNavigate(currentIndex - 1)} className="absolute left-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-card border border-border/30 z-10"><ChevronLeft size={16}/></button>}
      {currentIndex < attachments.length - 1 && <button aria-label="Next attachment" onClick={() => onNavigate(currentIndex + 1)} className="absolute right-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-card border border-border/30 z-10"><ChevronRight size={16}/></button>}
      <div className="max-w-[90vw] max-h-[85vh] flex items-center justify-center">
        {failed ? <div className="flex flex-col items-center gap-3 text-sm" role="status">
          <span>Could not open this attachment.</span>
          <button onClick={() => setRetry(n => n + 1)} className="underline">Try again</button>
        </div> : !resolvedUrl ? <p role="status" className="text-sm text-muted-foreground">Loading attachment…</p>
          : isImage ? <img src={resolvedUrl} alt={att.name} onError={() => setFailed(true)} className="max-w-full max-h-[85vh] object-contain rounded-md"/>
          : isPdf ? <iframe src={resolvedUrl} title={att.name} className="w-[80vw] h-[85vh] rounded-md border border-border/30"/>
          : <div className="flex flex-col items-center gap-3 text-sm">
            {isLink ? <a href={resolvedUrl} target="_blank" rel="noopener noreferrer" className="underline">Open link</a>
              : <button disabled={downloading} onClick={() => void download()} className="underline">{downloading ? 'Downloading…' : 'Download file'}</button>}
          </div>}
      </div>
      {attachments.length > 1 && <div className="absolute bottom-4 left-1/2 -translate-x-1/2 text-[11px] font-mono text-muted-foreground">{currentIndex + 1} / {attachments.length}</div>}
    </dialog>, document.body);
}
