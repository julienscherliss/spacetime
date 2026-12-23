import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsPanel } from '@/components/SettingsPanel';
import { AppEntryAccountContext } from '@/hooks/useAppEntryNavigation';
import { DeviceSignOutContext } from '@/hooks/deviceSignOut';
import { useTimezoneStore } from '@/store/timezoneStore';
import { useTaskStore } from '@/store/taskStore';
import { useCalendarStore } from '@/store/calendarStore';
import { useBillingStore } from '@/store/billingStore';
import { useInvoiceStyleStore } from '@/store/invoiceStyleStore';
import { useTitlePreference } from '@/lib/taskTitle';

const mocks = vi.hoisted(() => ({
  platform: 'web', getUser: vi.fn(), updateUser: vi.fn(), signOut: vi.fn(),
  startAuth: vi.fn(), toggleCalendar: vi.fn(), saveStyle: vi.fn(),
  requestWeb: vi.fn(), requestNative: vi.fn(),
}));
vi.mock('@/utils/nativePlatform', () => ({
  isNativePlatform: () => mocks.platform !== 'web',
  isIOSNative: () => mocks.platform === 'ios',
  isElectron: () => mocks.platform === 'mac',
}));
vi.mock('@/integrations/supabase/client', () => ({
  usesOwnedAuth: true,
  supabase: { auth: {
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    getUser: mocks.getUser, updateUser: mocks.updateUser,
    getSession: async () => ({ data: { session: { user: { id: 'other' } } } }),
  } },
}));
vi.mock('@/utils/notificationService', () => ({
  getPermissionStatus: async () => 'prompt',
  requestPermissionFromUserAction: mocks.requestNative,
}));
vi.mock('@/utils/webNotificationService', () => ({
  getWebNotificationPermission: () => 'default',
  requestWebNotificationPermission: mocks.requestWeb,
}));

const initial = useTimezoneStore.getState();
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const toggle = (name: string) => screen.getByRole('switch', { name });
const back = () => fireEvent.click(button('Back to settings'));
const account = { id: 'owner', email: 'test@example.com', email_confirmed_at: '2026-01-01',
  app_metadata: { provider: 'email' }, identities: [{provider: 'email'}] };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.platform = 'web';
  mocks.requestWeb.mockResolvedValue('granted');
  mocks.requestNative.mockResolvedValue({ status: 'granted' });
  mocks.getUser.mockResolvedValue({ data: { user: account } });
  localStorage.removeItem('settings.showAdvanced');
  useTimezoneStore.setState({ notificationLevel: 'manual', checkInsRollout: true, checkInsEnabled: true,
    autoDetect: true, showBilling: false, persistentOverdue: false });
  useCalendarStore.setState({ connected: false, loading: false, checkStatus: vi.fn(),
    startAuth: mocks.startAuth, toggleCalendar: mocks.toggleCalendar, calendars: [] });
  useBillingStore.setState({loaded:true, settings:[]});
  useInvoiceStyleStore.setState({loaded:true, save:mocks.saveStyle});
});
afterEach(() => {
  cleanup();
  useTimezoneStore.setState(initial);
  localStorage.removeItem('settings.showAdvanced');
});

describe('shared Settings', () => {
  it('shows the local fallback on Macs without the title model, and respects the switch', async () => {
    mocks.platform = 'mac';
    const previous = useTitlePreference.getState().enabled;
    useTitlePreference.getState().setEnabled(true);
    try {
      render(<SettingsPanel open onClose={vi.fn()} />);
      fireEvent.click(button(/^Tasks/));
      expect(await screen.findByText('Title shortening · local rules')).toBeVisible();
      fireEvent.click(toggle('Shorten long task titles'));
      expect(useTitlePreference.getState().enabled).toBe(false);
      expect(screen.queryByText('Title shortening · local rules')).toBeNull();
    } finally {
      cleanup();
      useTitlePreference.getState().setEnabled(previous);
    }
  });

  it('persists Advanced, respects reminder modes and restores the launching row on back', () => {
    const close = vi.fn();
    const view = render(<SettingsPanel open onClose={close} />);
    expect(screen.queryByText('Task colors')).toBeNull();
    fireEvent.click(toggle('Advanced'));
    fireEvent.click(button('Priority'));
    fireEvent.click(toggle('Persistent overdue reminders'));
    expect(useTimezoneStore.getState()).toMatchObject({notificationLevel:'important', persistentOverdue:true});
    fireEvent.click(button('Off'));
    expect(screen.queryByText('Persistent overdue reminders')).toBeNull();
    expect(screen.queryByText('Allow notifications')).toBeNull();
    fireEvent.click(button(/^Tasks/));
    fireEvent.change(screen.getByRole('combobox', {name:'First check-in after'}), {target:{value:'5'}});
    expect(useTimezoneStore.getState().checkInThreshold).toBe(5);
    fireEvent.keyDown(document, {key:'Escape'});
    expect(button(/^Tasks/)).toHaveFocus();
    expect(close).not.toHaveBeenCalled();
    view.unmount();
    render(<SettingsPanel open onClose={close} />);
    expect(toggle('Advanced')).toBeChecked();
    expect(button('Off')).toHaveAttribute('aria-pressed','true');
    fireEvent.click(button('Close settings'));
    expect(close).toHaveBeenCalledOnce();
  });

  it.each(['web','mac','ios'])('asks for notification permission only on user action on %s', async platform => {
    mocks.platform = platform;
    render(<SettingsPanel open onClose={vi.fn()} />);
    if (platform === 'ios') {
      const activity = toggle('Live Activities');
      expect(activity).not.toBeChecked();
      fireEvent.click(activity);
      expect(activity).toBeChecked();
      expect(useTimezoneStore.getState().notificationLevel).toBe('manual');
      fireEvent.click(activity);
    } else {
      expect(screen.queryByRole('switch', {name:'Live Activities'})).toBeNull();
    }
    const allow = await screen.findByRole('button', {name:'Allow notifications'});
    expect(mocks.requestNative).not.toHaveBeenCalled();
    expect(mocks.requestWeb).not.toHaveBeenCalled();
    fireEvent.click(allow);
    await screen.findByText(platform === 'mac' ? /Keep Spacetime running/ : /alerts allowed/);
    expect(mocks.requestNative).toHaveBeenCalledTimes(platform === 'ios' ? 1 : 0);
    expect(mocks.requestWeb).toHaveBeenCalledTimes(platform === 'ios' ? 0 : 1);
  });

  it('changes visible hours, searches for a time zone and saves invoice preferences', () => {
    render(<SettingsPanel open onClose={vi.fn()} />);
    fireEvent.click(button(/^Day & week/));
    fireEvent.change(screen.getByRole('combobox', {name:'End'}), {target:{value:'24'}});
    expect(useTaskStore.getState().dayEndHour).toBe(24);
    fireEvent.click(button('Reset to 7 AM – 7 PM'));
    expect(useTaskStore.getState()).toMatchObject({dayStartHour:7,dayEndHour:19});
    back();
    fireEvent.click(button(/^Time zone/));
    fireEvent.click(toggle('Use current time zone'));
    fireEvent.change(screen.getByRole('searchbox'), {target:{value:'los angeles'}});
    fireEvent.click(button('America/Los Angeles'));
    expect(useTimezoneStore.getState()).toMatchObject({timezone:'America/Los_Angeles',autoDetect:false});
    back();
    fireEvent.click(button(/^Billing/));
    fireEvent.click(toggle('Show Billing'));
    fireEvent.change(screen.getByRole('combobox',{name:'Invoice currency'}), {target:{value:'CAD'}});
    expect(mocks.saveStyle).toHaveBeenCalledWith({defaultCurrency:'CAD'});
  });

  it('keeps billing visible with billable tags and respects native calendar restrictions', () => {
    mocks.platform = 'ios';
    useBillingStore.setState({settings:[{billable:true} as ReturnType<typeof useBillingStore.getState>['settings'][number]]});
    render(<SettingsPanel open onClose={vi.fn()} />);
    fireEvent.click(button(/^Billing/));
    expect(toggle('Show Billing')).toBeChecked();
    expect(toggle('Show Billing')).toBeDisabled();
    back();
    fireEvent.click(button(/^Google Calendar/));
    expect(screen.getByText(/Connect Google Calendar on the Spacetime website/)).toBeInTheDocument();
    expect(mocks.startAuth).not.toHaveBeenCalled();
  });

  it('uses real calendar actions for connected calendars', () => {
    useCalendarStore.setState({connected:true, calendars:[{id:'one',name:'Studio',visible:true,color:null,google_calendar_id:'one'}]});
    render(<SettingsPanel open onClose={vi.fn()} />);
    fireEvent.click(button(/^Google Calendar/));
    fireEvent.click(toggle('Studio'));
    expect(mocks.toggleCalendar).toHaveBeenCalledWith('one',false);
  });

  it('opens account directly, protects password changes and clears account data on owner switch', async () => {
    const onFocusHandled = vi.fn();
    const panel = (owner:string) => <AppEntryAccountContext.Provider value={owner}>
      <DeviceSignOutContext.Provider value={mocks.signOut}>
        <SettingsPanel open focusSection="account" onFocusHandled={onFocusHandled} onClose={vi.fn()} />
      </DeviceSignOutContext.Provider>
    </AppEntryAccountContext.Provider>;
    const view = render(panel('owner'));
    await screen.findByText(account.email);
    expect(onFocusHandled).toHaveBeenCalledOnce();
    fireEvent.click(button('Change password'));
    for (const label of ['Current password','New password','Confirm new password']) {
      fireEvent.change(screen.getByLabelText(label), {target:{value:'sample-test'}});
    }
    fireEvent.submit(button('Update').closest('form')!);
    await waitFor(() => expect(button('Update')).toBeEnabled());
    expect(mocks.updateUser).not.toHaveBeenCalled();
    view.rerender(panel('other'));
    await screen.findByText(/Couldn’t load your account/);
    expect(screen.queryByText(account.email)).toBeNull();
    expect(screen.queryByLabelText('New password')).toBeNull();
    expect(mocks.signOut).not.toHaveBeenCalled();
  });
});
