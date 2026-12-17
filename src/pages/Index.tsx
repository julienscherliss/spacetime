import '@/schedule.css';
import { useState, useEffect } from 'react';
import { useAppEntryNavigation } from '@/hooks/useAppEntryNavigation';
import { useTaskStore } from '@/store/taskStore';
import { useCalendarStore } from '@/store/calendarStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useQuickAddStore } from '@/store/quickAddStore';
import { QuickAddBar } from '@/components/QuickAddBar';
import { AppNav } from '@/components/AppNav';
import { setupNotificationTapListener } from '@/utils/notificationService';
import { isNativePlatform } from '@/utils/nativePlatform';
import { FocusView } from '@/components/FocusView';
import { DayView } from '@/components/DayView';
import { DayListView } from '@/components/DayListView';
import Sequencer from '@/pages/Sequencer';
import { WeekView } from '@/components/WeekView';
import { WeekListView } from '@/components/WeekListView';
import { CalendarView } from '@/components/CalendarView';
import { TaskEditPanel } from '@/components/TaskEditPanel';
import { GroupEditPanel } from '@/components/GroupEditPanel';
import { CalendarEventEditPanel } from '@/components/CalendarEventEditPanel';
import { DailyCompletionModal } from '@/components/DailyCompletionModal';

import { LibraryPanel } from '@/components/LibraryPanel';
import { WaitingRoom } from '@/components/WaitingRoom';
import { ArchivePanel, type ArchiveFocus } from '@/components/ArchivePanel';
import { TouchDragGhost } from '@/components/TouchDragGhost';
import { SettingsPanel } from '@/components/SettingsPanel';
import { DayWindowPrompt } from '@/components/DayWindowPrompt';
import { HelpPanel } from '@/components/HelpPanel';
import { InventoryDropZones } from '@/components/InventoryDropZones';
import { ReflectionSheet } from '@/components/ReflectionSheet';
import { CheckInPrompt } from '@/components/CheckInPrompt';
import { useTimezoneStore } from '@/store/timezoneStore';
import { CarryIndicator } from '@/components/CarryIndicator';
import { AnalyticsPanel } from '@/components/analytics/AnalyticsPanel';
import { BillingPanel } from '@/components/billing/BillingPanel';
import { SubtagBillingPrompt } from '@/components/billing/SubtagBillingPrompt';
import { useBillingSubtagWatcher } from '@/hooks/useBillingSubtagWatcher';
import { Paywall } from '@/components/Paywall';
import { useSubscription } from '@/hooks/useSubscription';
import { AnimatePresence, motion } from 'framer-motion';
import { useNativeNotifications } from '@/hooks/useNativeNotifications';
import { useForegroundReminders } from '@/hooks/useForegroundReminders';
import { useLiveActivities } from '@/hooks/useLiveActivities';
import { TutorialRoot } from '@/tutorial/TutorialRoot';
import { useTutorialStore } from '@/tutorial/tutorialStore';
import { FeedbackModal } from '@/components/FeedbackModal';
import { installUndoShortcuts } from '@/lib/undoHistory';

const Index = () => {
  const viewMode = useTaskStore((s) => s.viewMode);
  const daySubMode = useTaskStore((s) => s.daySubMode);
  const weekSubMode = useTaskStore((s) => s.weekSubMode);
  const moveOverdueToWaitingRoom = useTaskStore((s) => s.moveOverdueToWaitingRoom);
  const librarySidebarOpen = useLibraryStore((s) => s.panelOpen && s.sidebarMode);
  const checkInsRollout = useTimezoneStore((s) => s.checkInsRollout);
  useNativeNotifications();
  useForegroundReminders();
  useLiveActivities();
  useBillingSubtagWatcher();
  const [waitingOpen, setWaitingOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsFocusSection, setSettingsFocusSection] = useState<'day-window' | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveFocus, setArchiveFocus] = useState<ArchiveFocus | null>(null);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const [billingOpen, setBillingOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [subscribeOpen, setSubscribeOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const { trialDaysLeft, cancellingDaysLeft, subscription, refresh: refreshSub } = useSubscription();
  const [helpSection, setHelpSection] = useState<string | undefined>();

  // Switch tabs from the top of the new view so scroll offset in Month/List never clips Day/Week headers.
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [viewMode]);

  // Handle Google Calendar OAuth callback. The connection is now keyed to the
  // signed-in user, so we no longer need to copy `state` into localStorage.
  useEffect(() => installUndoShortcuts(), []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    if (code) {
      window.history.replaceState({}, '', window.location.pathname);
      void useCalendarStore.getState().handleAuthCallback(code);
    } else {
      void useCalendarStore.getState().checkStatus();
    }
  }, []);

  // Week starts in the editable grid on every device.
  useEffect(() => {
    const s = useTaskStore.getState();
    // Week sub-mode: only set a default on the very first app entry; otherwise
    // respect whatever the user last switched to.
    if (!s.hasInitializedSubModes) {
      s.setWeekSubMode('timeline');
      s.setHasInitializedSubModes(true);
    }
  }, []);

  const anyOverlayOpen =
    waitingOpen || settingsOpen || archiveOpen || analyticsOpen ||
    billingOpen || helpOpen || subscribeOpen || feedbackOpen;
  const openForCurrentTasks = useAppEntryNavigation(anyOverlayOpen);

  useEffect(() => {
    if (!isNativePlatform()) return;
    return setupNotificationTapListener(openForCurrentTasks);
  }, [openForCurrentTasks]);

  // Move overdue tasks to waiting room periodically
  useEffect(() => {
    moveOverdueToWaitingRoom();
    const interval = setInterval(moveOverdueToWaitingRoom, 60000);
    return () => clearInterval(interval);
  }, [moveOverdueToWaitingRoom]);

  // Listen for waiting room toggle from nav
  useEffect(() => {
    const handler = () => setWaitingOpen((o) => !o);
    window.addEventListener('toggle-waiting-room', handler);
    return () => window.removeEventListener('toggle-waiting-room', handler);
  }, []);

  // Listen for settings toggle from nav, or targeted open requests (e.g. from DayWindowPrompt)
  useEffect(() => {
    const handler = () => setSettingsOpen((o) => !o);
    const openTargeted = (e: Event) => {
      const detail = (e as CustomEvent<{ section?: 'day-window' }>).detail;
      setSettingsFocusSection(detail?.section ?? null);
      setSettingsOpen(true);
    };
    const close = () => {
      setSettingsOpen(false);
      setSettingsFocusSection(null);
    };
    window.addEventListener('toggle-settings', handler);
    window.addEventListener('open-settings', openTargeted);
    window.addEventListener('close-settings', close);
    return () => {
      window.removeEventListener('toggle-settings', handler);
      window.removeEventListener('open-settings', openTargeted);
      window.removeEventListener('close-settings', close);
    };
  }, []);

  // Listen for archive toggle from nav
  useEffect(() => {
    const handler = () => { setArchiveFocus(null); setArchiveOpen((o) => !o); };
    // Insights opens Archive narrowed to a tag and period, above itself.
    const focus = (e: Event) => { setArchiveFocus({ ...(e as CustomEvent<ArchiveFocus>).detail }); setArchiveOpen(true); };
    window.addEventListener('toggle-archive', handler);
    window.addEventListener('open-archive', focus);
    return () => {
      window.removeEventListener('toggle-archive', handler);
      window.removeEventListener('open-archive', focus);
    };
  }, []);

  // Listen for analytics toggle from nav
  useEffect(() => {
    const handler = () => setAnalyticsOpen((o) => !o);
    window.addEventListener('toggle-analytics', handler);
    return () => window.removeEventListener('toggle-analytics', handler);
  }, []);

  // Listen for billing toggle from nav
  useEffect(() => {
    const handler = () => setBillingOpen((o) => !o);
    window.addEventListener('toggle-billing', handler);
    return () => window.removeEventListener('toggle-billing', handler);
  }, []);

  // Open Billing (never toggle) when a tag asks for its billing settings.
  useEffect(() => {
    const handler = () => setBillingOpen(true);
    window.addEventListener('open-billing', handler);
    return () => window.removeEventListener('open-billing', handler);
  }, []);

  // Listen for help panel open requests (e.g. from drag blocked info button)
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      setHelpSection(detail?.section);
      setHelpOpen(true);
    };
    window.addEventListener('open-help', handler);
    return () => window.removeEventListener('open-help', handler);
  }, []);

  // Listen for subscribe panel toggle
  useEffect(() => {
    const handler = () => setSubscribeOpen((o) => !o);
    window.addEventListener('toggle-subscribe', handler);
    return () => window.removeEventListener('toggle-subscribe', handler);
  }, []);

  // Listen for feedback modal toggle
  useEffect(() => {
    const handler = () => setFeedbackOpen((o) => !o);
    window.addEventListener('toggle-feedback', handler);
    return () => window.removeEventListener('toggle-feedback', handler);
  }, []);

  // Global quick-add: typing a printable character while on a main view (and
  // not focused in an input or with another overlay open) opens the quick-add
  // bar pre-filled with that character.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.length !== 1 || e.defaultPrevented || e.isComposing) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      if (e.key === ' ' && (e.target as HTMLElement)?.closest?.('button,a')) return; // printable single characters only
      const ae = document.activeElement as HTMLElement | null;
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable)) return;
      if (useQuickAddStore.getState().open) return;
      if (anyOverlayOpen) return;
      if (useLibraryStore.getState().panelOpen) return;
      if (useCalendarStore.getState().panelOpen) return;
      if (useTaskStore.getState().editingTaskId) return;
      useQuickAddStore.getState().openBar(e.key);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [anyOverlayOpen]);

  // Tab toggles the full-screen library view against the current main view.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.shiftKey) return;
      if (document.activeElement !== document.body) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const ae = document.activeElement as HTMLElement | null;
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable)) return;
      if (useQuickAddStore.getState().open) return;
      if (anyOverlayOpen) return;
      if (useCalendarStore.getState().panelOpen) return;
      if (useTaskStore.getState().editingTaskId) return;
      e.preventDefault();
      if (useLibraryStore.getState().panelOpen) {
        useLibraryStore.getState().setPanelOpen(false);
      } else {
        window.dispatchEvent(new CustomEvent('library:open-fullscreen'));
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [anyOverlayOpen]);

  return (
    <div className="app-workspace min-h-screen bg-background pb-16 sm:pb-0" data-library-sidebar-open={librarySidebarOpen}>
      <AppNav />
      <TutorialRoot />


      <div key={viewMode}>
        {viewMode === 'focus' && <FocusView />}
        {viewMode === 'day' && (
          daySubMode === 'list'
            ? <DayListView />
            : daySubMode === 'sequencer'
              ? <Sequencer embedded />
              : <DayView />
        )}
        {viewMode === 'week' && (weekSubMode === 'list' ? <WeekListView /> : <WeekView />)}
        {viewMode === 'calendar' && <CalendarView />}
      </div>

      <TaskEditPanel />
      <GroupEditPanel />
      <CalendarEventEditPanel />
      <DailyCompletionModal />
      
      <LibraryPanel />
      <QuickAddBar />
      <WaitingRoom open={waitingOpen} onClose={() => setWaitingOpen(false)} />
      <TouchDragGhost />
      <CarryIndicator />
      <InventoryDropZones />
      {checkInsRollout ? <CheckInPrompt /> : <ReflectionSheet />}
      <DayWindowPrompt />
      <SettingsPanel
        open={settingsOpen}
        onClose={() => { setSettingsOpen(false); setSettingsFocusSection(null); }}
        focusSection={settingsFocusSection}
        onFocusHandled={() => setSettingsFocusSection(null)}
      />
      <AnalyticsPanel open={analyticsOpen} onClose={() => setAnalyticsOpen(false)} />
      <ArchivePanel open={archiveOpen} focus={archiveFocus} onClose={() => setArchiveOpen(false)} />
      <BillingPanel open={billingOpen} onClose={() => setBillingOpen(false)} />
      <SubtagBillingPrompt />
      <HelpPanel open={helpOpen} onClose={() => { setHelpOpen(false); setHelpSection(undefined); }} initialSection={helpSection} />
      <FeedbackModal open={feedbackOpen} onClose={() => setFeedbackOpen(false)} />

      {/* Subscribe dialog */}
      <AnimatePresence>
        {subscribeOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] bg-background/80 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setSubscribeOpen(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              onClick={(e) => e.stopPropagation()}
            >
              <Paywall
                trialDaysLeft={trialDaysLeft}
                trialExpired={false}
                onAccessGranted={() => { refreshSub(); setSubscribeOpen(false); }}
                subscriptionStatus={subscription?.status}
                cancellingDaysLeft={cancellingDaysLeft}
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default Index;
