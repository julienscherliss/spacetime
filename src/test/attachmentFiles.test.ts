import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getUser, getSession, upload, invoke } = vi.hoisted(() => ({
  getUser: vi.fn(), getSession: vi.fn(), upload: vi.fn(), invoke: vi.fn(),
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getUser, getSession }, storage: { from: () => ({ upload }) },
  functions: { invoke },
} }));
import { attachmentMimeType, uploadAttachments } from '@/lib/attachmentFiles';
import { getAttachmentPath, resolveAttachmentUrl } from '@/lib/attachmentUrl';

beforeEach(() => {
  vi.clearAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: 'owner' } } });
  getSession.mockResolvedValue({ data: { session: { user: { id: 'owner' } } } });
  upload.mockResolvedValue({ error: null });
  invoke.mockResolvedValue({ data: { url: 'https://example.com/signed' }, error: null });
});

describe('shared attachment upload', () => {
  it('uploads Mac PNG names with the correct owner prefix and inferred MIME', async () => {
    const onUploaded = vi.fn(), onError = vi.fn();
    const file = new File(['png'], 'Édit – still 1.PNG', { type: '' });
    await uploadAttachments([file], { kind: 'task', id: 'task-1' }, onUploaded, onError);
    expect(attachmentMimeType(file)).toBe('image/png');
    expect(upload).toHaveBeenCalledWith(expect.stringMatching(/^owner\/task-1\/[a-z0-9-]+\.png$/), file,
      { contentType: 'image/png', upsert: false });
    expect(onUploaded).toHaveBeenCalledWith({ name: file.name, type: 'image/png', url: '', path: upload.mock.calls[0][0] });
    expect(onError).not.toHaveBeenCalled();
  });
  it('shows the failed file and still uploads the next one', async () => {
    upload.mockResolvedValueOnce({ error: { message: 'failed' } });
    const added = vi.fn(), errors = vi.fn();
    await uploadAttachments([new File(['a'], 'a.png'), new File(['b'], 'b.png')],
      { kind: 'library', id: 'item-1' }, added, errors);
    expect(errors).toHaveBeenCalledWith('Could not attach a.png. Try again.');
    expect(added).toHaveBeenCalledTimes(1);
    expect(added.mock.calls[0][0].path).toMatch(/^owner\/library\/item-1\//);
  });
  it('does not attach to a newly signed-in account after the upload', async () => {
    getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'other' } } } });
    const added = vi.fn(), errors = vi.fn();
    await uploadAttachments([new File(['a'], 'a.png')], { kind: 'task', id: 'task-2' }, added, errors);
    expect(added).not.toHaveBeenCalled();
    expect(errors).toHaveBeenCalledWith(expect.stringContaining('account changed'));
  });
});

describe('attachment preview URLs', () => {
  it('decodes legacy object URLs and preserves external links', async () => {
    expect(getAttachmentPath({ url: 'https://example.com/storage/v1/object/sign/task-attachments/owner/still%20one.png?token=abc' }))
      .toBe('owner/still one.png');
    expect(await resolveAttachmentUrl({ url: 'https://example.com/path?q=a%20b' }))
      .toBe('https://example.com/path?q=a%20b');
    expect(invoke).not.toHaveBeenCalled();
  });
  it('refreshes an expired cached URL and rejects another account', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1);
    try {
      const att = { path: 'owner/ttl.png' };
      expect(await resolveAttachmentUrl(att)).toBe('https://example.com/signed');
      expect(await resolveAttachmentUrl(att)).toBe('https://example.com/signed');
      expect(invoke).toHaveBeenCalledTimes(1);
      now.mockReturnValue(51 * 60 * 1000);
      invoke.mockResolvedValueOnce({ data: { url: 'https://example.com/new' }, error: null });
      expect(await resolveAttachmentUrl(att)).toBe('https://example.com/new');
      getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'other' } } } });
      expect(await resolveAttachmentUrl(att)).toBeNull();
      expect(invoke).toHaveBeenCalledTimes(2);
    } finally { now.mockRestore(); }
  });
});
