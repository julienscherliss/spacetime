import { CalendarDays, Clock, EyeOff, Tag, X } from 'lucide-react';
import type { ParsedMetaSpan } from '@/lib/titleMeta';

interface NaturalMetaChipsProps {
  spans: ParsedMetaSpan[];
  onDismiss: (span: ParsedMetaSpan) => void;
  hideTag?: boolean;
  hideDate?: boolean;
  hideTime?: boolean;
  hideDuration?: boolean;
  compact?: boolean;
}

export function NaturalMetaChips({
  spans,
  onDismiss,
  hideTag = false,
  hideDate = false,
  hideTime = false,
  hideDuration = false,
  compact = false,
}: NaturalMetaChipsProps) {
  const visible = spans.filter((s) => {
    if (s.kind === 'tag' && hideTag) return false;
    if (s.kind === 'date' && hideDate) return false;
    if (s.kind === 'time' && hideTime) return false;
    if (s.kind === 'duration' && hideDuration) return false;
    return true;
  });
  if (visible.length === 0) return null;

  return (
    <>
      {visible.map((span) => {
        const Icon = span.kind === 'tag' ? Tag : span.kind === 'date' ? CalendarDays : span.kind === 'hide' ? EyeOff : Clock;
        return (
          <button
            key={span.id}
            type="button"
            data-meta-chip={span.kind}
            data-state-tone="set"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onDismiss(span)}
            aria-label={`Discard ${span.label}`}
            title={`Picked up from "${span.raw}" — click to keep as plain text`}
            className={
              compact
                ? 'inline-flex items-center gap-1 text-[10px] font-mono text-primary/70 hover:text-foreground transition-colors'
                : 'paper-meta'
            }
          >
            {!compact && <Icon strokeWidth={1.5} />}
            <span>{span.label}</span>
            <X strokeWidth={1.5} className={compact ? 'w-2.5 h-2.5 opacity-60' : 'opacity-60'} />
          </button>
        );
      })}
    </>
  );
}
