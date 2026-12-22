import { Capacitor, registerPlugin } from '@capacitor/core';
import { isElectron } from '@/utils/nativePlatform';
import { useTaskStore } from '@/store/taskStore';
import { useLibraryStore, type LibraryTask } from '@/store/libraryStore';
import { captureTitle, suggestTitle, useTitlePreference, localConversationTitle } from './taskTitle';

interface NativeTitles {
  shorten(options: { text: string }): Promise<{ title?: string }>;
}
let ios: NativeTitles | undefined;
const sample = import.meta.env.DEV && import.meta.env.MODE === 'sample';
declare global {
  interface Window {
    shortenTaskTitle?: (text: string) => Promise<string | undefined>;
    taskTitleModelStatus?: () => Promise<'available' | 'unavailable'>;
  }
}

export async function macTitleAvailability(): Promise<'available' | 'unavailable' | 'unknown'> {
  if (!window.shortenTaskTitle) return 'unavailable';
  if (!window.taskTitleModelStatus) return 'unknown';
  try { return await window.taskTitleModelStatus(); }
  catch { return 'unavailable'; }
}

export async function onDevice(text: string) {
  try {
    if (Capacitor.getPlatform() === 'ios') {
      ios ??= registerPlugin<NativeTitles>('TaskTitles');
      return (await ios.shorten({ text })).title;
    }
    if (Capacitor.getPlatform() === 'electron' || isElectron()) {
      try {
        const result = await window.shortenTaskTitle?.(text);
        if (result?.trim()) return result;
      } catch { /* Fall back to narrow offline rules, never a cloud service. */ }
      return localConversationTitle(text);
    }
    {
      const { shortenWithBrowserModel } = await import('@/lib/browserTitleModel');
      const suggestion = await shortenWithBrowserModel(text);
      if (sample) console.log(`[TitleAI] model: ${JSON.stringify(text)} -> ${JSON.stringify(suggestion ?? '')}`);
      return suggestion;
    }
  } catch (err) {
    if (sample) console.warn('[TitleAI] error shortening:', err);
    // Older clients and unavailable models simply keep the original title.
    return undefined;
  }
}

export function taskTitleFields(input: string, description = '') {
  const result = captureTitle(input, description);
  return { title: result.title, description: result.details || undefined };
}

export function libraryTitleFields(input: string, note = '') {
  const result = captureTitle(input, note);
  return { title: result.title, note: result.details };
}

const logCapture = (kind: string, details: Record<string, unknown>) => {
  if (sample) console.log(`[TitleAI] ${kind}: ${JSON.stringify(details)}`);
};

// Zustand replaces objects on update. Identity protects a manual edit, even
// if the user changed the title back, and rejects deletes or sync replacements.
export async function finishTaskCapture(id: string) {
  const find = () => useTaskStore.getState().tasks.find(t => t.id === id);
  const saved = find();
  if (!saved || saved.recurrence || saved.type !== 'one-time') return;
  const result = await suggestTitle(
    saved.title,
    saved.description ?? '',
    onDevice,
    true,
    (reason, raw) => logCapture('skipped', { surface: 'task', title: saved.title, reason, raw }),
  );
  const store = useTaskStore.getState();
  if (result && useTitlePreference.getState().enabled && store.editingTaskId !== id && find() === saved) {
    logCapture('shortened', { surface: 'task', from: saved.title, to: result.title });
    store.updateTask(id, { title: result.title, description: result.details });
  }
}

// LibraryPanel also has a local editor that holds unsaved drafts.
const opened = new WeakSet<LibraryTask>();
export function editingLibraryItem(item: LibraryTask) {
  opened.add(item);
  return item;
}

export async function finishLibraryCapture(id: string) {
  const find = () => useLibraryStore.getState().items.find(item => item.id === id);
  const saved = find();
  if (!saved) return;
  const result = await suggestTitle(
    saved.title,
    saved.note,
    onDevice,
    true,
    (reason, raw) => logCapture('skipped', { surface: 'library', title: saved.title, reason, raw }),
  );
  const store = useLibraryStore.getState();
  if (result && useTitlePreference.getState().enabled && !opened.has(saved) && store.editingItemId !== id && find() === saved) {
    logCapture('shortened', { surface: 'library', from: saved.title, to: result.title });
    store.updateItem(id, { title: result.title, note: result.details });
  }
}
