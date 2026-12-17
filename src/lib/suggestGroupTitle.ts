import type { CategoryDef } from '@/store/libraryStore';
import type { Task } from '@/store/taskStore';
import { timeToMinutes } from '@/hooks/useCurrentTime';

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'to', 'for', 'with', 'of', 'in', 'on', 'at', 'by', 'from',
  'and', 'or', 'is', 'are', 'be', 'my', 'our', 'your', 'this', 'that', 'it',
  'task', 'tasks', 'item', 'items', 'block', 'new', 'do', 'get', 'make', 'send',
]);

const THEME_BUCKETS: { label: string; words: Set<string> }[] = [
  {
    label: 'Follow-ups',
    words: new Set(['call', 'calls', 'phone', 'text', 'email', 'emails', 'reply', 'replies', 'dm', 'message', 'messages', 'followup', 'followups', 'ping']),
  },
  {
    label: 'Admin',
    words: new Set(['invoice', 'invoices', 'receipt', 'receipts', 'bill', 'bills', 'billing', 'tax', 'taxes', 'budget', 'expense', 'expenses', 'pay', 'bank', 'paperwork', 'form', 'forms', 'admin', 'submit', 'file']),
  },
  {
    label: 'Edit pass',
    words: new Set(['edit', 'edits', 'cut', 'rough', 'grade', 'color', 'render', 'export', 'audio', 'sound', 'mix', 'selects', 'footage']),
  },
  {
    label: 'Errands',
    words: new Set(['water', 'clean', 'tidy', 'laundry', 'grocery', 'groceries', 'shop', 'order', 'pickup', 'dropoff', 'package', 'mail', 'errand', 'errands', 'dishes', 'trash']),
  },
  {
    label: 'Study block',
    words: new Set(['study', 'read', 'reading', 'review', 'notes', 'chapter', 'lecture', 'homework', 'practice', 'quiz', 'flashcards']),
  },
  {
    label: 'Prep block',
    words: new Set(['plan', 'prep', 'prepare', 'pack', 'schedule', 'outline', 'organize']),
  },
];

function tokenizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9'\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^['-]+|['-]+$/g, ''))
    .filter(Boolean);
}

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function timeOfDayFallback(time?: string): string {
  if (!time) return 'Task block';
  const mins = timeToMinutes(time);
  if (mins < 12 * 60) return 'Morning task block';
  if (mins < 17 * 60) return 'Afternoon task block';
  return 'Evening task block';
}

/**
 * Suggest a short, readable Group label from member tasks' tags, themes,
 * shared keywords, or time of day. Pure and synchronous for instant UI pre-fill.
 */
export function suggestGroupTitle({
  tasks,
  categories = [],
  time,
}: {
  tasks: Pick<Task, 'title' | 'category' | 'time'>[];
  categories?: Pick<CategoryDef, 'value' | 'label'>[];
  time?: string;
}): string {
  const effectiveTime = time ?? tasks[0]?.time;

  // 1. Shared non-empty tag/category across all tasks
  const cats = tasks.map((t) => t.category || '').filter(Boolean);
  if (tasks.length > 0 && cats.length === tasks.length && new Set(cats).size === 1) {
    const rawCat = cats[0];
    const def = categories.find((c) => c.value === rawCat);
    const label = (def?.label ?? rawCat).split('/').pop()?.trim() || rawCat;
    const clean = capitalize(label);
    return /block$/i.test(clean) ? clean : `${clean} block`;
  }

  // 2. Theme match: all tasks (when >= 2) fall into the same theme bucket
  if (tasks.length >= 2) {
    const perTaskWords = tasks.map((t) => new Set(tokenizeWords(t.title)));
    for (const bucket of THEME_BUCKETS) {
      const matched = perTaskWords.filter((set) => Array.from(set).some((w) => bucket.words.has(w))).length;
      if (matched === tasks.length) {
        return bucket.label;
      }
    }

    // 3. Shared meaningful keyword appearing across multiple tasks
    const docCounts = new Map<string, number>();
    for (const wordSet of perTaskWords) {
      for (const w of wordSet) {
        if (w.length < 3 || STOP_WORDS.has(w)) continue;
        docCounts.set(w, (docCounts.get(w) ?? 0) + 1);
      }
    }
    const shared = Array.from(docCounts.entries())
      .filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length);
    if (shared.length > 0) {
      return `${capitalize(shared[0][0])} block`;
    }
  }

  // 4. Time-of-day fallback
  return timeOfDayFallback(effectiveTime);
}
