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
import { useTimezoneStore } from '@/store/timezoneStore';
import { useBillingStore } from '@/store/billingStore';
import { initColorScheme } from '@/store/colorSchemeStore';
import { LibraryDueDatePrompt } from '@/components/LibraryDueDatePrompt';
import Index from '@/pages/Index';
import { clearHistory } from '@/lib/undoHistory';
import { useGoalsStore } from '@/store/goalsStore';
import { useReflectionStore } from '@/store/reflectionStore';
import { buildSampleHistory, completedAt, sampleCategories, sampleGoals, sampleLibraryHistory, sampleReflection } from './sampleHistory';
import { applyCheckInsScenario, CHECK_IN_SAMPLE_SCENARIOS, type CheckInSampleScenarioId } from './CheckInsSample';
import { CheckInsSampleBar } from './CheckInsSampleBar';

const plan: [number, number, number, string, string][] = [
  [7, 10, 60, 'Film studies', 'school'], [7, 14, 120, 'Edit selects', 'film'],
  [8, 9, 180, 'Insulation', 'studio'], [9, 10, 180, 'Rough cut', 'film'],
  [9, 15, 60, 'Write', 'writing'], [10, 12, 300, 'Flight to NYC', 'travel'],
  [11, 9, 120, 'Color grade', 'film'], [12, 8, 60, 'Run', 'exercise'], [13, 16, 60, 'Plan week', ''],
];
const tasks = plan.map(([day, hour, duration, title, category], i): Task => ({
  id: crypto.randomUUID(), title, category, duration, type:'one-time', priority:0, originalPriority:0,
  date: '2026-12-' + String(day).padStart(2,'0'), time: String(hour).padStart(2,'0') + ':00',
  completed: day < 9, createdAt: new Date().toISOString(), moveCount:0,
  description: i === 3 ? 'Finish the first cut of the opening scene.' : '',
  subtasks: [],
}));
// Completed work carries the archive record the app writes on completion, so it
// appears in Archive; earlier weeks give Insights and Archive real history.
const history = buildSampleHistory();
const allTasks = [...tasks.map(completedAt), ...history];
const params = new URLSearchParams(location.search);
const preview = params.get('preview');
const checkInsPreview = preview === 'check-ins';
const emptyPreview = preview === 'empty' || preview === 'empty-day';
const rawScenario = params.get('scenario') as CheckInSampleScenarioId | null;
const initialScenario: CheckInSampleScenarioId =
  rawScenario && CHECK_IN_SAMPLE_SCENARIOS.some((s) => s.id === rawScenario)
    ? rawScenario
    : 'move-3-split';
const viewMode = preview === 'focus' ? 'focus' : preview === 'month' ? 'calendar' : preview === 'empty-day' ? 'day' : 'week';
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
  viewMode,
  currentDate: '2026-12-09',
  dayStartHour: 8,
  dayEndHour: 19,
});
useTimezoneStore.setState({ soundEnabled:false, notificationLevel:'off' });
useBillingStore.setState({ loaded:true });
const inbox: [string,number][] = [['Update profile',30],['Order mini split',15],['Send invoice',15],['Call Grant',15]];
useLibraryStore.setState({
  categories: sampleCategories,
  items: emptyPreview
    ? []
    : [...inbox.map(([title,defaultDuration],i) => ({
        id:crypto.randomUUID(), title, defaultDuration, note:'', category:'', isUrgent:false, isImportant:false,
        dueDate: null, subtasks:[], createdAt: new Date(Date.now() - i * 1000).toISOString(),
      })), ...sampleLibraryHistory()],
});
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
    <Index /><LibraryDueDatePrompt /><Toaster />
    {checkInsPreview && <CheckInsSampleBar initialScenario={initialScenario} />}
  </TooltipProvider></BrowserRouter></QueryClientProvider>
);
