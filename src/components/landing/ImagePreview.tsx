import { useRef, type ReactNode } from 'react';
import { Maximize2, X } from 'lucide-react';

type Props = { name: string; src: string; alt: string; children?: ReactNode };

export function ImagePreview({ name, src, alt, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button className={children ? 'lp-report-shot' : 'lp-expand'}
        aria-label={`Enlarge ${name} preview`} aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
        {children}
        <Maximize2 size={17} />
      </button>
      <dialog className="lp-lightbox" aria-label={`${name} preview`} ref={dialog}
        onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
        <img src={src} width="1320" height="804" alt={alt} loading="lazy" />
        <button aria-label="Close preview" onClick={() => dialog.current?.close()}><X size={20} /></button>
      </dialog>
    </>
  );
}

export function ReportPreview({ name, alt }: Pick<Props, 'name' | 'alt'>) {
  const src = `/landing/${name.toLowerCase()}.webp`;
  return (
    <ImagePreview name={name} src={src} alt={alt}>
      <img loading="lazy" src={src} width="1320" height="804" alt={alt} />
    </ImagePreview>
  );
}
