import { supabase } from '@/integrations/supabase/client';

const cache = new Map<string, { url: string; expiresAt: number }>();
const SIGNED_URL_TTL = 50 * 60 * 1000; // Server signs for 60 minutes.

async function getSignedAttachmentUrl(path: string): Promise<string | null> {
  const { data, error } = await supabase.functions.invoke('attachment-access', {
    body: { action: 'sign', path },
  });
  if (error) {
    console.warn('[attachment] sign failed', error);
    return null;
  }
  return data?.url ?? null;
}

/** Extract storage path from legacy signed/public URLs and new path records. */
export function getAttachmentPath(att: { path?: string; url?: string }): string | null {
  if (att.path) return att.path;
  if (!att.url) return null;
  const match = att.url.match(/\/storage\/v1\/object\/(?:sign|public|authenticated)\/task-attachments\/(.+?)(?:\?|$)/);
  if (match) {
    try { return decodeURIComponent(match[1]); } catch { return match[1]; }
  }
  // Don't mistake local preview URLs or external links for storage keys.
  if (/^[a-z][a-z0-9+.-]*:/i.test(att.url)) return null;
  return att.url;
}

/** The signed URL is scoped to a user's bucket folder; never keep it past expiry. */
export async function resolveAttachmentUrl(att: { path?: string; url?: string }, refresh = false): Promise<string | null> {
  const path = getAttachmentPath(att);
  if (!path) return att.url && /^(?:https?:|blob:|data:image\/)/i.test(att.url) ? att.url : null;
  try {
    const { data } = await supabase.auth.getSession();
    const owner = data?.session?.user.id;
    if (!owner || path.split('/')[0] !== owner) return null;
    const cached = cache.get(path);
    if (!refresh && cached && cached.expiresAt > Date.now()) return cached.url;
    const url = await getSignedAttachmentUrl(path);
    if (!url) return null;
    cache.set(path, { url, expiresAt: Date.now() + SIGNED_URL_TTL });
    return url;
  } catch {
    return null;
  }
}

export async function removeAttachmentFile(att: { path?: string; url?: string }): Promise<void> {
  const path = getAttachmentPath(att);
  if (!path) return;
  const { error } = await supabase.functions.invoke('attachment-access', { body: { action: 'delete', path } });
  if (error) throw error;
  cache.delete(path);
}
