import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, Check, ChevronRight } from 'lucide-react';
import { addDays, nextMonday } from 'date-fns';
import { useLibraryStore } from '@/store/libraryStore';
import { Calendar as CalendarPicker } from '@/components/ui/calendar';
import { formatLocalDate, parseLocalDate } from '@/lib/dateOnly';
import { formatMinutes } from '@/lib/analytics';
import { TagPanel as WorkTagPanel } from './TagPanel';
import { hideUntilOptions } from './HideUntilPicker';

/*
 * One surface, one decision at a time. A metadata control in a sheet swaps the
 * body of the sheet for one of these panels while the title and metadata row
 * stay where they are. Each panel returns to the task once a choice is made;
 * Escape returns without a change.
 */

export type SheetPanelName = 'duration' | 'due' | 'hide' | 'tag' | 'attachment' | 'more';

/** Fades between the task body and a panel, keeping the top of the sheet anchored. */
export function SheetSwap({ id, children }: { id: string; children: ReactNode }) {
  return (
    <motion.div
      key={id}
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}

/** Escape closes the panel, not the sheet. */
function useEscape(onDone: () => void) {
  const ref = useRef(onDone);
  ref.current = onDone;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[data-attachment-preview]')) return;
      event.preventDefault();
      event.stopPropagation();
      ref.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}

/** Tags, with Work as a folder of clients and projects; see TagPanel.tsx. */
export function TagPanel(props: { value: string; onChange: (value: string) => void; onDone: () => void }) {
  return <WorkTagPanel {...props} useEscape={useEscape} />;
}

const DURATIONS = [15, 30, 45, 60, 90, 120, 180, 240];

export function DurationPanel({ value, onChange, onDone }: { value: number; onChange: (minutes: number) => void; onDone: () => void }) {
  const [custom, setCustom] = useState(DURATIONS.includes(value) ? '' : String(value || ''));
  useEscape(onDone);
  const choose = (minutes: number) => { onChange(minutes); onDone(); };
  const commitCustom = () => {
    const minutes = Math.round(Number(custom));
    if (Number.isFinite(minutes) && minutes > 0 && minutes <= 24 * 60) choose(minutes);
  };
  return (
    <div className="paper-panel" role="group" aria-label="Choose a duration">
      <div className="paper-panel-grid is-four">
        {DURATIONS.map((m) => (
          <button key={m} type="button" className="paper-panel-option" aria-pressed={value === m} onClick={() => choose(m)}>
            {formatMinutes(m)}{value === m && <Check strokeWidth={1.75} aria-hidden="true" />}
          </button>
        ))}
      </div>
      <label className="paper-panel-custom">
        <span>Custom</span>
        <input
          inputMode="numeric"
          value={custom}
          onChange={(e) => setCustom(e.target.value.replace(/[^\d]/g, ''))}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitCustom(); } }}
          placeholder="Minutes"
          aria-label="Custom duration in minutes"
        />
        <button type="button" className="paper-panel-option is-quiet" disabled={!custom} onClick={commitCustom}>Set</button>
      </label>
    </div>
  );
}

export function DuePanel({ value, onChange, onDone }: { value: string; onChange: (date: string) => void; onDone: () => void }) {
  useEscape(onDone);
  const today = new Date();
  const choose = (date: string) => { onChange(date); onDone(); };
  const presets: [string, Date][] = [
    ['Today', today],
    ['Tomorrow', addDays(today, 1)],
    ['Next week', nextMonday(today)],
    ['In a month', addDays(today, 30)],
  ];
  return (
    <div className="paper-panel paper-panel-due" role="group" aria-label="Choose a due date">
      <div className="paper-panel-presets">
        {presets.map(([label, date]) => (
          <button key={label} type="button" className="paper-panel-option" onClick={() => choose(formatLocalDate(date))}>{label}</button>
        ))}
        {value && <button type="button" className="paper-panel-option is-quiet" onClick={() => choose('')}>No due date</button>}
      </div>
      <CalendarPicker
        mode="single"
        selected={value ? parseLocalDate(value) : undefined}
        defaultMonth={value ? parseLocalDate(value) : undefined}
        onSelect={(d) => choose(d ? formatLocalDate(d) : '')}
        className="paper-calendar"
        classNames={{ day_today: 'paper-day-today' }}
      />
    </div>
  );
}

/**
 * Hide until: when a Library task comes back into view. Never past its due
 * date; "Show now" brings it back immediately.
 */
export function HideUntilPanel({ value, dueDate, onChange, onDone }: { value: string; dueDate: string; onChange: (day: string | null) => void; onDone: () => void }) {
  useEscape(onDone);
  const choose = (day: string | null) => { onChange(day); onDone(); };
  const options = hideUntilOptions();
  const tomorrow = options[0].day;
  const allowed = (day: string) => day >= tomorrow && (!dueDate || day <= dueDate);
  return (
    <div className="paper-panel paper-panel-due" role="group" aria-label="Hide until">
      <div className="paper-panel-presets">
        {options.map(({ label, day }) => (
          <button key={label} type="button" className="paper-panel-option" disabled={!allowed(day)} aria-pressed={value === day} onClick={() => choose(day)}>{label}</button>
        ))}
        {value && <button type="button" className="paper-panel-option is-quiet" onClick={() => choose(null)}>Show now</button>}
        {dueDate && <p className="paper-panel-note">Not past its due date</p>}
      </div>
      <CalendarPicker
        mode="single"
        selected={value ? parseLocalDate(value) : undefined}
        defaultMonth={value ? parseLocalDate(value) : undefined}
        disabled={(d) => !allowed(formatLocalDate(d))}
        onSelect={(d) => { if (d) choose(formatLocalDate(d)); }}
        className="paper-calendar"
        classNames={{ day_today: 'paper-day-today' }}
      />
    </div>
  );
}

/** A plain list of actions for the ••• panel. */
export function PanelList({ children, onDone }: { children: ReactNode; onDone: () => void }) {
  useEscape(onDone);
  return <div className="paper-panel paper-panel-list" role="group">{children}</div>;
}
