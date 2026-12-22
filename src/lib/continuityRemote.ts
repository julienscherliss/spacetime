import { toast } from 'sonner';
import { createContinuity, tagDefaultsKey } from './accountContinuity';
import { useTutorialStore } from '@/tutorial/tutorialStore';
import { supabase } from '@/integrations/supabase/client';
import type { Json } from '@/integrations/supabase/types';
import type { ContinuityPort, Preferences } from './accountContinuity';

// This table is optional for older backends. Never interpret a failed read
// as an empty account. Keep timeouts independent of task/Space persistence.
export function continuityRemote(owner: string): ContinuityPort {
  const table = () => supabase.from('account_continuity');
  async function bounded<T>(run: (signal: AbortSignal) => PromiseLike<T>) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    try { return await run(controller.signal); } finally { clearTimeout(timer); }
  }
  return {
    async read() {
      const { data, error } = await bounded(signal => table().select('*').eq('user_id', owner)
        .abortSignal(signal).maybeSingle());
      if (error) throw error;
      if (!data) return null;
      if (data.user_id !== owner) throw Error('Account changed');
      return { revision: data.revision, progress: data.progress as unknown as Preferences['progress'],
        tags: data.tag_defaults as Preferences['tags'] };
    },
    async write(expected, data) {
      const changes = { revision: expected + 1, progress: data.progress as unknown as Json, tag_defaults: data.tags };
      const { data: ack, error } = await bounded(signal => (expected === 0
        ? table().insert({ user_id: owner, ...changes })
        : table().update(changes).eq('user_id', owner).eq('revision', expected))
        .select('revision').abortSignal(signal).maybeSingle());
      if (error && error.code !== '23505') throw error;
      return ack?.revision === expected + 1;
    },
  };
}

export function startContinuity(owner: string, current: () => boolean) {
  let channel: ReturnType<typeof supabase.channel> | undefined;
  const client = createContinuity(owner, localStorage, continuityRemote(owner), current, data => {
    const guide = useTutorialStore.getState();
    if (data.progress && guide.key === 'spacetime:hunt:v1:' + owner) {
      const { dismissed, step } = data.progress;
      // A completion elsewhere can retire the guide. Replaying it elsewhere
      // should never take over an editor or drag on this device.
      useTutorialStore.setState({ ...data.progress, active: guide.active && !dismissed && step < 4,
        movedTo: null, placement: null, justFinished: false });
    }
    if (data.tags) window.dispatchEvent(new CustomEvent('continuity:received', { detail: { owner, tags: data.tags } }));
  });
  const sync = async (tagEdit = false) => {
    if (!current()) return;
    const ok = await client.sync();
    if (!current()) return;
    if (!ok && tagEdit) toast('Tag reminder saved here. Other devices will update after sync.', { id: 'tag-reminder-pending' });
    if (!ok || channel) return;
    try {
      // Separate from the schedule subscription so an older backend
      // without this optional table cannot interrupt task notifications.
      channel = supabase.channel('preferences-' + owner)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'account_continuity',
          filter: 'user_id=eq.' + owner }, () => { if (current()) void client.sync(); })
        .subscribe(status => { if (status === 'SUBSCRIBED' && current()) void client.sync(); });
    } catch { /* Foreground and reconnect still reconcile. */ }
  };
  const edited = (event: Event) => {
    const key = (event as CustomEvent).detail;
    if (client.accepts(key)) void sync(key === tagDefaultsKey(owner));
  };
  const reconnect = () => { void sync(); };
  window.addEventListener('continuity:edited', edited);
  window.addEventListener('online', reconnect);
  return {
    ready: sync(), sync,
    dispose() {
      window.removeEventListener('continuity:edited', edited);
      window.removeEventListener('online', reconnect);
      if (channel) void supabase.removeChannel(channel);
    },
  };
}
