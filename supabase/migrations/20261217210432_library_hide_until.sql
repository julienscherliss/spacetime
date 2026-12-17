-- Library "Hide until": the day a Library task comes back into view.
-- Independent of due_date (when it must be done) and of scheduling. Nullable,
-- no default, so every existing row stays visible and unchanged. Existing
-- row-level security on library_items already covers the new column.
ALTER TABLE public.library_items ADD COLUMN IF NOT EXISTS hidden_until date;
