import { useState } from 'react';
import { addDays, addMonths, format, nextMonday } from 'date-fns';
import { EyeOff } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar as CalendarPicker } from '@/components/ui/calendar';
import { formatLocalDate, getLocalDayDiff, parseLocalDate } from '@/lib/dateOnly';

/**
 * Hide until: when the task should come back into the Library. Separate from
 * the due date (when it must be done) and never later than it.
 */
export function hideUntilOptions(today: Date = new Date()) {
  // Same meanings as the due-date presets: next week starts Monday.
  return [
    { label: 'Tomorrow', day: formatLocalDate(addDays(today, 1)) },
    { label: 'Next week', day: formatLocalDate(nextMonday(today)) },
    { label: 'Next month', day: formatLocalDate(addMonths(today, 1)) },
  ];
}

export function hideUntilLabel(day: string, today: Date = new Date()) {
  const diff = getLocalDayDiff(day, today);
  if (diff === 1) return 'Hidden until tomorrow';
  if (diff > 1 && diff <= 6) return `Hidden until ${format(parseLocalDate(day), 'EEE')}`;
  return `Hidden until ${format(parseLocalDate(day), 'MMM d')}`;
}

export function HideUntilPicker({ hiddenUntil, dueDate, onChange, className }: {
  hiddenUntil?: string;
  dueDate?: string | null;
  onChange: (day: string | null) => void;
  /** Chip styling, matching the editor's other metadata chips. */
  className: (active: boolean) => string;
}) {
  const [open, setOpen] = useState(false);
  const today = new Date();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={className(!!hiddenUntil)} aria-label={hiddenUntil ? hideUntilLabel(hiddenUntil, today) : 'Hide until'}>
          <EyeOff size={11} strokeWidth={1.5} />
          {hiddenUntil ? hideUntilLabel(hiddenUntil, today) : 'Hide until'}
        </button>
      </PopoverTrigger>
      <PopoverContent data-date-autocomplete className="w-auto min-w-44 p-1 z-[10000]" align="start" onClick={(e) => e.stopPropagation()}>
        <HideUntilMenu hiddenUntil={hiddenUntil} dueDate={dueDate} onChange={day => {
          onChange(day);
          setTimeout(() => setOpen(false), 0);
        }} />
      </PopoverContent>
    </Popover>
  );
}

export function HideUntilMenu({ hiddenUntil, dueDate, onChange, compact = false }: {
  hiddenUntil?: string;
  dueDate?: string | null;
  onChange: (day: string | null) => void;
  compact?: boolean;
}) {
  const [choosing, setChoosing] = useState(false);
  const today = new Date();
  const tomorrow = hideUntilOptions(today)[0].day;
  // A task can't be hidden past the day it's due.
  const latest = dueDate || null;
  const allowed = (day: string) => day >= tomorrow && (!latest || day <= latest);
  const pick = (day: string | null) => {
    onChange(day);
    setChoosing(false);
  };

  return choosing ? (
    <CalendarPicker
      mode="single"
      selected={hiddenUntil ? parseLocalDate(hiddenUntil) : undefined}
      disabled={(d) => !allowed(formatLocalDate(d))}
      onSelect={(d) => { if (d) pick(formatLocalDate(d)); }}
      className="p-3 pointer-events-auto"
    />
  ) : (
    <div className="flex flex-col" role="menu" aria-label="Hide until">
      {hideUntilOptions(today).slice(0, compact ? 2 : 3).map((opt) => (
        <button key={opt.label} type="button" role="menuitem" disabled={!allowed(opt.day)}
          onClick={() => pick(opt.day)}
          className="flex items-center justify-between gap-6 rounded-sm px-2.5 py-1.5 text-left text-[12px] text-foreground/80 hover:bg-muted/60 disabled:opacity-35 disabled:hover:bg-transparent">
          <span>{opt.label}</span>
          <span className="font-mono text-[10px] text-muted-foreground/60">{format(parseLocalDate(opt.day), 'MMM d')}</span>
        </button>
      ))}
      <button type="button" role="menuitem" disabled={!!latest && latest < tomorrow} onClick={() => setChoosing(true)}
        className="rounded-sm px-2.5 py-1.5 text-left text-[12px] text-foreground/80 hover:bg-muted/60 disabled:opacity-35">
        Choose date…
      </button>
      {latest && <p className="px-2.5 pt-1 pb-1.5 font-mono text-[10px] text-muted-foreground/50">Not past its due date, {format(parseLocalDate(latest), 'MMM d')}</p>}
      {hiddenUntil && (
        <button type="button" role="menuitem" onClick={() => pick(null)}
          className="mt-0.5 border-t border-border/40 rounded-none px-2.5 pt-2 pb-1.5 text-left text-[12px] text-foreground/80 hover:bg-muted/60">
          Show now
        </button>
      )}
    </div>
  );
}
