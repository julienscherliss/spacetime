import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Capacitor } from '@capacitor/core';
import { captureTitle, suggestTitle, useTitlePreference } from '@/lib/taskTitle';
import { editingLibraryItem, finishLibraryCapture, finishTaskCapture, macTitleAvailability } from '@/lib/titleCapture';
import { useLibraryStore } from '@/store/libraryStore';
import { useTaskStore, type Task } from '@/store/taskStore';
import { prepareBrowserTitleModel, resetBrowserTitleSessionForTests, shortenWithBrowserModel } from '@/lib/browserTitleModel';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

const email = 'send an email to dave about new video project';
const long = 'Prepare a detailed project budget for the upcoming marketing campaign';
const notes = 'Keep this note.\n  Keep the spacing.';

beforeEach(() => {
  resetBrowserTitleSessionForTests();
  useTitlePreference.getState().setEnabled(true);
  useLibraryStore.setState({ items: [], editingItemId: null });
  useTaskStore.setState({ tasks: [], editingTaskId: null });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete window.shortenTaskTitle;
});

it.each([
  'Add megan to Baselane:',
])('keeps %s as the saved title; lists show it unchanged', input => {
  expect(captureTitle(input).title).toBe(input);
});

it('reports Chrome model download progress and releases the setup session', async () => {
  const signal = new AbortController().signal;
  const progress = vi.fn();
  const destroy = vi.fn();
  const create = vi.fn(async (options: { signal: AbortSignal; monitor: (target: EventTarget) => void }) => {
    expect(options.signal).toBe(signal);
    const target = new EventTarget();
    options.monitor(target);
    for (const loaded of [0.5, 1]) {
      const event = new Event('downloadprogress');
      Object.defineProperty(event, 'loaded', { value: loaded });
      target.dispatchEvent(event);
    }
    return { destroy };
  });
  vi.stubGlobal('LanguageModel', { create });
  await prepareBrowserTitleModel(signal, progress);
  expect(progress.mock.calls).toEqual([[50], [100]]);
  expect(destroy).toHaveBeenCalledOnce();
});

it.each([
  [email, 'Email Dave'],
  ['Chat with Grant about Nookies', 'Chat with Grant'],
  ['Finish setting up website: google profile address', 'Set up website'],
  ['Please send Zoë an email regarding the design changes', 'Email Zoë'],
  ['phone michael chen about the new website design', 'Call Michael Chen'],
  ['send a text message to Ana about the school meeting', 'Text Ana'],
  ['Review the brief before the next client meeting', 'Review the brief'],
  ['Pickup my car at lot C', 'Pick up car'],
  ['Drop off the film at the lab', 'Drop off film'],
  ['open up a case the the DOJ', 'Open DOJ case'],
  ['File a claim with the DMV.', 'File DMV claim'],
  ['do a little bit of decorating', 'Decorating'],
])('shortens %s while retaining the full input', (input, title) => {
  expect(captureTitle(input)).toEqual({ title, details: input });
  expect(captureTitle(input, notes)).toEqual({ title, details: notes + '\n\n' + input });
  expect(captureTitle(input, input)).toEqual({ title, details: input });
});

it.each([
  'Email Dave', 'Call Dave about school', 'Call him about the graphics proposal tomorrow',
  'Call Dave and Susan about the new project', 'Call Dave about the project or wait for Monday',
  'Do not call Dave before the meeting tomorrow', 'Email Dave about that thing if we have time',
  'Call off the meeting before anyone leaves the building', 'https://example.com/what-to-do',
  'A long list of questions about the upcoming meeting',
  'go to the market with evan and jo', 'go to the market with my brother',
  'Pickup truck at lot C', 'Pick up my car and buy milk at the grocery store',
  'Open a case with someone at the office', 'Open a case with the person at the front desk',
  // Rule results longer than three words are left for the model.
  'Follow up with Tess before the team meeting', 'Please start a ticket with Apple Support',
  'do some work',
])('leaves short or ambiguous title unchanged: %s', async input => {
  const model = vi.fn();
  expect(captureTitle(input, notes)).toEqual({ title: input, details: notes });
  await suggestTitle(input, notes, model);
  expect(model).not.toHaveBeenCalled();
});

it('opts out of both rules and local generation', async () => {
  useTitlePreference.getState().setEnabled(false);
  const model = vi.fn();
  expect(captureTitle(email, notes)).toEqual({ title: email, details: notes });
  await suggestTitle(long, notes, model);
  expect(model).not.toHaveBeenCalled();
});

it('asks the local model to shorten a medium-length title the rules cannot shorten', async () => {
  const input = 'Prepare a detailed budget for the workshop';
  expect(captureTitle(input, notes)).toEqual({ title: input, details: notes });
  const model = vi.fn(async () => 'Prepare workshop budget');
  // The model may choose words from the title, but it may not reorder them.
  expect(await suggestTitle(input, notes, model)).toBeUndefined();
  model.mockResolvedValueOnce('Prepare budget');
  expect(await suggestTitle(input, notes, model)).toEqual({ title: 'Prepare budget', details: notes + '\n\n' + input });
  model.mockResolvedValueOnce('"Prepare budget."');
  expect(await suggestTitle(input, notes, model)).toEqual({ title: 'Prepare budget', details: notes + '\n\n' + input });
});

it.each([
  ['work on spacetime app', 'Work on Spacetime'],
  ['make some dinner for mia', 'Dinner for Mia'],
  ['Make some lasagna for ari', 'Lasagna for Ari'],
  ['make some cool gnomes for xmas', 'Cool gnomes for Xmas'],
  ['go golfing with all the guys', 'Go golfing with guys'],
])('can clean up shorter conversational phrases in the sample: %s', async (input, title) => {
  const model = vi.fn(async () => title);
  expect(await suggestTitle(input, '', model, true)).toEqual({ title, details: input });
});

it('keeps a short phrase when the only cut would drop an article', async () => {
  expect(await suggestTitle('make a friend at school', '', async () => 'Make friend', true)).toBeUndefined();
});

it('reports the rejection reason and raw suggestion when discarding', async () => {
  const rejected = vi.fn();
  expect(await suggestTitle(long, notes, async () => 'Prepare software', false, rejected)).toBeUndefined();
  expect(rejected).toHaveBeenCalledWith('non-verbatim-word', 'Prepare software');
});

it.each(['Prepare software', 'Budget project', 'Prepare the', 'Prepare\nproject budget', '', 'Prepare', 'Prepare project budget now'])(
  'discards ungrounded or malformed native suggestion "%s"', async result => {
    expect(await suggestTitle(long, notes, async () => result)).toBeUndefined();
  });

it.each(['untouched', 'manually edited', 'opened for editing', 'opted out', 'removed', 'unavailable', 'web'])(
  'uses a delayed suggestion only for the untouched item (%s)', async state => {
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue(state === 'web' ? 'web' : 'electron');
    const model = vi.fn(async () => {
      if (state === 'unavailable') throw new Error('unavailable');
      return 'Prepare project budget';
    });
    window.shortenTaskTitle = model;
    const id = useLibraryStore.getState().addFromSchedule({ title: long, note: notes });
    const pending = finishLibraryCapture(id);
    const saved = useLibraryStore.getState().items[0];
    expect(saved.title).toBe(long);
    if (state === 'manually edited') useLibraryStore.getState().updateItem(id, { title: 'My title' });
    if (state === 'opened for editing') editingLibraryItem(saved);
    if (state === 'opted out') useTitlePreference.getState().setEnabled(false);
    if (state === 'removed') useLibraryStore.setState({ items: [] });
    await pending;
    if (state === 'web') expect(model).not.toHaveBeenCalled();
    else expect(model).toHaveBeenCalledWith(long);
    const item = useLibraryStore.getState().items[0];
    if (state === 'removed') expect(item).toBeUndefined();
    else if (state === 'untouched') expect(item).toMatchObject({ title: 'Prepare project budget', note: notes + '\n\n' + long });
    else expect(item).toMatchObject({ title: state === 'manually edited' ? 'My title' : long, note: notes });
  });

it('protects a manual description change while the model runs', async () => {
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('electron');
  window.shortenTaskTitle = async () => 'Prepare project budget';
  const task: Task = { title: long, description: notes, type: 'one-time', date: '2026-12-15',
    id: 'new', priority: 0, originalPriority: 0, createdAt: '', completed: false, moveCount: 0 };
  useTaskStore.setState({ tasks: [task] });
  const pending = finishTaskCapture(task.id);
  useTaskStore.getState().updateTask(task.id, { description: 'Changed' });
  await pending;
  expect(useTaskStore.getState().tasks[0]).toMatchObject({ title: long, description: 'Changed' });
});

it('reuses a warmed browser model session via clone() and passes an un-aborted create signal', async () => {
  const cloneDestroy = vi.fn();
  const clonePrompt = vi.fn(async () => 'Go golfing');
  const clone = vi.fn(async () => ({ prompt: clonePrompt, destroy: cloneDestroy }));
  const baseDestroy = vi.fn();
  let createSignal: AbortSignal | undefined;
  const create = vi.fn(async (opts: { signal?: AbortSignal }) => {
    createSignal = opts.signal;
    return { prompt: vi.fn(), clone, destroy: baseDestroy };
  });
  vi.stubGlobal('LanguageModel', { availability: async () => 'available', create });

  expect(await shortenWithBrowserModel('go golfing with all the guys')).toBe('Go golfing');
  expect(await shortenWithBrowserModel('make some cool gnomes for xmas')).toBe('Go golfing');
  expect(create).toHaveBeenCalledOnce();
  expect(createSignal?.aborted).toBe(false);
  expect(clone).toHaveBeenCalledTimes(2);
  expect(cloneDestroy).toHaveBeenCalledTimes(2);
  expect(baseDestroy).not.toHaveBeenCalled();
});

it('uses Chrome on the ordinary web app and preserves original wording', async () => {
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('web');
  const prompt = vi.fn(async () => 'Poem book');
  const input = 'handwritten poem book for white elephant';
  vi.stubGlobal('LanguageModel', { availability: async () => 'available', create: async () => ({ prompt, destroy: vi.fn() }) });
  const id = useLibraryStore.getState().addFromSchedule({ title: input, note: notes });
  await finishLibraryCapture(id);
  expect(prompt).toHaveBeenCalledWith(input, expect.anything());
  expect(useLibraryStore.getState().items[0]).toMatchObject({ title: 'Poem book', note: notes + '\n\n' + input });
});

it('uses conservative local rules on a Mac without Apple Intelligence, retaining full input', async () => {
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('electron');
  expect(await macTitleAvailability()).toBe('unavailable');
  const title = 'work on spacetime app';
  const id = useLibraryStore.getState().addFromSchedule({ title, note: notes });
  await finishLibraryCapture(id);
  expect(useLibraryStore.getState().items.find(i => i.id === id)).toMatchObject({
    title: 'Work on Spacetime', note: notes + '\n\n' + title,
  });
  const other = useLibraryStore.getState().addFromSchedule({ title: long, note: notes });
  await finishLibraryCapture(other);
  expect(useLibraryStore.getState().items.find(i => i.id === other)).toMatchObject({ title: long, note: notes });
});
