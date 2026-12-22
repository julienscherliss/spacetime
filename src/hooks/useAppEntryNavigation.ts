import { createContext, useCallback, useContext, useLayoutEffect, useRef } from 'react';
import { useTaskStore } from '@/store/taskStore';
import { useTimezoneStore } from '@/store/timezoneStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useCalendarStore } from '@/store/calendarStore';
import { useQuickAddStore } from '@/store/quickAddStore';
import { useCarryStore } from '@/store/carryStore';
import { useReflectionStore } from '@/store/reflectionStore';
import { useTutorialStore } from '@/tutorial/tutorialStore';
import { chooseAppEntryDestination, getAppClock, getFocusSchedule, eligibleTodayTasks, scheduledWindow } from '@/lib/appEntryDestination';
import { peekTaskPushTap, consumeTaskPushTap, queueTaskPushTap, TASK_PUSH_TAP } from '@/lib/taskPushTapQueue';
import { APP_ENTRY_REFRESH, type EntryRefreshEvent } from '@/lib/appActivity';

// Provided only after AuthGuard's current-account data/access gate has succeeded.
export const AppEntryAccountContext = createContext<string | null>(null);

export function useAppEntryNavigation(overlayOpen: boolean) {
  const userId = useContext(AppEntryAccountContext);
  const overlayRef = useRef(overlayOpen);
  overlayRef.current = overlayOpen;
  const initialApplied = useRef<string | null>(null);
  const pending = useRef<number | null>(null);
  const refreshing = useRef<number | null>(null);

  const blocked = useCallback(() => {
    const el = document.activeElement as HTMLElement | null;
    return overlayRef.current || !!useTaskStore.getState().editingTaskId ||
      useLibraryStore.getState().panelOpen || useCalendarStore.getState().panelOpen ||
      useQuickAddStore.getState().open ||
      !!useCarryStore.getState().carried || !!useReflectionStore.getState().activePrompt ||
      !!document.querySelector('[role="dialog"], [role="alertdialog"]') ||
      !!el?.matches('input, textarea, [contenteditable="true"]') ||
      /(?:^|[?#&])(code|checkout|access_token|error)=/.test(location.search + location.hash);
  }, []);

  const applyTarget = useCallback(() => {
    if (!userId || blocked() || refreshing.current !== null) return false;
    const intent = peekTaskPushTap(userId);
    if (!intent) return false;
    const {date,minutes}=getAppClock(new Date(),useTimezoneStore.getState().timezone);
    const state=useTaskStore.getState();
    const resolve=(id:string)=>{
      const direct=state.tasks.find(t=>t.id===id);
      if(direct)return direct;
      if(!id.startsWith('projected:'))return undefined;
      try{
        const [lineage,slot]=JSON.parse(id.slice(10));
        return state.tasks.find(t=>(t.originalDate||t.date)===slot&&
          (t.groupId?(t.recurrenceParentId||t.id):(t.seriesId||t.recurrenceParentId||t.id))===lineage);
      }catch{return undefined;}
    };
    const task=intent.targetIds.map(resolve).find(t=>t&&
      eligibleTodayTasks(state.tasks,t.date,state.routinesEnabled).some(x=>x.id===t.id)&&scheduledWindow(t));
    // Resolve only from the authenticated, hydrated store. Never recreate a
    // deleted task or trust dates/titles in the notification payload.
    consumeTaskPushTap(userId);
    const schedule=getFocusSchedule(state.tasks,date,minutes,state.routinesEnabled);
    const competingGrace=schedule.roots.some(t=>{
      const w=scheduledWindow(t);return w&&minutes>=w.end&&minutes<w.end+5;
    });
    if(task&&task.date===date&&schedule.activeTask?.id===task.id&&!competingGrace){
      useTaskStore.setState({viewMode:'focus',focusTaskId:task.id,focusEntryPanel:'detail'});
    }else{
      const destination=task?.date||date;
      useTaskStore.setState({viewMode:'day',daySubMode:'timeline',currentDate:destination,navigateToDate:destination,
        listReturnZoom:null,showListReturn:false,focusTaskId:null,focusEntryPanel:null,editingTaskId:task?.id??null});
    }
    window.dispatchEvent(new Event('app-entry:applied'));
    return true;
  },[blocked,userId]);

  const apply = useCallback(() => {
    if (!userId || blocked()) return;
    if (peekTaskPushTap(userId) && applyTarget()) return;
    if (useTutorialStore.getState().active) return;
    const now = new Date();
    const timezone = useTimezoneStore.getState().timezone;
    const { date } = getAppClock(now, timezone);
    // Generation is idempotent; a no-op retains the tasks reference.
    useTaskStore.getState().generateRecurringInstances(date, date);
    const state = useTaskStore.getState();
    const destination = chooseAppEntryDestination(state.tasks, state.routinesEnabled, timezone, now);
    useTaskStore.setState(destination.view === 'day' ? {
      viewMode: 'day', daySubMode: 'timeline', currentDate: date, navigateToDate: date,
      listReturnZoom: null, showListReturn: false, focusTaskId: null, focusEntryPanel: null,
    } : { viewMode: 'focus', currentDate: date, navigateToDate: null, focusTaskId: null, focusEntryPanel: destination.panel });
    window.dispatchEvent(new Event('app-entry:applied'));
  }, [applyTarget, blocked, userId]);

  useLayoutEffect(() => {
    if (!userId || initialApplied.current === userId) return;
    initialApplied.current = userId;
    pending.current = null;
    if (document.visibilityState !== 'hidden') apply();
  }, [apply, userId]);

  useLayoutEffect(() => {
    const cancel = () => { pending.current = null; };
    const onRefresh = (event: Event) => {
      const detail = (event as CustomEvent<EntryRefreshEvent>).detail;
      if (detail.userId !== userId) return;
      if (detail.phase === 'start') {
        refreshing.current = detail.generation;
        pending.current = blocked() ? null : detail.generation;
      } else if (detail.phase === 'cancel') { refreshing.current = null; cancel(); }
      else if (refreshing.current === detail.generation) {
        refreshing.current = null;
        if (applyTarget()) { cancel(); return; }
        if (pending.current === detail.generation) { cancel(); apply(); }
      }
    };
    const unsub = useTaskStore.subscribe((s, previous) => {
      if (s.viewMode !== previous.viewMode || s.daySubMode !== previous.daySubMode ||
          s.currentDate !== previous.currentDate || s.navigateToDate !== previous.navigateToDate ||
          s.editingTaskId !== previous.editingTaskId) cancel();
    });
    window.addEventListener(APP_ENTRY_REFRESH, onRefresh);
    window.addEventListener('pointerdown', cancel, true);
    window.addEventListener('keydown', cancel, true);
    window.addEventListener('wheel', cancel, { passive: true, capture: true });
    return () => {
      refreshing.current = null; cancel(); unsub();
      window.removeEventListener(APP_ENTRY_REFRESH, onRefresh);
      window.removeEventListener('pointerdown', cancel, true);
      window.removeEventListener('keydown', cancel, true);
      window.removeEventListener('wheel', cancel, true);
    };
  }, [apply, applyTarget, blocked, userId]);

  // A queued cold-start or foreground target waits for the account and any
  // in-progress editor/refresh. Ordinary entry navigation cannot consume it.
  useLayoutEffect(()=>{
    if(!userId)return;
    const onTap=()=>applyTarget();
    window.addEventListener(TASK_PUSH_TAP,onTap);
    const timer=setInterval(()=>{if(peekTaskPushTap(userId))applyTarget();},250);
    onTap();
    return()=>{window.removeEventListener(TASK_PUSH_TAP,onTap);clearInterval(timer);};
  },[applyTarget,userId]);

  return useCallback((taskId?:unknown) => {
    if(userId&&typeof taskId==='string'&&taskId){
      queueTaskPushTap({owner:userId,delivery:'local:'+taskId+':'+Date.now(),targetIds:[taskId]});
      return;
    }
    if (refreshing.current === null) apply();
  }, [apply,userId]);
}
