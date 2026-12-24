import { DEFAULT_DAY_WINDOW } from '@/lib/dayWindowPreference';
import { BetaPreview } from './BetaPreview';
import type { PlanInfo } from '@/lib/planSummary';
import { Paywall } from '@/components/Paywall';
import { PaywallIOS } from '@/components/PaywallIOS';
import { TaskReminders } from '@/components/TaskReminders';
import { Fragment, useEffect, useState } from 'react';
import { AppEntryAccountContext } from '@/hooks/useAppEntryNavigation';
import { getAppClock } from '@/lib/appEntryDestination';
import { minutesToTime } from '@/hooks/useCurrentTime';
import { SubscriptionContext } from '@/hooks/useSubscription';
import { ReminderStudy } from './ReminderStudy';
import { addDays } from 'date-fns';
import { formatLocalDate } from '@/lib/dateOnly';
import { startLessons } from '@/tutorial/spaceLessons';
import { TutorialAccountContext, useTutorialStore } from '@/tutorial/tutorialStore';
import '@fontsource/space-grotesk/400.css';
import '@fontsource/jetbrains-mono/400.css';
import '@/index.css';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useLibraryStore } from '@/store/libraryStore';
import { getTodayInTz, useTimezoneStore } from '@/store/timezoneStore';
import { TagManagerPanel } from '@/components/TagManagerPanel';
import { useClientStore } from '@/store/clientStore';
import { useBillingStore } from '@/store/billingStore';
import { initColorScheme } from '@/store/colorSchemeStore';
import { LibraryDueDatePrompt } from '@/components/LibraryDueDatePrompt';
import Index from '@/pages/Index';
import { clearHistory } from '@/lib/undoHistory';
import { useGoalsStore } from '@/store/goalsStore';
import { useReflectionStore } from '@/store/reflectionStore';
import { buildSampleHistory, completedAt, sampleCategories, sampleGoals, sampleLibraryHistory, sampleReflection } from './sampleHistory';
import { applyCheckInsScenario, CHECK_IN_SAMPLE_SCENARIOS, type CheckInSampleScenarioId } from './CheckInsSample';
import { useCalendarStore, type CalendarEvent } from '@/store/calendarStore';
import { supabase } from '@/integrations/supabase/client';
import { CheckInsSampleBar } from './CheckInsSampleBar';

const params = new URLSearchParams(location.search);
const preview = params.get('preview');
const settingsDemo = preview === 'settings';
// Open the actual app panel against the isolated sample stores.
if (settingsDemo) localStorage.setItem('settings.showAdvanced', '1');
const listDemo = preview === 'day-list';
const listLayout = settingsDemo || listDemo;
const tagsPreview = preview === 'tags';
function SettingsSample({children}: {children: React.ReactNode}) {
  if (!settingsDemo) return children;
  const now = new Date().toISOString();
  const scenario = params.get('scenario');
  const paid = scenario === 'active' || scenario === 'apple';
  return <SubscriptionContext.Provider value={{
    subscription: {
      id: 'sample', user_id: 'sample', status: paid ? 'active' : 'trialing', plan: paid ? 'yearly' : null,
      payment_source: paid ? scenario === 'apple' ? 'apple_iap' : 'stripe' : null,
      stripe_subscription_id: null, stripe_customer_id: null, trial_start: now,
      trial_end: new Date(Date.now() + 7 * 86400000).toISOString(), current_period_start: null,
      current_period_end: null, created_at: now, updated_at: now, lifetime_access: false,
    },
    trialDaysLeft: paid ? 0 : 7, cancellingDaysLeft: 0, isAdmin: false, loading: false,
    accessUnavailable: false, hasAccess: true, refresh: async () => {},
  }}>{children}</SubscriptionContext.Provider>;
}

function PreviewSubscription() {
  const [open, setOpen] = useState(true);
  const scenario = params.get('scenario');
  const expired = scenario === 'expired';
  const apple = scenario === 'ios' || scenario === 'apple';
  const Screen = apple ? PaywallIOS : Paywall;
  if (!open || import.meta.env.MODE !== 'sample') return null;
  const paid = scenario === 'active' || scenario === 'cancelling' || scenario === 'apple';
  const daysFromNow = (days: number) => new Date(Date.now() + days * 86400000).toISOString();
  const subscription: PlanInfo = {
    status: paid ? scenario === 'cancelling' ? 'cancelling' : 'active' : 'trialing',
    payment_source: paid ? apple ? 'apple_iap' : 'stripe' : null,
    stripe_subscription_id: paid && !apple ? 'sample' : null,
    billing_environment: paid && !apple ? 'live' : null,
    billing_rate: paid && !apple ? 'founding' : null,
    current_period_end: paid ? daysFromNow(6) : null, trial_end: daysFromNow(expired || paid ? -1 : 7),
    plan: paid ? 'yearly' : null, lifetime_access: false,
  };
  return <Screen trialDaysLeft={expired || paid ? 0 : 7} trialExpired={expired} onAccessGranted={() => {}}
    email={expired ? 'casey@example.com' : undefined} subscription={subscription}
    onClose={expired ? undefined : () => setOpen(false)} />;
}
function PreviewTags() {
  const [open, setOpen] = useState(true);
  useEffect(() => { useLibraryStore.getState().setPanelOpen(true); }, []);
  return <TagManagerPanel open={open} onClose={() => setOpen(false)} />;
}
const morning = preview === 'morning';
const setup = preview === 'reminder-setup';
const reminders = preview === 'reminders' || setup;
const StudyWrapper = tagsPreview ? TaskReminders : reminders && !setup ? ReminderStudy : Fragment;
const splitDay = preview === 'split-day' || reminders;
const noonWrap = splitDay && params.get('scenario') === 'noon-wrap';
const attachmentPreview = splitDay && params.get('scenario') === 'attachments';
const lateTask = splitDay && params.get('scenario') === 'late-task';
const plan: [number, number, number, string, string][] = listDemo ? [
  [23, 9, 60, 'Review selects', 'film'], [23, 12, 45, 'Go for a swim', 'exercise'],
  [23, 14, 60, 'Studio portraits', 'studio'], [23, 17, 60, 'Trim clay bowls', 'pottery'],
] : settingsDemo ? [
  [9, 9, 60, 'Sketch new forms', 'studio'], [9, 12, 45, 'Lunch outside', ''],
  [9, 14, 60, 'Trim bowls', 'studio'], [9, 17, 60, 'Photo walk', 'film'],
] : reminders ? [
  [7, 9, 90, 'Field recordings', 'film'], [7, 14, 120, 'Build the cut', 'film'],
  [8, 8, 60, 'Trail run', 'exercise'], [8, 11, 90, 'Location scout', 'film'],
  [9, 8, 60, 'Run by the bay', 'exercise'], [9, 10, 90, 'Rough cut', 'film'],
  [9, 12, 45, 'Lunch outside', ''], [9, 13, 45, 'Director call', 'meetings'],
  [9, 14, 90, 'Sound design', 'film'], [9, 16, 60, 'Gallery opening', 'studio'],
  [10, 8, 90, 'Write treatment', 'writing'], [10, 11, 60, 'Crew briefing', 'meetings'],
  [10, 14, 120, 'Color grade', 'film'], [11, 9, 120, 'Record voiceover', 'studio'],
  [11, 13, 60, 'Client review', 'meetings'], [12, 10, 120, 'Photo walk', 'film'],
  [13, 14, 60, 'Plan the week', ''],
] : noonWrap ? [
  [9, 8, 60, 'Run', 'exercise'], [9, 10, 90, 'Rough cut', 'film'],
  [9, 14, 60, 'Client meeting', 'film'], [9, 16, 60, 'Read', 'school'],
] : splitDay ? [
  [9, 7, 30, 'Breakfast', ''], [9, 8, 60, 'Run', 'exercise'], [9, 10, 90, 'Rough cut', 'film'],
  [9, 12, 30, 'Lunch', ''], [9, 13, 60, 'Client meeting', 'film'],
  [9, 15, 30, 'Groceries', ''], [9, 16, 60, 'Read', 'school'],
  [10, 6, 45, 'Run', 'exercise'], [10, 11, 120, 'Film review', 'film'], [10, 18, 90, 'Dinner', ''],
] : [
  [7, 10, 60, 'Film studies', 'school'], [7, 14, 120, 'Edit selects', 'film'],
  [8, 9, 180, 'Insulation', 'studio'], [9, 10, 180, 'Rough cut', 'film'],
  [9, 15, 60, 'Write', 'writing'], [10, 12, 300, 'Flight to NYC', 'travel'],
  [11, 9, 120, 'Color grade', 'film'], [12, 8, 60, 'Run', 'exercise'], [13, 16, 60, 'Plan week', ''],
];
const tasks = plan.map(([day, hour, duration, title, category], i): Task => ({
  id: crypto.randomUUID(), title, category, duration, type:'one-time', priority:0, originalPriority:0,
  date: (listDemo ? '2027-08-' : '2026-12-') + String(day).padStart(2,'0'), time: String(hour).padStart(2,'0') + (listLayout && hour === 12 ? ':30' : ':00'),
  completed: splitDay ? day < 9 || (day === 9 && hour < 10) : day < 9, createdAt: new Date().toISOString(), moveCount:0,
  description: !listLayout && (splitDay ? title === 'Rough cut' : i === 3) ? 'Finish the first cut of the opening scene.' : '',
  subtasks: [],
  ...(listDemo && title === 'Go for a swim' ? {
    type: 'recurring' as const, recurrence: { type:'weekly' as const, days:[1] }, linked:true, isRoutine:true,
  } : {}),
  ...(reminders && title === 'Gallery opening' ? { reminders: [15] } : {}),
}));
if (attachmentPreview) {
  const task = tasks.find(t => t.title === 'Rough cut')!;
  task.attachments = [
    { name: 'Reference.png', type: 'image/png', url: location.origin + '/favicon.png' },
    { name: 'Missing reference.png', type: 'image/png', url: location.origin + '/missing-reference.png' },
  ];
  task.description = 'Reference: https://example.com/scene?cut=rough&version=2.\nAgain: https://example.com/scene?cut=rough&version=2';
}
if (lateTask) {
  tasks.push({ ...tasks[0], id: crypto.randomUUID(), title: 'TEST', date: '2026-12-09',
    time: '17:45', duration: 15, category: '', completed: false, description: '' });
}
// Completed work carries the archive record the app writes on completion, so it
// appears in Archive; earlier weeks give Insights and Archive real history.
const history = listLayout || splitDay ? [] : buildSampleHistory();
const allTasks = [...tasks.map(completedAt), ...history];
if (morning) {
  const { date, minutes } = getAppClock(new Date(), useTimezoneStore.getState().timezone);
  const start = Math.max(0, Math.floor(minutes / 15) * 15 - 15);
  const current: Task = { ...tasks[0], title: 'Edit the opening scene', category: 'film',
    date, time: minutesToTime(start), duration: 60, completed: false, reminders: [5],
    subtasks: params.get('scenario') === 'steps'
      ? [{ id: 'line', title: 'Choose the first line of dialogue', completed: false }] : [] };
  allTasks.splice(0, allTasks.length, current);
  document.title = 'Spacetime · Returning to Focus';
}
if (!reminders && (splitDay || preview === 'month')) {
  const event: CalendarEvent = {
    id: 'grip', calendarId: 'sample', title: 'Bellingham Grip', date: '2026-12-09',
    endDate: null, time: null, duration: 1440, isAllDay: true, location: null, description: null, color: null,
  };
  const events: CalendarEvent[] = splitDay ? [event] : [
    { ...event, date: '2026-12-08', endDate: '2026-12-10' },
    { ...event, id: 'meeting', title: 'Client meeting', time: '13:00', isAllDay: false, duration: 60 },
    { ...event, id: 'opening', title: 'Gallery opening', date: '2026-12-12', time: '18:00', isAllDay: false, duration: 120 },
  ];
  // The offline client clears calendars on initial sign-out. Wait for that
  // event instead of racing it with the first render of this fixture.
  const { data } = supabase.auth.onAuthStateChange((type) => {
    if (type !== 'INITIAL_SESSION') return;
    useCalendarStore.setState({
      calendars: [{ id: 'sample', google_calendar_id: 'sample', name: 'Sample', visible: true, color: null }],
      eventsById: Object.fromEntries(events.map(e => [e.id, e])), events,
    });
    data.subscription.unsubscribe();
  });
}
const checkInsPreview = preview === 'check-ins';
const lessonPreview = preview === 'space-lessons';
const onboarding = preview === 'onboarding' || lessonPreview;

// Jump ahead in the isolated sample without changing the device clock.
function PreviewLessons() {
  useEffect(() => {
    const day = Math.max(1, Math.min(31, Math.trunc(Number(params.get('day'))) || 1));
    const start = formatLocalDate(addDays(new Date(), 1 - day));
    useTutorialStore.setState({ step: 4, active: false, lessons: startLessons(start) });
    useLibraryStore.getState().setPanelOpen(true);
  }, []);
  return null;
}

if (onboarding) document.title = 'Spacetime · Getting started';
const emptyPreview = onboarding || preview === 'empty' || preview === 'empty-day';
const rawScenario = params.get('scenario') as CheckInSampleScenarioId | null;
const initialScenario: CheckInSampleScenarioId =
  rawScenario && CHECK_IN_SAMPLE_SCENARIOS.some((s) => s.id === rawScenario)
    ? rawScenario
    : 'move-3-split';
const viewMode = preview === 'focus' ? 'focus' : preview === 'month' ? 'calendar' : onboarding || preview === 'empty-day' || splitDay || listLayout ? 'day' : 'week';
if (emptyPreview) {
  try {
    localStorage.removeItem('spacetime_first_seen_at');
    localStorage.removeItem('spacetime_entry_count');
  } catch {
    // ignore storage errors
  }
}
useTaskStore.setState({
  tasks: emptyPreview ? [] : allTasks,
  editingTaskId: setup ? allTasks.find(t => t.title === 'Director call')!.id : null,
  viewMode,
  ...(listLayout ? { daySubMode: 'list' as const, hasInitializedSubModes: true } : {}),
  currentDate: listDemo ? '2027-08-23' : onboarding ? getTodayInTz(useTimezoneStore.getState().timezone) : '2026-12-09',
  ...(emptyPreview || settingsDemo ? DEFAULT_DAY_WINDOW : {
    dayStartHour: listLayout ? 6 : splitDay ? 7 : 8,
    dayEndHour: listLayout ? 21 : splitDay ? 17 : 19,
  }),
});
useTimezoneStore.setState({ soundEnabled:false, notificationLevel:'manual' });
if (reminders || listLayout) {
  document.title = listDemo ? 'Spacetime · Day list' : settingsDemo ? 'Spacetime · Settings preview' : 'Spacetime · Reminder preview';
  useTimezoneStore.getState().setCheckInsRollout(true);
}
useBillingStore.setState({ loaded:true });
const inbox: [string,number][] = listLayout ? [['Order clay',15],['Send proof sheet',30]] : [['Update profile',30],['Order mini split',15],['Send invoice',15],['Call Grant',15]];
useLibraryStore.setState({
  hideAvailable: true,
  categories: reminders ? [...sampleCategories, { value: 'meetings', label: 'Meetings' }] : sampleCategories,
  items: emptyPreview
    ? []
    : [...inbox.map(([title,defaultDuration],i) => ({
        id:crypto.randomUUID(), title, defaultDuration, note:'', category:'', isUrgent:false, isImportant:false,
        dueDate: null, subtasks:[], createdAt: new Date(Date.now() - i * 1000).toISOString(),
      })), ...(listLayout || splitDay ? [] : sampleLibraryHistory())],
});
if (tagsPreview) {
  document.title = 'Spacetime · Tags';
  const client = { id: 'alder', name: 'Alder Films', email: '', address: '', notes: '', archived: false, createdAt: '', updatedAt: '' };
  useClientStore.setState({ loaded: true, clients: [client] });
  const setting = (tagValue: string) => ({
    id: tagValue, tagValue, billable: false, parentOnly: false, rateType: 'hourly' as const, hourlyRate: 0,
    flatRate: 0, flatItems: [], currency: 'USD', clientName: '', clientId: null,
  });
  useBillingStore.setState({
    settings: [{ ...setting('film'), clientName: client.name, clientId: client.id }, setting('studio')],
    upsertSettings: async (v, patch) => {
      useBillingStore.setState(({ settings }) => ({
        settings: [...settings.filter(s => s.tagValue !== v), { ...(settings.find(s => s.tagValue === v) ?? setting(v)), ...patch }],
      }));
      return { ok: true };
    },
    removeSettings: async v => {
      useBillingStore.setState(({ settings }) => ({ settings: settings.filter(s => s.tagValue !== v) }));
      return { ok: true };
    },
  });
  useLibraryStore.setState({ categories: [
    { value: 'film', label: 'Coast', icon: 'Clapperboard' },
    { value: 'film/edit', label: 'Coast / Edit', icon: 'Scissors' },
    { value: 'film/edit/color', label: 'Coast / Edit / Color grade', icon: 'Palette' },
    { value: 'film/sound', label: 'Coast / Sound', icon: 'Headphones' },
    { value: 'studio', label: 'Studio', icon: 'Aperture' },
    { value: 'exercise', label: 'Cycling', icon: 'Bike' },
    { value: 'pottery', label: 'Pottery', icon: 'Amphora' },
    { value: 'school', label: 'School', icon: 'BookOpen' },
    { value: 'writing', label: 'Writing', icon: 'Pen' },
    { value: 'travel', label: 'Travel', icon: 'Mountain', archived: true },
  ] });
}
useGoalsStore.setState({ goals: emptyPreview ? [] : sampleGoals, lastCelebrated: {} });
useReflectionStore.setState(sampleReflection(emptyPreview ? [] : allTasks));
// The sample's starting week is not an undoable change.
clearHistory();
if (checkInsPreview) {
  applyCheckInsScenario(initialScenario, { triggerPrompt: true });
}
initColorScheme();
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient()}><BrowserRouter><TooltipProvider>
    <TutorialAccountContext.Provider value={onboarding ? { id: 'sample', createdAt: new Date().toISOString(), preview: true } : null}>
      <AppEntryAccountContext.Provider value={morning ? 'sample' : null}>
        {['admin','beta','beta-signup','beta-checkin','welcome'].includes(preview) ? <BetaPreview preview={preview}/> : <StudyWrapper><SettingsSample><Index initialSettingsOpen={settingsDemo} /></SettingsSample>{preview === 'subscription' && <PreviewSubscription />}{tagsPreview && <PreviewTags />}</StudyWrapper>}
      </AppEntryAccountContext.Provider>
      {lessonPreview && <PreviewLessons />}
    </TutorialAccountContext.Provider>
    <LibraryDueDatePrompt /><Toaster />
    {checkInsPreview && <CheckInsSampleBar initialScenario={initialScenario} />}
  </TooltipProvider></BrowserRouter></QueryClientProvider>
);
