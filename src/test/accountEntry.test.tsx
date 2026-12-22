import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import Auth from '@/pages/Auth';
import ResetPassword from '@/pages/ResetPassword';
import { usePasswordOffer } from '@/hooks/usePasswordOffer';

const auth = vi.hoisted(() => ({
  signUp: vi.fn(), resend: vi.fn(), signInWithPassword: vi.fn(), signInWithOtp: vi.fn(), verifyOtp: vi.fn(),
  getSession: vi.fn(), onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth }, usesOwnedAuth: true }));
vi.mock('@/utils/nativeAuth', () => ({ isNativePlatform: () => false }));
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); usePasswordOffer.setState({ userId: null }); });

const email = 'test@example.invalid';
const fill = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

it('lets signup wait for confirmation instead of signing in an unconfirmed account', async () => {
  auth.signUp.mockResolvedValueOnce({ data: { user: { identities: [{}] }, session: null } });
  render(<MemoryRouter initialEntries={[{ pathname:'/auth', state:{ signup:true } }]}><Auth /></MemoryRouter>);
  expect(screen.getByText(/Free for 30 days/)).toBeVisible();
  fill(/^Email/, email);
  fill(/^Password/, 'fixture-only');
  press('Start free trial');
  expect(await screen.findByText('Check your email')).toBeVisible();
  expect(auth.signUp).toHaveBeenCalledOnce();
  expect(auth.signInWithPassword).not.toHaveBeenCalled();
});

it('offers a single email-code recovery path that cannot register an accidental account', async () => {
  auth.signInWithOtp.mockResolvedValueOnce({ error: null });
  auth.verifyOtp.mockResolvedValueOnce({ data: { session: { user: { id: 'verified' } } }, error: null });
  render(<MemoryRouter><Auth /></MemoryRouter>);
  fill(/^Email/, email);
  press(/Forgot password/);
  expect(screen.getByLabelText('Email')).toHaveValue(email);
  press('Email me a code');
  await screen.findByLabelText('Sign-in code');
  expect(auth.signInWithOtp).toHaveBeenCalledWith({ email, options:{ shouldCreateUser:false } });
  fill(/Sign-in code/, 'abc 12345');
  press('Sign in');
  expect(auth.verifyOtp).toHaveBeenCalledWith({ email, token:'abc12345', type:'magiclink' });
  await waitFor(() => expect(usePasswordOffer.getState().userId).toBe('verified'));
});

it('does not show a password form with an invalid recovery link and no session', async () => {
  auth.getSession.mockResolvedValueOnce({ data:{ session:null } });
  render(<MemoryRouter><ResetPassword /></MemoryRouter>);
  expect(await screen.findByRole('link',{ name:'Use an email code' })).toBeVisible();
  expect(screen.queryByLabelText('Confirm password')).toBeNull();
});

it('resends the signup link to the same callback without creating another account or requesting an OTP', async () => {
  vi.useFakeTimers();
  auth.signUp.mockResolvedValueOnce({ data: { user: { identities: [{}] }, session: null } });
  auth.resend.mockResolvedValueOnce({ error: null });
  render(<MemoryRouter initialEntries={[{ pathname:'/auth', state:{ signup:true } }]}><Auth /></MemoryRouter>);
  fill(/^Email/, email);
  fill(/^Password/, 'fixture-only');
  await act(async () => { press('Start free trial'); });
  expect(screen.getByRole('button', { name: 'Resend in 60s' })).toBeDisabled();
  for (let i = 0; i < 60; i++) act(() => { vi.advanceTimersByTime(1000); });
  await act(async () => { press('Resend confirmation email'); });
  expect(auth.resend).toHaveBeenCalledWith({ email, type: 'signup', options: {
    emailRedirectTo: auth.signUp.mock.calls[0][0].options.emailRedirectTo,
  } });
  expect(screen.getByRole('status')).toHaveTextContent('Confirmation email sent again');
  expect(screen.getByRole('button', { name: 'Resend in 60s' })).toBeDisabled();
  expect(auth.signUp).toHaveBeenCalledOnce();
  expect(auth.signInWithOtp).not.toHaveBeenCalled();
  press('Change email');
  expect(screen.getByLabelText(/^Password/)).toHaveValue('');
});

it('lets someone correct an address immediately and remembers the wait for the first address', async () => {
  auth.signInWithOtp.mockResolvedValue({ error: null });
  render(<MemoryRouter><Auth /></MemoryRouter>);
  fill(/^Email/, email);
  press(/Forgot password/);
  press('Email me a code');
  await screen.findByLabelText('Sign-in code');
  press('Change email');
  expect(screen.getByRole('button', { name: /Send again in/ })).toBeDisabled();
  fill(/^Email/, 'correct@example.invalid');
  expect(screen.getByRole('button', { name: 'Email me a code' })).toBeEnabled();
  press('Email me a code');
  await screen.findByLabelText('Sign-in code');
  expect(auth.signInWithOtp).toHaveBeenCalledTimes(2);
  press('Change email');
  fill(/^Email/, email.toUpperCase());
  expect(screen.getByRole('button', { name: /Send again in/ })).toBeDisabled();
});

it('offers to resend confirmation when a returning sign-in has not been confirmed', async () => {
  auth.signInWithPassword.mockResolvedValueOnce({ error: { code: 'email_not_confirmed' } });
  render(<MemoryRouter><Auth /></MemoryRouter>);
  fill(/^Email/, email);
  fill(/^Password/, 'fixture-only');
  press('Sign in');
  expect(await screen.findByRole('button', { name: 'Resend confirmation email' })).toBeEnabled();
  press('Back to sign in');
  expect(screen.getByLabelText(/^Password/)).toHaveValue('');
  expect(auth.signUp).not.toHaveBeenCalled();
});

it('does not treat a pre-existing sign-in as a password recovery event', async () => {
  auth.getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'other' } } } });
  render(<MemoryRouter><ResetPassword /></MemoryRouter>);
  expect(await screen.findByRole('link', { name: 'Open account settings' })).toBeVisible();
  expect(screen.queryByLabelText('Confirm password')).toBeNull();
});

it('accepts a verified recovery before mount but refuses a different account at save time', async () => {
  const { observeRecovery } = await import('@/utils/passwordRecovery');
  history.replaceState(null, '', '/reset-password');
  observeRecovery('PASSWORD_RECOVERY', 'first');
  history.replaceState(null, '', '/');
  auth.getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'first' } } } })
    .mockResolvedValueOnce({ data: { session: { user: { id: 'other' } } } });
  render(<MemoryRouter><ResetPassword /></MemoryRouter>);
  await screen.findByLabelText('Confirm password');
  fill(/^New password/, 'fixture-only');
  fill(/^Confirm password/, 'fixture-only');
  press('Save password');
  expect(await screen.findByRole('alert')).toHaveTextContent(/session changed/i);
});
