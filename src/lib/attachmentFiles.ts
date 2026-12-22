import { supabase } from '@/integrations/supabase/client';

export interface TaskAttachment {
  name: string;
  url: string;
  type: string;
  path?: string;
}

const MAX_FILE_SIZE = 25 * 1024 * 1024;
const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', heic: 'image/heic', pdf: 'application/pdf',
  txt: 'text/plain', zip: 'application/zip',
};
const extension = (name: string) => /\.([a-z0-9]{1,10})$/i.exec(name)?.[1].toLowerCase() ?? '';
export function attachmentMimeType(att: { name: string; type: string }) {
  return att.type && att.type !== 'application/octet-stream' ? att.type
    : MIME_BY_EXT[extension(att.name)] || 'application/octet-stream';
}

/** A single upload path for Focus, scheduled tasks and Space. File names remain
 * intact in the UI, not in storage object keys (which reject some Mac names).
 * The verified owner prefix is required by the private bucket policies. */
export async function uploadAttachments(
  files: readonly File[], target: { id: string; kind: 'task' | 'library' },
  onUploaded: (attachment: TaskAttachment) => void,
  onError: (message: string) => void,
) {
  const { data, error } = await supabase.auth.getUser();
  const user = data?.user;
  if (error || !user) { onError('Sign in again to attach files.'); return; }
  if (!/^[a-zA-Z0-9_-]+$/.test(target.id)) { onError('Could not identify this task.'); return; }
  for (const file of files) {
    if (file.size > MAX_FILE_SIZE) { onError(file.name + ' exceeds 25 MB.'); continue; }
    const ext = extension(file.name);
    const path = [user.id, ...(target.kind === 'library' ? ['library'] : []), target.id,
      crypto.randomUUID() + (ext ? '.' + ext : '')].join('/');
    const type = attachmentMimeType(file);
    try {
      const { error: uploadError } = await supabase.storage.from('task-attachments').upload(path, file, { contentType: type, upsert: false });
      if (uploadError) throw uploadError;
      // The account can change while a large upload is in progress.
      const { data: current } = await supabase.auth.getSession();
      if (current?.session?.user.id !== user.id) {
        onError('Your account changed before the attachment could be added.'); return;
      }
      onUploaded({ name: file.name, url: '', type, path });
    } catch (err) {
      console.warn('[attachment] upload failed', err);
      onError('Could not attach ' + file.name + '. Try again.');
    }
  }
}
