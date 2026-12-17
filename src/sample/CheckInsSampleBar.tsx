import { useState } from 'react';
import {
  applyCheckInsScenario,
  CHECK_IN_SAMPLE_SCENARIOS,
  type CheckInSampleScenarioId,
} from '@/sample/CheckInsSample';
import { useCheckInsStore } from '@/store/checkInsStore';
import { RotateCcw } from 'lucide-react';

/**
 * Sample-mode scenario bar for `sample.html?preview=check-ins`.
 * Never rendered in production builds.
 */
export function CheckInsSampleBar({ initialScenario }: { initialScenario: CheckInSampleScenarioId }) {
  const [scenario, setScenario] = useState<CheckInSampleScenarioId>(initialScenario);
  const simulateSaveFailure = useCheckInsStore((s) => s.simulateSaveFailure);
  const setSimulateSaveFailure = useCheckInsStore((s) => s.setSimulateSaveFailure);

  if (!import.meta.env.DEV || import.meta.env.MODE !== 'sample') return null;

  const selectScenario = (id: CheckInSampleScenarioId, triggerPrompt: boolean) => {
    setScenario(id);
    applyCheckInsScenario(id, { triggerPrompt });
  };

  return (
    <div
      data-checkins-sample-bar
      className="fixed top-14 sm:top-auto sm:bottom-3 left-3 z-[80] max-w-[calc(100vw-24px)] rounded-[10px] px-2.5 py-2 flex flex-wrap items-center gap-1.5 text-[11px] font-mono shadow-sm"
      style={{
        background: 'var(--paper-fill, #faf8f5)',
        border: '1px solid var(--paper-line, rgba(25, 25, 23, 0.14))',
      }}
    >
      <span className="text-[10px] uppercase tracking-wider text-muted-foreground/60 px-1">
        Check-ins sample
      </span>
      {CHECK_IN_SAMPLE_SCENARIOS.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => selectScenario(item.id, true)}
          className={`px-2 py-1 rounded-[5px] transition-colors ${
            scenario === item.id
              ? 'bg-foreground text-background'
              : 'text-foreground/75 hover:bg-black/[0.05]'
          }`}
        >
          {item.label}
        </button>
      ))}
      <button
        type="button"
        onClick={() => setSimulateSaveFailure(!simulateSaveFailure)}
        aria-pressed={simulateSaveFailure}
        className={`px-2 py-1 rounded-[5px] transition-colors ${
          simulateSaveFailure
            ? 'bg-destructive/15 text-destructive'
            : 'text-muted-foreground hover:text-foreground hover:bg-black/[0.05]'
        }`}
      >
        {simulateSaveFailure ? 'Save failure: ON' : 'Fail next save'}
      </button>
      <button
        type="button"
        onClick={() => selectScenario(scenario, false)}
        className="px-2 py-1 rounded-[5px] text-muted-foreground hover:text-foreground hover:bg-black/[0.05] inline-flex items-center gap-1"
        title="Reset scenario without auto-triggering move"
      >
        <RotateCcw size={11} />
        Reset
      </button>
    </div>
  );
}
