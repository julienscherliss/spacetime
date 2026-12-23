import { useCarryStore } from '@/store/carryStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useState } from 'react';
import { DayHourFields } from '@/components/DayHourFields';
import { useTaskStore, type Task } from '@/store/taskStore';
import { MOVE, useTutorialStore } from './tutorialStore';
import { tomorrowInApp } from './dates';
import './hunt.css';

interface Props {
  date: string;
  today: string;
  mobile: boolean;
  navigate: (date: string) => void;
  hasBlock: boolean;
  tasks: Task[];
}

function ChooseHours() {
  const [start, setStart] = useState(() => useTaskStore.getState().dayStartHour);
  const [end, setEnd] = useState(() => useTaskStore.getState().dayEndHour);
  const finish = useTutorialStore(s => s.finishHours);
  return (
    <div className="hunt-guide hunt-hours" role="region" aria-label="Choose visible hours">
      <div className="hunt-question">
        <div>What does a typical day look like for you?</div>
        <p>Choose the hours shown in Day and Week. You can change them in Settings.</p>
      </div>
      <div className="hunt-range">
        <DayHourFields compact start={start} end={end} onChange={(from, to) => {
          setStart(from);
          setEnd(to);
        }} />
      </div>
      <div className="hunt-actions">
        <button type="button" className="hunt-skip" onClick={finish}>Skip</button>
        <button type="button" className="hunt-continue" onClick={() => {
          useTaskStore.getState().setDayHours(start, end);
          finish();
        }}>Continue</button>
      </div>
    </div>
  );
}

export function HuntGuide({ date, today, mobile, navigate, hasBlock, tasks }: Props) {
  const step = useTutorialStore(s => s.active ? s.step : -1);
  const hoursKey = useTutorialStore(s => s.hoursPending ? s.key ?? 'preview' : null);
  const moved = useTutorialStore(s => s.movedTo);
  const placement = useTutorialStore(s => s.placement);
  const justFinished = useTutorialStore(s => s.justFinished);
  const carrying = useCarryStore(s => s.carried);
  if (step === 0 && hoursKey) return <ChooseHours key={hoursKey} />;
  if (justFinished) return <div className="hunt-guide" role="status">You’re all set.</div>;

  // The drop already counted. Offer practice only while its actual block
  // is visible, so switching days or finishing it naturally moves on.
  const task = placement && tasks.find(t => t.id === placement.taskId && !t.completed && !t.archivedAt);
  if (task && !carrying && (step < 0 || step === 3)) {
    const hint = placement.id === 'lesson:resize'
      ? task.duration > placement.duration
        ? `Double-${mobile ? 'tap' : 'click'} the task to complete it.`
        : 'Pull the right edge of “Stretch a task” up or down to make it longer.'
      : placement.id === 'lesson:focus' ? 'When this task starts, open Focus. Choose +15m if you need more time.' : null;
    if (hint) return (
      <div className="hunt-guide" role="region" aria-label="Tutorial">
        <span className="hunt-number">{placement.guided && step === 3 ? '3 / 4' : 'Tip'}</span>
        <div aria-live="polite">{hint}</div>
        <button className="hunt-skip" onClick={() => useTutorialStore.setState({ placement: null })}>
          {step === 3 ? 'Continue' : 'Got it'}
        </button>
      </div>
    );
  }
  if (step < 0) return null;
  const tomorrow = tomorrowInApp(today);
  const tap = mobile ? 'Tap' : 'Click';
  const openSpace = () => useLibraryStore.getState().setPanelOpen(true);
  let message;
  if (step < 2 && date !== today) {
    message = <button onClick={() => navigate(today)}>Back to today’s practice</button>;
  } else if (step < 2 && !hasBlock) {
    message = <>Your day is full. <button onClick={() => useTutorialStore.getState().skipPractice()}>Start with Space</button></>;
  } else if (step === 0) {
    message = <>Double-{mobile ? 'tap' : 'click'} “Welcome to Spacetime” to complete it.</>;
  } else if (step === 1) {
    message = moved ? 'Task moved.' : carrying?.taskId === MOVE
      ? tap + ' another time to drop the task.' : mobile
        ? 'Hold “Move me”, then drag it to a new time.' : 'Drag “Move me” to a new time.';
  } else if (step === 2) {
    message = carrying?.fromLibrary ? tap + ' an open time to schedule your task.'
      : <>Schedule a task from Space. <button onClick={openSpace}>Open Space</button></>;
  } else {
    message = date === tomorrow ? tap + ' an open time and add a task for tomorrow.'
      : <>Plan something for tomorrow. <button onClick={() => navigate(tomorrow)}>Go to tomorrow</button></>;
  }

  return (
    <div className="hunt-guide" aria-label="Getting started" role="region">
      <span className="hunt-number">{step + 1} / 4</span>
      <div aria-live="polite">{message}</div>
      <button className="hunt-skip" onClick={() => useTutorialStore.getState().dismiss()}>Skip</button>
    </div>
  );
}

export function SpaceHuntHint({ hasLesson }: { hasLesson: boolean }) {
  const visible = useTutorialStore(s => s.active && s.step === 2);
  const hasTask = useLibraryStore(s => s.items.some(item => !item.completed && !item.deletedAt));
  if (!visible) return null;
  return <div className="hunt-guide" role="status">
    <span className="hunt-number">3 / 4</span>
    {hasTask ? 'Hold a task until Space closes, then pick a time.'
      : hasLesson ? 'Hold a tutorial to schedule it, or add your own task.'
        : 'Add something you want to do today.'}
  </div>;
}
