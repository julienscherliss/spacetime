import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useLibraryStore, CategoryDef } from '@/store/libraryStore';
import { useRecentTags, useTagTree } from '@/components/tagTree';
import { NewProjectForm } from '@/components/NewProjectForm';
import { slashTagSpans } from '@/lib/tagShortcut';

/*
 * Tag suggestions while typing a title. Shared by Quick Entry, Library, the
 * timeline, Focus and the task editor, and built on the same search as the
 * tag picker.
 *
 *   Edit first assembly #coa
 *     Coast            Alder Films
 *     Shoot            Alder Films · Coast
 *     ＋ Create project “coa”
 *
 *   #        recent tags          ↑ ↓     move
 *   type     search everything    Tab     choose, keep typing
 *   space    keep searching       Escape  leave the text as typed
 *   two spaces end a // tag; Tab chooses a suggestion
 *   another #  replaces the tag   @date   can follow the tag
 *
 * Enter: an exact name is assigned and the task saved; a partial match is
 * assigned so you can see it, without saving; with no match nothing happens
 * until Create tag or Create project is chosen on purpose (a typo such as
 * #coats never makes a tag by itself). // still works.
 * Outside a sheet the list floats above the grid at 300px or wider, whatever
 * the width of the field.
 */

interface TagAutocompleteProps {
  inputValue: string;
  placement?: 'overlay' | 'inline';
  onSelectTag: (category: CategoryDef, cleanedValue: string) => void;
  onSubmitAfterSelect?: (selection: { category: string; title: string }) => void;
  inputRef?: React.RefObject<HTMLInputElement>;
  anchorRef?: React.RefObject<HTMLElement>;
}

type Row =
  | { kind: 'tag'; value: string; label: string; full: string; context?: string }
  | { kind: 'create-tag'; name: string }
  | { kind: 'create-project'; name: string };

/** The # (or //) being typed at the end of a title, if any. */
export function trailingTagQuery(text: string) {
  const shortcuts = slashTagSpans(text);
  const slash = shortcuts[shortcuts.length - 1];
  if (slash?.open) {
    return { key: text.slice(0, slash.start + 2), query: slash.query, title: text.slice(0, slash.start).trim() };
  }
  // Keep # behavior; an @ hands over to date suggestions.
  const m = text.match(/(^|\s)(#)([^#@]*)$/);
  if (!m) return null;
  const start = (m.index ?? 0) + m[1].length;
  if (slash && slash.start > start) return null;
  return { key: text.slice(0, start + m[2].length), query: m[3], title: text.slice(0, start).trim() };
}

export function TagAutocomplete({ inputValue, onSelectTag, onSubmitAfterSelect, inputRef, anchorRef, placement = 'overlay' }: TagAutocompleteProps) {
  const tree = useTagTree();
  const recent = useRecentTags(5);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [highlight, setHighlight] = useState(0);
  const [project, setProject] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pos, setPos] = useState<CSSProperties | null>(null);

  const t = trailingTagQuery(inputValue);
  const active = !!t && t.key !== dismissed;
  const q = t?.query.trim() ?? '';

  // A new # (or a cleared one) forgets an earlier Escape.
  useEffect(() => { if (!t || (dismissed && t.key !== dismissed)) setDismissed(null); }, [t?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const firstRowIsTag = !!q && tree.items(null, q).length > 0;
  // With no match nothing is highlighted: creating a tag is always a choice.
  useEffect(() => { setHighlight(!q || firstRowIsTag ? 0 : -1); setError(null); }, [q, firstRowIsTag]);
  useEffect(() => { if (!active) setProject(null); }, [active]);

  const rows: Row[] = [];
  if (active) {
    if (!q) {
      for (const v of recent) rows.push({ kind: 'tag', value: v, label: tree.label(v).split('/').pop()!.trim(), full: tree.label(v), context: tree.contextOf(v) || undefined });
    } else {
      const found = tree.items(null, q).slice(0, 6);
      for (const f of found) rows.push({ kind: 'tag', value: f.value!, label: f.label, full: tree.label(f.value!), context: f.context });
      if (!found.some(f => f.label.toLowerCase() === q.toLowerCase())) rows.push({ kind: 'create-tag', name: q });
      rows.push({ kind: 'create-project', name: q });
    }
  }
  const firstAction = rows.findIndex(r => r.kind !== 'tag');

  const select = (value: string, submit: boolean) => {
    const cat = useLibraryStore.getState().categories.find(c => c.value === value);
    if (!cat || !t) return;
    onSelectTag(cat, t.title);
    if (submit && onSubmitAfterSelect) onSubmitAfterSelect({ category: cat.value, title: t.title });
  };

  const isExact = (row: Row) => row.kind === 'tag' && !!q
    && (row.label.toLowerCase() === q.toLowerCase() || row.full.toLowerCase() === q.toLowerCase());

  const run = async (row: Row | undefined, submit: boolean) => {
    if (!row) return;
    if (row.kind === 'tag') { select(row.value, submit); return; }
    if (row.kind === 'create-project') { setProject(row.name); return; }
    const made = await tree.create(null, row.name);
    if ('value' in made) select(made.value, submit);
    else setError(made.error);
  };

  // Keys are taken on the field itself, before the form's own Enter, so
  // choosing a tag never also saves a second copy of the task.
  useEffect(() => {
    const el = inputRef?.current;
    if (!el || !active || project) return;
    const handler = (e: KeyboardEvent) => {
      const take = () => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };
      const row = rows[highlight];
      if (e.key === 'ArrowDown') { take(); setHighlight(i => Math.min(i + 1, rows.length - 1)); }
      else if (e.key === 'ArrowUp') { take(); setHighlight(i => Math.max(i - 1, 0)); }
      else if (e.key === 'Tab' && !e.shiftKey && row) { take(); void run(row, false); }
      else if (e.key === 'Enter') {
        take();
        if (!row) { setError('No tag by that name. Choose Create tag or Create project.'); return; }
        // Save straight away only for an exact name; a partial match is shown first.
        void run(row, row.kind === 'tag' && isExact(row));
      }
      else if (e.key === 'Escape') { take(); setDismissed(t!.key); }
    };
    el.addEventListener('keydown', handler);
    return () => el.removeEventListener('keydown', handler);
  });

  // Float above everything, at least 300px wide, flipping up near the bottom.
  useLayoutEffect(() => {
    if (!active || placement === 'inline') return;
    const place = () => {
      const anchor = anchorRef?.current ?? inputRef?.current;
      if (!anchor) return;
      const r = anchor.getBoundingClientRect();
      const vw = window.innerWidth, vh = window.innerHeight;
      const width = Math.min(Math.max(r.width, 300), 420, vw - 16);
      const left = Math.max(8, Math.min(r.left, vw - width - 8));
      const below = vh - r.bottom - 12, above = r.top - 12;
      // Open where there is more room once the list is taller than the space
      // below (the new-project form is), and never run past the window.
      const need = project !== null ? 420 : 260;
      setPos(below < need && above > below
        ? { left, width, bottom: vh - r.top + 4, maxHeight: Math.max(160, above) }
        : { left, width, top: r.bottom + 4, maxHeight: Math.max(160, below) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [active, placement, inputRef, anchorRef, inputValue, project]);

  if (!active || (rows.length === 0 && !project)) return null;

  const body = project !== null ? (
    <NewProjectForm initialName={project}
      onCreated={value => { setProject(null); select(value, false); requestAnimationFrame(() => inputRef?.current?.focus()); }}
      onCancel={() => { setProject(null); requestAnimationFrame(() => inputRef?.current?.focus()); }} />
  ) : (
    <>
      {!q && <p className="paper-tagdrop-heading">Recent</p>}
      {q && firstAction === 0 && <p className="paper-tagdrop-heading">No matches</p>}
      {rows.map((r, i) => (
        <div key={r.kind === 'tag' ? r.value : r.kind}>
          {i === firstAction && i > 0 && <div className="paper-tagdrop-divider" />}
          {r.kind === 'tag' ? (
            <button type="button" data-tag-option aria-label={r.full} className="paper-tagdrop-row" data-highlight={i === highlight || undefined}
              onMouseDown={e => e.preventDefault()} onMouseEnter={() => setHighlight(i)} onClick={() => void run(r, false)}>
              <span className="paper-tagdrop-name">{r.label}</span>
              {r.context && <span className="paper-tagdrop-context">{r.context}</span>}
            </button>
          ) : (
            <button type="button" className="paper-tagdrop-row is-action" data-highlight={i === highlight || undefined}
              onMouseDown={e => e.preventDefault()} onMouseEnter={() => setHighlight(i)} onClick={() => void run(r, false)}>
              {r.kind === 'create-tag' ? `＋ Create tag “${r.name}”` : `＋ Create project “${r.name}”`}
            </button>
          )}
        </div>
      ))}
      {error && <p className="paper-tagpicker-note" role="alert">{error}</p>}
    </>
  );

  if (placement === 'inline') {
    return <div data-tag-autocomplete data-autocomplete-list data-inline className="paper-tagdrop">{body}</div>;
  }
  return createPortal(
    <div data-tag-autocomplete data-autocomplete-list className="paper-tagdrop" style={pos ?? { visibility: 'hidden' }}
      onMouseDown={e => e.stopPropagation()}>
      {body}
    </div>,
    document.body,
  );
}

/** Check if a category value is a subtag of a parent value */
export function isSubtagOf(childValue: string, parentValue: string): boolean {
  return childValue.startsWith(parentValue + '/');
}

/** Get parent value from a subtag value */
export function getParentValue(value: string): string | null {
  const idx = value.indexOf('/');
  if (idx === -1) return null;
  return value.substring(0, idx);
}

/** Check if a value is a parent tag (has subtags) */
export function hasSubtags(value: string, categories: CategoryDef[]): boolean {
  return categories.some(c => isSubtagOf(c.value, value));
}
