/* nav v2 */
import { useState, useRef, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useTaskStore, ViewMode, DaySubMode, WeekSubMode } from '@/store/taskStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useTimezoneStore, getTzAbbr } from '@/store/timezoneStore';
import { useAuth } from '@/hooks/useAuth';
import { useIsMobile } from '@/hooks/use-mobile';
import { useSubscription } from '@/hooks/useSubscription';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import {
  Focus, List, CalendarDays, Grid3X3, Repeat,
  CircleDashed, Clock, LogOut, Settings, MoreHorizontal, X, ArchiveRestore, BarChart3, Scan, Maximize, PauseCircle, MessageSquarePlus, Receipt, HelpCircle
} from 'lucide-react';
import { useQuickAddStore } from '@/store/quickAddStore';
import { Plus, Check } from 'lucide-react';
import { useBillingStore } from '@/store/billingStore';
import { TitleAIStatus } from '@/components/TitleAIStatus';
import { TitleReviewDialog } from '@/components/TitleReviewDialog';
import { openLimbo } from './LimboPreview';
import { isLimboTask } from '@/utils/taskVisibility';
import { SpacetimeMark } from '@/components/SpacetimeMark';

const views: { mode: ViewMode; icon: typeof Focus; label: string }[] = [
  { mode: 'focus', icon: Focus, label: 'Focus' },
  { mode: 'day', icon: List, label: 'Day' },
  { mode: 'week', icon: CalendarDays, label: 'Week' },
  { mode: 'calendar', icon: Grid3X3, label: 'Month' },
];

export function AppNav() {
  const viewMode = useTaskStore((s) => s.viewMode);
  const setViewMode = useTaskStore((s) => s.setViewMode);
  const daySubMode = useTaskStore((s) => s.daySubMode);
  const setDaySubMode = useTaskStore((s) => s.setDaySubMode);
  const weekSubMode = useTaskStore((s) => s.weekSubMode);
  const setWeekSubMode = useTaskStore((s) => s.setWeekSubMode);
  const dayToggleTarget = useTaskStore((s) => s.dayToggleTarget);
  const routinesEnabled = useTaskStore((s) => s.routinesEnabled);
  const toggleRoutines = useTaskStore((s) => s.toggleRoutines);
  const libPanelOpen = useLibraryStore((s) => s.panelOpen);
  const setLibPanelOpen = useLibraryStore((s) => s.setPanelOpen);
  const setLibSidebarMode = useLibraryStore((s) => s.setSidebarMode);
  const toggleLibraryFullScreen = () => {
    if (!libPanelOpen) setLibSidebarMode(false);
    setLibPanelOpen(!libPanelOpen);
  };
  const hasTimelineLayout = (viewMode === 'week' && weekSubMode === 'timeline') ||
    (viewMode === 'day' && daySubMode === 'timeline');
  const showBillingPref = useTimezoneStore(s => s.showBilling);
  const billingSettings = useBillingStore(s => s.settings);
  const billingLoaded = useBillingStore(s => s.loaded);
  const loadBilling = useBillingStore(s => s.load);
  // Load billing settings on mount so the Billing nav item appears
  // immediately if any tag is billable (otherwise it would only show
  // up after the user opened Settings or the Billing panel).
  useEffect(() => { if (!billingLoaded) loadBilling(); }, [billingLoaded, loadBilling]);
  const hasBillableTag = billingSettings.some(s => s.billable);
  const showBilling = showBillingPref || hasBillableTag;
  const libCount = useLibraryStore(
    (s) => s.items.filter((i) => !i.completed && !i.deletedAt).length
  );
  const libUrgentCount = useLibraryStore((s) => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    // Calculate date 3 weekdays from now
    let remaining = 3;
    const limit = new Date(today);
    while (remaining > 0) {
      limit.setDate(limit.getDate() + 1);
      const dow = limit.getDay();
      if (dow !== 0 && dow !== 6) remaining--;
    }
    return s.items.filter((i) => {
      if (i.completed || i.deletedAt) return false;
      if (!i.dueDate) return false;
      const due = new Date(i.dueDate + 'T12:00:00');
      due.setHours(0, 0, 0, 0);
      return due <= limit;
    }).length;
  });
  const { signOut } = useAuth();
  const { subscription, trialDaysLeft, cancellingDaysLeft, isAdmin } = useSubscription();
  const [newUserCount, setNewUserCount] = useState(0);
  const waitingCount = useTaskStore((s) => s.tasks.filter(isLimboTask).length);
  const isMobile = useIsMobile();
  const [moreOpen, setMoreOpen] = useState(false);
  const [titleReviewOpen, setTitleReviewOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);

  // Admin: check for new users
  useEffect(() => {
    if (!isAdmin) return;
    const checkNewUsers = async () => {
      const { supabase } = await import('@/integrations/supabase/client');
      const { count } = await supabase.from('profiles').select('*', { count: 'exact', head: true });
      const lastSeen = parseInt(localStorage.getItem('admin_seen_user_count') || '0', 10);
      if (count && count > lastSeen) {
        setNewUserCount(count - lastSeen);
      }
    };
    checkNewUsers();
  }, [isAdmin]);

  // Clear new-user badge when settings opens
  useEffect(() => {
    if (!isAdmin) return;
    const handler = async () => {
      const { supabase } = await import('@/integrations/supabase/client');
      const { count } = await supabase.from('profiles').select('*', { count: 'exact', head: true });
      if (count) localStorage.setItem('admin_seen_user_count', String(count));
      setNewUserCount(0);
    };
    window.addEventListener('toggle-settings', handler);
    return () => window.removeEventListener('toggle-settings', handler);
  }, [isAdmin]);

  // Close overflow menu on outside click
  useEffect(() => {
    if (!isMobile || !moreOpen) return;
    const handler = (e: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node) && !(e.target as Element).closest('[data-more-menu]')) {
        setMoreOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [moreOpen, isMobile]);

  // Close overflow on route/view change
  useEffect(() => { setMoreOpen(false); }, [viewMode]);

  const menu = (
    <div className="py-1">
      {!isMobile && (viewMode === 'week' || viewMode === 'day') && (
        <div className="paper-formats">
          {(viewMode === 'week' ? ['timeline', 'list'] as const : ['timeline', 'list', 'sequencer'] as const).map(mode => (
            <button key={mode} aria-pressed={mode === (viewMode === 'week' ? weekSubMode : daySubMode)}
              onClick={() => {
                if (viewMode === 'week' && mode !== 'sequencer') setWeekSubMode(mode);
                else setDaySubMode(mode);
                setMoreOpen(false);
              }}>{mode === 'timeline' ? 'Grid' : mode === 'list' ? 'List' : 'Sequencer'}</button>
          ))}
        </div>
      )}
      <OverflowItem
        icon={<Repeat size={18} strokeWidth={1.5} />}
        label={routinesEnabled ? 'Routines on' : 'Routines off'}
        active={routinesEnabled}
        onClick={() => { toggleRoutines(); }}
      />
      <OverflowItem
        icon={<ArchiveRestore size={18} strokeWidth={1.5} />}
        label="Archive"
        dataTutorial="archive-trigger"
        onClick={() => { window.dispatchEvent(new CustomEvent('toggle-archive')); setMoreOpen(false); }}
      />
      <OverflowItem
        icon={<BarChart3 size={18} strokeWidth={1.5} />}
        label="Insights"
        onClick={() => { window.dispatchEvent(new CustomEvent('toggle-analytics')); setMoreOpen(false); }}
      />
      {showBilling && (
        <OverflowItem
          icon={<Receipt size={18} strokeWidth={1.5} />}
          label="Billing"
          onClick={() => { window.dispatchEvent(new CustomEvent('toggle-billing')); setMoreOpen(false); }}
        />
      )}

      <div className="border-t border-border/40 my-1" />

      <OverflowItem
        icon={<MessageSquarePlus size={18} strokeWidth={1.5} />}
        label="Send feedback"
        onClick={() => { window.dispatchEvent(new CustomEvent('toggle-feedback')); setMoreOpen(false); }}
      />
      <OverflowItem
        icon={<HelpCircle size={18} strokeWidth={1.5} />}
        label="Help & tips"
        onClick={() => { window.dispatchEvent(new CustomEvent('open-help')); setMoreOpen(false); }}
      />
      <OverflowItem
        icon={<Settings size={18} strokeWidth={1.5} />}
        badge={newUserCount ? String(newUserCount) : undefined}
        label={`Settings · ${getTzAbbr(useTimezoneStore.getState().timezone)}`}
        onClick={() => { window.dispatchEvent(new CustomEvent('toggle-settings')); setMoreOpen(false); }}
      />
      <div className="border-t border-border/40 my-1" />
      <TitleAIStatus />
      <OverflowItem icon={<List size={18} strokeWidth={1.5} />} label="Review upcoming titles" onClick={() => { setMoreOpen(false); setTitleReviewOpen(true); }} />
      <div className="border-t border-border/40 my-1" />
      <OverflowItem
        icon={<LogOut size={18} strokeWidth={1.5} />}
        label="Sign out"
        onClick={() => { signOut(); setMoreOpen(false); }}
        destructive
      />
    </div>
  );

  if (isMobile) {
    return (
      <>
        <TitleReviewDialog open={titleReviewOpen} onOpenChange={setTitleReviewOpen} />

        {/* Overflow menu — opens upward from bottom nav */}
        <AnimatePresence>
          {moreOpen && (
            <motion.div data-more-menu
              initial={{ opacity: 0, y: 16, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 16, scale: 0.95 }}
              transition={{ duration: 0.15 }}
              className="paper-sheet paper-menu fixed right-2 bottom-[76px] w-64 overflow-hidden z-[51]"
            >
              {menu}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Fixed bottom nav bar */}
        <nav
          className="paper-bottom-nav fixed bottom-0 left-0 right-0 z-40"
          style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
          ref={moreRef}
        >
          <div className="flex items-center justify-between px-2 py-1.5">
            {hasTimelineLayout ? <ScanButton /> : waitingCount > 0 ? (
              <button className="paper-tab paper-nav-limbo" type="button" onClick={openLimbo}
                aria-label={`Open Limbo, ${waitingCount} overdue`}>
                <PauseCircle size={18} strokeWidth={1.5} />
                <span>Limbo</span>
              </button>
            ) : <div className="w-[40px]" />}

            {/* View tabs — primary action */}
            <div className="paper-tabbar flex items-center">
              {views.map(({ mode, icon: Icon, label }) => (
                <button
                  key={mode}
                  onClick={() => {
                    if (libPanelOpen) {
                      setLibPanelOpen(false);
                      if (viewMode !== mode) setViewMode(mode);
                      return;
                    }
                    if (mode === 'day' && viewMode === 'day') {
                      setDaySubMode(daySubMode === 'timeline' ? dayToggleTarget : 'timeline');
                      return;
                    }
                    if (mode === 'week' && viewMode === 'week') {
                      setWeekSubMode(weekSubMode === 'timeline' ? 'list' : 'timeline');
                      return;
                    }
                    setViewMode(mode);
                  }}
                  aria-current={!libPanelOpen && viewMode === mode ? 'page' : undefined}
                  className="paper-tab"
                >
                  <Icon size={19} strokeWidth={1.5} />
                  <span>{label}</span>
                </button>
              ))}
              {/* Library tab — sits alongside view tabs */}
              <button
                data-library-nav-btn
                data-tutorial="library-button"
                onClick={toggleLibraryFullScreen}
                aria-current={libPanelOpen ? 'page' : undefined}
                aria-label={libUrgentCount > 0 ? `Space, ${libUrgentCount} due soon` : 'Space'}
                className="paper-tab"
              >
                <CircleDashed size={19} strokeWidth={1.5} />
                <span>Space</span>
                {libUrgentCount > 0 && <span className="paper-count" aria-hidden="true">{libUrgentCount}</span>}
              </button>
            </div>

            {/* More button */}
            <button
              aria-label="More"
              aria-expanded={moreOpen}
              data-tutorial="archive-trigger"
              onClick={() => setMoreOpen((o) => !o)}
              className="paper-tab paper-tab-more"
            >
              {moreOpen ? <X size={20} strokeWidth={1.5} /> : <MoreHorizontal size={20} strokeWidth={1.5} />}
            </button>
          </div>
        </nav>
      </>
    );
  }

  return (
    <>
    <TitleReviewDialog open={titleReviewOpen} onOpenChange={setTitleReviewOpen} />
    <nav className="paper-nav" aria-label="Spacetime">
      <div className="paper-brand">
        <SpacetimeMark size={30} />
        Spacetime
        {import.meta.env.DEV && import.meta.env.MODE === 'sample' && (
          <button className="sample-reset" title="Sample data only. Reload to reset the week." onClick={() => location.reload()}>Sample ↺</button>
        )}
      </div>
      <div className="paper-views">
        {views.map(({mode,label}) => (
          <button key={mode} aria-current={viewMode === mode ? 'page' : undefined}
            title={viewMode === mode && (mode === 'week' || mode === 'day') ? 'Switch layout' : undefined}
            onClick={() => {
              if (mode === 'day' && viewMode === mode) setDaySubMode(daySubMode === 'timeline' ? dayToggleTarget : 'timeline');
              else if (mode === 'week' && viewMode === mode) setWeekSubMode(weekSubMode === 'timeline' ? 'list' : 'timeline');
              else setViewMode(mode);
            }}>{label}</button>
        ))}
      </div>
      <div className="paper-tools">
          {/* Trial indicator — clickable to open subscription */}
          {subscription?.status === 'trialing' && trialDaysLeft > 0 && (
            <button
              onClick={() => window.dispatchEvent(new CustomEvent('toggle-subscribe'))}
              className="paper-nav-note"
            >
              Trial · {trialDaysLeft} {trialDaysLeft === 1 ? 'day' : 'days'} left
            </button>
          )}

          {/* Active subscription — show countdown when ≤7 days until renewal */}
          {subscription?.status === 'active' && subscription.current_period_end && !subscription.lifetime_access && (() => {
            const end = new Date(subscription.current_period_end);
            const now = new Date();
            const daysLeft = Math.max(0, Math.ceil((end.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)));
            if (daysLeft > 7 || daysLeft <= 0) return null;
            return (
              <button
                onClick={() => window.dispatchEvent(new CustomEvent('toggle-subscribe'))}
                className="paper-nav-note"
              >
                Renews in {daysLeft} {daysLeft === 1 ? 'day' : 'days'}
              </button>
            );
          })()}

          {/* Cancelling indicator — shows days remaining */}
          {subscription?.status === 'cancelling' && cancellingDaysLeft > 0 && cancellingDaysLeft <= 7 && (
            <button
              onClick={() => window.dispatchEvent(new CustomEvent('toggle-subscribe'))}
              className="paper-nav-note"
            >
              Ends in {cancellingDaysLeft} {cancellingDaysLeft === 1 ? 'day' : 'days'}
            </button>
          )}


        {viewMode !== 'focus' && !hasTimelineLayout && waitingCount > 0 && (
          <button type="button" onClick={openLimbo} aria-label={`Open Limbo, ${waitingCount} overdue`}>Limbo</button>
        )}
        {viewMode !== 'focus' && (!hasTimelineLayout || libPanelOpen) && <button data-library-nav-btn data-tutorial="library-button"
          aria-expanded={libPanelOpen} title={`Space · ${libCount} tasks · ${libUrgentCount} due soon`}
          onClick={toggleLibraryFullScreen}>Space</button>}
        <button aria-label="Add task" title="Add task" onClick={() => useQuickAddStore.getState().openBar()}>
          <Plus size={23} strokeWidth={1.4} />
        </button>
        <Popover open={moreOpen} onOpenChange={setMoreOpen}>
          <PopoverTrigger asChild>
            <button title="More" aria-label="More"><MoreHorizontal size={20} strokeWidth={1.5} /></button>
          </PopoverTrigger>
          <PopoverContent align="end" className="paper-menu w-60 p-1 max-h-[80vh] overflow-y-auto">
            {menu}
          </PopoverContent>
        </Popover>
      </div>
    </nav>
    </>
  );
}

/* ── Scan button with long-press menu ── */
function ScanButton() {
  const [menuOpen, setMenuOpen] = useState(false);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const didLongPress = useRef(false);
  const pointerMoved = useRef(false);
  const startPos = useRef<{ x: number; y: number } | null>(null);
  const lastTapTime = useRef(0);

  const handlePointerDown = useCallback((e: React.PointerEvent) => {
    didLongPress.current = false;
    pointerMoved.current = false;
    startPos.current = { x: e.clientX, y: e.clientY };
    longPressTimer.current = setTimeout(() => {
      didLongPress.current = true;
      setMenuOpen(true);
    }, 400);
  }, []);

  const handlePointerMove = useCallback((e: React.PointerEvent) => {
    if (!startPos.current) return;
    const dx = Math.abs(e.clientX - startPos.current.x);
    const dy = Math.abs(e.clientY - startPos.current.y);
    if (dx > 5 || dy > 5) {
      pointerMoved.current = true;
      if (longPressTimer.current) { clearTimeout(longPressTimer.current); longPressTimer.current = null; }
    }
  }, []);

  const handlePointerUp = useCallback(() => {
    if (longPressTimer.current) { clearTimeout(longPressTimer.current); longPressTimer.current = null; }
    if (!didLongPress.current && !pointerMoved.current) {
      const now = Date.now();
      if (now - lastTapTime.current < 350) {
        // Double tap → focus zoom
        window.dispatchEvent(new CustomEvent('focus-current'));
        lastTapTime.current = 0;
      } else {
        lastTapTime.current = now;
        window.dispatchEvent(new CustomEvent('fit-to-tasks'));
      }
    }
    startPos.current = null;
  }, []);

  const handlePointerCancel = useCallback(() => {
    if (longPressTimer.current) { clearTimeout(longPressTimer.current); longPressTimer.current = null; }
    startPos.current = null;
  }, []);

  useEffect(() => {
    return () => { if (longPressTimer.current) clearTimeout(longPressTimer.current); };
  }, []);

  return (
    <div className="flex items-center gap-0">
      {/* Fit Tasks — Scan + "T" */}
      <button
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onClick={(e) => e.preventDefault()}
        
        className="relative flex items-center justify-center w-[40px] h-[44px] rounded-md text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors touch-none select-none"
        title="Fit tasks (double-tap to focus, long-press for more)"
      >
        <Scan size={18} strokeWidth={1.5} />

      </button>

      {/* Long-press popover */}
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger asChild>
          <span className="absolute inset-0 pointer-events-none" />
        </PopoverTrigger>
        <PopoverContent className="w-36 p-1.5" align="start" side="top" sideOffset={6}>
          <div className="flex flex-col gap-0.5">
            <button
              onClick={() => { window.dispatchEvent(new CustomEvent('fit-to-tasks')); setMenuOpen(false); }}
              className="flex items-center gap-2 px-2 py-1.5 rounded-sm text-[10px] font-mono tracking-wider text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors w-full text-left"
            >
              <Scan size={11} strokeWidth={1.5} />
              FIT TASKS
            </button>
            <button
              onClick={() => { window.dispatchEvent(new CustomEvent('focus-current')); setMenuOpen(false); }}
              className="flex items-center gap-2 px-2 py-1.5 rounded-sm text-[10px] font-mono tracking-wider text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors w-full text-left"
            >
              <Clock size={11} strokeWidth={1.5} />
              FOCUS
            </button>
            <button
              onClick={() => { window.dispatchEvent(new CustomEvent('frame-all')); setMenuOpen(false); }}
              className="flex items-center gap-2 px-2 py-1.5 rounded-sm text-[10px] font-mono tracking-wider text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors w-full text-left"
            >
              <Maximize size={11} strokeWidth={1.5} />
              FRAME ALL
            </button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

/* ── Overflow menu item ── */
function OverflowItem({
  icon,
  label,
  badge,
  active,
  destructive,
  dataTutorial,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  badge?: string;
  active?: boolean;
  destructive?: boolean;
  dataTutorial?: string;
  onClick: () => void;
}) {
  return (
    <button
      data-tutorial={dataTutorial}
      onClick={onClick}
      role={active === undefined ? undefined : 'menuitemcheckbox'}
      aria-checked={active === undefined ? undefined : active}
      className={`paper-menu-item ${destructive ? 'is-quiet' : ''}`}
    >
      <span className="paper-menu-icon">{icon}</span>
      <span className="flex-1">{label}</span>
      {badge && <span className="paper-count">{badge}</span>}
      {active && !badge && <Check size={16} strokeWidth={1.75} aria-hidden="true" />}
    </button>
  );
}
