import { supabase } from '@/integrations/supabase/client';
import { isIOSNative } from '@/utils/nativePlatform';

const key = 'spacetime.liveActivityDeviceId';
export type FocusEnd = {
  token: string;
  endAt: string;
  environment: string;
  bundle: string;
};

// Never fan out to other devices or register a push-to-start token. A session
// can only be started in the iPhone UI. The server can dismiss it while locked.
export async function syncFocusEnd(userId: string, end: FocusEnd | null) {
  if (!isIOSNative()) return;
  let id = localStorage.getItem(key);
  if (!id) {
    if (!end) return;
    id = crypto.randomUUID();
    localStorage.setItem(key, id);
  }
  const retired = { push_to_start_token: null, current_activity_token: null, current_activity_task_id: null };
  const devices = supabase.from('live_activity_devices');
  const timestamp = new Date().toISOString();
  if (!end) {
    // Clear legacy credentials first, even if the new schema is not installed.
    const { error } = await devices.update(retired).eq('user_id', userId).eq('device_id', id);
    if (error) throw error;
    const { error: clearError } = await supabase.from('live_activity_devices')
      .update({ focus_end_token: null, focus_ends_at: null })
      .eq('user_id', userId).eq('device_id', id);
    if (clearError) throw clearError;
  } else {
    const { error } = await devices.upsert({
      ...retired, user_id: userId, device_id: id, platform: 'ios',
      apns_environment: end.environment, bundle_identifier: end.bundle,
      focus_end_token: end.token, focus_ends_at: end.endAt,
      last_seen_at: timestamp, updated_at: timestamp,
    }, { onConflict: 'user_id,device_id' });
    if (error) throw error;
  }
}
