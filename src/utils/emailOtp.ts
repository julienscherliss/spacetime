import { supabase } from '@/integrations/supabase/client';

// Share a double tap, never the result of a different address's request.
const sending = new Map<string, Promise<{ error: Error | null }>>();

export function sendEmailOtp(email: string) {
  const address = email.trim().toLowerCase();
  const current = sending.get(address);
  if (current) return current;
  // Recovery by code is for existing accounts only. A redirect would turn
  // the email into a magic link and break cross-device code entry.
  const request = supabase.auth.signInWithOtp({
    email: address, options: { shouldCreateUser: false },
  }).then(({ error }) => ({ error })).finally(() => sending.delete(address));
  sending.set(address, request);
  return request;
}

export async function verifyEmailOtp(
  email: string, token: string,
): Promise<{ error: Error | null; userId?: string }> {
  const { data, error } = await supabase.auth.verifyOtp({
    email: email.trim().toLowerCase(),
    token: token.replace(/\s+/g, ''),
    type: 'magiclink',
  });
  if (error) return { error };
  const userId = data.session?.user.id;
  return userId ? { error: null, userId } : { error: new Error('No session was created. Request a new code.') };
}
