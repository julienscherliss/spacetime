import { useContext, useEffect, useLayoutEffect } from 'react';
import { TutorialInvitation } from '@/beta/TutorialSeries';
import { useCalendarStore } from '@/store/calendarStore';
import { useQuickAddStore } from '@/store/quickAddStore';
import { useTaskStore } from '@/store/taskStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useCarryStore } from '@/store/carryStore';
import { useScheduledDragStore } from '@/store/scheduledDragStore';
import { getTodayInTz, useTimezoneStore } from '@/store/timezoneStore';
import { isLesson } from './spaceLessons';
import { isPractice, TutorialAccountContext, useTutorialStore } from './tutorialStore';

export function TutorialRoot({ overlayOpen = false }: { overlayOpen?: boolean }) {
  const account = useContext(TutorialAccountContext);
  const active = useTutorialStore(s => s.active);
  const replay = useTutorialStore(s => s.replay);
  const lessonsEnabled = useTutorialStore(s => s.lessons?.enabled);
  const step = useTutorialStore(s => s.step);
  const movedTo = useTutorialStore(s => s.movedTo);
  const justFinished = useTutorialStore(s => s.justFinished);
  const seriesPending = useTutorialStore(s => s.seriesPending);
  const { id, createdAt, preview } = account ?? {};

  // AuthGuard provides this context only after the current account has loaded.
  useLayoutEffect(() => {
    const empty = !useTaskStore.getState().tasks.length && !useLibraryStore.getState().items.length;
    const { initialize } = useTutorialStore.getState();
    initialize(id && createdAt ? { id, createdAt, preview } : null, empty);
    return () => initialize(null, false);
  }, [id, createdAt, preview]);

  useLayoutEffect(() => {
    if (!active || !useTutorialStore.getState().active) return;
    const today = getTodayInTz(useTimezoneStore.getState().timezone);
    window.dispatchEvent(new Event('close-settings'));
    useLibraryStore.getState().setPanelOpen(false);
    useTaskStore.setState({ viewMode: 'day', daySubMode: 'timeline', currentDate: today, navigateToDate: today });
  }, [active, id, replay]);

  useEffect(() => () => {
    const carry = useCarryStore.getState();
    if (carry.carried?.libraryItemId && isLesson(carry.carried.libraryItemId)) carry.cancel();
  }, [lessonsEnabled, id]);

  useEffect(() => () => {
    const carry = useCarryStore.getState();
    if (isPractice(carry.carried?.taskId)) carry.cancel();
    const drag = useScheduledDragStore.getState();
    if (isPractice(drag.taskId)) drag.cancel();
  }, [active, step, id]);

  useEffect(() => {
    if (!movedTo) return;
    const timer = window.setTimeout(() => useTutorialStore.getState().finishMove(), 650);
    return () => clearTimeout(timer);
  }, [movedTo]);

  useEffect(() => {
    if (!justFinished) return;
    const timer = window.setTimeout(() => useTutorialStore.setState({ justFinished: false }), 2200);
    return () => clearTimeout(timer);
  }, [justFinished]);

  return id && seriesPending && !active && !justFinished
    ? <FirstGuideInvitation key={id} overlayOpen={overlayOpen} />
    : null;
}

// Keep calendar and task subscriptions out of the public landing page.
function FirstGuideInvitation({ overlayOpen }: { overlayOpen: boolean }) {
  const library = useLibraryStore(s => s.panelOpen);
  const calendar = useCalendarStore(s => s.panelOpen);
  const editing = useTaskStore(s => !!s.editingTaskId);
  const adding = useQuickAddStore(s => s.open);
  const carrying = useCarryStore(s => !!s.carried);
  const dragging = useScheduledDragStore(s => !!s.taskId);
  const paused = overlayOpen || library || calendar || editing || adding || carrying || dragging;

  return <TutorialInvitation paused={paused} />;
}
