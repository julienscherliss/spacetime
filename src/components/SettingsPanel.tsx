import { DeviceSignOutContext } from '@/hooks/deviceSignOut';
import { useTitlePreference } from '@/lib/taskTitle';
import type { User } from '@supabase/supabase-js';
import { AppEntryAccountContext } from '@/hooks/useAppEntryNavigation';
import { SignInMethods } from './SignInMethods';
import { linkingEnabled, methodsChanged } from '@/utils/accountLinking';
import { useState, useMemo, useEffect, useRef, useContext } from 'react';
import { useTimezoneStore, getTzAbbr, TIMEZONES } from '@/store/timezoneStore';
import type { MobilityMode } from '@/store/timezoneStore';
import type { CheckInThreshold } from '@/lib/checkIns/types';
import { useCalendarStore } from '@/store/calendarStore';
import { supabase } from '@/integrations/supabase/client';
import { X, Search, Globe, Repeat, MapPin, Calendar as CalIcon, RefreshCw, Unplug, HelpCircle, Moon, Shield, Lock, Bell, Type, Volume2, MessageSquarePlus, Sliders, Sunrise } from 'lucide-react';
import { toast } from 'sonner';
import { HelpPanel } from './HelpPanel';
import { ColorSchemePanel } from './ColorSchemePanel';
import { AdminPanel } from './AdminPanel';
import { DeleteAccountModal } from './DeleteAccountModal';
import { DebugPanel } from './DebugPanel';
import { isNativePlatform, isIOSNative } from '@/utils/nativePlatform';
import { PlanSettings } from './ManageSubscription';
import { useCurrentSubscription } from '@/hooks/useSubscription';
import { ReminderPermission } from './ReminderPermission';
import { useTaskStore } from '@/store/taskStore';
import { useBillingStore } from '@/store/billingStore';
import { useInvoiceStyleStore } from '@/store/invoiceStyleStore';
import { currencySymbol } from '@/lib/billingFormat';
import { OutArrow } from '@/components/OutArrow';

interface SettingsPanelProps {
  open: boolean;
  onClose: () => void;
  focusSection?: 'day-window' | 'account' | null;
  onFocusHandled?: () => void;
}

export function SettingsPanel({ open, onClose, focusSection, onFocusHandled }: SettingsPanelProps) {
  const { timezone, setTimezone, routinesFixedTime, setRoutinesFixedTime, autoDetect, setAutoDetect, darkMode, setDarkMode, mobilityMode, setMobilityMode, checkInsRollout, checkInsEnabled, setCheckInsEnabled, checkInThreshold, setCheckInThreshold, notificationLevel, setNotificationLevel, persistentOverdue, setPersistentOverdue, showCompletedTasks, setShowCompletedTasks, comfortMode, setComfortMode, soundEnabled, setSoundEnabled, showBilling, setShowBilling } = useTimezoneStore();
  const { enabled: shortenTitles, setEnabled: setShortenTitles } = useTitlePreference();
  const billingSettings = useBillingStore(s => s.settings);
  const loadBilling = useBillingStore(s => s.load);
  const billingLoaded = useBillingStore(s => s.loaded);
  const hasBillableTag = billingSettings.some(s => s.billable);
  const billingEffectivelyOn = showBilling || hasBillableTag;
  useEffect(() => { if (open && !billingLoaded) loadBilling(); }, [open, billingLoaded, loadBilling]);
  const styleLoaded = useInvoiceStyleStore(s => s.loaded);
  const loadStyle = useInvoiceStyleStore(s => s.load);
  const defaultCurrency = useInvoiceStyleStore(s => s.style.defaultCurrency);
  const saveStyle = useInvoiceStyleStore(s => s.save);
  useEffect(() => { if (open && !styleLoaded) loadStyle(); }, [open, styleLoaded, loadStyle]);
  const CURRENCIES = ['USD','EUR','GBP','CAD','AUD','JPY','CHF','SEK','NOK','DKK','MXN','BRL','INR','SGD','HKD','NZD','ZAR','PLN','TRY'];
  const { connected, email, calendars, loading, checkStatus, startAuth, refreshCalendarData, toggleCalendar, disconnect } = useCalendarStore();
  const nativeRuntime = isNativePlatform();
  const iosNative = isIOSNative();
  const [search, setSearch] = useState('');
  const [helpOpen, setHelpOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const { isAdmin, subscription } = useCurrentSubscription();
  const [pwMode, setPwMode] = useState<'closed' | 'change' | 'reset'>('closed');
  const [deleteAccountOpen, setDeleteAccountOpen] = useState(false);
  const [debugOpen, setDebugOpen] = useState(false);
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwLoading, setPwLoading] = useState(false);
  const accountRef = useRef<HTMLDivElement>(null);
  const owner = useContext(AppEntryAccountContext);
  const signOut = useContext(DeviceSignOutContext);
  const [account, setAccount] = useState<User | null>(null);
  const [accountError, setAccountError] = useState(false);
  const [refreshId, setRefreshId] = useState(0);
  const currentAccount = account?.id === owner || !owner ? account : null;
  const userEmail = currentAccount?.email || '';
  const emailConfirmed = !!currentAccount?.email_confirmed_at;
  const authProvider = currentAccount?.app_metadata?.provider;
  const emailLogin = !!currentAccount?.identities?.some(i => i.provider === 'email') || authProvider === 'email';
  const previewMethods = import.meta.env.MODE === 'sample' && new URLSearchParams(location.search).get('preview') === 'accounts';
  const [verifySending, setVerifySending] = useState(false);
  const dayStartHour = useTaskStore(s => s.dayStartHour);
  const dayEndHour = useTaskStore(s => s.dayEndHour);
  const setDayHours = useTaskStore(s => s.setDayHours);
  const formatHour = (h: number): string => {
    if (h === 0) return '12 AM';
    if (h === 12) return '12 PM';
    if (h === 24) return '12 AM';
    return h < 12 ? `${h} AM` : `${h - 12} PM`;
  };
  const [showAdvanced, setShowAdvanced] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('settings.showAdvanced') === '1';
  });
  const dayWindowRef = useRef<HTMLDivElement>(null);
  const [highlightDayWindow, setHighlightDayWindow] = useState(false);

  useEffect(() => {
    if (!open || focusSection !== 'day-window') return;
    setShowAdvanced(true);
    setHighlightDayWindow(true);
    const scrollTimer = window.setTimeout(() => {
      dayWindowRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      onFocusHandled?.();
    }, 40);
    const fadeTimer = window.setTimeout(() => {
      setHighlightDayWindow(false);
    }, 2200);
    return () => {
      window.clearTimeout(scrollTimer);
      window.clearTimeout(fadeTimer);
    };
  }, [open, focusSection, onFocusHandled]);
  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('settings.showAdvanced', showAdvanced ? '1' : '0');
    }
  }, [showAdvanced]);

  // Close nested Help panel when tutorial / external code dispatches close-settings
  useEffect(() => {
    const close = () => {
      setHelpOpen(false);
      setAdminOpen(false);
      setDebugOpen(false);
      setDeleteAccountOpen(false);
      setPwMode('closed');
    };
    window.addEventListener('close-settings', close);
    return () => window.removeEventListener('close-settings', close);
  }, []);

  useEffect(() => {
    setAccount(null);
    setDeleteAccountOpen(false);
    setAccountError(false);
    setPwMode('closed');
    setCurrentPw(''); setNewPw(''); setConfirmPw('');
    if (!open || import.meta.env.MODE === 'sample') return;
    const refresh = () => setRefreshId(n => n + 1);
    window.addEventListener(methodsChanged, refresh);
    return () => window.removeEventListener(methodsChanged, refresh);
  }, [open, owner, previewMethods]);

  useEffect(() => {
    if (!open || import.meta.env.MODE === 'sample') return;
    let active = true;
    supabase.auth.getUser().then(({ data: { user }, error }) => {
      if (!active) return;
      if (error || !user || (owner && user.id !== owner)) throw new Error();
      setAccount(user);
      setAccountError(false);
    }).catch(() => {
      if (active) { setAccount(null); setAccountError(true); }
    });
    return () => { active = false; };
  }, [open, owner, refreshId, previewMethods]);

  useEffect(() => {
    if (!open || focusSection !== 'account') return;
    accountRef.current?.scrollIntoView?.({ block: 'start' });
    onFocusHandled?.();
  }, [open, focusSection, onFocusHandled]);

  useEffect(() => {
    if (open) checkStatus();
  }, [open]);

  const filtered = useMemo(() => {
    if (!search) return TIMEZONES.slice(0, 50);
    const q = search.toLowerCase();
    return TIMEZONES.filter(tz => tz.toLowerCase().includes(q)).slice(0, 50);
  }, [search]);

  if (!open) return null;

  const detectedTz = Intl.DateTimeFormat().resolvedOptions().timeZone;

  return (
    <>
    <div className="paper-library fixed inset-0 z-50 bg-background flex flex-col">
      <div className="relative bg-background w-full h-full flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-6 py-3 border-b border-border/50 shrink-0">
          <div className="flex items-center gap-3">
            <h2 className="font-display font-bold text-foreground tracking-tight" style={{ fontSize: 'var(--ui-text-xl)' }}>Settings</h2>
            <button
              onClick={() => setShowAdvanced(v => !v)}
              title={showAdvanced ? 'Hide advanced settings' : 'Show advanced settings'}
              className={`flex items-center gap-1.5 px-2 py-1 rounded-sm border text-[10px] font-mono tracking-wider transition-colors ${
                showAdvanced
                  ? 'bg-primary/10 border-primary/30 text-primary'
                  : 'bg-muted/30 border-border/50 text-muted-foreground hover:text-foreground hover:bg-muted/50'
              }`}
            >
              <Sliders size={11} strokeWidth={1.5} />
              <span>Advanced</span>
              <div className={`ml-0.5 w-6 h-3 rounded-full transition-colors flex items-center px-0.5 ${
                showAdvanced ? 'bg-primary justify-end' : 'bg-border justify-start'
              }`}>
                <div className="w-2 h-2 rounded-full bg-white" />
              </div>
            </button>
          </div>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground transition-colors">
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-8 w-full max-w-2xl mx-auto space-y-4">
          {/* Routines timezone behavior — advanced */}
          {showAdvanced && (
          <div className="border-t border-border/30 pt-4">
            <div className="flex items-center gap-1.5 mb-2">
              <Repeat size={12} strokeWidth={1.5} className="text-muted-foreground" />
              <span className="paper-settings-heading">Routines</span>
            </div>
            <button
              onClick={() => setRoutinesFixedTime(!routinesFixedTime)}
              className="w-full flex items-center justify-between bg-muted/30 border border-border/50 rounded-sm p-3 min-h-[48px]"
            >
              <div className="text-left">
                <div className="text-[12px] font-mono text-foreground">Keep routine times fixed</div>
                <div className="text-[10px] font-mono text-muted-foreground/50 mt-0.5">
                  Routines stay at the same clock time regardless of timezone
                </div>
              </div>
              <div className={`w-9 h-5 rounded-full transition-colors flex items-center px-0.5 ${
                routinesFixedTime ? 'bg-primary justify-end' : 'bg-border justify-start'
              }`}>
                <div className="w-4 h-4 rounded-full bg-white shadow-sm" />
              </div>
            </button>
          </div>
          )}

          {/* Google Calendar — advanced */}
          {showAdvanced && (
          <div className="border-t border-border/30 pt-4">
            <div className="flex items-center gap-1.5 mb-2">
              <CalIcon size={12} strokeWidth={1.5} className="text-muted-foreground" />
              <span className="paper-settings-heading">Google Calendar</span>
            </div>

            {!connected ? (
              nativeRuntime ? (
                <div className="bg-muted/30 border border-border/50 rounded-sm p-3">
                  <p className="text-[11px] font-mono text-muted-foreground/60 leading-relaxed">
                    Google Calendar must be connected on the web app. Once connected there, your events will automatically appear here.
                  </p>
                </div>
              ) : (
              <button
                onClick={startAuth}
                disabled={loading}
                className="w-full flex items-center justify-center bg-muted/30 border border-border/50 rounded-sm p-3 min-h-[48px] text-[12px] font-mono tracking-wider text-primary hover:bg-primary/5 transition-colors disabled:opacity-50"
              >
                {loading ? 'CONNECTING...' : 'Connect Google Calendar'}
              </button>
              )
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between bg-muted/30 border border-border/50 rounded-sm p-3 min-h-[48px]">
                  <div>
                    <div className="text-[12px] font-mono text-foreground">Connected</div>
                    <div className="text-[10px] font-mono text-muted-foreground/50 mt-0.5 truncate max-w-[180px]">
                      {email || 'Google account'}
                    </div>
                  </div>
                   <div className="flex items-center gap-1.5">
                    <button
                      onClick={refreshCalendarData}
                      className="p-2 text-muted-foreground/40 hover:text-foreground transition-colors rounded-sm hover:bg-muted/40"
                      title="Sync calendars and events"
                    >
                      <RefreshCw size={14} strokeWidth={1.5} />
                    </button>
                    {!nativeRuntime && (
                    <button
                      onClick={disconnect}
                      className="p-2 text-muted-foreground/40 hover:text-destructive transition-colors rounded-sm hover:bg-destructive/5"
                      title="Disconnect"
                    >
                      <Unplug size={14} strokeWidth={1.5} />
                    </button>
                    )}
                  </div>
                </div>

                {calendars.length > 0 && (
                  <div className="border border-border/30 rounded-sm overflow-hidden">
                    {calendars.map((cal) => (
                      <label
                        key={cal.id}
                        className="flex items-center gap-2.5 cursor-pointer hover:bg-muted/30 transition-colors py-2.5 px-3"
                      >
                        <div className="relative flex items-center">
                          <input
                            type="checkbox"
                            checked={cal.visible}
                            onChange={(e) => toggleCalendar(cal.id, e.target.checked)}
                            className="sr-only"
                          />
                          <div
                            className={`w-4 h-4 rounded-[3px] border transition-colors ${
                              cal.visible ? 'border-transparent' : 'border-border bg-transparent'
                            }`}
                            style={{ backgroundColor: cal.visible ? (cal.color || 'hsl(var(--primary))') : undefined }}
                          />
                        </div>
                        <span className="text-[11px] font-mono text-foreground/70 truncate flex-1">{cal.name}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
          )}
          <div className="border-t border-border/30 pt-4">

          {/* Day window (start/end hours) — advanced */}
          {showAdvanced && (
          <div
            ref={dayWindowRef}
            data-settings-section="day-window"
            className={`mb-4 rounded-sm transition-colors duration-300 ${
              highlightDayWindow ? 'bg-muted/50 ring-1 ring-foreground/25 p-2.5 -mx-2.5' : ''
            }`}
          >
            <div className="flex items-center gap-1.5 mb-2">
              <Sunrise size={12} strokeWidth={1.5} className="text-muted-foreground" />
              <span className="paper-settings-heading">Day window</span>
            </div>
            <div className="text-[10px] font-mono text-muted-foreground/50 mb-2">
              Hours shown in Day and Week. Default 6 AM – 9 PM.
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-[10px] font-mono tracking-wider text-muted-foreground/60">Start</span>
                <select
                  value={dayStartHour}
                  onChange={(e) => {
                    const v = parseInt(e.target.value, 10);
                    setDayHours(v, Math.max(v + 1, dayEndHour));
                  }}
                  className="bg-muted/30 border border-border/50 rounded-sm px-2 py-2 text-[11px] font-mono"
                >
                  {Array.from({ length: 24 }, (_, h) => h).map((h) => (
                    <option key={h} value={h} disabled={h >= dayEndHour}>
                      {formatHour(h)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[10px] font-mono tracking-wider text-muted-foreground/60">End</span>
                <select
                  value={dayEndHour}
                  onChange={(e) => {
                    const v = parseInt(e.target.value, 10);
                    setDayHours(Math.min(dayStartHour, v - 1), v);
                  }}
                  className="bg-muted/30 border border-border/50 rounded-sm px-2 py-2 text-[11px] font-mono"
                >
                  {Array.from({ length: 24 }, (_, h) => h + 1).map((h) => (
                    <option key={h} value={h} disabled={h <= dayStartHour}>
                      {formatHour(h)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {(dayStartHour !== 6 || dayEndHour !== 21) && (
              <button
                onClick={() => setDayHours(6, 21)}
                className="mt-2 text-[10px] font-mono tracking-wider text-muted-foreground/60 hover:text-foreground"
              >
                Reset to 6 am – 9 pm
              </button>
            )}
          </div>
          )}

          <button type="button" role="switch" aria-checked={shortenTitles}
            aria-label="Shorten long task titles"
            onClick={() => setShortenTitles(!shortenTitles)}
            className="w-full flex items-center justify-between gap-3 bg-muted/30 border border-border/50 rounded-sm p-3 min-h-[48px] mb-3"
          >
            <span className="text-left font-mono">
              <span className="block text-[12px] text-foreground">Shorten long task titles</span>
              <span className="block text-[11px] text-muted-foreground mt-1">
                Keep the full wording in details. Titles are shortened on this device{iosNative || window.CapacitorCustomPlatform?.name === 'electron' ? ', using Apple Intelligence when available' : ''}.
              </span>
            </span>
            <span className={`shrink-0 w-9 h-5 rounded-full transition-colors flex items-center px-0.5 ${
              shortenTitles ? 'bg-primary justify-end' : 'bg-border justify-start'
            }`}>
              <span className="w-4 h-4 rounded-full bg-white shadow-sm" />
            </span>
          </button>

          {/* Task check-ins (or legacy Task mobility behind rollout switch) */}
          {checkInsRollout ? (
            <div className="mb-4">
              <button
                type="button"
                role="switch"
                aria-checked={checkInsEnabled}
                onClick={() => setCheckInsEnabled(!checkInsEnabled)}
                className="w-full flex items-center justify-between gap-4 py-2 text-left"
              >
                <span className="min-w-0">
                  <span className="block text-[12px] text-foreground">Task check-ins</span>
                  <span className="block text-[11px] text-muted-foreground mt-1">
                    Get suggestions when you keep moving a task to a later day.
                  </span>
                </span>
                <span className={`shrink-0 w-9 h-5 rounded-full transition-colors flex items-center px-0.5 ${
                  checkInsEnabled ? 'bg-primary justify-end' : 'bg-border justify-start'
                }`}>
                  <span className="w-4 h-4 rounded-full bg-white shadow-sm" />
                </span>
              </button>

              {checkInsEnabled && (
                <div className="mt-2 pt-2 border-t border-border/30 flex items-center justify-between gap-3">
                  <span className="text-[11px] text-muted-foreground">First check-in after</span>
                  <div className="flex gap-1 bg-muted/30 border border-border/50 rounded-sm p-0.5">
                    {([2, 3, 5] as CheckInThreshold[]).map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setCheckInThreshold(n)}
                        className={`px-2.5 py-1 rounded-[2px] text-[11px] font-mono tabular-nums transition-colors ${
                          checkInThreshold === n
                            ? 'bg-primary/10 text-primary border border-primary/20'
                            : 'text-muted-foreground/60 hover:text-foreground border border-transparent'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : showAdvanced && (
          <div className="mb-4">
            <div className="flex items-center gap-1.5 mb-2">
              <Shield size={12} strokeWidth={1.5} className="text-muted-foreground" />
              <span className="paper-settings-heading">Task mobility</span>
            </div>
            <div className="text-[10px] font-mono text-muted-foreground/50 mb-2">
              Controls how tasks resist being moved
            </div>
            <div className="flex gap-1 bg-muted/30 border border-border/50 rounded-sm p-1">
              {([
                { value: 'disabled' as MobilityMode, label: 'Disabled' },
                { value: 'normal' as MobilityMode, label: 'Normal' },
                { value: 'elite' as MobilityMode, label: 'Elite' },
              ]).map(opt => (
                <button
                  key={opt.value}
                  onClick={() => setMobilityMode(opt.value)}
                  className={`flex-1 py-2 rounded-[2px] text-[11px] font-mono tracking-wider transition-colors ${
                    mobilityMode === opt.value
                      ? 'bg-primary/10 text-primary border border-primary/20'
                      : 'text-muted-foreground/50 hover:text-foreground hover:bg-muted/40 border border-transparent'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <div className="text-[9px] font-mono text-muted-foreground/40 mt-1.5 leading-relaxed">
              {mobilityMode === 'disabled' && 'Move tasks freely. No prompts, no constraints, no priority escalation.'}
              {mobilityMode === 'normal' && 'Semi/Fixed/Locked tasks prompt a brief reflection when moved against their constraint. Priority stays where you set it.'}
              {mobilityMode === 'elite' && 'Same reflection prompts as Normal, plus due dates auto-escalate priority (this week → Semi · today → Fixed).'}
            </div>
          </div>
          )}

          {/* Notifications */}
          <div className="mb-4">
            <div className="flex items-center gap-1.5 mb-2">
              <Bell size={12} strokeWidth={1.5} className="text-muted-foreground" />
              <span className="paper-settings-heading">Notifications</span>
            </div>
            <div className="flex gap-1 bg-muted/30 border border-border/50 rounded-sm p-1" role="group" aria-label="Reminders on this device">
              {([
                ['off', 'Off'], ['manual', 'Selected'], ['important', 'Priority'], ['all', 'All'],
              ] as const).map(([value, label]) => (
                <button type="button" key={value} aria-pressed={notificationLevel === value}
                  onClick={() => setNotificationLevel(value)}
                  className={`flex-1 rounded-sm py-2 text-[13px] ${notificationLevel === value ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground'}`}>
                  {label}
                </button>
              ))}
            </div>
            <div className="reminder-permission mt-2 text-[13px] text-muted-foreground space-y-1">
              {notificationLevel === 'off' && <p>Task alerts are off on this device.</p>}
              {notificationLevel === 'manual' && <p>Only reminders you set on tasks or tags.</p>}
              {notificationLevel === 'important' && <p>Selected reminders plus end alerts for high-priority tasks{checkInsRollout && ' and tasks with due dates'}.</p>}
              {notificationLevel === 'all' && <p>Tasks without a selected reminder get an end alert. Off on a task always mutes it.</p>}
              {notificationLevel !== 'off' && <ReminderPermission />}
            </div>

            {(notificationLevel === 'important' || notificationLevel === 'all') && showAdvanced && (
              <button
                onClick={async () => {
                  const next = !persistentOverdue;
                  setPersistentOverdue(next);
                  toast.success(next ? 'Persistent overdue reminders enabled' : 'Persistent overdue reminders disabled');
                }}
                className="w-full flex items-center justify-between bg-muted/30 border border-border/50 rounded-sm p-3 min-h-[48px] mt-2"
              >
                <div className="text-left">
                  <div className="text-[12px] font-mono text-foreground">Persistent overdue reminders</div>
                  <div className="text-[10px] font-mono text-muted-foreground/50 mt-0.5">
                    Keep reminding every minute after a task becomes overdue
                  </div>
                </div>
                <div className={`w-9 h-5 rounded-full transition-colors flex items-center px-0.5 ${
                  persistentOverdue ? 'bg-primary justify-end' : 'bg-border justify-start'
                }`}>
                  <div className="w-4 h-4 rounded-full bg-white shadow-sm" />
                </div>
              </button>
            )}
          </div>

          {/* Sound — advanced */}
          {showAdvanced && (
          <div className="border-t border-border/30 pt-4">
            <div className="flex items-center gap-1.5 mb-2">
              <Volume2 size={12} strokeWidth={1.5} className="text-muted-foreground" />
              <span className="paper-settings-heading">Sound</span>
            </div>
            <button
              onClick={() => {
                const next = !soundEnabled;
                setSoundEnabled(next);
                if (next) {
                  // Play a preview blip so user knows it's on
                  import('@/utils/soundEngine').then(m => m.playUISound('blip'));
                }
              }}
              className="w-full flex items-center justify-between bg-muted/30 border border-border/50 rounded-sm p-3 min-h-[48px]"
            >
              <div className="text-left">
                <div className="text-[12px] font-mono text-foreground">UI sounds</div>
                <div className="text-[10px] font-mono text-muted-foreground/50 mt-0.5">
                  Subtle analog clicks, blips, and swells
                </div>
              </div>
              <div className={`w-9 h-5 rounded-full transition-colors flex items-center px-0.5 ${
                soundEnabled ? 'bg-primary justify-end' : 'bg-border justify-start'
              }`}>
                <div className="w-4 h-4 rounded-full bg-white shadow-sm" />
              </div>
            </button>
          </div>
          )}

            <div className="flex items-center gap-1.5 mb-2">
              <Moon size={12} strokeWidth={1.5} className="text-muted-foreground" />
              <span className="paper-settings-heading">Appearance</span>
            </div>
            <button
              onClick={() => setDarkMode(!darkMode)}
              className="w-full flex items-center justify-between bg-muted/30 border border-border/50 rounded-sm p-3 min-h-[48px] mb-3"
            >
              <div className="text-left">
                <div className="text-[12px] font-mono text-foreground">Dark mode</div>
                <div className="text-[10px] font-mono text-muted-foreground/50 mt-0.5">
                  Switch to a darker color scheme
                </div>
              </div>
              <div className={`w-9 h-5 rounded-full transition-colors flex items-center px-0.5 ${
                darkMode ? 'bg-primary justify-end' : 'bg-border justify-start'
              }`}>
                <div className="w-4 h-4 rounded-full bg-white shadow-sm" />
              </div>
            </button>

            {/* Show completed tasks toggle */}
            <button
              onClick={() => setShowCompletedTasks(!showCompletedTasks)}
              className="w-full flex items-center justify-between bg-muted/30 border border-border/50 rounded-sm p-3 min-h-[48px] mb-3"
            >
              <div className="text-left">
                <div className="text-[12px] font-mono text-foreground">Show completed tasks</div>
                <div className="text-[10px] font-mono text-muted-foreground/50 mt-0.5">
                  Keep completed tasks on the timeline, dimmed with a checkmark
                </div>
              </div>
              <div className={`w-9 h-5 rounded-full transition-colors flex items-center px-0.5 ${
                showCompletedTasks ? 'bg-primary justify-end' : 'bg-border justify-start'
              }`}>
                <div className="w-4 h-4 rounded-full bg-white shadow-sm" />
              </div>
            </button>

            {/* Billing section toggle */}
            <button
              onClick={() => {
                if (hasBillableTag) return; // locked on while any tag is billable
                setShowBilling(!showBilling);
              }}
              disabled={hasBillableTag}
              className="w-full flex items-center justify-between bg-muted/30 border border-border/50 rounded-sm p-3 min-h-[48px] mb-3 disabled:cursor-not-allowed"
            >
              <div className="text-left">
                <div className="text-[12px] font-mono text-foreground">Show Billing section</div>
                <div className="text-[10px] font-mono text-muted-foreground/50 mt-0.5">
                  {hasBillableTag
                    ? 'Locked on — you have billable tags. Unmark them to hide.'
                    : 'Adds Billing to the main navigation. Auto-enables when you mark a tag billable.'}
                </div>
              </div>
              <div className={`w-9 h-5 rounded-full transition-colors flex items-center px-0.5 ${
                billingEffectivelyOn ? 'bg-primary justify-end' : 'bg-border justify-start'
              }`}>
                <div className="w-4 h-4 rounded-full bg-white shadow-sm" />
              </div>
            </button>

            {/* Currency selector — only when billing is on */}
            {billingEffectivelyOn && (
              <div className="w-full flex items-center justify-between bg-muted/30 border border-border/50 rounded-sm p-3 min-h-[48px] mb-3">
                <div className="text-left">
                  <div className="text-[12px] font-mono text-foreground">Currency</div>
                  <div className="text-[10px] font-mono text-muted-foreground/50 mt-0.5">
                    Used across all billable tags & invoices
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[12px] font-mono text-muted-foreground tabular-nums">{currencySymbol(defaultCurrency)}</span>
                  <select
                    value={defaultCurrency || 'USD'}
                    onChange={(e) => saveStyle({ defaultCurrency: e.target.value })}
                    className="input-compact bg-background border border-border/50 rounded-sm px-2 py-1 text-[12px] font-mono text-foreground focus:outline-none focus:border-primary/50"
                  >
                    {CURRENCIES.map(c => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {/* Comfort Mode toggle */}
            <button
              onClick={() => setComfortMode(!comfortMode)}
              className="w-full flex items-center justify-between bg-muted/30 border border-border/50 rounded-sm p-3 min-h-[48px] mb-3"
            >
              <div className="text-left">
                <div className="text-[12px] font-mono text-foreground">Comfortable mode</div>
                <div className="text-[10px] font-mono text-muted-foreground/50 mt-0.5">
                  Larger text and touch targets for easier reading
                </div>
              </div>
              <div className={`w-9 h-5 rounded-full transition-colors flex items-center px-0.5 ${
                comfortMode ? 'bg-primary justify-end' : 'bg-border justify-start'
              }`}>
                <div className="w-4 h-4 rounded-full bg-white shadow-sm" />
              </div>
            </button>

            {/* Color Scheme Editor — advanced */}
            {showAdvanced && <ColorSchemePanel />}
          </div>

          {/* Time zone */}
          <div className="border-t border-border/30 pt-4">
            <div className="flex items-center gap-1.5 mb-2">
              <MapPin size={12} strokeWidth={1.5} className="text-muted-foreground" />
              <span className="paper-settings-heading">Time zone</span>
            </div>
            <button
              onClick={() => {
                const newVal = !autoDetect;
                setAutoDetect(newVal);
                if (newVal) {
                  setTimezone(detectedTz);
                }
              }}
              className="w-full flex items-center justify-between bg-muted/30 border border-border/50 rounded-sm p-3 min-h-[48px]"
            >
              <div className="text-left">
                <div className="text-[12px] font-mono text-foreground">Use current time zone</div>
                <div className="text-[10px] font-mono text-muted-foreground/50 mt-0.5">
                  Auto-detect from device location
                </div>
              </div>
              <div className={`w-9 h-5 rounded-full transition-colors flex items-center px-0.5 ${
                autoDetect ? 'bg-primary justify-end' : 'bg-border justify-start'
              }`}>
                <div className="w-4 h-4 rounded-full bg-white shadow-sm" />
              </div>
            </button>
          </div>

          {/* Timezone — same section as automatic detection */}
          <div className="-mt-2">

            <div className="bg-muted/30 border border-border/50 rounded-sm p-3 mb-2 min-h-[48px] flex items-center justify-between">
              <div>
                <div className="text-[12px] font-mono text-foreground">{timezone.replace(/_/g, ' ')}</div>
                <div className="text-[10px] font-mono text-muted-foreground/60 mt-0.5">{getTzAbbr(timezone)}</div>
              </div>
              {autoDetect && (
                <span className="text-[9px] font-mono text-primary/60 tracking-wider">Auto</span>
              )}
            </div>

            {!autoDetect && showAdvanced && (
              <>
                <div className="relative mb-2">
                  <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground/40" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search timezones..."
                    className="w-full bg-background border border-border/50 rounded-sm pl-8 pr-3 py-2.5 text-[12px] font-mono text-foreground placeholder:text-muted-foreground/30 focus:outline-none focus:border-primary/30 min-h-[44px]"
                  />
                </div>

                <div className="max-h-48 overflow-y-auto border border-border/30 rounded-sm">
                  {filtered.map((tz) => (
                    <button
                      key={tz}
                      onClick={() => {
                        setTimezone(tz);
                        setSearch('');
                      }}
                      className={`w-full text-left px-3 py-2.5 text-[12px] font-mono transition-colors flex items-center justify-between min-h-[44px] ${
                        tz === timezone
                          ? 'bg-primary/8 text-primary'
                          : 'text-foreground/60 hover:bg-muted/40 hover:text-foreground'
                      }`}
                    >
                      <span className="truncate">{tz.replace(/_/g, ' ')}</span>
                      <span className="text-[10px] text-muted-foreground/40 ml-2 shrink-0">{getTzAbbr(tz)}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
            {!autoDetect && !showAdvanced && (
              <div className="text-[10px] font-mono text-muted-foreground/40 mt-1">
                Enable Advanced (top of settings) to pick a timezone manually.
              </div>
            )}
          </div>

          {/* Account */}
          <div ref={accountRef} className="border-t border-border/30 pt-4">
            <div className="flex items-center gap-1.5 mb-2">
              <Lock size={12} strokeWidth={1.5} className="text-muted-foreground" />
              <span className="paper-settings-heading">Account</span>
            </div>

            {pwMode === 'closed' && (
              <div className="space-y-2">
                {previewMethods ? (
                  <SignInMethods preview user={{ email: 'casey@example.com' } as User} refresh={() => {}} />
                ) : owner && linkingEnabled() && (
                  currentAccount ? (
                    <SignInMethods key={owner} user={currentAccount} refresh={() => setRefreshId(n => n + 1)} />
                  ) : accountError ? (
                    <button onClick={() => setRefreshId(n => n + 1)}>Couldn’t load sign-in methods. Try again</button>
                  ) : <p role="status">Checking sign-in methods…</p>
                )}
                {!emailConfirmed && emailLogin && (
                  <div className="bg-muted/20 border border-border/50 rounded-sm p-3 space-y-2">
                    <div className="text-[11px] font-mono text-foreground leading-relaxed">
                      Verify your email for password recovery and account security.
                    </div>
                    <button
                      onClick={async () => {
                        if (!userEmail) return;
                        setVerifySending(true);
                        try {
                          const { error } = await supabase.auth.resend({ type: 'signup', email: userEmail });
                          if (error) throw error;
                          toast.success('Verification email sent');
                        } catch (err: any) {
                          toast.error(err.message || 'Failed to send verification');
                        } finally {
                          setVerifySending(false);
                        }
                      }}
                      disabled={verifySending}
                      className="w-full py-2 rounded-sm border border-primary/30 text-[10px] font-mono tracking-wider text-primary hover:bg-primary/5 transition-colors disabled:opacity-50"
                    >
                      {verifySending ? 'SENDING...' : 'Send verification email'}
                    </button>
                  </div>
                )}
                <button
                  disabled={!currentAccount}
                  onClick={() => setPwMode('change')}
                  className="w-full flex items-center justify-center gap-2 bg-muted/30 border border-border/50 rounded-sm p-3 min-h-[48px] text-[12px] font-mono tracking-wider text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                >
                  {currentAccount && !emailLogin ? 'Set password' : 'Change password'}
                </button>
                <button
                  onClick={async () => {
                    setPwLoading(true);
                    try {
                      if (await signOut?.()) toast.success('Signed out on this device. Choose “Forgot password?” to get an email code.');
                    } finally {
                      setPwLoading(false);
                    }
                  }}
                  disabled={!signOut || pwLoading}
                  className="w-full flex items-center justify-center gap-2 bg-muted/30 border border-border/50 rounded-sm p-3 min-h-[48px] text-[12px] font-mono tracking-wider text-muted-foreground/60 hover:text-foreground hover:bg-muted/50 transition-colors disabled:opacity-50"
                >
                  {pwLoading ? 'Signing out…' : 'Forgot your password? Sign out and use a code'}
                </button>
              </div>
            )}

            {pwMode === 'change' && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (newPw.length < 6) { toast.error('Password must be at least 6 characters'); return; }
                  if (newPw !== confirmPw) { toast.error('Passwords do not match'); return; }
                  setPwLoading(true);
                  try {
                    const { data: { session } } = await supabase.auth.getSession();
                    if (!session || session.user.id !== currentAccount?.id || session.user.id !== owner) {
                      toast.error('Session expired. Please sign in again.');
                      return;
                    }

                    if (emailLogin && currentPw) {
                      const { error: signInError } = await supabase.auth.signInWithPassword({
                        email: session.user.email!,
                        password: currentPw,
                      });
                      if (signInError) throw new Error('Current password is incorrect');
                    }

                    const { error } = await supabase.auth.updateUser({ password: newPw });
                    if (error) throw error;
                    toast.success('Password updated');
                    setPwMode('closed');
                    setCurrentPw(''); setNewPw(''); setConfirmPw('');
                  } catch (err: any) {
                    toast.error(err.message || 'Failed to update password');
                  } finally {
                    setPwLoading(false);
                  }
                }}
                className="space-y-2"
              >
                {emailLogin && (
                  <input
                    type="password"
                    value={currentPw}
                    onChange={(e) => setCurrentPw(e.target.value)}
                    placeholder="Current password"
                    required
                    className="w-full bg-muted/30 border border-border/50 rounded-sm px-3 py-2.5 text-[12px] font-mono text-foreground placeholder:text-muted-foreground/30 focus:outline-none focus:border-primary/30 min-h-[44px]"
                  />
                )}
                {!emailLogin && currentAccount && (
                  <div className="text-[10px] font-mono text-muted-foreground/50 bg-muted/20 border border-border/30 rounded-sm p-2.5 leading-relaxed">
                    Setting a password lets you also sign in by email.
                  </div>
                )}
                <input
                  type="password"
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  placeholder="New password"
                  required
                  minLength={6}
                  className="w-full bg-muted/30 border border-border/50 rounded-sm px-3 py-2.5 text-[12px] font-mono text-foreground placeholder:text-muted-foreground/30 focus:outline-none focus:border-primary/30 min-h-[44px]"
                />
                <input
                  type="password"
                  value={confirmPw}
                  onChange={(e) => setConfirmPw(e.target.value)}
                  placeholder="Confirm new password"
                  required
                  minLength={6}
                  className="w-full bg-muted/30 border border-border/50 rounded-sm px-3 py-2.5 text-[12px] font-mono text-foreground placeholder:text-muted-foreground/30 focus:outline-none focus:border-primary/30 min-h-[44px]"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => { setPwMode('closed'); setCurrentPw(''); setNewPw(''); setConfirmPw(''); }}
                    className="flex-1 py-2.5 rounded-sm border border-border/50 text-[11px] font-mono tracking-wider text-muted-foreground hover:text-foreground transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={pwLoading}
                    className="flex-1 py-2.5 rounded-sm bg-primary text-primary-foreground text-[11px] font-mono tracking-wider hover:bg-primary/90 disabled:opacity-50 transition-colors"
                  >
                    {pwLoading ? 'Saving…' : 'Update'}
                  </button>
                </div>
              </form>
            )}
          </div>

          {subscription && (
            <div className="border-t border-border/30 pt-4">
              <div className="paper-settings-heading mb-2">Subscription</div>
              <PlanSettings subscription={subscription} />
            </div>
          )}

          {/* Admin (only for admins) */}
          {isAdmin && (
            <div className="border-t border-border/30 pt-4">
              <button
                onClick={() => setAdminOpen(true)}
                className="w-full flex items-center justify-center gap-2 bg-primary/5 border border-primary/20 rounded-sm p-3 min-h-[48px] text-[12px] font-mono tracking-wider text-primary hover:text-primary hover:bg-primary/10 transition-colors"
              >
                <Shield size={14} strokeWidth={1.5} />
                <span>Admin</span>
              </button>
            </div>
          )}

          {/* Support */}
          <div className="border-t border-border/30 pt-4 space-y-2">
            <div className="flex items-center gap-1.5 mb-2">
              <HelpCircle size={12} strokeWidth={1.5} className="text-muted-foreground" />
              <span className="paper-settings-heading">Support</span>
            </div>
            <button
              onClick={() => setHelpOpen(true)}
              className="hidden sm:flex w-full items-center justify-start gap-2 bg-muted/30 border border-border/50 rounded-sm p-3 min-h-[48px] text-[12px] font-mono tracking-wider text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
            >
              <HelpCircle size={14} strokeWidth={1.5} />
              <span>Help & tips</span>
            </button>
            <button
              onClick={() => { onClose(); window.dispatchEvent(new CustomEvent('toggle-feedback')); }}
              className="w-full flex items-center justify-start gap-2 bg-muted/30 border border-border/50 rounded-sm p-3 min-h-[48px] text-[12px] font-mono tracking-wider text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
            >
              <MessageSquarePlus size={14} strokeWidth={1.5} />
              <span>Send feedback</span>
            </button>
          </div>

          {/* Account — Privacy / Terms / Recently Deleted / Delete Account */}
          <div className="border-t border-border/30 pt-4 space-y-2">
            <div className="text-[10px] font-mono text-muted-foreground/50 tracking-[0.18em] mb-1">
              Privacy and data
            </div>
            <a
              href="/privacy"
              target="_blank"
              rel="noopener noreferrer"
              className="w-full flex items-center justify-between bg-muted/20 border border-border/40 rounded-sm p-3 min-h-[44px] text-[12px] font-mono text-foreground hover:bg-muted/40 transition-colors"
            >
              <span>Privacy Policy</span>
              <span className="text-[10px] text-muted-foreground/50"><OutArrow /></span>
            </a>
            <a
              href="/terms"
              target="_blank"
              rel="noopener noreferrer"
              className="w-full flex items-center justify-between bg-muted/20 border border-border/40 rounded-sm p-3 min-h-[44px] text-[12px] font-mono text-foreground hover:bg-muted/40 transition-colors"
            >
              <span>Terms of Service</span>
              <span className="text-[10px] text-muted-foreground/50"><OutArrow /></span>
            </a>
            <button
              onClick={() => {
                onClose();
                window.dispatchEvent(new CustomEvent('toggle-archive'));
              }}
              className="w-full flex items-center justify-between bg-muted/20 border border-border/40 rounded-sm p-3 min-h-[44px] text-[12px] font-mono text-foreground hover:bg-muted/40 transition-colors"
            >
              <span>Recently Deleted</span>
              <span className="text-[10px] text-muted-foreground/50">→</span>
            </button>
            {owner && signOut && (
              <button
                onClick={() => setDeleteAccountOpen(true)}
                className="w-full flex items-center justify-center gap-2 bg-destructive/5 border border-destructive/30 rounded-sm p-3 min-h-[44px] text-[12px] font-mono tracking-wider text-destructive hover:bg-destructive/10 transition-colors"
              >
                Delete account
              </button>
            )}
            {showAdvanced && (
              <button
                onClick={() => setDebugOpen(true)}
                className="w-full flex items-center justify-center gap-2 bg-muted/20 border border-border/40 rounded-sm p-3 min-h-[44px] text-[11px] font-mono tracking-[0.15em] text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors"
              >
                Debug · production readiness
              </button>
            )}
          </div>

        </div>
      </div>
    </div>

    <HelpPanel open={helpOpen} onClose={() => setHelpOpen(false)} />
    <AdminPanel open={adminOpen} onClose={() => setAdminOpen(false)} />
    {owner && signOut && <DeleteAccountModal key={owner} owner={owner} email={userEmail} open={deleteAccountOpen} onClose={() => setDeleteAccountOpen(false)} />}
    <DebugPanel open={debugOpen} onClose={() => setDebugOpen(false)} />
    </>
  );
}
