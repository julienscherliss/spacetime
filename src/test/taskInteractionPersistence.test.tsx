import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '@/store/taskStore';
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: {
  getSession: async () => ({ data: { session: null } }),
  onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
} } }));
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const date = '2026-10-05';
const task = { id: 'synthetic', title: 'Synthetic task', type: 'one-time' as const, date, time: '09:00',
  duration: 30, priority: 0 as const, originalPriority: 0 as const, completed: false,
  createdAt: '2026-10-01T00:00:00Z', moveCount: 0 };
async function fixture() {
  const { useTaskStore: store } = await import('@/store/taskStore');
  const cache = await import('@/lib/ownedDeviceCache'); cache.openVerifiedOwnedCache(A);
  store.setState({ tasks: [{ ...task }] });
  const { useTimezoneStore } = await import('@/store/timezoneStore');
  useTimezoneStore.setState({ mobilityMode: 'normal' });
  return { store, cache };
}
describe('task interactions save once and retain their semantics', () => {
  beforeEach(() => { vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }); vi.resetModules(); localStorage.clear(); vi.stubEnv('VITE_AUTH_BACKEND', 'owned');
    vi.stubEnv('VITE_SUPABASE_URL', 'https://zzoeywmurqiqticikyaf.supabase.co'); });
  afterEach(async () => { cleanup(); (await import('@/lib/ownedDeviceCache')).closeOwnedCache(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  it('avoids durable writes for transient editor/navigation state and retains view preferences', async () => {
    const { store, cache } = await fixture(); const write = vi.spyOn(Storage.prototype, 'setItem');
    store.getState().setEditingTask(task.id); store.getState().setEditingTask(null);
    store.getState().setFocusTask(task.id); store.getState().setCurrentDate('2026-10-06');
    expect(write).not.toHaveBeenCalled();
    store.getState().setViewMode('week'); expect(write).toHaveBeenCalledTimes(1);
    cache.closeOwnedCache(); cache.openVerifiedOwnedCache(A); await store.persist.rehydrate();
    expect(store.getState().viewMode).toBe('week'); expect(store.getState().editingTaskId).toBeNull();
    expect(store.getState().tasks).toHaveLength(1);
  });
  it('keeps navigation out of the durable task save path and restores layouts per account', async () => {
    const { store, cache } = await fixture();
    const write = vi.spyOn(cache.accountCacheStorage, 'setItem');
    const key = cache.OWNED_CACHE_PREFIX + A;
    const initial = localStorage.getItem(key);
    const s = store.getState();
    s.setCurrentDate('2026-10-06');
    s.setDaySubMode('list');
    s.setViewMode('week');
    s.setWeekSubMode('list');
    s.setEditingTask(task.id);
    expect(write.mock.calls.filter(([name]) => name === 'task-storage')).toHaveLength(0);
    expect(localStorage.getItem(key)).toBe(initial);
    s.updateTask(task.id, { title: 'Pending edit' });
    expect(write.mock.calls.filter(([name]) => name === 'task-storage')).toHaveLength(1);
    cache.closeOwnedCache();
    store.setState({ tasks: [], viewMode: 'day', daySubMode: 'timeline', weekSubMode: 'timeline' });
    cache.openVerifiedOwnedCache('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    await store.persist.rehydrate();
    expect(store.getState()).toMatchObject({ viewMode: 'day', daySubMode: 'timeline' });
    cache.closeOwnedCache();
    cache.openVerifiedOwnedCache(A);
    await store.persist.rehydrate();
    expect(store.getState()).toMatchObject({ viewMode: 'week', daySubMode: 'list', weekSubMode: 'list',
      tasks: [{ title: 'Pending edit' }] });
  });

  it('commits time and duration together and resolves collisions using the final duration', async () => {
    const { store } = await fixture();
    store.setState({ tasks: [{ ...task }, { ...task, id: 'occupied', time: '10:30' }] });
    const write = vi.spyOn(Storage.prototype, 'setItem');
    store.getState().reorderTask(task.id, '10:00', 45);
    expect(write).toHaveBeenCalledTimes(1);
    expect(store.getState().tasks[0]).toMatchObject({ time: '09:45', duration: 45 });
    write.mockClear(); store.getState().moveTask(task.id, '2026-10-06', '10:00', 60);
    expect(write).toHaveBeenCalledTimes(1);
    expect(store.getState().tasks[0]).toMatchObject({ date: '2026-10-06', time: '10:00', duration: 60, moveCount: 1, priority: 1 });
  });
  it('retains the calendar source link through an edit, delete and app cache rehydration', async () => {
    const { store, cache } = await fixture();
    const { convertedCalendarEventKeys, calendarEventKey } = await import('@/lib/calendarConversion');
    store.setState({ tasks: [{ ...task, sourceCalendarId: 'calendar', sourceCalendarEventId: 'event' }] });
    store.getState().moveTask(task.id, '2026-10-06', '10:00', 60);
    store.getState().deleteTask(task.id);
    cache.closeOwnedCache();
    // Closed cache cannot overwrite the saved workspace while memory is reset.
    store.setState({ tasks: [] });
    cache.openVerifiedOwnedCache(A);
    await store.persist.rehydrate();
    expect(store.getState().tasks[0]).toMatchObject({ date: '2026-10-06', archiveReason: 'deleted',
      sourceCalendarId: 'calendar', sourceCalendarEventId: 'event' });
    expect(convertedCalendarEventKeys(store.getState().tasks).has(calendarEventKey({ calendarId: 'calendar', id: 'event' }))).toBe(true);
  });
  it('keeps locked moves pending until reflection confirms the time and duration together', async () => {
    const { store, cache } = await fixture();
    store.setState({ tasks: [{ ...task, priority: 3 }] });
    const write = vi.spyOn(cache.accountCacheStorage, 'setItem');
    store.getState().reorderTask(task.id, '10:00', 45);
    const { useReflectionStore: reflection } = await import('@/store/reflectionStore');
    await waitFor(() => expect(reflection.getState().activePrompt).not.toBeNull());
    expect(store.getState().tasks[0]).toMatchObject({ time: '09:00', duration: 30 });
    expect(write.mock.calls.filter(([name]) => name === 'task-storage')).toHaveLength(0);
    const pending = reflection.getState().activePrompt!;
    store.getState().forceMoveTask(pending.taskId, pending.newDate, pending.newTime, pending.newDuration);
    expect(store.getState().tasks[0]).toMatchObject({ time: '10:00', duration: 45 });
  });
  it.each([
    [90, 'Task', '0', '# for tags'],
    [160, 'Task name', '30', '@ for due date'],
    [320, 'Task name', '60', '// for subtags'],
  ] as const)('keeps hints outside the timeline title at %i px', async (width, placeholder, count, hint) => {
    const { store } = await fixture();
    store.setState({ tasks: [] });
    localStorage.setItem('spacetime_entry_count', count);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, width, 600));
    const { TimelineColumn } = await import('@/components/TimelineColumn');
    const view = render(<TimelineColumn date={date} tasks={[]} nowMinutes={0} isToday={false} hourHeight={60} showTimeLabels={false} />);
    fireEvent.mouseDown(view.container.querySelector('[data-timeline-column]')!, { clientY: 120 });
    fireEvent.mouseUp(window, { clientY: 120 });
    const input = screen.getByRole('textbox', { name: 'Task name' });
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute('placeholder', placeholder);
    expect(input).toHaveAccessibleDescription(hint);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(store.getState().tasks).toHaveLength(0);
  });
  it.each(['tag', 'date'] as const)('creates exactly one tagged timeline task when Enter confirms a %s shortcut', async (shortcut) => {
    const { store } = await fixture();
    store.setState({ tasks: [] });
    const { useLibraryStore } = await import('@/store/libraryStore');
    useLibraryStore.setState({ categories: [{ value: 'work', label: 'Work' }] });
    const { TimelineColumn } = await import('@/components/TimelineColumn');
    function Timeline() { const tasks = store(state => state.tasks); return <TimelineColumn date={date} tasks={tasks} nowMinutes={0} isToday={false} hourHeight={60}/>; }
    const view = render(<Timeline/>);
    const column = view.container.querySelector('[data-timeline-column]')!;
    fireEvent.mouseDown(column, { clientY: 120 });
    fireEvent.mouseUp(window, { clientY: 120 });
    const title = screen.getByPlaceholderText(/^Task name/);
    fireEvent.change(title, { target: { value: 'Plan the shoot #work' } });
    if (shortcut === 'date') {
      fireEvent.keyDown(title, { key: 'Tab' });
      fireEvent.change(title, { target: { value: 'Plan the shoot @tomorrow' } });
    }
    await act(async () => {
      fireEvent.keyDown(title, { key: 'Enter' });
      await new Promise(resolve => setTimeout(resolve, 10));
    });
    expect(store.getState().tasks).toHaveLength(1);
    expect(store.getState().tasks[0]).toMatchObject({ title: 'Plan the shoot', category: 'work' });
    if (shortcut === 'date') expect(store.getState().tasks[0].dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
  it.each([
    ['Enter', 'Go to the market with Evan'],
    ['blur', 'Go to the market with Evan.'],
  ])('shortens tasks created directly on the timeline on %s', async (method, text) => {
    const { store } = await fixture();
    store.setState({ tasks: [] });
    const { TimelineColumn } = await import('@/components/TimelineColumn');
    const view = render(<TimelineColumn date={date} tasks={[]} nowMinutes={0} isToday={false} hourHeight={60} />);
    const column = view.container.querySelector('[data-timeline-column]')!;
    fireEvent.mouseDown(column, { clientY: 120 });
    fireEvent.mouseUp(window, { clientY: 120 });
    const input = screen.getByPlaceholderText(/^Task name/);
    expect(view.container.querySelector('[data-timeline-new-task] .paper-create-box')).not.toBeNull();
    expect(view.container.querySelector('[data-timeline-new-task] .paper-create-meta')).toBeNull();
    expect(input.classList.contains('paper-create-title')).toBe(true);
    fireEvent.change(input, { target: { value: text } });
    if (method === 'Enter') fireEvent.keyDown(input, { key: 'Enter' });
    else fireEvent.blur(input);
    expect(store.getState().tasks).toHaveLength(1);
    expect(store.getState().tasks[0]).toMatchObject({ title: 'Market with Evan', description: text });
  });
  it('updates inline timeline create box height and slot from plain-English time without showing static time metadata', async () => {
    const { store } = await fixture();
    store.setState({ tasks: [] });
    const { TimelineColumn } = await import('@/components/TimelineColumn');
    const view = render(<TimelineColumn date={date} tasks={[]} nowMinutes={0} isToday={false} hourHeight={60} />);
    const column = view.container.querySelector('[data-timeline-column]')!;
    fireEvent.mouseDown(column, { clientY: 60 });
    fireEvent.mouseUp(window, { clientY: 60 });
    const boxWrap = view.container.querySelector('[data-timeline-new-task]') as HTMLElement;
    expect(boxWrap.querySelector('.paper-create-meta')).toBeNull();
    expect(boxWrap.style.minHeight).toBe('32px');

    const input = screen.getByPlaceholderText(/^Task name/);
    fireEvent.change(input, { target: { value: 'Coffee at 10am for 90 minutes' } });
    expect(boxWrap.style.minHeight).toBe('90px');
    expect(boxWrap.style.top).toBe('180px'); // 10 AM, three hours after the 7 AM default.
  });
  it('requests timeline zoom immediately when creating a 15-minute task via click or natural duration', async () => {
    const { store } = await fixture();
    store.setState({ tasks: [] });
    const { TimelineColumn } = await import('@/components/TimelineColumn');
    const onZoomToSlot = vi.fn();
    const view = render(<TimelineColumn date={date} tasks={[]} nowMinutes={0} isToday={false} hourHeight={60} onZoomToSlot={onZoomToSlot} />);
    const column = view.container.querySelector('[data-timeline-column]')!;
    // Click on empty slot creates a 15-minute slot and triggers immediate zoom
    fireEvent.mouseDown(column, { clientY: 60 });
    fireEvent.mouseUp(window, { clientY: 60 });
    expect(onZoomToSlot).toHaveBeenCalledTimes(1);
    expect(onZoomToSlot).toHaveBeenCalledWith('08:00', 15);

    // Drag >=30m does not zoom initially, but typing "15m" zooms immediately
    fireEvent.keyDown(screen.getByPlaceholderText(/^Task name/), { key: 'Escape' });
    onZoomToSlot.mockClear();
    fireEvent.mouseDown(column, { clientY: 60 });
    fireEvent.mouseMove(window, { clientY: 120 });
    fireEvent.mouseUp(window, { clientY: 120 });
    expect(onZoomToSlot).not.toHaveBeenCalled();
    fireEvent.change(screen.getByPlaceholderText(/^Task name/), { target: { value: 'Quick check for 15m' } });
    expect(onZoomToSlot).toHaveBeenCalledTimes(1);
    expect(onZoomToSlot).toHaveBeenCalledWith('08:00', 15);
  });
  it('previews resize movement without saving until release', async () => {
    const { store, cache } = await fixture();
    const { TimelineColumn } = await import('@/components/TimelineColumn');
    function Timeline() { const tasks = store(state => state.tasks); return <TimelineColumn date={date} tasks={tasks} nowMinutes={0} isToday={false} hourHeight={60}/>; }
    const view = render(<Timeline/>);
    const handle = view.container.querySelector('[data-task-block] .bottom-0.cursor-ns-resize');
    expect(handle).not.toBeNull();
    const write = vi.spyOn(cache.accountCacheStorage, 'setItem');
    fireEvent.mouseDown(handle!, { clientY: 100 });
    fireEvent.mouseMove(window, { clientY: 115 }); fireEvent.mouseMove(window, { clientY: 128 });
    expect(store.getState().tasks[0].duration).toBe(30);
    expect(write).not.toHaveBeenCalled();
    // The actual block grows while runtime data remains uncommitted.
    const block = view.container.querySelector<HTMLElement>('[data-task-block]')!;
    expect(block.style.height).toBe('58px');
    fireEvent.mouseUp(window);
    expect(block.style.height).toBe('60px');
    expect(store.getState().tasks[0].duration).toBe(60);
    expect(write.mock.calls.filter(([name]) => name === 'task-storage')).toHaveLength(1);
    await act(async () => { await store.persist.rehydrate(); });
    expect(store.getState().tasks[0].duration).toBe(60);
  });
  it('marks overdue scheduled blocks on the timeline and excludes completed or upcoming tasks', async () => {
    await fixture();
    const { TimelineColumn } = await import('@/components/TimelineColumn');
    const { getTodayInTz, useTimezoneStore } = await import('@/store/timezoneStore');
    const today = getTodayInTz(useTimezoneStore.getState().timezone);
    // A complete Task, as the store holds it: one-time, never moved, priority unchanged.
    const makeTask = (id: string, taskDate: string, time: string, duration: number, completed = false): Task => ({
      id,
      title: `Task ${id}`,
      date: taskDate,
      time,
      duration,
      type: 'one-time',
      priority: 0,
      originalPriority: 0,
      moveCount: 0,
      category: 'work',
      completed,
      createdAt: '2026-01-01T00:00:00.000Z',
    });

    const todayView = render(
      <TimelineColumn
        date={today}
        tasks={[
          makeTask('overdue', today, '09:00', 30, false),
          makeTask('done', today, '08:00', 30, true),
          makeTask('active', today, '09:15', 30, false),
        ]}
        nowMinutes={9 * 60 + 30}
        isToday
        hourHeight={60}
      />,
    );
    const blocks = Array.from(todayView.container.querySelectorAll('[data-task-block]'));
    expect(blocks.find((el) => el.textContent?.includes('Task overdue'))?.getAttribute('data-overdue')).toBe('true');
    expect(blocks.find((el) => el.textContent?.includes('Task active'))?.getAttribute('data-overdue')).toBeNull();
    expect(blocks.find((el) => el.textContent?.includes('Task done'))?.getAttribute('data-overdue')).toBeNull();

    const pastView = render(
      <TimelineColumn
        date="2020-01-01"
        tasks={[makeTask('past', '2020-01-01', '14:00', 30, false)]}
        nowMinutes={0}
        isToday={false}
        hourHeight={60}
      />,
    );
    expect(pastView.container.querySelector('[data-task-block]')?.getAttribute('data-overdue')).toBe('true');
  });
  it('renders Groups collapsed when zoomed out and expands children inline when zoomed in', async () => {
    const { store } = await fixture();
    store.setState({ tasks: [] });
    const a = store.getState().addTask({ title: 'Call Dave', date, time: '09:00', duration: 15, priority: 0, type: 'one-time' });
    const b = store.getState().addTask({ title: 'Send invoice', date, time: '09:15', duration: 15, priority: 0, type: 'one-time' });
    const groupId = store.getState().createGroupFromTasks([a, b], 'Morning admin')!;
    const { TimelineColumn } = await import('@/components/TimelineColumn');

    const groupOnly = () => store.getState().tasks.filter((t) => t.date === date && !t.groupId);
    const onZoomToSlot = vi.fn();
    const zoomedOut = render(
      <TimelineColumn date={date} tasks={groupOnly()} nowMinutes={0} isToday={false} hourHeight={56} onZoomToSlot={onZoomToSlot} />,
    );
    expect(zoomedOut.container.querySelector('[data-group-block]')).not.toBeNull();
    expect(zoomedOut.container.querySelector('[data-group-expanded]')).toBeNull();
    expect(screen.queryByText('Call Dave')).not.toBeInTheDocument();

    // Clicking the collapsed Group requests zooming in to reveal children
    vi.useFakeTimers();
    try {
      const collapsedBtn = zoomedOut.container.querySelector('[data-group-block] [role="button"]')!;
      fireEvent.click(collapsedBtn);
      act(() => { vi.advanceTimersByTime(250); });
      expect(onZoomToSlot).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }

    zoomedOut.unmount();

    const zoomedIn = render(
      <TimelineColumn date={date} tasks={groupOnly()} nowMinutes={0} isToday={false} hourHeight={120} />,
    );
    expect(zoomedIn.container.querySelector('[data-group-expanded]')).not.toBeNull();
    expect(zoomedIn.container.querySelector('[data-group-label]')).toHaveTextContent('Morning admin');
    expect(zoomedIn.container.querySelector('[data-group-label]')).toHaveTextContent('0/2');
    expect(screen.getByText('Call Dave')).toBeInTheDocument();
    expect(screen.getByText('Send invoice')).toBeInTheDocument();
    expect(zoomedIn.container.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);

    // Completing one child keeps both visible and updates group progress
    act(() => store.getState().completeTask(a));
    expect(zoomedIn.container.querySelector('[data-group-label]')).toHaveTextContent('1/2');
    expect(zoomedIn.container.querySelector(`[data-task-block][data-completed="true"]`)).not.toBeNull();
    expect(store.getState().tasks.find((t) => t.id === groupId)?.completed).toBe(false);
  });
  it('drags 3rd and 4th 15-minute tasks into an existing Group cleanly across collapsed and expanded states', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('PointerEvent', MouseEvent);
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => null });
    try {
      const { store } = await fixture();
      // These mocked group rectangles are measured from a custom 6 AM start.
      store.setState({ tasks: [], dayStartHour: 6 });
      const a = store.getState().addTask({ title: 'Test 1', date, time: '09:00', duration: 15, priority: 0, type: 'one-time' });
      const b = store.getState().addTask({ title: 'Test 2', date, time: '09:15', duration: 15, priority: 0, type: 'one-time' });
      const groupId = store.getState().createGroupFromTasks([a, b], 'Study Block')!;
      store.getState().addTask({ title: 'Test 3', date, time: '10:00', duration: 15, priority: 0, type: 'one-time' });
      store.getState().addTask({ title: 'Test 4', date, time: '11:00', duration: 15, priority: 0, type: 'one-time' });

      const { TimelineColumn } = await import('@/components/TimelineColumn');
      function Timeline({ hourHeight }: { hourHeight: number }) {
        const allTasks = store((s) => s.tasks);
        const tasks = allTasks.filter((t) => t.date === date && !t.groupId);
        return <TimelineColumn date={date} tasks={tasks} nowMinutes={0} isToday={false} hourHeight={hourHeight} />;
      }

      // First test collapsed (56px/hr): verify paper-title sizing & drop Test 3 onto Study Block
      const view = render(<Timeline hourHeight={56} />);
      const groupBlock = view.container.querySelector('[data-group-block]')!;
      expect(groupBlock).toHaveAttribute('data-paper-task', 'minimal');
      expect(groupBlock.querySelector('.paper-title')).not.toBeNull();

      const column = view.container.querySelector('[data-timeline-column]')!;
      vi.spyOn(column, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 300, top: 0, bottom: 2000, width: 300, height: 2000, x: 0, y: 0, toJSON() {} });
      const test3Block = Array.from(view.container.querySelectorAll('[data-task-block]')).find((el) => el.getAttribute('title')?.includes('Test 3'))!;
      vi.spyOn(test3Block, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 300, top: 224, bottom: 238, width: 300, height: 14, x: 0, y: 224, toJSON() {} });

      // At 56px/hr, 09:00..09:30 is y=168..196 and 10:00 is y=224..238
      fireEvent.pointerDown(test3Block, { clientX: 100, clientY: 230, button: 0 });
      act(() => { vi.advanceTimersByTime(300); });
      fireEvent.pointerMove(window, { clientX: 100, clientY: 180 });
      act(() => vi.advanceTimersByTime(450));
      expect(screen.getByText('Add to Study Block')).toBeInTheDocument();
      fireEvent.pointerUp(window, { clientX: 100, clientY: 180 });

      expect(store.getState().getGroupChildren(groupId)).toHaveLength(3);
      expect(store.getState().tasks.find((t) => t.id === groupId)?.duration).toBe(45);

      // Now test expanded (120px/hr): drag Test 4 onto expanded Study Block
      view.rerender(<Timeline hourHeight={120} />);
      const test4Block = Array.from(view.container.querySelectorAll('[data-task-block]')).find((el) => el.textContent?.includes('Test 4'))!;
      vi.spyOn(test4Block, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 300, top: 600, bottom: 630, width: 300, height: 30, x: 0, y: 600, toJSON() {} });

      // At 120px/hr, 09:00..09:45 is y=360..450 and 11:00 is y=600..630
      fireEvent.pointerDown(test4Block, { clientX: 100, clientY: 615, button: 0 });
      act(() => { vi.advanceTimersByTime(300); });
      fireEvent.pointerMove(window, { clientX: 100, clientY: 400 });
      act(() => vi.advanceTimersByTime(450));
      expect(screen.getByText('Add to Study Block')).toBeInTheDocument();
      fireEvent.pointerUp(window, { clientX: 100, clientY: 400 });

      const children = store.getState().getGroupChildren(groupId);
      expect(children).toHaveLength(4);
      expect(children.map((c) => [c.title, c.duration])).toEqual([
        ['Test 1', 15],
        ['Test 2', 15],
        ['Test 3', 15],
        ['Test 4', 15],
      ]);
      expect(store.getState().tasks.find((t) => t.id === groupId)?.duration).toBe(60);

      // Shifting allocation (10m / 20m) keeps expanded Group open and dragging a child within it reorders cleanly
      act(() => store.getState().adjustChildAllocation(a, -5));
      expect(view.container.querySelector('[data-group-expanded]')).not.toBeNull();
      const childB = Array.from(view.container.querySelectorAll('[data-task-block]')).find((el) => el.textContent?.includes('Test 2'))!;
      vi.spyOn(childB, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 300, top: 380, bottom: 410, width: 300, height: 30, x: 0, y: 380, toJSON() {} });
      // Drag Test 2 onto Test 1 (09:00 -> y=366) to reorder within Study Block
      fireEvent.pointerDown(childB, { clientX: 100, clientY: 395, button: 0 });
      act(() => { vi.advanceTimersByTime(300); });
      fireEvent.pointerMove(window, { clientX: 100, clientY: 366 });
      fireEvent.pointerUp(window, { clientX: 100, clientY: 366 });
      expect(store.getState().getGroupChildren(groupId).map((c) => c.title)).toEqual(['Test 2', 'Test 1', 'Test 3', 'Test 4']);
    } finally {
      vi.useRealTimers();
      delete (document as any).elementFromPoint;
    }
  });
  it('bundles two loose 15-minute tasks when one is dragged onto the other and named', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('PointerEvent', MouseEvent);
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => null });
    try {
      const { store } = await fixture();
      // These mocked group rectangles are measured from a custom 6 AM start.
      store.setState({ tasks: [], dayStartHour: 6 });
      store.getState().addTask({ title: 'Call Dave', date, time: '09:00', duration: 15, priority: 0, type: 'one-time' });
      store.getState().addTask({ title: 'Send invoice', date, time: '09:15', duration: 15, priority: 0, type: 'one-time' });

      const { TimelineColumn } = await import('@/components/TimelineColumn');
      function Timeline() {
        const allTasks = store((s) => s.tasks);
        const tasks = allTasks.filter((t) => t.date === date && !t.groupId);
        return <TimelineColumn date={date} tasks={tasks} nowMinutes={0} isToday={false} hourHeight={120} />;
      }
      const view = render(<Timeline />);
      const column = view.container.querySelector('[data-timeline-column]')!;
      const blocks = Array.from(view.container.querySelectorAll('[data-task-block]'));
      expect(blocks).toHaveLength(2);
      const sendBlock = blocks.find((b) => b.textContent?.includes('Send invoice'))!;
      vi.spyOn(column, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 300, top: 0, bottom: 2160, width: 300, height: 2160, x: 0, y: 0, toJSON() {} });
      vi.spyOn(sendBlock, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 300, top: 390, bottom: 420, width: 300, height: 30, x: 0, y: 390, toJSON() {} });

      // 09:00 in 6-hour-start column at 120px/hr is 360..390px; drag 09:15 block up onto 09:00 (y=375)
      fireEvent.pointerDown(sendBlock, { clientX: 100, clientY: 405, button: 0 });
      act(() => { vi.advanceTimersByTime(300); });
      fireEvent.pointerMove(window, { clientX: 100, clientY: 375 });
      act(() => vi.advanceTimersByTime(450));
      expect(screen.getByText('Group')).toBeInTheDocument();
      fireEvent.pointerUp(window, { clientX: 100, clientY: 375 });

      const nameInput = screen.getByPlaceholderText('Group name');
      expect(nameInput).toHaveValue('Morning task block');
      fireEvent.change(nameInput, { target: { value: 'Morning admin' } });
      fireEvent.keyDown(nameInput, { key: 'Enter' });

      const groups = store.getState().tasks.filter((t) => t.type === 'group');
      expect(groups).toHaveLength(1);
      expect(groups[0]).toMatchObject({ title: 'Morning admin', time: '09:00', duration: 30 });
      expect(store.getState().getGroupChildren(groups[0].id)).toHaveLength(2);
    } finally {
      vi.useRealTimers();
      delete (document as any).elementFromPoint;
    }
  });
});
