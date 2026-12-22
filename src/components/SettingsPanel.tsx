import { BetaPrivacy, QuestionnaireLink } from '@/beta/BetaGate';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { AppEntryAccountContext } from '@/hooks/useAppEntryNavigation';
import { DeviceSignOutContext } from '@/hooks/deviceSignOut';
import { useCurrentSubscription } from '@/hooks/useSubscription';
import { supabase } from '@/integrations/supabase/client';
import { methodsChanged } from '@/utils/accountLinking';
import { useFocusActivity } from '@/store/focusActivityStore';
import { isIOSNative, isNativePlatform } from '@/utils/nativePlatform';
import { planSummary } from '@/lib/planSummary';
import { useCalendarStore } from '@/store/calendarStore';
import { useBillingStore } from '@/store/billingStore';
import { useInvoiceStyleStore } from '@/store/invoiceStyleStore';
import { AdminPanel } from './AdminPanel';
import { DebugPanel } from './DebugPanel';
import { DeleteAccountModal } from './DeleteAccountModal';
import { PlanSettings } from './ManageSubscription';
import { SettingsAccount } from './SettingsAccount';
import { ReminderPermission } from './ReminderPermission';
import { TitleAIStatus } from './TitleAIStatus';
import * as Dialog from '@radix-ui/react-dialog';
import { Bell, Check, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { ColorSchemePanel } from '@/components/ColorSchemePanel';
import { useTimezoneStore, getTzAbbr, TIMEZONES } from '@/store/timezoneStore';
import { useColorSchemeStore } from '@/store/colorSchemeStore';
import { useTaskStore } from '@/store/taskStore';
import { useTitlePreference } from '@/lib/taskTitle';
import './settings.css';

const modes = {
  manual: 'Only reminders you set on tasks or tags.',
  off: 'Task alerts are off on this device.',
  important: 'Selected reminders plus end alerts for high-priority tasks.',
  all: 'Tasks without a selected reminder get an end alert. Off on a task always mutes it.',
};
const hours = Array.from({length: 25}, (_, i) => (i % 12 || 12) + (i < 12 || i === 24 ? ' AM' : ' PM'));
const currencies = 'USD EUR GBP CAD AUD JPY CHF SEK NOK DKK MXN BRL INR SGD HKD NZD ZAR PLN TRY'.split(' ');
const sample = import.meta.env.MODE === 'sample';
const city = (zone: string) => zone.split('/').pop()!.replace(/_/g, ' ');

function Switch({label, value, change, disabled}: {label: string; value: boolean; change: (value: boolean) => void; disabled?: boolean}) {
  return <button type="button" className="ss-line" role="switch" disabled={disabled} aria-checked={value} onClick={() => change(!value)}>
    {label}<span className="ss-track" />
  </button>;
}

type Page = 'Settings' | 'Task colors' | 'Tasks' | 'Day & week' | 'Google Calendar' | 'Time zone' |
  'Billing' | 'Account' | 'Subscription' | 'Help & feedback' | 'Privacy & data';
type Tool = 'Diagnostics' | 'Admin' | 'Delete account';
interface SettingsPanelProps {
  open: boolean;
  onClose: () => void;
  focusSection?: 'day-window' | 'account' | null;
  onFocusHandled?: () => void;
}

export function SettingsPanel(props: SettingsPanelProps) {
  const owner = useContext(AppEntryAccountContext);
  return props.open ? <OpenSettings key={owner} {...props} owner={owner} /> : null;
}

function OpenSettings({ owner, onClose, focusSection, onFocusHandled }: SettingsPanelProps & { owner: string | null }) {
  const signOut = useContext(DeviceSignOutContext);
  const { subscription, isAdmin } = useCurrentSubscription();
  const [account, setAccount] = useState<User | null>(null);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [tool, setTool] = useState<Tool | null>(null);
  const [advanced, setAdvanced] = useState(() => {
    try { return localStorage.getItem('settings.showAdvanced') === '1'; }
    catch { return false; }
  });
  const [query, setQuery] = useState('');
  const [page, setPage] = useState<Page>('Settings');
  const calendar = useCalendarStore();
  const hasBillableTag = useBillingStore(s => s.settings.some(tag => tag.billable));
  const billingLoaded = useBillingStore(s => s.loaded);
  const styleLoaded = useInvoiceStyleStore(s => s.loaded);
  const currency = useInvoiceStyleStore(s => s.style.defaultCurrency) || 'USD';
  const native = isNativePlatform();
  const liveEnabled = useFocusActivity(s => s.enabled);
  const prefs = useTimezoneStore();
  const colors = useColorSchemeStore();
  const title = useTitlePreference();
  const start = useTaskStore(s => s.dayStartHour);
  const end = useTaskStore(s => s.dayEndHour);
  const setHours = useTaskStore(s => s.setDayHours);
  const billingOn = prefs.showBilling || hasBillableTag;
  const refresh = () => setRevision(n => n + 1);

  useEffect(() => {
    if (!owner || sample) return;
    const billing = useBillingStore.getState();
    const invoice = useInvoiceStyleStore.getState();
    if (!billing.loaded) void billing.load();
    if (!invoice.loaded) void invoice.load();
    void useCalendarStore.getState().checkStatus();
    const changed = () => setRevision(n => n + 1);
    window.addEventListener(methodsChanged, changed);
    return () => window.removeEventListener(methodsChanged, changed);
  }, [owner]);

  useEffect(() => {
    if (!owner || sample) return;
    let active = true;
    setFailed(false);
    supabase.auth.getUser().then(({data, error}) => {
      if (!active) return;
      if (error || data.user?.id !== owner) throw new Error();
      setAccount(data.user);
    }).catch(() => {
      if (active) { setAccount(null); setFailed(true); }
    });
    return () => { active = false; };
  }, [owner, revision]);

  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const lastRow = useRef<string | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  const offset = useRef(0);
  const home = page === 'Settings';
  const mode = prefs.notificationLevel;
  const zones = page !== 'Time zone' ? [] : TIMEZONES.filter(zone => zone.replace(/_/g,' ').toLowerCase().includes(query.trim().toLowerCase()));

  useLayoutEffect(() => {
    if (focusSection) {
      setTool(null);
      setPage(focusSection === 'account' ? 'Account' : 'Day & week');
      onFocusHandled?.();
    }
  }, [focusSection, onFocusHandled]);

  useLayoutEffect(() => {
    if (tool) return;
    setQuery('');
    if (body.current) body.current.scrollTop = home ? offset.current : 0;
    if (!home) back.current?.focus({preventScroll: true});
    else if (lastRow.current) {
      const row = Array.from(body.current?.querySelectorAll<HTMLButtonElement>('[data-settings-row]') ?? [])
        .find(button => button.dataset.settingsRow === lastRow.current);
      row?.focus({preventScroll: true});
    }
  }, [page, home, tool]);

  function leaveFor(event: string) {
    onClose();
    window.dispatchEvent(new CustomEvent(event));
  }

  function row(name: Page | Exclude<Tool, 'Delete account'>, summary = '') {
    return <button className="ss-line" data-settings-row={name} onClick={() => {
      offset.current = body.current?.scrollTop ?? 0;
      lastRow.current = name;
      if (name === 'Diagnostics' || name === 'Admin') setTool(name);
      else setPage(name);
    }}>{name}<span className="ss-value">{summary}</span><ChevronRight size={18} strokeWidth={1.5} /></button>;
  }

  return <>
    <Dialog.Root open={!tool} onOpenChange={v => { if (!v) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="ss-shade" />
        <Dialog.Content className="ss-panel" aria-describedby={undefined}
          onOpenAutoFocus={event => {
            event.preventDefault();
            const target = home && lastRow.current
              ? body.current?.querySelector<HTMLButtonElement>('[data-settings-row="' + lastRow.current + '"]')
              : null;
            (target ?? heading.current)?.focus({ preventScroll: true });
          }}
          onEscapeKeyDown={e => { if (!home) { e.preventDefault(); setPage('Settings'); } }}>
          <header>
            {!home && <button className="ss-icon" ref={back} aria-label="Back to settings" onClick={() => setPage('Settings')}><ChevronLeft /></button>}
            <Dialog.Title ref={heading} tabIndex={-1}>{page}</Dialog.Title>
            {home && <Switch label="Advanced" value={advanced} change={value => {
              setAdvanced(value);
              try { localStorage.setItem('settings.showAdvanced', value ? '1' : '0'); }
              catch { /* The switch still works when storage is unavailable. */ }
            }} />}
            <Dialog.Close className="ss-icon" aria-label="Close settings"><X /></Dialog.Close>
          </header>
          <div className="ss-scroll" ref={body}>
            {home && <>
              <section className="ss-notify">
                <h3><Bell size={20} strokeWidth={1.6} /> Notifications</h3>
                <div className="ss-segments" role="group" aria-label="Reminders on this device">
                  {(['off','manual','important','all'] as const).map((key,i) =>
                    <button key={key} aria-pressed={mode === key} onClick={() => prefs.setNotificationLevel(key)}>
                      {['Off','Selected','Priority','All'][i]}
                    </button>)}
                </div>
                <p aria-live="polite">{mode === 'important' && prefs.checkInsRollout
                  ? 'Selected reminders plus end alerts for high-priority tasks and tasks with due dates.'
                  : modes[mode]}</p>
                {mode !== 'off' && <div className="ss-permission">
                  <ReminderPermission />
                </div>}
                {isIOSNative() && <>
                  <Switch label="Live Activities" value={liveEnabled} change={useFocusActivity.getState().setEnabled} />
                  <p>Show the task title and time left on your Lock Screen and Dynamic Island only when you start a Focus session.</p>
                </>}
                {advanced && (mode === 'important' || mode === 'all') && <>
                  <Switch label="Persistent overdue reminders" value={prefs.persistentOverdue} change={prefs.setPersistentOverdue} />
                  <p>Repeat every minute after a task becomes overdue.</p>
                </>}
              </section>
              <section>
                <h3>Sounds</h3>
                <Switch label="UI sounds" value={prefs.soundEnabled} change={v => {
                  prefs.setSoundEnabled(v);
                  if (v) void import('@/utils/soundEngine').then(m => m.playUISound('blip'));
                }} />
              </section>
              <section>
                <h3>Appearance</h3>
                <Switch label="Dark mode" value={prefs.darkMode} change={v => { prefs.setDarkMode(v); colors.setDarkMode(v); }} />
                <Switch label="Show completed tasks" value={prefs.showCompletedTasks} change={prefs.setShowCompletedTasks} />
                <Switch label="Comfortable mode" value={prefs.comfortMode} change={prefs.setComfortMode} />
                {advanced && row('Task colors', colors.dotMode ? 'Minimal' : colors.getActiveScheme().name)}
              </section>
              <section className="ss-rows">
                {row('Tasks', prefs.checkInsRollout ? (prefs.checkInsEnabled ? 'Check-ins on' : 'Check-ins off') : '')}
                {row('Day & week', hours[start] + ' – ' + hours[end])}
                {row('Google Calendar', calendar.connected ? 'Connected' : native ? 'Connect on web' : 'Connect')}
                {row('Time zone', city(prefs.timezone))}
                {row('Billing', billingOn ? currency : 'Off')}
              </section>
              <section className="ss-rows">
                {row('Account', account?.email)}
                {subscription && row('Subscription', planSummary(subscription).name)}
                {row('Help & feedback')}
                {row('Privacy & data')}
                {advanced && !sample && row('Diagnostics')}
                {isAdmin && row('Admin')}
              </section>
            </>}
            {page === 'Tasks' && <>
              <section>
                <Switch label="Shorten long task titles" value={title.enabled} change={title.setEnabled} />
                <p>Automatically shorten new task titles on this device when possible. The original stays in Details. Existing titles only change if you edit or approve them.</p>
                {title.enabled && !sample && <div className="ss-title-status"><TitleAIStatus /></div>}
              </section>
              {prefs.checkInsRollout ? <section>
                <Switch label="Task check-ins" value={prefs.checkInsEnabled} change={prefs.setCheckInsEnabled} />
                <p>Get a suggestion when you keep moving a task to a later day.</p>
                {prefs.checkInsEnabled && <label className="ss-line">First check-in after
                  <select value={prefs.checkInThreshold} onChange={e => prefs.setCheckInThreshold(Number(e.target.value) as 2|3|5)}>
                    {[2,3,5].map(n => <option key={n} value={n}>{n} moves</option>)}
                  </select>
                </label>}
              </section> : advanced && <section>
                <h3>Task mobility</h3>
                <div className="ss-segments" role="group" aria-label="Task mobility">
                  {(['disabled','normal','elite'] as const).map(key =>
                    <button key={key} aria-pressed={prefs.mobilityMode === key} onClick={() => prefs.setMobilityMode(key)}>
                      {key[0].toUpperCase() + key.slice(1)}
                    </button>)}
                </div>
                <p>{prefs.mobilityMode === 'disabled' ? 'Move tasks freely without prompts.'
                  : prefs.mobilityMode === 'normal' ? 'Ask before moving a task against its constraints.'
                  : 'Ask before moving a constrained task and raise priority as due dates approach.'}</p>
              </section>}
            </>}
            {page === 'Task colors' && <div className="ss-colors"><ColorSchemePanel /></div>}
            {page === 'Day & week' && <section data-settings-section="day-window">
              <h3>Visible hours</h3>
              <p>Choose the hours shown in Day and Week.</p>
              <label className="ss-line">Start
                <select value={start} onChange={e => setHours(Number(e.target.value), end)}>
                  {hours.slice(0,end).map((name,i) => <option key={i} value={i}>{name}</option>)}
                </select>
              </label>
              <label className="ss-line">End
                <select value={end} onChange={e => setHours(start,Number(e.target.value))}>
                  {hours.map((name,i) => i > start && <option key={i} value={i}>{i === 24 ? 'Midnight' : name}</option>)}
                </select>
              </label>
              <button className="ss-link" onClick={() => setHours(6,21)}>Reset to 6 AM – 9 PM</button>
            </section>}
            {page === 'Google Calendar' && <section>
              {calendar.connected ? <>
                <h3>Visible calendars</h3>
                <p>{calendar.email || 'Google account'}</p>
                {calendar.calendars.map(cal =>
                  <Switch key={cal.id} label={cal.name} value={cal.visible} disabled={sample}
                    change={visible => calendar.toggleCalendar(cal.id, visible)} />)}
                <button className="ss-action" disabled={calendar.loading || sample} onClick={calendar.refreshCalendarData}>
                  {calendar.loading ? 'Refreshing…' : 'Refresh calendars'}
                </button>
                {!native && <button className="ss-action" disabled={calendar.loading || sample} onClick={calendar.disconnect}>Disconnect</button>}
              </> : <>
                <h3>See events alongside your tasks</h3>
                {native ? <p>Connect Google Calendar on the Spacetime website. Your events will appear here automatically.</p>
                  : <button className="ss-action" disabled={calendar.loading || sample} onClick={calendar.startAuth}>
                    {calendar.loading ? 'Connecting…' : 'Connect Google Calendar'}
                  </button>}
                {sample && <p>Calendar connection is unavailable in the sample.</p>}
              </>}
            </section>}
            {page === 'Time zone' && <>
              <section>
                <Switch label="Use current time zone" value={prefs.autoDetect} change={v => {
                  prefs.setAutoDetect(v);
                  if (v) prefs.setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone);
                }} />
                <p>{prefs.timezone.replace(/_/g,' ')} · {getTzAbbr(prefs.timezone)}</p>
                {!prefs.autoDetect && <>
                  <input type="search" placeholder="Search time zones" aria-label="Search time zones" value={query} onChange={e => setQuery(e.target.value)} />
                  <div className="ss-zones">
                    {zones.map(zone => <button className="ss-line" key={zone} aria-pressed={prefs.timezone === zone}
                      onClick={() => prefs.setTimezone(zone)}>{zone.replace(/_/g,' ')}{zone === prefs.timezone && <Check size={16} />}</button>)}
                    {!zones.length && <p>No matching time zones.</p>}
                  </div>
                </>}
              </section>
              {advanced && <section>
                <Switch label="Keep routine times fixed" value={prefs.routinesFixedTime} change={prefs.setRoutinesFixedTime} />
                <p>A 9 AM routine stays at 9 AM when you travel.</p>
              </section>}
            </>}
            {page === 'Billing' && <section>
              <Switch label="Show Billing" value={billingOn} change={prefs.setShowBilling} disabled={hasBillableTag || !billingLoaded} />
              <p>{hasBillableTag ? 'Billing stays visible while you have billable tags.'
                : 'Track billable work and create invoices for clients.'}</p>
              {billingOn && <label className="ss-line">Invoice currency
                <select value={currency} disabled={!styleLoaded && !sample} onChange={e => {
                  const settings = useInvoiceStyleStore.getState();
                  const patch = { defaultCurrency: e.target.value };
                  if (sample) settings.setLocal(patch);
                  else void settings.save(patch);
                }}>
                  {currencies.map(c => <option key={c}>{c}</option>)}
                </select>
              </label>}
            </section>}
            {page === 'Account' && <SettingsAccount account={account} failed={failed} refresh={refresh} />}
            {page === 'Subscription' && subscription && <section>
              <PlanSettings subscription={subscription} />
            </section>}
            {page === 'Help & feedback' && <QuestionnaireLink />}
            {page === 'Help & feedback' && <section>
              <button className="ss-line" onClick={() => leaveFor('open-help')}>Help & tips <ChevronRight size={18} /></button>
              <button className="ss-line" disabled={sample} onClick={() => leaveFor('toggle-feedback')}>Send feedback <ChevronRight size={18} /></button>
            </section>}
            {page === 'Privacy & data' && <>
              <QuestionnaireLink />
              <BetaPrivacy />
              <section>
                <a className="ss-action" href="https://launchspacetime.com/privacy" target="_blank" rel="noreferrer">Privacy policy</a>
                <a className="ss-action" href="https://launchspacetime.com/terms" target="_blank" rel="noreferrer">Terms of service</a>
              </section>
              <section>
                <button className="ss-action" onClick={() => leaveFor('toggle-archive')}>Recently deleted</button>
                {owner && signOut && <button className="ss-action ss-danger" onClick={() => setTool('Delete account')}>Delete account</button>}
              </section>
            </>}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
    {tool === 'Admin' && isAdmin && <AdminPanel open onClose={() => setTool(null)} />}
    {tool === 'Diagnostics' && advanced && <DebugPanel open onClose={() => setTool(null)} />}
    {tool === 'Delete account' && owner && signOut && <DeleteAccountModal owner={owner} email={account?.email}
      open onClose={() => setTool(null)} />}
  </>;
}
