import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parseTitleMeta, type ParseTitleOptions, type ParsedMetaSpan, type ParsedTitleMeta } from '@/lib/titleMeta';
import type { TagDef } from '@/lib/billing/workTree';

/**
 * Live span-aware natural-language parsing for task/library inputs.
 * Keeps typed text intact while surfacing removable metadata chips; any
 * dismissed span stays ignored while that raw phrase remains in the text.
 */
export function useNaturalTitleMeta(
  text: string,
  tags: TagDef[],
  options: Omit<ParseTitleOptions, 'ignored'> = {},
) {
  const [ignored, setIgnored] = useState<Set<string>>(() => new Set());
  const ignoredRef = useRef(ignored);
  ignoredRef.current = ignored;

  // Prune dismissed IDs whose raw token was edited away so retyping works cleanly.
  useEffect(() => {
    if (ignored.size === 0) return;
    const lower = text.toLowerCase();
    let changed = false;
    const next = new Set<string>();
    for (const id of ignored) {
      const colon = id.indexOf(':');
      const hash = id.lastIndexOf('#');
      const raw = colon >= 0 && hash > colon ? id.slice(colon + 1, hash) : '';
      if (raw && lower.includes(raw)) {
        next.add(id);
      } else {
        changed = true;
      }
    }
    if (changed) {
      ignoredRef.current = next;
      setIgnored(next);
    }
  }, [text, ignored]);

  const parsed: ParsedTitleMeta = useMemo(
    () => parseTitleMeta(text, tags, { ...options, ignored }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [text, tags, ignored, options.allowPlainTags, options.allowDate, options.allowTime, options.allowDuration, options.allowHide],
  );

  const dismissSpan = useCallback((span: ParsedMetaSpan) => {
    const next = new Set(ignoredRef.current);
    next.add(span.id);
    ignoredRef.current = next;
    setIgnored(next);
  }, []);

  const resetIgnored = useCallback(() => {
    if (ignoredRef.current.size === 0) return;
    const empty = new Set<string>();
    ignoredRef.current = empty;
    setIgnored(empty);
  }, []);

  // Pre-ignore spans already present in an existing task's saved title so
  // opening it doesn't alter literal text, while newly typed phrases still parse.
  const seedFromText = useCallback(
    (initialText: string) => {
      const initial = parseTitleMeta(initialText, tags, options);
      const next = new Set(initial.spans.map((s) => s.id));
      ignoredRef.current = next;
      setIgnored(next);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tags, options.allowPlainTags, options.allowDate, options.allowTime, options.allowDuration, options.allowHide],
  );

  const reparse = useCallback(
    (sourceText: string) => parseTitleMeta(sourceText, tags, { ...options, ignored: ignoredRef.current }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tags, options.allowPlainTags, options.allowDate, options.allowTime, options.allowDuration, options.allowHide],
  );

  return { parsed, ignored, ignoredRef, dismissSpan, resetIgnored, seedFromText, reparse };
}
