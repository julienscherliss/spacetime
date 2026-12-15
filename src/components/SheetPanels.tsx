import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, Check, ChevronRight } from 'lucide-react';
import { addDays, nextMonday } from 'date-fns';
import { useLibraryStore } from '@/store/libraryStore';
import { Calendar as CalendarPicker } from '@/components/ui/calendar';
import { formatLocalDate, parseLocalDate } from '@/lib/dateOnly';
import { formatMinutes } from '@/lib/analytics';

/*
 * One surface, one decision at a time. A metadata control in a sheet swaps the
 * body of the sheet for one of these panels while the title and metadata row
 * stay where they are. Each panel returns to the task once a choice is made;
 * Escape returns without a change.
 */

export type SheetPanelName = 'duration' | 'due' | 'tag' | 'attachment' | 'more';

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
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      ref.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}

const isDirectChild = (child: string, parent: string) =>
  child.startsWith(parent + '/') && !child.slice(parent.length + 1).includes('/');
const lastSegment = (label: string) => label.split(' / ').pop() || label;
const slug = (text: string) => text.trim().toLowerCase().replace(/\s+/g, '-');

export function TagPanel({ value, onChange, onDone }: { value: string; onChange: (value: string) => void; onDone: () => void }) {
  const categories = useLibraryStore((s) => s.categories).filter((c) => !c.archived);
  const addCategory = useLibraryStore((s) => s.addCategory);
  const [path, setPath] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState('');
  const parent = path[path.length - 1] ?? null;
  useEscape(() => {
    if (creating) setCreating(false);
    else if (query) setQuery('');
    else if (path.length) setPath(path.slice(0, -1));
    else onDone();
  });

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    // Filtering searches every level, so a subtag can be chosen directly.
    if (q) return categories.filter((c) => c.label.toLowerCase().includes(q));
    return parent ? categories.filter((c) => isDirectChild(c.value, parent)) : categories.filter((c) => !c.value.includes('/'));
  }, [categories, parent, query]);

  const choose = (next: string) => {
    onChange(next);
    onDone();
  };
  const create = () => {
    const name = draft.trim();
    if (!name) { setCreating(false); return; }
    if (parent) {
      const parentLabel = categories.find((c) => c.value === parent)?.label || parent;
      const sub = `${parent}/${slug(name)}`;
      addCategory(`${parentLabel} / ${name}`, sub);
      choose(sub);
    } else {
      addCategory(name);
      choose(slug(name));
    }
  };

  return (
    <div className="paper-panel" role="group" aria-label="Choose a tag">
      <div className="paper-panel-head">
        {parent && !query ? (
          <button type="button" className="paper-panel-back" onClick={() => setPath(path.slice(0, -1))}>
            <ArrowLeft strokeWidth={1.5} />{lastSegment(categories.find((c) => c.value === parent)?.label || parent)}
          </button>
        ) : (
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && items.length === 1) choose(items[0].value); }}
            placeholder="Type to filter tags"
            aria-label="Filter tags"
            className="paper-panel-filter"
          />
        )}
      </div>
      <div className="paper-panel-grid">
        {items.map((cat) => {
          const nested = !query && categories.some((c) => isDirectChild(c.value, cat.value));
          const selected = value === cat.value;
          return (
            <div key={cat.value} className="paper-panel-cell">
              <button type="button" className="paper-panel-option" aria-pressed={selected} onClick={() => choose(cat.value)}>
                {query ? cat.label : lastSegment(cat.label)}
                {selected && <Check strokeWidth={1.75} aria-hidden="true" />}
              </button>
              {nested && (
                <button type="button" className="paper-panel-drill" aria-label={`Show tags inside ${lastSegment(cat.label)}`}
                  onClick={() => { setPath([...path, cat.value]); setQuery(''); }}>
                  <ChevronRight strokeWidth={1.5} />
                </button>
              )}
            </div>
          );
        })}
        {items.length === 0 && query && <p className="paper-panel-empty">No tag called “{query.trim()}”</p>}
      </div>
      <div className="paper-panel-grid paper-panel-foot">
        {creating ? (
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); create(); } }}
            onBlur={create}
            placeholder={parent ? 'New subtag' : 'New tag'}
            aria-label={parent ? 'New subtag name' : 'New tag name'}
            className="paper-panel-filter"
          />
        ) : (
          <button type="button" className="paper-panel-option is-quiet" onClick={() => { setDraft(query); setCreating(true); }}>
            + {parent ? 'New subtag' : 'New tag'}
          </button>
        )}
        <button type="button" className="paper-panel-option is-quiet" aria-pressed={!value} onClick={() => choose('')}>
          No tag
        </button>
      </div>
    </div>
  );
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

/** A plain list of actions for the ••• panel. */
export function PanelList({ children, onDone }: { children: ReactNode; onDone: () => void }) {
  useEscape(onDone);
  return <div className="paper-panel paper-panel-list" role="group">{children}</div>;
}
