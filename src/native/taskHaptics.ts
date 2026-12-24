import { Capacitor, registerPlugin } from '@capacitor/core';

type TaskFeedback = 'ready' | 'pickup' | 'placed' | 'threshold' | 'complete';
const duration = { ready: 12, pickup: 28, placed: 15, threshold: 6, complete: 20 };
interface TaskHaptics { play(options: { feedback: TaskFeedback }): Promise<void> }
let native: TaskHaptics | undefined;

// Touch feedback is supplementary. Missing hardware or an older shell must
// never interrupt an edit or cause the same gesture to fire twice.
export function taskHaptic(feedback: TaskFeedback) {
  if (Capacitor.getPlatform() === 'ios') {
    native ??= registerPlugin<TaskHaptics>('TaskHaptics');
    void native.play({ feedback }).catch(() => {});
  } else if (typeof navigator !== 'undefined') {
    navigator.vibrate?.(duration[feedback]);
  }
}
