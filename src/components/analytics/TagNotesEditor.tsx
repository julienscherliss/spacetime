import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';

interface Props {
  tag: string;
}

export function TagNotesEditor({ tag }: Props) {
  const [notes, setNotes] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState<'idle' | 'saving' | 'saved'>('idle');
  const userIdRef = useRef<string | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Load
  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    (async () => {
      const { data: auth } = await supabase.auth.getUser();
      const uid = auth.user?.id;
      if (!uid) { setLoaded(true); return; }
      userIdRef.current = uid;
      const { data } = await supabase
        .from('tag_notes')
        .select('notes')
        .eq('user_id', uid)
        .eq('tag_value', tag)
        .maybeSingle();
      if (cancelled) return;
      setNotes(data?.notes ?? '');
      setLoaded(true);
    })();
    return () => { cancelled = true; };
  }, [tag]);

  const scheduleSave = (value: string) => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    setSaving('saving');
    saveTimer.current = setTimeout(async () => {
      const uid = userIdRef.current;
      if (!uid) return;
      await supabase.from('tag_notes').upsert(
        { user_id: uid, tag_value: tag, notes: value },
        { onConflict: 'user_id,tag_value' }
      );
      setSaving('saved');
      setTimeout(() => setSaving('idle'), 1200);
    }, 600);
  };

  return (
    <div className="paper-notes">
      <div className="paper-section-head">
        <h3 className="paper-section-title">Private notes</h3>
        <span className="paper-notes-status" aria-live="polite">
          {saving === 'saving' ? 'Saving…' : saving === 'saved' ? 'Saved' : loaded && !userIdRef.current ? 'Sign in to keep notes' : 'Only you can see these'}
        </span>
      </div>
      <textarea
        value={notes}
        disabled={!loaded}
        onChange={e => { setNotes(e.target.value); scheduleSave(e.target.value); }}
        placeholder="Context, reminders, ideas about this tag"
        aria-label="Private notes"
        rows={3}
        className="paper-notes-text"
      />
    </div>
  );
}
