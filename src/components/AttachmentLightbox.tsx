import { motion, AnimatePresence } from 'framer-motion';
import { X, ChevronLeft, ChevronRight, Download } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { resolveAttachmentUrl } from '@/lib/attachmentUrl';

interface Attachment {
  name: string;
  url?: string;
  type: string;
  path?: string;
}

interface AttachmentLightboxProps {
  attachments: Attachment[];
  currentIndex: number;
  onClose: () => void;
  onNavigate: (index: number) => void;
}

export function AttachmentLightbox({ attachments, currentIndex, onClose, onNavigate }: AttachmentLightboxProps) {
  const att = attachments[currentIndex];
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const hasAttachment = Boolean(att);

  useEffect(() => {
    if (!hasAttachment) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    closeButtonRef.current?.focus({ preventScroll: true });
    return () => {
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [hasAttachment]);

  // The preview owns keyboard interaction while it covers an editor. Capture
  // Escape before document-level task shortcuts can save or close that editor.
  useEffect(() => {
    if (!hasAttachment) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        const next = currentIndex + (event.key === 'ArrowLeft' ? -1 : 1);
        event.preventDefault();
        event.stopPropagation();
        if (next >= 0 && next < attachments.length) onNavigate(next);
      } else if (event.key === 'Tab') {
        const controls = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], iframe') || []);
        if (!controls.length) return;
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (!dialogRef.current?.contains(document.activeElement) ||
            (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
        event.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [hasAttachment, currentIndex, attachments.length, onClose, onNavigate]);

  useEffect(() => {
    let active = true;
    setResolvedUrl(null);
    if (att) {
      resolveAttachmentUrl(att).then((u) => { if (active) setResolvedUrl(u); });
    }
    return () => { active = false; };
  }, [att?.path, att?.url]);

  if (!att) return null;

  const isImage = att.type.startsWith('image/');
  const isPdf = att.type === 'application/pdf';
  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex < attachments.length - 1;
  const displayUrl = resolvedUrl || '';
  const isLoading = !displayUrl;

  // Portalling avoids the stacking contexts created by animated editor cards.
  return createPortal(
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.15 }}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Attachment preview"
        data-attachment-preview
        className="fixed inset-0 z-[11000] flex items-center justify-center bg-background/95 backdrop-blur-sm"
        onClick={(event) => {
          // React portal events still bubble through the original editor tree.
          event.stopPropagation();
          if (event.target === event.currentTarget) onClose();
        }}
      >
        {/* Top bar */}
        <div className="absolute top-0 left-0 right-0 flex items-center justify-between px-4 py-3 z-10">
          <span className="text-[11px] font-mono text-foreground/50 truncate max-w-[60%]">
            {att.name}
          </span>
          <div className="flex items-center gap-2">
            <a
              href={displayUrl || undefined}
              aria-label="Download attachment"
              download={att.name}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="p-2 rounded-md text-foreground/40 hover:text-foreground transition-colors"
            >
              <Download size={14} />
            </a>
            <button
              ref={closeButtonRef}
              type="button"
              aria-label="Close attachment preview"
              onClick={(event) => { event.stopPropagation(); onClose(); }}
              className="p-2 rounded-md text-foreground/40 hover:text-foreground transition-colors"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        {/* Navigation arrows */}
        {hasPrev && (
          <button
            aria-label="Previous attachment"
            onClick={(e) => { e.stopPropagation(); onNavigate(currentIndex - 1); }}
            className="absolute left-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-card/80 border border-border/30 text-foreground/50 hover:text-foreground transition-colors z-10"
          >
            <ChevronLeft size={16} />
          </button>
        )}
        {hasNext && (
          <button
            aria-label="Next attachment"
            onClick={(e) => { e.stopPropagation(); onNavigate(currentIndex + 1); }}
            className="absolute right-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-card/80 border border-border/30 text-foreground/50 hover:text-foreground transition-colors z-10"
          >
            <ChevronRight size={16} />
          </button>
        )}

        {/* Content */}
        <motion.div
          key={currentIndex}
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.15 }}
          className="max-w-[90vw] max-h-[85vh] flex items-center justify-center"
          onClick={(e) => e.stopPropagation()}
        >
          {isLoading ? (
            <div className="w-[min(80vw,32rem)] h-[min(60vh,24rem)] rounded-lg border border-border/30 bg-muted/10 animate-pulse" />
          ) : isImage ? (
            <img
              src={displayUrl}
              alt={att.name}
              className="max-w-full max-h-[85vh] object-contain rounded-lg shadow-2xl"
            />
          ) : isPdf ? (
            <iframe
              src={displayUrl}
              title={att.name}
              className="w-[80vw] h-[85vh] rounded-lg border border-border/30"
            />
          ) : (
            <div className="flex flex-col items-center gap-4 p-8 bg-card rounded-lg border border-border/30">
              <span className="text-[13px] font-mono text-foreground/60">{att.name}</span>
              <a
                href={displayUrl}
                download={att.name}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 rounded-md bg-primary/10 text-primary text-[11px] font-mono hover:bg-primary/20 transition-colors"
              >
                Download file
              </a>
            </div>
          )}
        </motion.div>

        {/* Counter */}
        {attachments.length > 1 && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 text-[10px] font-mono text-foreground/30">
            {currentIndex + 1} / {attachments.length}
          </div>
        )}
      </motion.div>
    </AnimatePresence>,
    document.body,
  );
}
