import { useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { format, isToday, isYesterday, parseISO } from 'date-fns';
import { formatMinutes } from '@/lib/analytics';

/*
 * A chronological history of tasks, shared by Archive and a tag's detail in
 * Insights: day headings like the Week list, unboxed rows with a quiet
 * checkmark, and details that open in place. Actions live with the row and
 * appear on hover or focus (always visible on touch screens).
 */

export type HistoryStatus = 'completed' | 'deleted' | 'open' | 'archived';

export interface HistoryEntry {
  id: string;
  title: string;
  /** Day the entry is filed under (yyyy-MM-dd, local). */
  day: string;
  /** Clock time shown on the row, e.g. "3 pm". */
  time?: string;
  duration?: number;
  tagLabel?: string;
  status: HistoryStatus;
  /** Short facts after the time: "from Library", "invoiced". */
  notes?: string[];
  description?: string;
  subtasks?: { title: string; completed?: boolean }[];
  /** A sentence about when it happened: "Completed Wed, Dec 9 at 1 pm". */
  stamp?: string;
  /** Rows that cannot be opened or changed, such as calendar events. */
  readOnly?: boolean;
}

export function clockLabel(time?: string | null) {
  if (!time) return undefined;
  const [h, m] = time.split(':').map(Number);
  if (Number.isNaN(h)) return undefined;
  const suffix = h >= 12 ? 'pm' : 'am';
  const hour = h % 12 || 12;
  return m ? `${hour}:${String(m).padStart(2, '0')} ${suffix}` : `${hour} ${suffix}`;
}

export function dayHeading(day: string, today = new Date()) {
  const d = parseISO(day);
  const sameYear = d.getFullYear() === today.getFullYear();
  if (isToday(d)) return { name: 'Today', date: format(d, 'EEE, MMM d') };
  if (isYesterday(d)) return { name: 'Yesterday', date: format(d, 'EEE, MMM d') };
  return { name: format(d, 'EEEE'), date: format(d, sameYear ? 'MMM d' : 'MMM d, yyyy') };
}

interface Props {
  entries: HistoryEntry[];
  /** Entries are shown in pages so long histories stay quick. */
  pageSize?: number;
  /** Opens the entry (for example, the task editor). */
  onOpen?: (entry: HistoryEntry) => void;
  actions?: (entry: HistoryEntry) => ReactNode;
  /** Selection mode, for assigning a tag to several entries at once. */
  selection?: { selected: Set<string>; toggle: (id: string) => void };
  expandAll?: boolean;
  emptyText?: ReactNode;
  showTag?: boolean;
}

export function TaskHistory({ entries, pageSize = 60, onOpen, actions, selection, expandAll, emptyText, showTag = true }: Props) {
  const [visible, setVisible] = useState(pageSize);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const reduce = useReducedMotion();

  if (entries.length === 0) return emptyText ? <div className="paper-history-empty">{emptyText}</div> : null;

  const shown = entries.slice(0, visible);
  const groups: { day: string; items: HistoryEntry[] }[] = [];
  for (const entry of shown) {
    const last = groups[groups.length - 1];
    if (last && last.day === entry.day) last.items.push(entry);
    else groups.push({ day: entry.day, items: [entry] });
  }

  const toggle = (id: string) => setOpen(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return (
    <div className="paper-history">
      {groups.map(group => {
        const heading = dayHeading(group.day);
        const total = group.items.reduce((sum, e) => sum + (e.status === 'deleted' || e.status === 'archived' ? 0 : e.duration || 0), 0);
        return (
          <section key={group.day} aria-label={`${heading.name}, ${heading.date}`}>
            <h3 className="paper-list-day" aria-current={heading.name === 'Today' ? 'date' : undefined}>
              <span>{heading.name}</span>
              <span className="paper-list-empty">{heading.date}</span>
              {total > 0 && group.items.length > 1 && <span className="paper-history-daytotal paper-num">{formatMinutes(total)}</span>}
            </h3>
            <ul className="paper-history-rows">
              {group.items.map(entry => {
                const hasDetails = !!(entry.description || entry.subtasks?.length || entry.stamp);
                const expanded = (expandAll || open.has(entry.id)) && hasDetails;
                const selected = selection?.selected.has(entry.id);
                const meta = [entry.time, showTag ? entry.tagLabel : undefined, ...(entry.notes ?? [])].filter(Boolean);
                return (
                  <li key={entry.id} className="paper-history-row" data-status={entry.status} data-selected={selected || undefined}>
                    <span className="paper-history-mark" aria-hidden>
                      {selection
                        ? <span className="paper-history-select" data-on={selected || undefined} />
                        : entry.status === 'completed' ? <CheckMark /> : null}
                    </span>
                    <button type="button" className="paper-history-main" disabled={entry.readOnly}
                      aria-expanded={!selection && hasDetails ? expanded : undefined}
                      aria-label={`${entry.title}${entry.status === 'completed' ? ', completed' : entry.status === 'deleted' ? ', deleted' : entry.status === 'archived' ? ', archived' : ''}${meta.length ? `, ${meta.join(', ')}` : ''}${entry.duration != null ? `, ${formatMinutes(entry.duration)}` : ''}`}
                      onClick={() => {
                        if (selection) selection.toggle(entry.id);
                        else if (hasDetails) toggle(entry.id);
                        else onOpen?.(entry);
                      }}>
                      <span className="paper-history-title">{entry.title}</span>
                      {meta.length > 0 && <span className="paper-history-meta">{meta.join(' · ')}</span>}
                    </button>
                    {entry.duration != null ? <span className="paper-history-duration paper-num">{formatMinutes(entry.duration)}</span> : <span />}
                    {!selection && actions && !entry.readOnly && <span className="paper-history-actions">{actions(entry)}</span>}
                    <AnimatePresence initial={false}>
                      {expanded && (
                        <motion.div className="paper-history-details"
                          initial={reduce ? false : { height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }}
                          exit={reduce ? { opacity: 0 } : { height: 0, opacity: 0 }} transition={{ duration: 0.16 }}>
                          {entry.description && <p className="paper-history-description">{entry.description}</p>}
                          {!!entry.subtasks?.length && (
                            <ul className="paper-history-subtasks">
                              {entry.subtasks.map((s, i) => (
                                <li key={i} data-done={s.completed || undefined}>
                                  <span aria-hidden>{s.completed ? <CheckMark /> : null}</span>{s.title}
                                  <span className="sr-only">{s.completed ? ' (done)' : ''}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                          <p className="paper-history-stamp">
                            {entry.stamp}
                            {onOpen && !entry.readOnly && (
                              <button type="button" onClick={() => onOpen(entry)}>Open</button>
                            )}
                          </p>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {visible < entries.length && (
        <button type="button" className="paper-history-more" onClick={() => setVisible(v => v + pageSize)}>
          Show earlier · {entries.length - visible} more
        </button>
      )}
    </div>
  );
}

/** The same thin checkmark completed blocks carry in Week. */
export function CheckMark() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  );
}
