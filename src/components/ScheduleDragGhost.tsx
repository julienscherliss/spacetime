import { createPortal } from 'react-dom';

export function ScheduleDragGhost({ point, title, duration }: {
  point: { x: number; y: number } | null;
  title: string;
  duration: number;
}) {
  if (!point) return null;
  return createPortal(
    <div
      className="fixed z-[300] pointer-events-none px-3 py-2 rounded-md border border-primary/60 bg-card/95 shadow-lg backdrop-blur-sm"
      style={{ left: point.x + 12, top: point.y + 12, maxWidth: 240 }}
      aria-hidden="true"
    >
      <div className="flex items-center gap-2">
        <div className="w-2 h-2 rounded-full bg-primary animate-pulse shrink-0" />
        <span className="text-[11px] font-mono text-foreground truncate">{title}</span>
        {duration > 0 && <span className="text-[9px] font-mono text-muted-foreground/60 shrink-0">{duration}m</span>}
      </div>
    </div>,
    document.body,
  );
}
