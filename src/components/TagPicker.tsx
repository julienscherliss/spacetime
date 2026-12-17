import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Check, ChevronRight, MoreHorizontal } from 'lucide-react';
import { useLibraryStore } from '@/store/libraryStore';
import { useBillingStore } from '@/store/billingStore';
import { canMoveToPersonal } from '@/lib/billing/workTree';
import {
  newLabelFor, openBillingForTag, useMoveToPersonal, useMoveToWork, useRecentTags, useTagTree, type TagLevel,
} from './tagTree';
import { NewProjectForm } from './NewProjectForm';

/*
 * The one tag picker, used by the task editor, Quick Entry, Library, Week,
 * Day and Focus:
 *
 *   Find a tag
 *   Recent
 *     Coast            Alder Films
 *     Preproduction    Alder Films · Coast
 *     School
 *   ───
 *   Work                          ›
 *   All tags                      ›
 *   ＋ New tag
 *
 * Search has focus from the start and looks at every tag. With a tag already
 * chosen it opens as "Change tag" with that tag ticked and Remove tag below.
 * Each tag has a quiet ••• for renaming, subtags, moving, billing and
 * archiving, so small changes never need Library or Insights. Choosing a tag
 * for a task never changes the project's billing.
 */

type Level = null | { kind: 'all' } | Exclude<TagLevel, null>;
type Mode =
  | null
  | { kind: 'name'; purpose: 'tag' | 'client'; at: TagLevel }
  | { kind: 'project'; name: string; client?: { id: string; name: string } }
  | { kind: 'rename'; value: string };

type Row =
  | { kind: 'tag'; key: string; value: string; label: string; context?: string; drill?: boolean; selected?: boolean }
  | { kind: 'folder'; key: string; label: string; to: Exclude<Level, null> }
  | { kind: 'action'; key: string; label: string; run: () => void; tone?: 'danger' }
  | { kind: 'heading'; key: string; label: string }
  | { kind: 'divider'; key: string };

export interface TagPickerProps {
  value: string;
  onChange: (value: string) => void;
  onClose: () => void;
  /** Offer New tag / Create project. */
  allowCreate?: boolean;
  /** 'panel' sits inside a sheet; 'menu' inside a popover. */
  variant?: 'panel' | 'menu';
  /** A sheet's own Escape handling, so Escape steps back instead of closing the sheet. */
  registerEscape?: (fn: () => void) => void;
  /** Offer Billing settings. Off where leaving would lose unsaved text (Quick Entry). */
  canOpenBilling?: boolean;
}

export function TagPicker({ value, onChange, onClose, allowCreate = true, variant = 'menu', registerEscape, canOpenBilling = true }: TagPickerProps) {
  const tree = useTagTree();
  const allRecent = useRecentTags(5);
  const longPress = useRef<number | null>(null);
  const settings = useBillingStore(s => s.settings);
  const categories = useLibraryStore(s => s.categories);
  const renameCategory = useLibraryStore(s => s.renameCategory);
  const archiveCategory = useLibraryStore(s => s.archiveCategory);
  const moveToWork = useMoveToWork();
  const moveToPersonal = useMoveToPersonal();

  const [path, setPath] = useState<Exclude<Level, null>[]>([]);
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<Mode>(null);
  const [draft, setDraft] = useState('');
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [highlight, setHighlight] = useState(0);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const level: Level = path[path.length - 1] ?? null;
  const live = (v: string) => categories.some(c => c.value === v && !c.archived);

  const choose = (next: string) => { onChange(next); onClose(); };
  const open = (next: Exclude<Level, null>) => { setPath(p => [...p, next]); setQuery(''); setMode(null); setMenuFor(null); setNote(null); setHighlight(0); };
  const back = () => { setPath(p => p.slice(0, -1)); setMode(null); setMenuFor(null); setNote(null); setHighlight(0); };
  const startName = (purpose: 'tag' | 'client', at: TagLevel, initial = '') => { setDraft(initial); setMode({ kind: 'name', purpose, at }); setMenuFor(null); };
  const refocus = () => requestAnimationFrame(() => searchRef.current?.focus());

  const escape = () => {
    if (menuFor) setMenuFor(null);
    else if (mode) { setMode(null); refocus(); }
    else if (query) setQuery('');
    else if (path.length) back();
    else onClose();
  };
  registerEscape?.(escape);

  const tagRow = (v: string, extra: Partial<Extract<Row, { kind: 'tag' }>> = {}): Row => ({
    kind: 'tag', key: v, value: v, label: tree.label(v).split('/').pop()!.trim(), context: tree.contextOf(v) || undefined,
    selected: v === value, ...extra,
  });

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    const q = query.trim();
    if (q) {
      const found = tree.items(null, q).slice(0, 8);
      for (const f of found) out.push(tagRow(f.value!));
      if (found.length === 0) out.push({ kind: 'heading', key: 'none', label: 'No matches' });
      if (allowCreate) {
        const exact = found.some(f => f.label.toLowerCase() === q.toLowerCase());
        if (out.length) out.push({ kind: 'divider', key: 'd-create' });
        if (!exact) out.push({ kind: 'action', key: 'create-tag', label: `＋ Create tag “${q}”`, run: () => void make(null, q) });
        out.push({ kind: 'action', key: 'create-project', label: `＋ Create project “${q}”`, run: () => setMode({ kind: 'project', name: q }) });
      }
      return out;
    }
    if (level === null) {
      if (value && live(value)) out.push(tagRow(value));
      // Four recent tags; three beside a tag that is already chosen.
      const others = allRecent.filter(v => v !== value).slice(0, value ? 3 : 4);
      if (others.length) {
        out.push({ kind: 'heading', key: 'recent', label: 'Recent' });
        for (const v of others) out.push(tagRow(v));
      }
      out.push({ kind: 'divider', key: 'd1' });
      out.push({ kind: 'folder', key: 'work', label: 'Work', to: { kind: 'work' } });
      out.push({ kind: 'folder', key: 'all', label: 'All tags', to: { kind: 'all' } });
      if (allowCreate) out.push({ kind: 'action', key: 'new', label: '＋ New tag', run: () => startName('tag', null) });
      return out;
    }
    const at: TagLevel = level.kind === 'all' ? null : level;
    if (level.kind === 'tag') out.push(tagRow(level.value, { label: `All of ${tree.levelName(level)}`, context: undefined }));
    for (const item of tree.items(at, '')) {
      if (item.kind === 'work') out.push({ kind: 'folder', key: 'work', label: 'Work', to: { kind: 'work' } });
      else if (item.kind === 'client') out.push({ kind: 'folder', key: item.key, label: item.label, to: { kind: 'client', id: item.clientId! } });
      else out.push(tagRow(item.value!, { drill: item.drill, context: undefined }));
    }
    if (allowCreate) {
      // Every route to a new project opens the same form; inside a client it is preselected.
      if (level.kind === 'work') out.push({ kind: 'action', key: 'new-project', label: '＋ New project', run: () => setMode({ kind: 'project', name: '' }) });
      if (level.kind === 'client') {
        out.push({ kind: 'action', key: 'new-project', label: '＋ New project', run: () => setMode({ kind: 'project', name: '', client: { id: level.id, name: tree.levelName(level) } }) });
      } else out.push({ kind: 'action', key: 'new', label: `＋ ${newLabelFor(at)}`, run: () => startName('tag', at) });
    }
    return out;
    // tree, recent and categories change together with the stores.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, level, value, allRecent, categories, settings, tree.tree, allowCreate]);

  // Remove tag stays in view at the foot, outside the scrolling list.
  const removeRow: Row | null = value && level === null && !query.trim()
    ? { kind: 'action', key: 'remove', label: 'Remove tag', tone: 'danger', run: () => choose('') } : null;
  const active = [...rows, ...(removeRow ? [removeRow] : [])].filter(r => r.kind === 'tag' || r.kind === 'folder' || r.kind === 'action');
  useEffect(() => { setHighlight(0); }, [query, level]);

  const activate = (r: Row | undefined) => {
    if (!r) return;
    if (r.kind === 'tag') choose(r.value);
    else if (r.kind === 'folder') open(r.to);
    else if (r.kind === 'action') r.run();
  };

  async function make(at: TagLevel, name: string) {
    const made = await tree.create(at, name);
    if ('value' in made) choose(made.value);
    else setNote({ text: made.error, error: true });
  }

  const commitName = async () => {
    if (!mode || mode.kind !== 'name') return;
    const name = draft.trim();
    const { purpose, at } = mode;
    setMode(null); setDraft('');
    if (!name) { refocus(); return; }
    if (purpose === 'client') {
      const id = await tree.createClientFolder(name);
      if (id) { open({ kind: 'client', id }); setNote({ text: `${name} added. Add its first project.` }); }
      else setNote({ text: 'The client was not saved. Try again.', error: true });
      return;
    }
    await make(at, name);
  };

  const commitRename = (v: string) => {
    const name = draft.trim();
    setMode(null); setDraft('');
    if (name && name !== tree.label(v).split('/').pop()!.trim()) {
      renameCategory(v, name);
      setNote({ text: `Renamed to ${name}.` });
    }
    refocus();
  };

  const tagMenu = (v: string): { label: string; run: () => void }[] => {
    const top = !v.includes('/');
    const inWork = tree.tree.tags.has(v);
    const items = [
      { label: 'Rename', run: () => { setDraft(tree.label(v).split('/').pop()!.trim()); setMode({ kind: 'rename', value: v }); setMenuFor(null); } },
      { label: 'Add subtag', run: () => { open({ kind: 'tag', value: v }); startName('tag', { kind: 'tag', value: v }); } },
    ];
    if (top && !inWork) items.push({ label: 'Move to Work', run: () => { void moveToWork(v).then(r => setNote('error' in r ? { text: r.error, error: true } : { text: `${tree.label(v)} is now in Work.` })); setMenuFor(null); } });
    if (top && inWork && canMoveToPersonal(v, settings)) items.push({ label: 'Move to Personal', run: () => { void moveToPersonal(v).then(r => setNote('error' in r ? { text: r.error, error: true } : { text: `${tree.label(v)} is now a personal tag.` })); setMenuFor(null); } });
    if (inWork && canOpenBilling) items.push({ label: 'Billing settings', run: () => { onClose(); openBillingForTag(v); } });
    items.push({ label: 'Archive', run: () => { archiveCategory(v); setMenuFor(null); setNote({ text: `${tree.label(v)} archived. Restore it from Archive.` }); } });
    return items;
  };

  if (mode?.kind === 'project') {
    return (
      <div className="paper-tagpicker" data-variant={variant}>
        <NewProjectForm initialName={mode.name} initialClient={mode.client} onCreated={choose} onCancel={() => { setMode(null); refocus(); }} />
      </div>
    );
  }

  let n = -1;
  return (
    <div className="paper-tagpicker" data-variant={variant} role="group" aria-label={value ? 'Change tag' : 'Choose a tag'}
      onKeyDown={e => { if (!registerEscape && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); escape(); } }}>
      <div className="paper-tagpicker-head">
        {level && !query ? (
          <button type="button" className="paper-tagpicker-back" onClick={back}>
            <ArrowLeft strokeWidth={1.5} aria-hidden />{level.kind === 'all' ? 'All tags' : tree.levelName(level)}
          </button>
        ) : null}
        <input ref={searchRef} autoFocus autoComplete="off" data-1p-ignore value={query}
          placeholder="Find a tag" aria-label="Find a tag" className="paper-tagpicker-search"
          onChange={e => { setQuery(e.target.value); setNote(null); setMenuFor(null); }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setHighlight(h => Math.min(h + 1, active.length - 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlight(h => Math.max(h - 1, 0)); }
            else if (e.key === 'Enter') { e.preventDefault(); activate(active[highlight]); }
          }} />
      </div>

      <ul className="paper-tagpicker-list">
        {rows.map(r => {
          if (r.kind === 'divider') return <li key={r.key} className="paper-tagpicker-divider" role="separator" />;
          if (r.kind === 'heading') return <li key={r.key} className="paper-tagpicker-heading">{r.label}</li>;
          n += 1;
          const hi = n === highlight;
          if (r.kind === 'folder') return (
            <li key={r.key}>
              <button type="button" className="paper-tagpicker-row" data-highlight={hi || undefined} onClick={() => open(r.to)}>
                <span className="paper-tagpicker-name">{r.label}</span><ChevronRight strokeWidth={1.5} aria-hidden />
              </button>
            </li>
          );
          if (r.kind === 'action') return (
            <li key={r.key}>
              <button type="button" className="paper-tagpicker-row is-action" data-tone={r.tone} data-highlight={hi || undefined} onClick={r.run}>
                {r.label}
              </button>
            </li>
          );
          if (mode?.kind === 'rename' && mode.value === r.value) return (
            <li key={r.key} className="paper-tagpicker-edit">
              <input autoFocus autoComplete="off" data-1p-ignore aria-label={`Rename ${r.label}`} value={draft}
                onChange={e => setDraft(e.target.value)} onBlur={() => commitRename(r.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commitRename(r.value); } }} />
            </li>
          );
          return (
            <li key={r.key} className="paper-tagpicker-item" data-menu={menuFor === r.value || undefined}>
              <div className="paper-tagpicker-line">
                <button type="button" className="paper-tagpicker-row" data-highlight={hi || undefined} aria-pressed={r.selected}
                  aria-label={tree.label(r.value)}
                  onClick={() => { if (longPress.current === -1) { longPress.current = null; return; } choose(r.value); }}
                  // Management stays out of sight: hover shows •••, a right click or long press opens it.
                  onContextMenu={allowCreate ? e => { e.preventDefault(); setMenuFor(r.value); } : undefined}
                  onPointerDown={allowCreate ? e => {
                    if (e.pointerType !== 'touch') return;
                    longPress.current = window.setTimeout(() => { longPress.current = -1; setMenuFor(r.value); }, 500);
                  } : undefined}
                  onPointerUp={() => { if (longPress.current && longPress.current > 0) { clearTimeout(longPress.current); longPress.current = null; } }}
                  onPointerMove={() => { if (longPress.current && longPress.current > 0) { clearTimeout(longPress.current); longPress.current = null; } }}>
                  <span className="paper-tagpicker-text">
                    <span className="paper-tagpicker-name">{r.label}</span>
                    {r.context && <span className="paper-tagpicker-context">{r.context}</span>}
                  </span>
                  {r.selected && <Check strokeWidth={1.75} aria-hidden />}
                </button>
                {r.drill && (
                  <button type="button" className="paper-tagpicker-icon" aria-label={`Show subtags of ${r.label}`} onClick={() => open({ kind: 'tag', value: r.value })}>
                    <ChevronRight strokeWidth={1.5} />
                  </button>
                )}
                {allowCreate && (
                  <button type="button" className="paper-tagpicker-icon is-more" aria-label={`More for ${r.label}`} aria-expanded={menuFor === r.value}
                    onClick={() => setMenuFor(menuFor === r.value ? null : r.value)}>
                    <MoreHorizontal strokeWidth={1.5} />
                  </button>
                )}
              </div>
              {menuFor === r.value && (
                <div className="paper-tagpicker-menu" role="menu" aria-label={`${r.label} options`}>
                  {tagMenu(r.value).map(m => <button key={m.label} type="button" role="menuitem" onClick={m.run}>{m.label}</button>)}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {mode?.kind === 'name' && (
        <div className="paper-tagpicker-edit">
          <input autoFocus autoComplete="off" data-1p-ignore value={draft} onChange={e => setDraft(e.target.value)}
            placeholder={mode.purpose === 'client' ? 'Client name' : newLabelFor(mode.at)}
            aria-label={mode.purpose === 'client' ? 'New client name' : `${newLabelFor(mode.at)} name`}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void commitName(); } }}
            onBlur={() => void commitName()} />
        </div>
      )}
      {note && <Note error={note.error}>{note.text}</Note>}
      {removeRow && removeRow.kind === 'action' && (
        <div className="paper-tagpicker-foot">
          <button type="button" className="paper-tagpicker-row is-action" data-tone="danger"
            data-highlight={active.indexOf(removeRow) === highlight || undefined} onClick={removeRow.run}>Remove tag</button>
        </div>
      )}
    </div>
  );
}

function Note({ error, children }: { error?: boolean; children: ReactNode }) {
  return <p className="paper-tagpicker-note" role={error ? 'alert' : 'status'}>{children}</p>;
}
