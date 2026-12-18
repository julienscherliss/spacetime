import type { TutorialEvent } from '../events';

export interface TutorialStep {
  id: string;
  /** data-tutorial attribute value, or null for a centered modal */
  anchor: string | null;
  /** Additional anchor to exclude from the dim mask (no highlight ring). */
  dimExclude?: string;
  title?: string;
  body: string;
  /** Optional secondary tooltip body, shown sequentially after Continue */
  body2?: string;
  body3?: string;
  /** Label for the continue button (default "Continue"). null = no button. */
  cta?: string | null;
  /** If set, advance automatically when this event fires. */
  awaitEvent?: TutorialEvent;
  /** Optional checklist labels (purely visual) for guided creation. */
  checklist?: string[];
  /** If true, no dim mask is rendered (tooltip only). */
  noDim?: boolean;
  /** If true and centered, dock tooltip to the bottom of the viewport. */
  dockBottom?: boolean;
}

export const part1Steps: TutorialStep[] = [
  {
    id: 'welcome',
    anchor: null,
    title: 'Welcome to Spacetime',
    body:
      'Spacetime helps you organize your life across time. Add tasks to Space, give them a due date, and let the system quietly surface what matters.',
    cta: 'Continue',
  },
  {
    id: 'library-intro',
    anchor: 'library-button',
    body: 'Your Space is where tasks live before they need attention.',
    body2:
      'Give tasks a due date when they have a deadline, or leave them unscheduled until you are ready.',
    cta: 'Open Space',
    awaitEvent: 'tutorial:library-opened',
  },
  {
    id: 'create-tasks',
    anchor: 'library-add',
    dimExclude: 'library-panel',
    title: 'Add three real tasks',
    body: '',
    checklist: ['Today', 'This week', '3+ months'],
    cta: null,
    dockBottom: true,
  },
  {
    id: 'urgency',
    anchor: 'library-list',
    dimExclude: 'library-panel',
    body:
      'As tasks approach their due date, they become more visually emphasized.',
    body2: 'Spacetime quietly surfaces what deserves your attention.',
    cta: 'Continue',
  },
  {
    id: 'completion',
    anchor: 'library-list',
    dimExclude: 'library-panel',
    body:
      'When a task is finished, mark it complete. Spacetime will remember it for you.',
    cta: null,
    awaitEvent: 'tutorial:task-completed',
  },
  {
    id: 'schedule-drag',
    anchor: null,
    noDim: true,
    dockBottom: true,
    body:
      'Tasks can be moved to your schedule too. Press and hold a Space task, then click onto your schedule to place it.',
    cta: null,
    awaitEvent: 'tutorial:task-scheduled',
  },
  {
    id: 'schedule-adjust',
    anchor: null,
    noDim: true,
    dockBottom: true,
    body:
      'Once a task is on your schedule, drag or press and hold to move it to a new time.',
    body2:
      'To change how long it takes, drag the right top or bottom corner of the block to resize it.',
    cta: 'Got it',
  },
  {
    id: 'schedule-complete',
    anchor: null,
    noDim: true,
    dockBottom: true,
    body:
      'Now try finishing one — double-tap the block to mark it complete.',
    cta: null,
    awaitEvent: 'tutorial:task-completed',
  },
  {
    id: 'schedule-restore',
    anchor: null,
    noDim: true,
    dockBottom: true,
    body:
      'Completed by accident? No problem — double-tap a completed task to restore it.',
    cta: 'Got it',
  },
  {
    id: 'archive',
    anchor: 'archive-trigger',
    body: 'Completed tasks are not deleted forever.',
    body2:
      'They move into the Archive, where they can always be revisited or restored later.',
    body3: 'Your history stays with you.',
    cta: 'Open Archive',
    awaitEvent: 'tutorial:archive-opened',
  },
  {
    id: 'done',
    anchor: null,
    title: "You're ready to start using Spacetime",
    body:
      'Add tasks when they enter your life. Let time determine what deserves attention.',
    cta: 'Finish',
  },
  {
    id: 'help',
    anchor: null,
    title: 'One more thing',
    body:
      'Anytime you need a refresher, Help & Tips has guides for every feature in Spacetime.',
    cta: 'Open Help',
  },
];