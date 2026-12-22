import { type ReactNode, lazy, Suspense, useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Archive, ArrowRight, ArrowUpLeft, Bell, Check, ChevronDown, ChevronRight, Plus, Search, Tag, X } from 'lucide-react';
import { useLibraryStore, type CategoryDef } from '@/store/libraryStore';
import { canMoveToPersonal, searchTags, tagSearchQuery, workAnchor } from '@/lib/billing/workTree';
import { getIconByName } from '@/lib/iconLibrary';
import { IconPicker } from './IconPicker';
import { useMoveToPersonal, useMoveToWork, useTagTree } from './tagTree';
import { tagHierarchy, tagLeaf as leaf } from '@/lib/tagHierarchy';
import { TagReminderEditor, useTagReminders } from './TaskReminders';
import { useTagDrag } from './useTagDrag';
import './TagManagerPanel.css';

const Billing = lazy(() => import('./billing/BillingSetup').then(m => ({ default: m.TagBillingSection })));
interface Props {
  open: boolean;
  onClose: () => void;
  initialTag?: string;
  startCreating?: boolean;
  allowBilling?: boolean;
}

export function TagManagerPanel({ open, ...props }: Props) {
  return open ? <Tags {...props} /> : null;
}

function Tags({ onClose, initialTag, startCreating, allowBilling = true }: Omit<Props, 'open'>) {
  const { categories, allCategories, settings, tree, ready, create, contextOf, byTag } = useTagTree();
  const hierarchy = tagHierarchy(allCategories);
  const { parent } = hierarchy;
  const reminders = useTagReminders();
  const nestingAvailable = useLibraryStore(s => s.nestingAvailable);
  const reparent = useLibraryStore(s => s.reparentTag);
  const [placed, setPlaced] = useState('');
  const placedRow = useRef<HTMLDivElement>(null);
  const rename = useLibraryStore(s => s.renameCategoryLabel);
  const setIcon = useLibraryStore(s => s.setCategoryIcon);
  const archive = useLibraryStore(s => s.archiveCategory);
  const restore = useLibraryStore(s => s.unarchiveCategory);
  const toWork = useMoveToWork();
  const toPersonal = useMoveToPersonal();
  const [query, setQuery] = useState('');
  const [folded, setFolded] = useState(() => new Set<string>());
  const [archived, setArchived] = useState(false);
  const [selected, setSelected] = useState(initialTag);
  const [action, setAction] = useState<'rename' | 'new' | 'subtag' | 'archive' | 'icon' | 'billing' | 'personal' | 'nest' | 'reminders' | null>(
    startCreating ? (initialTag ? 'subtag' : 'new') : null,
  );
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const q = tagSearchQuery(query);
  const matches = new Set(searchTags(query, categories, tree).map(m => m.value));
  const hidden = allCategories.filter(c => c.archived);
  const rows = archived ? hidden.filter(c => c.label.toLowerCase().includes(q))
    : categories.filter(c => !q || matches.has(c.value));
  const groups = archived ? ['Archived'] : ['Work', 'Personal'];
  const groupOf = (c: CategoryDef) => archived ? 'Archived' : tree.tags.has(c.value) ? 'Work' : 'Personal';
  const current = categories.find(c => c.value === selected);
  // Match by value, not by label or row order. A billable child can live
  // in Work while its parent lives in Personal. Keep that child reachable.
  const visible = new Map(rows.map(c => [c.value, c]));
  const children = new Map<string, CategoryDef[]>();
  const roots = rows.filter(c => {
    const owner = visible.get(parent(c.value));
    if (archived || q || !owner || groupOf(owner) !== groupOf(c)) return true;
    const siblings = children.get(owner.value) ?? [];
    siblings.push(c);
    children.set(owner.value, siblings);
    return false;
  });

  function toggleFold(key: string) {
    setFolded(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  // Search temporarily ignores folds. Only reveal a path permanently
  // when an edit, creation or move needs to show its result.
  function reveal(value: string, inWork = tree.tags.has(value), edit = true) {
    setFolded(prev => {
      const next = new Set(prev);
      next.delete(inWork ? 'group:Work' : 'group:Personal');
      const path = tagHierarchy(useLibraryStore.getState().categories).path(value);
      for (const v of path.slice(0, -1)) next.delete('tag:' + v);
      return next;
    });
    setQuery('');
    reset(edit ? value : undefined);
    if (!edit) setPlaced(value);
  }

  useEffect(() => {
    if (!placed) return;
    placedRow.current?.scrollIntoView?.({ block: 'nearest' });
    const timer = window.setTimeout(() => setPlaced(''), 700);
    return () => window.clearTimeout(timer);
  }, [placed, categories]);

  const hasChildren = current && categories.some(t => parent(t.value) === current.value);

  useEffect(() => {
    if (!selected) return;
    const frame = requestAnimationFrame(() => active.current?.scrollIntoView?.({ block: 'nearest' }));
    return () => cancelAnimationFrame(frame);
  }, [selected, action, categories, tree]);

  function reset(value?: string) {
    setAction(null);
    setDraft('');
    setError('');
    setSelected(value);
  }

  function start(next: typeof action, name = '') {
    setAction(next);
    setDraft(name);
    setError('');
  }

  async function saveName() {
    if (busy) return;
    const name = draft.trim();
    if (!name || name.includes('/')) return setError('Enter a name without slashes.');
    if (action === 'rename' && current) {
      if (!rename(current.value, name)) return setError('That name is already in use here.');
      reveal(current.value, tree.tags.has(current.value) || (!parent(current.value) && name.toLowerCase() === 'work'));
      return;
    }
    if (action !== 'new' && !(action === 'subtag' && current)) return;
    setBusy(true);
    try {
      const result = await create(action === 'subtag' && current ? { kind: 'tag', value: current.value } : null, name);
      if ('error' in result) return setError(result.error);
      reveal(result.value, tree.tags.has(result.value) || tree.tags.has(parent(result.value)) || name.toLowerCase() === 'work');
    } catch {
      setError('Could not save the tag. Try again.');
    } finally { setBusy(false); }
  }

  async function move(value: string, personal: boolean) {
    if (!ready || busy) return;
    setBusy(true);
    try {
      const result = await (personal ? toPersonal(value) : toWork(value));
      if ('error' in result) return setError(result.error);
      reveal(value, !personal);
    } catch {
      setError('Could not move the tag. Try again.');
    } finally { setBusy(false); }
  }

  // Nesting only changes display hierarchy. Keep client and project changes
  // explicit in Billing, including when dragging an entire branch.
  const canNest = ready && nestingAvailable && !busy;
  function accepts(value: string, destination: string) {
    if (!canNest || !hierarchy.canMove(value, destination)) return false;
    const work = tree.tags.has(value);
    if (destination && work !== tree.tags.has(destination)) return false;
    if (!work) return true;
    // A tag literally named Work can be the source of Work membership.
    if (!parent(value) && categories.find(c => c.value === value)?.label.toLowerCase() === 'work') return false;
    const anchor = workAnchor(value, byTag);
    if (!destination) return !!anchor;
    return anchor === workAnchor(destination, byTag);
  }

  function nest(value: string, destination: string, edit = true) {
    if (accepts(value, destination) && reparent(value, destination)) reveal(value, tree.tags.has(value), edit);
    else setError('That move is no longer available.');
  }

  const groupName = (value: string) => tree.tags.has(value) ? 'Work' : 'Personal';
  const { preview, dropZone, dragEvents, cancel: endDrag, pointer } = useTagDrag({
    enabled: canNest && !action && !q && !archived,
    parent, group: groupName, accepts, move: (value, destination) => nest(value, destination, false),
  });
  const source = preview && visible.get(preview.value);
  const up = source && parent(source.value) ? parent(parent(source.value)) : null;
  const liftTargets = source && up !== null
    ? (up ? [up, ''] : ['']).filter(v => accepts(source.value, v)) : [];

  function nameField(label: string) {
    return <div className="st-tags-field">
      <input autoFocus aria-label={label} placeholder={label} value={draft} disabled={busy}
        onFocus={e => e.target.select()} onChange={e => { setDraft(e.target.value); setError(''); }}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void saveName(); }
        }} />
      <button type="button" aria-label="Save name" disabled={busy || !draft.trim()} onClick={() => void saveName()}><Check /></button>
      <button type="button" aria-label="Cancel name" disabled={busy} onClick={() => reset(selected)}><X /></button>
    </div>;
  }

  function row(c: CategoryDef, depth = 0): ReactNode {
    const v = c.value;
    const name = leaf(c);
    const work = tree.tags.has(v);
    const expanded = selected === v && !archived;
    const Icon = getIconByName(c.icon) || Tag;
    const context = contextOf(v);
    const nested = !!parent(v);
    const canMove = ready && !nested && name.toLowerCase() !== 'work' && (!work || canMoveToPersonal(v, settings, allCategories));
    const subtags = children.get(v);
    const showSubtags = !folded.has('tag:' + v);
    const hasReminder = !!reminders?.defaults[v]?.length;
    const destinations = expanded && canNest && (!action || action === 'nest') ? categories.filter(t => accepts(v, t.value)) : [];
    const canLift = expanded && accepts(v, '');
    const button = <button type="button" className="st-tags-row" aria-expanded={expanded} disabled={busy}
      {...dragEvents(v, () => reset(expanded ? undefined : v))}>
      <Icon /><span>{name}{hasReminder && <Bell className="st-tags-bell" aria-label="Default reminders on" />}</span>
      {context && !depth && <small>{context}</small>}
      {expanded ? <ChevronDown /> : <ChevronRight />}
    </button>;
    return <div key={v} className="st-tags-branch">
      <div className="st-tags-item" data-open={expanded || undefined} ref={expanded ? active : undefined}>
        <div className="st-tags-line" ref={placed === v ? placedRow : undefined}
          data-placed={placed === v && !preview || undefined} {...dropZone(v, groupOf(c))}>
          {subtags && <button type="button" className="st-tags-fold" aria-label={'Subtags of ' + name}
            aria-expanded={showSubtags} disabled={busy} onClick={() => toggleFold('tag:' + v)}>
            {showSubtags ? <ChevronDown /> : <ChevronRight />}
          </button>}
          {archived ? <div className="st-tags-row"><Icon /><span>{c.label}</span>
            <button type="button" disabled={busy} aria-label={'Restore ' + c.label} onClick={() => restore(v)}>Restore</button></div>
            : expanded && action === 'rename' ? nameField('Tag name') : button}
        </div>
        {expanded && <div className="st-tags-edit">
          {!action && <>
            <div className="st-tags-actions">
              <button type="button" disabled={busy} onClick={() => start('rename', name)}>Rename</button>
              <button type="button" disabled={busy} onClick={() => start('icon')}>Change icon</button>
              {hierarchy.depth(v) < 4 && <button type="button" disabled={busy} onClick={() => start('subtag')}>Add subtag</button>}
            </div>
            <div className="st-tags-actions">
              {(canLift || destinations.length > 0) && <button type="button" onClick={() => start('nest')}>Move…</button>}
              {reminders && <button type="button" disabled={busy} onClick={() => start('reminders')}>Reminders</button>}
              {canMove && <button type="button" disabled={busy} onClick={() => work ? start('personal') : void move(v, false)}>
                {work ? 'Move to Personal' : 'Move to Work'}</button>}
              {ready && allowBilling && <button type="button" disabled={busy} onClick={() => start('billing')}>Billing</button>}
              <button type="button" disabled={busy} onClick={() => start('archive')}>Archive</button>
            </div>
          </>}
          {action === 'reminders' && <TagReminderEditor tag={v} name={name} onClose={() => reset(v)} />}
          {action === 'nest' && <>
            <p>Move {name} under</p>
            <div className="st-tags-destinations">
              {canLift && <button type="button" onClick={() => nest(v, '')}>{groupOf(c)} · Top level</button>}
              {destinations.map(t => <button type="button" key={t.value}
                onClick={() => nest(v, t.value)}>{t.label}</button>)}
            </div>
            <div className="st-tags-actions"><button type="button" onClick={() => reset(v)}>Cancel</button></div>
          </>}
          {action === 'icon' && <IconPicker value={c.icon} suggestFor={name}
            onChange={icon => setIcon(v, icon)} onClose={() => reset(v)} />}
          {action === 'subtag' && nameField('New subtag')}
          {action === 'billing' && <Suspense fallback={<p>Loading billing…</p>}>
            <Billing tag={v} onClose={() => reset(v)} />
          </Suspense>}
          {(action === 'archive' || action === 'personal') && <>
            <p>{action === 'archive'
              ? 'Hide this tag' + (hasChildren ? ' and its subtags' : '') + ' from the picker? Existing tasks keep their tags.'
              : 'Move to Personal? This clears Work settings and client links for this tag and its subtags.'}</p>
            <div className="st-tags-actions">
              <button type="button" disabled={busy} onClick={() => reset(v)}>Cancel</button>
              <button type="button" disabled={busy} onClick={() => {
                if (action === 'personal') void move(v, true);
                else {
                  archive(v);
                  const { filters, setFilter } = useLibraryStore.getState();
                  if (hierarchy.contains(v, filters.category)) setFilter({ category: 'all' });
                  reset();
                }
              }}>{action === 'archive' ? 'Archive tag' : 'Move to Personal'}</button>
            </div>
          </>}
          {(action === 'billing' || action === 'icon') && (
            <button type="button" onClick={() => reset(v)}>Back to tag</button>
          )}
          {error && <p role="alert">{error}</p>}
        </div>}
      </div>
      {subtags && showSubtags && subtags.map(child => row(child, depth + 1))}
    </div>;
  }

  return <Dialog.Root open onOpenChange={next => { if (!next && !busy) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="st-tags-overlay" onClick={e => e.stopPropagation()} />
      <Dialog.Content className="st-tags" aria-describedby={undefined}
        onOpenAutoFocus={e => {
          e.preventDefault();
          if (startCreating) return; // The new name field already has autoFocus.
          else if (initialTag) active.current?.querySelector<HTMLButtonElement>('.st-tags-row')?.focus();
          else if (window.matchMedia?.('(pointer: fine)').matches) search.current?.focus();
          else heading.current?.focus();
        }}
        onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}
        onKeyDown={e => e.stopPropagation()}
        onEscapeKeyDown={e => {
          if (pointer.current) { e.preventDefault(); endDrag(); return; }
          if (busy || action) { e.preventDefault(); if (!busy) reset(selected); }
        }}>
        <header>
          <Dialog.Title ref={heading} tabIndex={-1}>Tags</Dialog.Title>
          {!archived && <button type="button" disabled={busy} onClick={() => {
            reset(); start('new', query.trim().replace(/^(#|\/\/)/, '').trim());
          }}><Plus />New tag</button>}
          <Dialog.Close disabled={busy} aria-label="Close tags"><X /></Dialog.Close>
        </header>
        {source && preview && <div className="st-tags-ghost" aria-hidden="true">
          <span>{leaf(source)}</span>
          {preview.destination === null ? <small>{preview.hint}</small> : <>
            <ArrowRight />
            <span>{preview.destination ? hierarchy.label(preview.destination) : groupOf(source) + ' · Top level'}</span>
          </>}
        </div>}
        {source && liftTargets.length > 0 ? <div className="st-tags-lift">
          {liftTargets.map(v => <div key={v} {...dropZone(v, groupOf(source), 'lift')}>
            <ArrowUpLeft /><span>{v ? 'Up to ' + hierarchy.label(v) : groupOf(source) + ' · Top level'}</span>
          </div>)}
        </div> : <div className="st-tags-field">
          <Search /><input ref={search} type="search" aria-label="Search tags" placeholder="Find a tag" value={query}
            disabled={busy} onChange={e => { setQuery(e.target.value); reset(); }} />
        </div>}
        {action === 'new' && <>
          {nameField('New tag name')}
          {error && <p role="alert">{error}</p>}
        </>}
        <div className="st-tags-list" data-moving={!!preview || undefined} data-tree={children.size > 0 || undefined}>
          {groups.map(group => {
            const list = roots.filter(c => groupOf(c) === group);
            const canFold = !archived && !q;
            const open = !canFold || !folded.has('group:' + group);
            return list.length > 0 && <section key={group}>
              <h3 {...dropZone('', group)}>{canFold ? (
                <button type="button" aria-expanded={open} disabled={busy} onClick={() => toggleFold('group:' + group)}>
                  {open ? <ChevronDown /> : <ChevronRight />}{group}
                </button>
              ) : group}</h3>
              {open && list.map(c => row(c))}
            </section>;
          })}
          {!rows.length && <p>{q ? 'No matching tags.' : archived ? 'No archived tags.' : 'Add a tag to group related tasks.'}</p>}
        </div>
        {(archived || hidden.length > 0) && <footer>
          <button type="button" disabled={busy} onClick={() => { reset(); setQuery(''); setArchived(!archived); }}>
            <Archive />{archived ? 'Back to tags' : 'Archived (' + hidden.length + ')'}
          </button>
        </footer>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
