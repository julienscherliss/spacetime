import { usePlanPrices } from '@/hooks/usePlanPrices';
import { DayHourSettings } from '@/components/DayHourFields';
import { useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Bell, Check, ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { SettingsPanel } from '@/components/SettingsPanel';
import { ColorSchemePanel } from '@/components/ColorSchemePanel';
import { HelpPanel } from '@/components/HelpPanel';
import { useTimezoneStore, TIMEZONES } from '@/store/timezoneStore';
import { useColorSchemeStore } from '@/store/colorSchemeStore';
import { useTaskStore } from '@/store/taskStore';
import { useTitlePreference } from '@/lib/taskTitle';
import './settingsStudy.css';

const modes = {
  manual: 'Only reminders you set on tasks or tags.',
  off: 'Task alerts are off on this device.',
  important: 'Selected reminders plus end alerts for high-priority tasks and tasks with due dates.',
  all: 'Every task gets an end alert unless you set a reminder or turn it off on that task.',
};
const hours = Array.from({length: 25}, (_, i) => (i % 12 || 12) + (i < 12 || i === 24 ? ' AM' : ' PM'));
const currencies = 'USD EUR GBP CAD AUD JPY CHF SEK NOK DKK MXN BRL INR SGD HKD NZD ZAR PLN TRY'.split(' ');
const params = new URLSearchParams(location.search);
const paid = ['active', 'apple'].includes(params.get('scenario') ?? '');
const city = (zone: string) => zone.split('/').pop()!.replace(/_/g, ' ');

function Switch({label, value, change}: {label: string; value: boolean; change: (value: boolean) => void}) {
  return <button type="button" className="ss-line" role="switch" aria-checked={value} onClick={() => change(!value)}>
    {label}<span className="ss-track" />
  </button>;
}

type Page = 'Settings' | 'Task colors' | 'Tasks' | 'Day & week' | 'Google Calendar' | 'Time zone' |
  'Billing' | 'Account' | 'Subscription' | 'Help & feedback' | 'Privacy & data' | 'Diagnostics' | 'Admin';

export function SettingsStudy({open, onClose, focusSection, onFocusHandled}: ComponentProps<typeof SettingsPanel>) {
  const prefs = useTimezoneStore();
  const colors = useColorSchemeStore();
  const title = useTitlePreference();
  const start = useTaskStore(s => s.dayStartHour);
  const end = useTaskStore(s => s.dayEndHour);
  const setHours = useTaskStore(s => s.setDayHours);
  const [page, setPage] = useState<Page>('Settings');
  const [advanced, setAdvanced] = useState(true);
  const [allowed, setAllowed] = useState(false);
  const [query, setQuery] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [connected, setConnected] = useState(false);
  const [calendars, setCalendars] = useState(['Personal']);
  const [methods, setMethods] = useState(['Google']);
  const [help, setHelp] = useState(false);
  const { prices } = usePlanPrices();
  const [annual, setAnnual] = useState(true);
  const [notice, setNotice] = useState('');
  const [feedback, setFeedback] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const lastRow = useRef<HTMLButtonElement | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  const offset = useRef(0);
  const home = page === 'Settings';
  const mode = prefs.notificationLevel;
  const zones = page !== 'Time zone' ? [] : TIMEZONES.filter(zone => zone.replace(/_/g,' ').toLowerCase().includes(query.trim().toLowerCase()));

  useLayoutEffect(() => {
    if (!open) {
      setPage('Settings');
      offset.current = 0;
      lastRow.current = null;
    } else if (focusSection) {
      setPage(focusSection === 'account' ? 'Account' : 'Day & week');
      onFocusHandled?.();
    }
  }, [open, focusSection, onFocusHandled]);

  useLayoutEffect(() => {
    setNotice('');
    setQuery('');
    if (body.current) body.current.scrollTop = home ? offset.current : 0;
    (home ? lastRow : back).current?.focus({preventScroll: true});
  }, [page, open, home]);

  function row(name: Page, summary = '') {
    return <button className="ss-line" onClick={event => {
      offset.current = body.current?.scrollTop ?? 0;
      lastRow.current = event.currentTarget;
      setPage(name);
    }}>{name}<span className="ss-value">{summary}</span><ChevronRight size={18} strokeWidth={1.5} /></button>;
  }

  function demo(label: string, message: string, danger = false) {
    return <button className={danger ? 'ss-action ss-danger' : 'ss-action'} onClick={() => setNotice(message)}>{label}</button>;
  }

  return <>
    <Dialog.Root open={open && !help} onOpenChange={v => { if (!v) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="ss-shade" />
        <Dialog.Content className="ss-panel" aria-describedby={undefined}
          onOpenAutoFocus={event => { event.preventDefault(); heading.current?.focus(); }}
          onEscapeKeyDown={e => { if (!home) { e.preventDefault(); setPage('Settings'); } }}>
          <header>
            {!home && <button className="ss-icon" ref={back} aria-label="Back to settings" onClick={() => setPage('Settings')}><ChevronLeft /></button>}
            <Dialog.Title ref={heading} tabIndex={-1}>{page}</Dialog.Title>
            {home && <Switch label="Advanced" value={advanced} change={setAdvanced} />}
            <Dialog.Close className="ss-icon" aria-label="Close settings"><X /></Dialog.Close>
          </header>
          <div className="ss-scroll" ref={body}>
            {home && <>
              <section className="ss-notify">
                <h3><Bell size={20} strokeWidth={1.6} /> Notifications</h3>
                <div className="ss-segments" role="group" aria-label="Task reminders">
                  {(['off','manual','important','all'] as const).map((key,i) =>
                    <button key={key} aria-pressed={mode === key} onClick={() => prefs.setNotificationLevel(key)}>
                      {['Off','Selected','Priority','All'][i]}
                    </button>)}
                </div>
                <p aria-live="polite">{modes[mode]}</p>
                {mode !== 'off' && <div className="ss-permission">
                  <p>{allowed ? 'Notifications allowed in this preview. No alerts will be sent.' : 'Reminders appear in Spacetime. Want alerts in other tabs?'}</p>
                  <button className="ss-link" onClick={() => setAllowed(!allowed)}>{allowed ? 'Undo' : 'Allow notifications'}</button>
                </div>}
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
                {row('Tasks', prefs.checkInsEnabled ? 'Check-ins on' : 'Check-ins off')}
                {row('Day & week', hours[start] + ' – ' + hours[end])}
                {row('Google Calendar', connected ? 'Connected' : 'Connect')}
                {row('Time zone', city(prefs.timezone))}
                {row('Billing', prefs.showBilling ? currency : 'Off')}
              </section>
              <section className="ss-rows">
                {row('Account','casey@example.com')}
                {row('Subscription', paid ? 'Annual' : 'Free trial')}
                {row('Help & feedback')}
                {row('Privacy & data')}
                {advanced && row('Diagnostics')}
                {params.get('role') === 'admin' && row('Admin')}
              </section>
            </>}
            {page === 'Tasks' && <>
              <section>
                <Switch label="Shorten long task titles" value={title.enabled} change={title.setEnabled} />
                <p>Keep the full wording in task details.</p>
              </section>
              <section>
                <Switch label="Task check-ins" value={prefs.checkInsEnabled} change={prefs.setCheckInsEnabled} />
                <p>Get a suggestion when you keep moving a task to a later day.</p>
                {prefs.checkInsEnabled && <label className="ss-line">First check-in after
                  <select value={prefs.checkInThreshold} onChange={e => prefs.setCheckInThreshold(Number(e.target.value) as 2|3|5)}>
                    {[2,3,5].map(n => <option key={n} value={n}>{n} moves</option>)}
                  </select>
                </label>}
              </section>
            </>}
            {page === 'Task colors' && <div className="ss-colors"><ColorSchemePanel /></div>}
            {page === 'Day & week' && <section>
              <h3>Visible hours</h3>
              <p>Choose the hours shown in Day and Week.</p>
              <DayHourSettings start={start} end={end} onChange={setHours} />
            </section>}
            {page === 'Google Calendar' && <section>
              <h3>{connected ? 'Visible calendars' : 'See events alongside your tasks'}</h3>
              <p>{connected ? 'casey@example.com · Sample calendars' : 'Try connecting a sample account. Your Google account stays private.'}</p>
              {connected && <>
                {['Personal', 'Studio', 'Holidays'].map(name =>
                  <Switch key={name} label={name} value={calendars.includes(name)} change={v =>
                    setCalendars(v ? [...calendars,name] : calendars.filter(c => c !== name))} />)}
                {demo('Refresh calendars', 'Sample calendars are up to date.')}
              </>}
              <button className="ss-action" onClick={() => { setConnected(!connected); setNotice(''); }}>
                {connected ? 'Disconnect' : 'Connect Google Calendar'}
              </button>
            </section>}
            {page === 'Time zone' && <>
              <section>
                <Switch label="Use current time zone" value={prefs.autoDetect} change={v => {
                  prefs.setAutoDetect(v);
                  if (v) prefs.setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone);
                }} />
                <p>{prefs.timezone.replace(/_/g,' ')}</p>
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
              <Switch label="Show Billing" value={prefs.showBilling} change={prefs.setShowBilling} />
              <p>Track billable work and create invoices for clients. Billing stays visible while you have billable tags.</p>
              {prefs.showBilling && <label className="ss-line">Invoice currency
                <select value={currency} onChange={e => setCurrency(e.target.value)}>
                  {currencies.map(c => <option key={c}>{c}</option>)}
                </select>
              </label>}
            </section>}
            {page === 'Account' && <>
              <section>
                <h3>casey@example.com</h3>
                <p>Sample account · Changes here only affect this preview.</p>
                {demo('Send verification email', 'In the app, a verification link goes to your email. No email was sent.')}
              </section>
              <section>
                <h3>Sign-in methods</h3>
                <p>Use any connected method to open the same schedule.</p>
                {['Google', 'Apple'].map(provider => {
                  const linked = methods.includes(provider);
                  return <button className="ss-line" key={provider} onClick={() => {
                    setMethods(linked ? methods.filter(m => m !== provider) : [...methods, provider]);
                    setNotice('');
                  }}>{provider}<span className="ss-link">{linked ? 'Disconnect' : 'Connect'}</span></button>;
                })}
              </section>
              <section>
                {demo('Change password','You’d confirm your current password and choose a new one here.')}
                {demo('Forgot password?', 'Sign out and choose “Forgot password?” to receive a code by email.')}
                {demo('Sign out','Preview only. You’re still signed in.')}
              </section>
            </>}
            {page === 'Subscription' && <section>
              <h3>{paid ? 'Annual plan' : '7 days left in your free trial'}</h3>
              {paid ? <>
                <p>{prices.yearly} per year · Billed through {params.get('scenario') === 'apple' ? 'Apple' : 'Stripe'}.</p>
                {demo('Manage subscription', 'Preview only. Your subscription hasn’t changed.')}
              </> : <>
                <p>Choose a plan to keep using Spacetime after your trial.</p>
                <div className="ss-segments" role="group" aria-label="Plan">
                  <button aria-pressed={!annual} onClick={() => setAnnual(false)}>{prices.monthly} monthly</button>
                  <button aria-pressed={annual} onClick={() => setAnnual(true)}>{prices.yearly} yearly</button>
                </div>
                {demo('Continue with ' + (annual ? 'annual' : 'monthly') + ' plan', 'Preview only. No payment was taken.')}
              </>}
            </section>}
            {page === 'Help & feedback' && <>
              <section><button className="ss-line" onClick={() => setHelp(true)}>Help & tips <ChevronRight size={18} /></button></section>
              <section>
                <h3>Feedback</h3>
                <textarea aria-label="Feedback" value={feedback} placeholder="What could we improve?" onChange={e => setFeedback(e.target.value)} />
                {demo('Send feedback','Preview only. Your message hasn’t been sent.')}
              </section>
            </>}
            {page === 'Privacy & data' && <>
              <section>
                <a className="ss-action" href="https://launchspacetime.com/privacy" target="_blank" rel="noreferrer">Privacy policy</a>
                <a className="ss-action" href="https://launchspacetime.com/terms" target="_blank" rel="noreferrer">Terms of service</a>
              </section>
              <section>
                <button className="ss-action" onClick={() => { onClose(); window.dispatchEvent(new CustomEvent('toggle-archive')); }}>Recently deleted</button>
                {demo('Delete account','In the app, you’d need to confirm permanent deletion. This preview can’t delete data.',true)}
              </section>
            </>}
            {page === 'Diagnostics' && <section>
              <h3>Device status</h3>
              <p>Local preview · Account sync and push delivery are disabled.</p>
              <div className="ss-line">Notifications<span>{allowed ? 'Allowed in preview' : 'In app only'}</span></div>
              <div className="ss-line">Calendar<span>{connected ? 'Sample data' : 'Disconnected'}</span></div>
            </section>}
            {page === 'Admin' && <section><p>Admin tools are unavailable with sample data.</p></section>}
            {notice && <p className="ss-message" role="status">{notice}</p>}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
    <HelpPanel open={open && help} onClose={() => setHelp(false)} />
  </>;
}
