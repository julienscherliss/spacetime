import { Capacitor, registerPlugin } from '@capacitor/core';
import { isElectron } from '@/utils/nativePlatform';
import { useTaskStore } from '@/store/taskStore';
import { useLibraryStore, type LibraryTask } from '@/store/libraryStore';
import { captureTitle, suggestTitle, useTitlePreference } from './taskTitle';

interface NativeTitles {
  shorten(options: { text: string }): Promise<{ title?: string }>;
}
let ios: NativeTitles | undefined;
const sample = import.meta.env.DEV && import.meta.env.MODE === 'sample';
declare global {
  interface Window { shortenTaskTitle?: (text: string) => Promise<string | undefined> }
}

async function onDevice(text: string) {
  try {
    if (Capacitor.getPlatform() === 'ios') {
      ios ??= registerPlugin<NativeTitles>('TaskTitles');
      return (await ios.shorten({ text })).title;
    }
    if (Capacitor.getPlatform() === 'electron' || isElectron()) {
      return await window.shortenTaskTitle?.(text);
    }
    if (sample) {
      const { shortenWithBrowserModel } = await import('@/sample/browserTitleModel');
      return await shortenWithBrowserModel(text);
    }
  } catch {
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

// Zustand replaces objects on update. Identity protects a manual edit, even
// if the user changed the title back, and rejects deletes or sync replacements.
export async function finishTaskCapture(id: string) {
  const find = () => useTaskStore.getState().tasks.find(t => t.id === id);
  const saved = find();
  if (!saved || saved.recurrence || saved.type !== 'one-time') return;
  const result = await suggestTitle(saved.title, saved.description ?? '', onDevice, sample);
  const store = useTaskStore.getState();
  if (result && useTitlePreference.getState().enabled && store.editingTaskId !== id && find() === saved) {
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
  const result = await suggestTitle(saved.title, saved.note, onDevice, sample);
  const store = useLibraryStore.getState();
  if (result && useTitlePreference.getState().enabled && !opened.has(saved) && store.editingItemId !== id && find() === saved) {
    store.updateItem(id, { title: result.title, note: result.details });
  }
}
