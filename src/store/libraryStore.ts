import { create } from 'zustand';
import type { Task } from '@/store/taskStore';
import { persist, createJSONStorage } from 'zustand/middleware';
import { accountCacheStorage } from '@/lib/ownedDeviceCache';
import { getLocalDayDiff } from '@/lib/dateOnly';

export type LibraryCategory = string;

export interface CategoryDef {
  value: string;
  label: string;
  archived?: boolean;
  /** Optional Lucide icon name from src/lib/iconLibrary.ts. */
  icon?: string;
}

export type TaskUrgency = 'none' | 'urgent' | 'important';

export interface LibrarySubtask {
  id: string;
  title: string;
  completed: boolean;
  /** Scheduled first-step task id while this checklist step is currently on the timeline. */
  scheduledTaskId?: string;
}

export interface LibraryAttachment {
  name: string;
  url: string;
  type: string;
}

export interface LibraryTask {
  id: string;
  title: string;
  note: string;
  category: LibraryCategory;
  defaultDuration: number;
  createdAt: string;
  isUrgent: boolean;
  isImportant: boolean;
  dueDate: string | null;
  /**
   * Hide until (local YYYY-MM-DD): the day the task comes back into the Library.
   * Independent of the due date (when it must be done) and of scheduling (when
   * it will be worked on); never later than the due date. Absent when visible.
   */
  hiddenUntil?: string;
  /** Stable logical work identity preserved across Library <-> Schedule transfers. */
  logicalTaskId?: string;
  subtasks: LibrarySubtask[];
  attachments?: LibraryAttachment[];
  /** Optional Lucide icon name from src/lib/iconLibrary.ts. Overrides the
   *  category-inherited icon when set. */
  icon?: string;
  completed?: boolean;
  completedAt?: string | null;
  deletedAt?: string | null;
  // Legacy compat
  urgency?: TaskUrgency;
}

export type LibraryDraft = Pick<LibraryTask, 'title'> & Partial<Pick<LibraryTask,
  'category' | 'note' | 'isUrgent' | 'isImportant' | 'dueDate' | 'logicalTaskId' | 'subtasks' | 'attachments' | 'icon' | 'hiddenUntil'
>> & { duration?: number };

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A task is out of the Library until its Hide until day arrives; it then returns on its own, quietly. */
export function isHiddenFromLibrary(item: Pick<LibraryTask, 'hiddenUntil'>, today: Date = new Date()): boolean {
  return !!item.hiddenUntil && DAY.test(item.hiddenUntil) && getLocalDayDiff(item.hiddenUntil, today) > 0;
}

/**
 * The Hide until day to store: never after the due date (a task can't be
 * hidden past when it's needed), and nothing once the day has arrived.
 */
export function normalizeHiddenUntil(
  hiddenUntil: string | null | undefined,
  dueDate: string | null | undefined,
  today: Date = new Date(),
): string | undefined {
  if (!hiddenUntil || !DAY.test(hiddenUntil)) return undefined;
  const day = dueDate && DAY.test(dueDate) && hiddenUntil > dueDate ? dueDate : hiddenUntil;
  return getLocalDayDiff(day, today) > 0 ? day : undefined;
}

export function libraryFieldsFromTask(task: Task): LibraryDraft {
  return {
    title: task.title,
    duration: task.duration ?? 30,
    category: task.category,
    note: task.description,
    dueDate: task.dueDate ?? null,
    logicalTaskId: task.logicalTaskId || task.id,
    subtasks: task.subtasks,
    attachments: task.attachments,
    icon: task.icon,
  };
}

export function taskFieldsFromLibrary(item: LibraryTask) {
  return {
    title: item.title,
    description: item.note || undefined,
    category: item.category || undefined,
    dueDate: item.dueDate ?? undefined,
    logicalTaskId: item.logicalTaskId || item.id,
    subtasks: item.subtasks,
    attachments: item.attachments,
    icon: item.icon,
  };
}

type SortMode = 'recent' | 'alpha' | 'category' | 'due';
type FilterCategory = string | 'all';
export type LibraryDueHorizon = 'all' | '10d' | '30d';

const DUE_HORIZON_DAYS: Record<Exclude<LibraryDueHorizon, 'all'>, number> = {
  '10d': 10,
  '30d': 30,
};

export function normalizeLibraryDueHorizon(
  dueHorizon: unknown,
  legacyHideFutureTasks?: unknown,
): LibraryDueHorizon {
  if (dueHorizon === 'all' || dueHorizon === '10d' || dueHorizon === '30d') {
    return dueHorizon;
  }
  return legacyHideFutureTasks === true ? '10d' : 'all';
}

export function nextLibraryDueHorizon(current: LibraryDueHorizon): LibraryDueHorizon {
  if (current === 'all') return '10d';
  if (current === '10d') return '30d';
  return 'all';
}

export function isWithinLibraryDueHorizon(
  dueDate: string | null | undefined,
  horizon: LibraryDueHorizon,
  baseDate: Date,
): boolean {
  if (horizon === 'all' || !dueDate) return true;
  return getLocalDayDiff(dueDate, baseDate) <= DUE_HORIZON_DAYS[horizon];
}

interface FilterState {
  category: FilterCategory;
  urgency: TaskUrgency | 'all';
  hasDueDate: boolean | null; // null = no filter
}

interface LibraryState {
  items: LibraryTask[];
  categories: CategoryDef[];
  panelOpen: boolean;
  sidebarMode: boolean;
  showDetails: boolean;
  dueHorizon: LibraryDueHorizon;
  reopenAfterCarryDrop: boolean;
  sortMode: SortMode;
  filters: FilterState;

  // Legacy compat
  filterCategory: FilterCategory;

  /** Id of a library item currently open in the edit modal (used when the
   *  modal is triggered from outside the LibraryPanel, e.g. clicking a
   *  completed library-item block on the timeline). */
  editingItemId: string | null;
  setEditingItemId: (id: string | null) => void;

  setPanelOpen: (open: boolean) => void;
  setSidebarMode: (mode: boolean) => void;
  setShowDetails: (show: boolean) => void;
  setDueHorizon: (horizon: LibraryDueHorizon) => void;
  setReopenAfterCarryDrop: (v: boolean) => void;
  setSortMode: (mode: SortMode) => void;
  setFilterCategory: (cat: FilterCategory) => void;
  setFilter: (patch: Partial<FilterState>) => void;
  addItem: (title: string, category?: LibraryCategory, dueDate?: string | null) => string;
  updateItem: (id: string, updates: Partial<Pick<LibraryTask, 'title' | 'note' | 'category' | 'defaultDuration' | 'isUrgent' | 'isImportant' | 'dueDate' | 'logicalTaskId' | 'subtasks' | 'attachments' | 'icon'>>) => void;
  /** Hide a task until a day (null shows it now). Clamped to its due date. */
  setHiddenUntil: (id: string, day: string | null) => void;
  /** Hidden tasks under the current filters, soonest return first. */
  getHiddenItems: () => LibraryTask[];
  /** Whether the account's database can store Hide until (set by sync after load). */
  hideAvailable: boolean;
  deleteItem: (id: string) => void;
  completeItem: (id: string) => void;
  uncompleteItem: (id: string) => void;
  setItemCompletedAt: (id: string, iso: string) => void;
  removeItem: (id: string) => void;
  addFromSchedule: (source: LibraryDraft | string, duration?: number) => string;
  getFilteredItems: () => LibraryTask[];
  addCategory: (name: string, customValue?: string) => void;
  removeCategory: (value: string) => void;
  renameCategory: (value: string, newLabel: string) => void;
  renameCategoryLabel: (value: string, newLabel: string) => boolean;
  reorderCategory: (value: string, direction: 'left' | 'right') => void;
  moveCategory: (fromValue: string, toValue: string) => void;
  reparentTag: (tagValue: string, newParent: string | null) => void;
  setCategoryIcon: (value: string, icon: string | null) => void;
  archiveCategory: (value: string) => void;
  unarchiveCategory: (value: string) => void;
}

const generateId = () => crypto.randomUUID();

/** The Library's tag, urgency and due-date filters. */
function applyFilters(list: LibraryTask[], filters: FilterState): LibraryTask[] {
  let filtered = list;
  if (filters.category === 'none') {
    filtered = filtered.filter((i) => !i.category);
  } else if (filters.category === WORK_FILTER) {
    const work = workTagSource?.() ?? new Set<string>();
    filtered = filtered.filter((i) => !!i.category && work.has(i.category));
  } else if (filters.category !== 'all') {
    // Include subtags: if filtering by "work", also show "work/design"
    filtered = filtered.filter((i) =>
      i.category === filters.category ||
      (i.category && i.category.startsWith(filters.category + '/'))
    );
  }
  if (filters.urgency === 'urgent') {
    filtered = filtered.filter((i) => i.isUrgent);
  } else if (filters.urgency === 'important') {
    filtered = filtered.filter((i) => i.isImportant);
  }
  if (filters.hasDueDate === true) {
    filtered = filtered.filter((i) => i.dueDate);
  } else if (filters.hasDueDate === false) {
    filtered = filtered.filter((i) => !i.dueDate);
  }
  return filtered;
}

/** Apply a Hide until day (or keep the current one), clamped to the due date; drops the field when visible. */
function withHiddenUntil(item: LibraryTask, day: string | null | undefined): LibraryTask {
  const next = { ...item };
  const hiddenUntil = normalizeHiddenUntil(day, next.dueDate);
  if (hiddenUntil) next.hiddenUntil = hiddenUntil;
  else delete next.hiddenUntil;
  return next;
}

/** The Library's Work filter: every tag in the virtual Work folder, subtags included. */
export const WORK_FILTER = '__work';
let workTagSource: (() => Set<string>) | null = null;
export function setWorkTagSource(source: () => Set<string>) { workTagSource = source; }

const normalizeCategoryValue = (value: string) => value.trim().toLowerCase().replace(/\s+/g, '-');

const humanizeCategoryValue = (value: string) => {
  const humanizePart = (part: string) =>
    part.split('-').filter(Boolean).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
  if (value.includes('/')) {
    const parts = value.split('/');
    return parts.map(humanizePart).join(' / ');
  }
  return humanizePart(value);
};

const mergeCategories = (items: LibraryTask[], categories: CategoryDef[]) => {
  const map = new Map<string, CategoryDef>();

  categories.forEach((category) => {
    const value = normalizeCategoryValue(category.value || '');
    if (!value) return;
    map.set(value, {
      value,
      label: category.label?.trim() || humanizeCategoryValue(value),
      archived: category.archived ?? false,
      icon: category.icon || undefined,
    });
  });

  items.forEach((item) => {
    const value = normalizeCategoryValue(item.category || '');
    if (!value || map.has(value)) return;
    map.set(value, { value, label: humanizeCategoryValue(value) });
  });

  return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
};

export const useLibraryStore = create<LibraryState>()(
  persist(
    (set, get) => ({
      items: [],
      categories: [],
      panelOpen: false,
      sidebarMode: false,
      showDetails: false,
      dueHorizon: 'all',
      hideAvailable: false,
      reopenAfterCarryDrop: false,
      sortMode: 'due',
      filterCategory: 'all',
      filters: {
        category: 'all',
        urgency: 'all',
        hasDueDate: null,
      },

      setPanelOpen: (open) => set({ panelOpen: open }),
      setSidebarMode: (mode) => set({ sidebarMode: mode }),
      setShowDetails: (show) => set({ showDetails: show }),
      setDueHorizon: (dueHorizon) => set({ dueHorizon }),
      setReopenAfterCarryDrop: (v) => set({ reopenAfterCarryDrop: v }),
      setSortMode: (mode) => set({ sortMode: mode }),
      editingItemId: null,
      setEditingItemId: (id) => set({ editingItemId: id }),
      setFilterCategory: (cat) => set((s) => ({
        filterCategory: cat,
        filters: { ...s.filters, category: cat },
      })),
      setFilter: (patch) => set((s) => ({
        filters: { ...s.filters, ...patch },
        filterCategory: patch.category ?? s.filters.category,
      })),

      addItem: (title, category = '', dueDate = null) => {
        const id = generateId();
        set((s) => ({
          items: [
            {
              id,
              title,
              note: '',
              category: normalizeCategoryValue(category),
              defaultDuration: 30,
              createdAt: new Date().toISOString(),
              isUrgent: false,
              isImportant: false,
              dueDate: dueDate || null,
              subtasks: [],
            },
            ...s.items,
          ],
        }));
        return id;
      },

      updateItem: (id, updates) =>
        set((s) => ({
          items: s.items.map((i) => (i.id === id ? withHiddenUntil({
            ...i,
            ...updates,
            category: updates.category !== undefined ? normalizeCategoryValue(updates.category) : i.category,
          }, i.hiddenUntil) : i)),
          categories: mergeCategories(
            s.items.map((i) => (i.id === id ? {
              ...i,
              ...updates,
              category: updates.category !== undefined ? normalizeCategoryValue(updates.category) : i.category,
            } : i)),
            s.categories
          ),
        })),

      deleteItem: (id) =>
        set((s) => ({
          items: s.items.map((i) =>
            i.id === id ? { ...i, deletedAt: new Date().toISOString() } : i
          ),
        })),

      completeItem: (id) =>
        set((s) => ({
          items: s.items.map((i) =>
            i.id === id ? { ...i, completed: true, completedAt: new Date().toISOString() } : i
          ),
        })),

      uncompleteItem: (id) =>
        set((s) => ({
          items: s.items.map((i) =>
            i.id === id ? { ...i, completed: false, completedAt: null, deletedAt: null } : i
          ),
        })),

      // Reschedule a completed library item by rewriting its completedAt.
      // Used when the user drags a completed library-item block on the
      // timeline to a new time — the library item is the source of truth
      // for its display slot, so we move it directly.
      setItemCompletedAt: (id, iso) =>
        set((s) => ({
          items: s.items.map((i) =>
            i.id === id && i.completed ? { ...i, completedAt: iso } : i
          ),
        })),

      // SAFETY: never hard-removes the row — soft-deletes via `deletedAt`
      // so the server row is preserved (and the DB trigger blocks hard
      // deletes anyway). `getFilteredItems` already hides items with
      // `deletedAt`, so behavior is preserved.
      removeItem: (id) =>
        set((s) => ({
          items: s.items.map((i) =>
            i.id === id ? { ...i, deletedAt: new Date().toISOString() } : i
          ),
        })),

      setHiddenUntil: (id, day) =>
        set((s) => ({ items: s.items.map((i) => (i.id === id ? withHiddenUntil(i, day) : i)) })),

      getHiddenItems: () => {
        const { items, filters } = get();
        const today = new Date();
        return applyFilters(items.filter((i) => !i.completed && !i.deletedAt && isHiddenFromLibrary(i, today)), filters)
          .sort((a, b) => (a.hiddenUntil! < b.hiddenUntil! ? -1 : a.hiddenUntil! > b.hiddenUntil! ? 1 : a.title.localeCompare(b.title)));
      },

      addFromSchedule: (source, duration = 30) => {
        const draft = typeof source === 'string' ? { title: source } : source;
        // Whitelist persisted fields so prompt anchors and callbacks stay out of storage.
        const item: LibraryTask = {
          id: generateId(),
          title: draft.title,
          note: draft.note ?? '',
          category: normalizeCategoryValue(draft.category || ''),
          defaultDuration: draft.duration ?? duration,
          createdAt: new Date().toISOString(),
          isUrgent: draft.isUrgent ?? false,
          isImportant: draft.isImportant ?? false,
          dueDate: draft.dueDate ?? null,
          logicalTaskId: draft.logicalTaskId,
          subtasks: draft.subtasks ?? [],
          attachments: draft.attachments,
          icon: draft.icon,
        };
        const hiddenUntil = normalizeHiddenUntil(draft.hiddenUntil, item.dueDate);
        if (hiddenUntil) item.hiddenUntil = hiddenUntil;
        set((s) => {
          const items = [item, ...s.items];
          return { items, categories: mergeCategories(items, s.categories) };
        });
        return item.id;
      },

      getFilteredItems: () => {
        const { items, sortMode, filters } = get();
        // Hidden tasks (Hide until) stay out of the Library and its previews until their day.
        const today = new Date();
        let filtered = applyFilters(items.filter((i) => !i.completed && !i.deletedAt && !isHiddenFromLibrary(i, today)), filters);

        switch (sortMode) {
          case 'alpha':
            filtered = [...filtered].sort((a, b) => a.title.localeCompare(b.title));
            break;
          case 'category':
            filtered = [...filtered].sort((a, b) => (a.category || '').localeCompare(b.category || ''));
            break;
          case 'due':
            filtered = [...filtered].sort((a, b) => {
              if (!a.dueDate && !b.dueDate) return 0;
              if (!a.dueDate) return 1;
              if (!b.dueDate) return -1;
              return a.dueDate.localeCompare(b.dueDate);
            });
            break;
          case 'recent':
          default:
            break;
        }
        return filtered;
      },

      addCategory: (name, customValue) => {
        const trimmed = name.trim();
        const value = customValue || normalizeCategoryValue(trimmed);
        set((s) => {
          if (!value || s.categories.some(c => c.value === value)) return s;
          return { categories: mergeCategories(s.items, [...s.categories, { value, label: trimmed }]) };
        });
      },

      // SAFETY: archives the category instead of removing it. The server row
      // is preserved (and the DB trigger blocks hard deletes). UI surfaces
      // already filter archived categories out of the active list.
      removeCategory: (value) => {
        set((s) => {
          const nextItems = s.items.map(i => i.category === value ? { ...i, category: '' } : i);
          const nextCats = s.categories.map(c =>
            c.value === value || c.value.startsWith(value + '/')
              ? { ...c, archived: true }
              : c
          );
          return {
            categories: mergeCategories(nextItems, nextCats),
            items: nextItems,
          };
        });
      },

      // Project names are display labels, not billing/task identifiers.
      renameCategoryLabel: (value, newLabel) => {
        const trimmed = newLabel.trim();
        const { categories } = get();
        const cat = categories.find(c => c.value === value);
        if (!cat || !trimmed || trimmed.includes('/')) return false;
        const depth = value.split('/').length - 1;
        const parent = value.split('/').slice(0, -1).join('/');
        if (categories.some(c => c.value !== value
          && c.value.split('/').slice(0, -1).join('/') === parent
          && c.label.split(' / ').pop()?.trim().toLowerCase() === trimmed.toLowerCase())) return false;
        set(s => ({
          categories: s.categories.map(c => {
            if (c.value !== value && !c.value.startsWith(value + '/')) return c;
            const parts = c.label.split(' / ');
            // Legacy leaf-only labels need no parent prefix rewritten.
            if (c.value === value) parts[parts.length - 1] = trimmed;
            else if (parts.length === c.value.split('/').length) parts[depth] = trimmed;
            return { ...c, label: parts.join(' / ') };
          }).sort((a, b) => a.label.localeCompare(b.label)),
        }));
        return true;
      },

      renameCategory: (value, newLabel) => {
        set((s) => {
          const trimmed = newLabel.trim();
          if (!trimmed) return s;
          const cat = s.categories.find(c => c.value === value);
          if (!cat) return s;

          // Compute new value: replace only the leaf slug, keep parent path.
          const segments = value.split('/');
          const newLeafSlug = normalizeCategoryValue(trimmed);
          if (!newLeafSlug) return s;
          segments[segments.length - 1] = newLeafSlug;
          const newValue = segments.join('/');

          // Compute new full label: replace the leaf label segment only.
          const labelParts = cat.label.split(' / ');
          labelParts[labelParts.length - 1] = trimmed;
          const computedNewLabel = labelParts.join(' / ');

          // If value isn't changing, just update the label.
          if (newValue === value) {
            return {
              categories: mergeCategories(
                s.items,
                s.categories.map(c => c.value === value ? { ...c, label: computedNewLabel } : c)
              ),
            };
          }

          // Conflict guard — refuse if new value already exists.
          if (s.categories.some(c => c.value === newValue)) return s;

          // Rename this category + cascade to subtag values + their labels' parent prefix.
          const updatedCats = s.categories.map(c => {
            if (c.value === value) {
              return { ...c, value: newValue, label: computedNewLabel };
            }
            if (c.value.startsWith(value + '/')) {
              const childNewValue = newValue + c.value.slice(value.length);
              const childLabelParts = c.label.split(' / ');
              // Replace the segment at the same depth as the renamed parent.
              const depth = value.split('/').length - 1;
              if (childLabelParts[depth]) {
                childLabelParts[depth] = trimmed;
              }
              return { ...c, value: childNewValue, label: childLabelParts.join(' / ') };
            }
            return c;
          });

          // Update items that reference the old value or its children.
          const updatedItems = s.items.map(i => {
            if (i.category === value) return { ...i, category: newValue };
            if (i.category && i.category.startsWith(value + '/')) {
              return { ...i, category: newValue + i.category.slice(value.length) };
            }
            return i;
          });

          return {
            categories: mergeCategories(updatedItems, updatedCats),
            items: updatedItems,
          };
        });

        // Also cascade-rename in the task store (scheduled tasks).
        try {
          const cat = useLibraryStore.getState().categories.find(c => c.value === value);
          // After the set above, the old `value` no longer exists; recompute newValue here.
          const segments = value.split('/');
          const newLeafSlug = normalizeCategoryValue(newLabel.trim());
          if (!newLeafSlug) return;
          segments[segments.length - 1] = newLeafSlug;
          const newValue = segments.join('/');
          if (newValue === value) return;

          import('@/store/taskStore').then(({ useTaskStore }) => {
            useTaskStore.setState(ts => ({
              tasks: ts.tasks.map(t => {
                if (t.category === value) return { ...t, category: newValue };
                if (t.category && t.category.startsWith(value + '/')) {
                  return { ...t, category: newValue + t.category.slice(value.length) };
                }
                return t;
              }),
            }));
          });
        } catch (_) {}
      },

      reorderCategory: (value, direction) => {
        set((s) => {
          const cats = [...s.categories];
          const idx = cats.findIndex(c => c.value === value);
          if (idx < 0) return s;
          const swapIdx = direction === 'left' ? idx - 1 : idx + 1;
          if (swapIdx < 0 || swapIdx >= cats.length) return s;
          [cats[idx], cats[swapIdx]] = [cats[swapIdx], cats[idx]];
          return { categories: cats };
        });
      },

      moveCategory: (fromValue, toValue) => {
        set((s) => {
          const cats = [...s.categories];
          const fromIdx = cats.findIndex(c => c.value === fromValue);
          const toIdx = cats.findIndex(c => c.value === toValue);
          if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return s;
          const [moved] = cats.splice(fromIdx, 1);
          cats.splice(toIdx, 0, moved);
          return { categories: cats };
        });
      },

      reparentTag: (tagValue, newParent) => {
        set((s) => {
          const cat = s.categories.find(c => c.value === tagValue);
          if (!cat) return s;

          // Get the leaf segment of the tag
          const segments = tagValue.split('/');
          const leafSegment = segments[segments.length - 1];
          const leafLabel = cat.label.split(' / ').pop() || cat.label;

          // Build new value and label
          const newValue = newParent ? `${newParent}/${leafSegment}` : leafSegment;
          const parentCat = newParent ? s.categories.find(c => c.value === newParent) : null;
          const newLabel = newParent
            ? `${parentCat?.label || humanizeCategoryValue(newParent)} / ${leafLabel}`
            : leafLabel;

          if (newValue === tagValue) return s;

          // Check depth limit (max 4 segments = 3 subtag levels)
          if (newValue.split('/').length > 4) return s;

          // Also reparent any children of this tag
          const updatedCats = s.categories.map(c => {
            if (c.value === tagValue) {
              return { ...c, value: newValue, label: newLabel };
            }
            if (c.value.startsWith(tagValue + '/')) {
              const suffix = c.value.slice(tagValue.length);
              const labelSuffix = c.label.includes(' / ')
                ? c.label.slice(c.label.indexOf(' / ', cat.label.length > 0 ? cat.label.lastIndexOf(' / ') : 0))
                : '';
              const childNewValue = newValue + suffix;
              // Rebuild label from new value
              const childNewLabel = childNewValue.split('/').map(seg =>
                seg.split('-').filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
              ).join(' / ');
              return { ...c, value: childNewValue, label: childNewLabel };
            }
            return c;
          });

          // Update items that used the old tag or its children
          const updatedItems = s.items.map(item => {
            if (item.category === tagValue) {
              return { ...item, category: newValue };
            }
            if (item.category && item.category.startsWith(tagValue + '/')) {
              return { ...item, category: newValue + item.category.slice(tagValue.length) };
            }
            return item;
          });

          return {
            categories: mergeCategories(updatedItems, updatedCats),
            items: updatedItems,
          };
        });
      },

      archiveCategory: (value) => {
        set((s) => ({
          categories: s.categories.map(c =>
            c.value === value || c.value.startsWith(value + '/')
              ? { ...c, archived: true }
              : c
          ),
        }));
      },

      setCategoryIcon: (value, icon) => {
        set((s) => ({
          categories: s.categories.map(c =>
            c.value === value ? { ...c, icon: icon || undefined } : c
          ),
        }));
      },

      unarchiveCategory: (value) => {
        set((s) => ({
          categories: s.categories.map(c => {
            // Unarchive the tag itself + all ancestors so it's reachable in the tree
            if (c.value === value) return { ...c, archived: false };
            if (value.startsWith(c.value + '/')) return { ...c, archived: false };
            return c;
          }),
        }));
      },

    }),
    {
      name: 'do-library-store', storage: createJSONStorage(() => accountCacheStorage),
      partialize: (state) => ({ items: state.items, categories: state.categories,
        sidebarMode: state.sidebarMode, showDetails: state.showDetails, dueHorizon: state.dueHorizon, sortMode: state.sortMode, filters: state.filters,
        filterCategory: state.filterCategory }),
      merge: (persisted: any, current: any) => {
        const dueHorizon = normalizeLibraryDueHorizon(persisted?.dueHorizon, persisted?.hideFutureTasks);
        const merged = { ...current, ...persisted, dueHorizon, panelOpen: false, editingItemId: null, reopenAfterCarryDrop: false };
        delete merged.hideFutureTasks;
        // Ensure new fields exist on old items
        if (merged.items) {
          merged.items = merged.items.map((i: any) => ({
            isUrgent: i.isUrgent ?? (i.urgency === 'urgent'),
            isImportant: i.isImportant ?? (i.urgency === 'important'),
            dueDate: i.dueDate ?? null,
            subtasks: i.subtasks ?? [],
            ...i,
            category: i.category === 'uncategorized' ? '' : normalizeCategoryValue(i.category || ''),
          }));
        }
        if (!merged.filters) {
          merged.filters = { category: merged.filterCategory || 'all', urgency: 'all', hasDueDate: null };
        }
        merged.categories = mergeCategories(merged.items || [], merged.categories || []);
        return merged;
      },
    }
  )
);
