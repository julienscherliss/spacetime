-- Client invoicing ledger (Spacetime users' invoices to their own clients).
-- Additive and forward-only. Does not touch subscriptions, Stripe, Apple or
-- any app-billing table. PREPARED FOR LOCAL VERIFICATION ONLY: do not apply
-- to a hosted project until supabase/pending/client_invoicing_ledger_test.sql passes
-- on a disposable database and the rollout in docs/BILLING_PROGRESS.md is approved.
--
-- Invariants
--   * Every issued invoice line, payment and allocation belongs to auth.uid().
--   * Task minutes are claimed exactly once across saved drafts and issued
--     invoices; fixed charges are claimed by stable charge id and quantity.
--   * Issue, payment, reversal and void are single transactions with an
--     operation key: the same key and payload return the first result.
--   * Issued invoices (ledger_version = 2) are immutable outside these
--     functions; older clients cannot edit or delete them directly.
--   * Legacy rows (ledger_version = 1) are left exactly as they are.

BEGIN;

-- ── Invoices: additive columns. Old rows default to ledger_version 1. ───────
ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS ledger_version smallint NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS due_date date,
  ADD COLUMN IF NOT EXISTS issue_date date,
  ADD COLUMN IF NOT EXISTS sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS voided_at timestamptz,
  ADD COLUMN IF NOT EXISTS void_reason text,
  ADD COLUMN IF NOT EXISTS snapshot jsonb,
  ADD COLUMN IF NOT EXISTS client_key text;

-- 'void' is only ever written by billing_void_invoice. Drafts never live here,
-- so older builds that read invoices never see an unissued document.
ALTER TABLE public.invoices DROP CONSTRAINT IF EXISTS invoices_status_check;
ALTER TABLE public.invoices ADD CONSTRAINT invoices_status_check CHECK (status IN ('invoiced','paid','void'));
ALTER TABLE public.invoices ADD CONSTRAINT invoices_ledger_version_check CHECK (ledger_version IN (1, 2));

-- New issued numbers are unique per owner and client; legacy duplicates are
-- reported by the reconciliation script, never rewritten.
CREATE UNIQUE INDEX IF NOT EXISTS invoices_v2_number_per_client
  ON public.invoices (user_id, client_key, invoice_number) WHERE ledger_version = 2;

ALTER TABLE public.invoice_items
  ADD COLUMN IF NOT EXISTS position integer,
  -- What a charge's quantity counts, as the user wrote it ("Day", "Rounds",
  -- "Half day"), or an older code (hour, day, rental, item, fee). A label only:
  -- amounts never depend on it. NULL means no unit.
  ADD COLUMN IF NOT EXISTS unit text CONSTRAINT invoice_items_unit_check CHECK (
    unit IS NULL OR (char_length(unit) BETWEEN 1 AND 24 AND unit = btrim(unit) AND unit !~ '[[:cntrl:]]' AND unit ~ '[[:alpha:]]')
  ),
  ADD COLUMN IF NOT EXISTS line_kind text CHECK (line_kind IS NULL OR line_kind IN ('time','charge','manual')),
  ADD COLUMN IF NOT EXISTS settings_id uuid REFERENCES public.tag_billing_settings(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS charge_id text,
  ADD COLUMN IF NOT EXISTS adjustment numeric(12,2) NOT NULL DEFAULT 0;

-- ── Drafts: separate table so older builds cannot misread them. ────────────
CREATE TABLE IF NOT EXISTS public.invoice_drafts (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_id uuid REFERENCES public.clients(id) ON DELETE SET NULL,
  client_name text NOT NULL DEFAULT '',
  client_key text NOT NULL,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  lines jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ── Allocations: which task minutes and charge quantities a document claims.
CREATE TABLE IF NOT EXISTS public.invoice_work_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  invoice_id uuid REFERENCES public.invoices(id) ON DELETE RESTRICT,
  draft_id uuid REFERENCES public.invoice_drafts(id) ON DELETE CASCADE,
  item_id uuid REFERENCES public.invoice_items(id) ON DELETE RESTRICT,
  task_id uuid NOT NULL,             -- kept even if the task is later deleted
  work_date date NOT NULL,
  project_tag text NOT NULL,
  minutes integer NOT NULL CHECK (minutes > 0),
  state text NOT NULL CHECK (state IN ('reserved','issued','released')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((state = 'reserved') = (draft_id IS NOT NULL AND invoice_id IS NULL))
);
CREATE INDEX IF NOT EXISTS invoice_work_allocations_task ON public.invoice_work_allocations (user_id, task_id) WHERE state <> 'released';

CREATE TABLE IF NOT EXISTS public.invoice_charge_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  invoice_id uuid REFERENCES public.invoices(id) ON DELETE RESTRICT,
  draft_id uuid REFERENCES public.invoice_drafts(id) ON DELETE CASCADE,
  item_id uuid REFERENCES public.invoice_items(id) ON DELETE RESTRICT,
  settings_id uuid REFERENCES public.tag_billing_settings(id) ON DELETE SET NULL,
  charge_id text NOT NULL,
  quantity numeric(12,2) NOT NULL CHECK (quantity > 0),
  state text NOT NULL CHECK (state IN ('reserved','issued','released')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS invoice_charge_allocations_charge ON public.invoice_charge_allocations (user_id, charge_id) WHERE state <> 'released';

-- ── Payments: append-only; a reversal is a linked row, never a delete. ──────
CREATE TABLE IF NOT EXISTS public.invoice_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE RESTRICT,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  currency text NOT NULL,
  received_on date NOT NULL,
  reference text,
  reverses uuid UNIQUE REFERENCES public.invoice_payments(id) ON DELETE RESTRICT,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (reverses IS NULL OR length(trim(coalesce(reason, ''))) > 0)
);

-- ── Operation keys for retries and double clicks. ───────────────────────────
CREATE TABLE IF NOT EXISTS public.billing_operations (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  op_key text NOT NULL,
  action text NOT NULL,
  payload_hash text NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, op_key)
);

-- Deploying the schema leaves ledger writes disabled. Enrollment happens only
-- after compatibility and legacy balances have been verified for the owner.
CREATE TABLE IF NOT EXISTS private.billing_ledger_access (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false
);
REVOKE ALL ON private.billing_ledger_access FROM PUBLIC, anon, authenticated;

-- Keep direct invoice writes available to legacy users until enrollment.
-- The access row stays in place during a pause so old builds cannot reopen
-- claims by issuing a second invoice through the original tables.
CREATE OR REPLACE FUNCTION private.billing_legacy_writes_allowed()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM private.billing_ledger_access WHERE user_id = auth.uid()
  )
$$;
REVOKE ALL ON FUNCTION private.billing_legacy_writes_allowed() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.billing_legacy_writes_allowed() TO authenticated;

CREATE POLICY "Legacy invoice inserts before enrollment" ON public.invoices AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK ((SELECT private.billing_legacy_writes_allowed()));
CREATE POLICY "Legacy invoice updates before enrollment" ON public.invoices AS RESTRICTIVE
  FOR UPDATE TO authenticated USING ((SELECT private.billing_legacy_writes_allowed()))
  WITH CHECK ((SELECT private.billing_legacy_writes_allowed()));
CREATE POLICY "Legacy invoice deletes before enrollment" ON public.invoices AS RESTRICTIVE
  FOR DELETE TO authenticated USING ((SELECT private.billing_legacy_writes_allowed()));
CREATE POLICY "Legacy invoice line inserts before enrollment" ON public.invoice_items AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (
    (SELECT private.billing_legacy_writes_allowed()) AND EXISTS (
      SELECT 1 FROM public.invoices i WHERE i.id = invoice_id AND i.user_id = (SELECT auth.uid())
    )
  );
CREATE POLICY "Legacy invoice line updates before enrollment" ON public.invoice_items AS RESTRICTIVE
  FOR UPDATE TO authenticated USING ((SELECT private.billing_legacy_writes_allowed()))
  WITH CHECK (
    (SELECT private.billing_legacy_writes_allowed()) AND EXISTS (
      SELECT 1 FROM public.invoices i WHERE i.id = invoice_id AND i.user_id = (SELECT auth.uid())
    )
  );
CREATE POLICY "Legacy invoice line deletes before enrollment" ON public.invoice_items AS RESTRICTIVE
  FOR DELETE TO authenticated USING ((SELECT private.billing_legacy_writes_allowed()));

-- ── Legacy review: evidence for each reconciliation decision. ───────────────
CREATE TABLE IF NOT EXISTS public.billing_legacy_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  invoice_id uuid REFERENCES public.invoices(id) ON DELETE RESTRICT,
  project_tag text NOT NULL,
  billed_minutes integer NOT NULL DEFAULT 0,
  candidate_minutes integer NOT NULL DEFAULT 0,
  proposed jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{task_id, minutes}]
  decision text CHECK (decision IS NULL OR decision IN ('assigned','no-matching-task','dismissed')),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ── Earlier balances: what earlier invoices left unbilled, per project. ─────
-- Earlier (v1) invoices recorded hours per tag, not tasks. When an owner's
-- history is compared, each hourly project can carry an aggregate balance:
-- completed work through a cutoff, less the earlier hours and newer claims.
-- It has no task links. Invoices bill it by key, partially or in full; it is
-- reserved by drafts, consumed once on issue and released on void. Work dated
-- on or before the cutoff can no longer be claimed task by task.
CREATE TABLE IF NOT EXISTS public.billing_earlier_balances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  balance_key text NOT NULL,             -- earlier:<project tag>|<currency>, as the app computes it
  settings_id uuid NOT NULL REFERENCES public.tag_billing_settings(id) ON DELETE RESTRICT,
  project_tag text NOT NULL,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  cutoff date NOT NULL,
  minutes integer NOT NULL CHECK (minutes >= 0),
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,  -- rules version, source digest, counts at establishment
  established_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, balance_key)
);
CREATE TABLE IF NOT EXISTS public.invoice_balance_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  balance_id uuid NOT NULL REFERENCES public.billing_earlier_balances(id) ON DELETE RESTRICT,
  invoice_id uuid REFERENCES public.invoices(id) ON DELETE RESTRICT,
  draft_id uuid REFERENCES public.invoice_drafts(id) ON DELETE CASCADE,
  item_id uuid REFERENCES public.invoice_items(id) ON DELETE RESTRICT,
  minutes integer NOT NULL CHECK (minutes > 0),
  state text NOT NULL CHECK (state IN ('reserved','issued','released')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((state = 'reserved') = (draft_id IS NOT NULL AND invoice_id IS NULL))
);
CREATE INDEX IF NOT EXISTS invoice_balance_allocations_balance ON public.invoice_balance_allocations (balance_id) WHERE state <> 'released';

-- ── Row level security: owners only; writes go through the functions. ──────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['invoice_drafts','invoice_work_allocations','invoice_charge_allocations','invoice_payments','billing_operations','billing_legacy_reviews','billing_earlier_balances','invoice_balance_allocations'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY "Owners read %1$s" ON public.%1$I FOR SELECT TO authenticated USING (auth.uid() = user_id)', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated, service_role', t);
  END LOOP;
END $$;
-- Legacy review decisions are the one direct write a user makes.
CREATE POLICY "Owners decide legacy reviews" ON public.billing_legacy_reviews FOR UPDATE TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
GRANT UPDATE (decision, decided_at, proposed) ON public.billing_legacy_reviews TO authenticated;

-- Issued (v2) invoices and their lines change only inside the functions below.
CREATE OR REPLACE FUNCTION private.guard_issued_invoice() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_setting('spacetime.ledger_write', true) = 'on'
    AND current_user = pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'public.invoices'::regclass)) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_TABLE_NAME = 'invoices' THEN
    IF (TG_OP <> 'DELETE' AND (NEW.ledger_version = 2 OR NEW.status = 'void'))
      OR (TG_OP <> 'INSERT' AND OLD.ledger_version = 2) THEN
      RAISE EXCEPTION 'Issued invoices can only change through billing functions' USING ERRCODE = '42501';
    END IF;
  ELSIF EXISTS (
    SELECT 1 FROM public.invoices i WHERE i.ledger_version = 2 AND (
      (TG_OP <> 'DELETE' AND i.id = NEW.invoice_id) OR (TG_OP <> 'INSERT' AND i.id = OLD.invoice_id)
    )
  ) THEN
    RAISE EXCEPTION 'Issued invoice lines can only change through billing functions' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER invoices_guard_issued BEFORE INSERT OR UPDATE OR DELETE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION private.guard_issued_invoice();
CREATE TRIGGER invoice_items_guard_issued BEFORE INSERT OR UPDATE OR DELETE ON public.invoice_items
  FOR EACH ROW EXECUTE FUNCTION private.guard_issued_invoice();

-- ── Helpers ─────────────────────────────────────────────────────────────────
-- Round half away from zero to cents; matches src/lib/billing/money.ts.
CREATE OR REPLACE FUNCTION private.billing_hourly_amount(rate numeric, minutes integer) RETURNS numeric
LANGUAGE sql IMMUTABLE AS $$ SELECT round(rate * minutes / 60.0, 2) $$;
CREATE OR REPLACE FUNCTION private.billing_unit_amount(rate numeric, quantity numeric) RETURNS numeric
LANGUAGE sql IMMUTABLE AS $$ SELECT round(rate * quantity, 2) $$;

-- Returns the stored result for a repeated key, raises on a changed payload,
-- or NULL when the operation is new.
CREATE OR REPLACE FUNCTION private.billing_replay(p_op_key text, p_action text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE prior public.billing_operations; uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Client invoice writes are paused for this account' USING ERRCODE = '42501';
  END IF;
  IF p_op_key IS NULL OR length(p_op_key) < 8 THEN RAISE EXCEPTION 'Missing operation key'; END IF;
  -- Serialize an owner's ledger mutations before checking operation keys,
  -- existing drafts and allocations. This includes saving and issuing charges.
  PERFORM pg_advisory_xact_lock(hashtextextended('spacetime:billing:' || uid::text, 0));
  IF NOT EXISTS (SELECT 1 FROM private.billing_ledger_access WHERE user_id = uid AND enabled) THEN
    RAISE EXCEPTION 'Client invoice writes are paused for this account' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO prior FROM public.billing_operations WHERE user_id = uid AND op_key = p_op_key FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF prior.action <> p_action OR prior.payload_hash <> md5(p_payload::text) THEN
    RAISE EXCEPTION 'This request was already used for a different change' USING ERRCODE = '22023';
  END IF;
  RETURN prior.result;
END $$;

CREATE OR REPLACE FUNCTION private.billing_remember(p_op_key text, p_action text, p_payload jsonb, p_result jsonb) RETURNS jsonb
LANGUAGE sql SET search_path = public AS $$
  INSERT INTO public.billing_operations (user_id, op_key, action, payload_hash, result)
  VALUES (auth.uid(), p_op_key, p_action, md5(p_payload::text), p_result) RETURNING result
$$;

-- A saved draft can only be replaced or issued by its owner at the revision
-- they loaded. The submitted client key must match the client on the document.
CREATE OR REPLACE FUNCTION private.billing_check_draft(p_draft jsonb)
RETURNS public.invoice_drafts LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  d public.invoice_drafts;
  uid uuid := auth.uid();
  client uuid := (p_draft->>'client_id')::uuid;
  expected_key text;
BEGIN
  SELECT * INTO d FROM public.invoice_drafts WHERE id = (p_draft->>'id')::uuid FOR UPDATE;
  IF FOUND AND d.user_id <> uid THEN RAISE EXCEPTION 'Not found' USING ERRCODE = '42501'; END IF;
  IF coalesce(d.revision, 0) <> coalesce((p_draft->>'revision')::int, 0) THEN
    RAISE EXCEPTION 'This draft changed elsewhere' USING ERRCODE = '40001';
  END IF;
  IF client IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.clients WHERE id = client AND user_id = uid) THEN
      RAISE EXCEPTION 'Not found' USING ERRCODE = '42501';
    END IF;
    expected_key := 'id:' || client::text;
  ELSE
    expected_key := coalesce('name:' || nullif(lower(trim(p_draft->>'client_name')), ''), 'none');
  END IF;
  IF p_draft->>'client_key' IS DISTINCT FROM expected_key THEN
    RAISE EXCEPTION 'This draft belongs to a different client' USING ERRCODE = '22023';
  END IF;
  RETURN d;
END $$;

-- Validates lines against completed, owned, unclaimed work; returns the
-- recomputed lines with server-side amounts. Locks the tasks it reads.
-- p_lines: [{id, kind, settings_id, project_tag, description, unit, minutes,
--            quantity, rate, adjustment, charge_id, sources:[{task_id, minutes}],
--            balance:{key, minutes}}]   -- time from an earlier balance, by key
CREATE OR REPLACE FUNCTION private.billing_check_lines(p_lines jsonb, p_client_key text, p_currency text, p_exclude_draft uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  line jsonb; src jsonb; out jsonb := '[]'::jsonb;
  s public.tag_billing_settings;
  amount numeric; t record; claimed numeric;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'Add at least one line';
  END IF;

  -- Lock every referenced task once, in a stable order, before checking it.
  PERFORM 1 FROM public.tasks WHERE user_id = uid AND id IN (
    SELECT (x->>'task_id')::uuid FROM jsonb_array_elements(p_lines) l, jsonb_array_elements(l->'sources') x
  ) ORDER BY id FOR UPDATE;

  FOR line IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
    IF coalesce(line->>'kind', '') NOT IN ('time', 'manual', 'charge')
      OR coalesce(line->>'rate', '') !~ '^[0-9]+(\.[0-9]{1,2})?$'
      OR (line->>'kind' <> 'time' AND coalesce(line->>'quantity', '') !~ '^[0-9]+(\.[0-9]{1,2})?$')
      OR (line ? 'adjustment' AND coalesce(line->>'adjustment', '') !~ '^-?[0-9]+(\.[0-9]{1,2})?$') THEN
      RAISE EXCEPTION 'Enter a valid line type, rate and quantity';
    END IF;
    IF line->>'kind' <> 'manual' THEN
      SELECT * INTO s FROM public.tag_billing_settings WHERE id = (line->>'settings_id')::uuid AND user_id = uid;
      IF NOT FOUND OR NOT s.billable THEN RAISE EXCEPTION 'A line''s project is not billable'; END IF;
      IF (CASE WHEN s.client_id IS NOT NULL THEN 'id:' || s.client_id ELSE 'name:' || lower(trim(s.client_name)) END) IS DISTINCT FROM p_client_key THEN
        RAISE EXCEPTION 'A line belongs to another client';
      END IF;
      IF s.currency <> p_currency THEN RAISE EXCEPTION 'A line is billed in %, not %', s.currency, p_currency; END IF;
      IF s.tag_value IS DISTINCT FROM line->>'project_tag' THEN RAISE EXCEPTION 'A line belongs to another project'; END IF;
    END IF;
    -- Units are free text checked like the column; time always counts hours.
    IF line->>'kind' <> 'time' AND nullif(btrim(coalesce(line->>'unit', '')), '') IS NOT NULL AND (
      char_length(btrim(line->>'unit')) > 24 OR line->>'unit' ~ '[[:cntrl:]]' OR line->>'unit' !~ '[[:alpha:]]'
    ) THEN
      RAISE EXCEPTION 'A unit must be up to 24 characters with at least one letter';
    END IF;
    IF line->>'kind' = 'time' THEN
      IF s.rate_type <> 'hourly' OR coalesce((line->>'minutes')::int, 0) <= 0 THEN
        RAISE EXCEPTION 'Only hourly work with recorded minutes can be invoiced as time';
      END IF;
      amount := private.billing_hourly_amount((line->>'rate')::numeric, (line->>'minutes')::int);
      IF line ? 'balance' AND (coalesce(line->'balance'->>'minutes', '') !~ '^[1-9][0-9]*$' OR coalesce(line->'balance'->>'key', '') = '') THEN
        RAISE EXCEPTION 'Enter a valid earlier balance';
      END IF;
      IF (SELECT coalesce(sum((x->>'minutes')::int), 0) FROM jsonb_array_elements(line->'sources') x)
         + coalesce((line->'balance'->>'minutes')::int, 0) <> (line->>'minutes')::int THEN
        RAISE EXCEPTION 'Only completed, unbilled work can be invoiced';
      END IF;
      IF line ? 'balance' AND NOT EXISTS (
        SELECT 1 FROM public.billing_earlier_balances b
        WHERE b.user_id = uid AND b.balance_key = line->'balance'->>'key' AND b.settings_id = s.id AND b.currency = s.currency
      ) THEN
        RAISE EXCEPTION 'This earlier balance belongs to another project' USING ERRCODE = '42501';
      END IF;
      FOR src IN SELECT * FROM jsonb_array_elements(line->'sources') LOOP
        IF NOT EXISTS (
          SELECT 1 FROM public.tasks k
          WHERE k.id = (src->>'task_id')::uuid AND k.user_id = uid
            AND coalesce((src->>'minutes')::int, 0) > 0
            AND NOT EXISTS (SELECT 1 FROM public.tasks child WHERE child.user_id = uid AND child.group_id = k.id)
            AND (
              SELECT nearest.id FROM public.tag_billing_settings nearest
              WHERE nearest.user_id = uid AND (k.category = nearest.tag_value OR starts_with(k.category, nearest.tag_value || '/'))
              ORDER BY length(nearest.tag_value) DESC LIMIT 1
            ) = s.id
        ) THEN
          RAISE EXCEPTION 'This work does not belong to the line''s hourly project' USING ERRCODE = '42501';
        END IF;
        -- Work covered by an earlier balance is billed through the balance, never twice.
        IF EXISTS (
          SELECT 1 FROM public.billing_earlier_balances b JOIN public.tasks k ON k.id = (src->>'task_id')::uuid
          WHERE b.user_id = uid AND b.settings_id = s.id AND k.date::date <= b.cutoff
        ) THEN
          RAISE EXCEPTION 'This work is part of an earlier balance' USING ERRCODE = '40001';
        END IF;
      END LOOP;
    ELSE
      IF coalesce(jsonb_array_length(line->'sources'), 0) <> 0 OR line ? 'balance' THEN
        RAISE EXCEPTION 'Only billed time can claim task minutes';
      END IF;
      amount := private.billing_unit_amount((line->>'rate')::numeric, (line->>'quantity')::numeric);
    END IF;
    amount := amount + coalesce((line->>'adjustment')::numeric, 0);
    IF amount < 0 THEN RAISE EXCEPTION 'A line cannot total less than zero'; END IF;
    out := out || jsonb_build_array(line || jsonb_build_object('amount', amount));
  END LOOP;

  -- Group repeated claims per task before comparing with what remains.
  FOR t IN
    SELECT (x->>'task_id')::uuid AS task_id, sum((x->>'minutes')::int) AS minutes
    FROM jsonb_array_elements(p_lines) l, jsonb_array_elements(l->'sources') x GROUP BY 1
  LOOP
    SELECT coalesce(sum(a.minutes), 0) INTO claimed FROM public.invoice_work_allocations a
      WHERE a.user_id = uid AND a.task_id = t.task_id AND a.state <> 'released'
        AND (p_exclude_draft IS NULL OR a.draft_id IS DISTINCT FROM p_exclude_draft);
    IF NOT EXISTS (
      SELECT 1 FROM public.tasks k WHERE k.user_id = uid AND k.id = t.task_id AND k.completed
        AND coalesce(k.archive_reason, '') NOT IN ('deleted', 'archived') AND NOT coalesce(k.in_waiting_room, false)
        AND coalesce(k.duration, 30) - claimed >= t.minutes
    ) THEN
      RAISE EXCEPTION 'Some of this work has already been billed or is no longer completed' USING ERRCODE = '40001';
    END IF;
  END LOOP;

  -- Earlier balances: locked in a stable order, never beyond what remains.
  FOR t IN
    SELECT b.id AS balance_id, b.minutes AS total, sum((l->'balance'->>'minutes')::int) AS minutes
    FROM jsonb_array_elements(p_lines) l
    JOIN public.billing_earlier_balances b ON b.user_id = uid AND b.balance_key = l->'balance'->>'key'
    WHERE l ? 'balance' GROUP BY b.id, b.minutes ORDER BY b.id
  LOOP
    PERFORM 1 FROM public.billing_earlier_balances WHERE id = t.balance_id FOR UPDATE;
    SELECT coalesce(sum(a.minutes), 0) INTO claimed FROM public.invoice_balance_allocations a
      WHERE a.balance_id = t.balance_id AND a.state <> 'released'
        AND (p_exclude_draft IS NULL OR a.draft_id IS DISTINCT FROM p_exclude_draft);
    IF t.total - claimed < t.minutes THEN
      RAISE EXCEPTION 'More of the earlier balance than remains' USING ERRCODE = '40001';
    END IF;
  END LOOP;

  -- Fixed charges: never beyond the configured quantity.
  FOR t IN
    SELECT l->>'charge_id' AS charge_id, (l->>'settings_id')::uuid AS settings_id, sum((l->>'quantity')::numeric) AS quantity
    FROM jsonb_array_elements(p_lines) l WHERE l->>'kind' = 'charge' GROUP BY 1, 2
  LOOP
    SELECT coalesce(sum(c.quantity), 0) INTO claimed FROM public.invoice_charge_allocations c
      WHERE c.user_id = uid AND c.charge_id = t.charge_id AND c.state <> 'released'
        AND (p_exclude_draft IS NULL OR c.draft_id IS DISTINCT FROM p_exclude_draft);
    IF NOT EXISTS (
      SELECT 1 FROM public.tag_billing_settings s2, jsonb_array_elements(s2.flat_items) fi
      WHERE s2.id = t.settings_id AND s2.user_id = uid AND fi->>'id' = t.charge_id
        AND (s2.rate_type = 'flat' OR fi ? 'readyAt')
        AND (NOT (fi ? 'readyAt') OR nullif(fi->>'readyAt', '') IS NOT NULL)
        AND coalesce((fi->>'quantity')::numeric, 1) - claimed >= t.quantity
    ) THEN
      RAISE EXCEPTION 'A fixed charge is unavailable or already billed' USING ERRCODE = '40001';
    END IF;
  END LOOP;
  RETURN out;
END $$;

-- ── Save or replace a draft and its reservations, atomically. ───────────────
CREATE OR REPLACE FUNCTION public.billing_save_draft(p_op_key text, p_draft jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); prior jsonb; d public.invoice_drafts; lines jsonb; line jsonb; x jsonb;
BEGIN
  prior := private.billing_replay(p_op_key, 'save_draft', p_draft);
  IF prior IS NOT NULL THEN RETURN prior; END IF;
  d := private.billing_check_draft(p_draft);
  lines := private.billing_check_lines(p_draft->'lines', p_draft->>'client_key', p_draft->>'currency', (p_draft->>'id')::uuid);
  PERFORM set_config('spacetime.ledger_write', 'on', true);
  INSERT INTO public.invoice_drafts (id, user_id, client_id, client_name, client_key, currency, revision, lines, notes, updated_at)
  VALUES ((p_draft->>'id')::uuid, uid, (p_draft->>'client_id')::uuid, p_draft->>'client_name', p_draft->>'client_key',
          p_draft->>'currency', coalesce(d.revision, 0) + 1, lines, coalesce(p_draft->>'notes', ''), now())
  ON CONFLICT (id) DO UPDATE SET client_id = EXCLUDED.client_id, client_name = EXCLUDED.client_name,
    client_key = EXCLUDED.client_key, currency = EXCLUDED.currency, lines = EXCLUDED.lines,
    notes = EXCLUDED.notes, revision = EXCLUDED.revision, updated_at = now()
  RETURNING * INTO d;
  DELETE FROM public.invoice_work_allocations WHERE draft_id = d.id AND state = 'reserved';
  DELETE FROM public.invoice_charge_allocations WHERE draft_id = d.id AND state = 'reserved';
  DELETE FROM public.invoice_balance_allocations WHERE draft_id = d.id AND state = 'reserved';
  FOR line IN SELECT * FROM jsonb_array_elements(lines) LOOP
    IF line ? 'balance' THEN
      INSERT INTO public.invoice_balance_allocations (user_id, balance_id, draft_id, minutes, state)
      SELECT uid, b.id, d.id, (line->'balance'->>'minutes')::int, 'reserved'
      FROM public.billing_earlier_balances b WHERE b.user_id = uid AND b.balance_key = line->'balance'->>'key';
    END IF;
    FOR x IN SELECT * FROM jsonb_array_elements(line->'sources') LOOP
      INSERT INTO public.invoice_work_allocations (user_id, draft_id, task_id, work_date, project_tag, minutes, state)
      SELECT uid, d.id, k.id, k.date::date, line->>'project_tag', (x->>'minutes')::int, 'reserved'
      FROM public.tasks k WHERE k.id = (x->>'task_id')::uuid AND k.user_id = uid;
    END LOOP;
    IF line->>'kind' = 'charge' THEN
      INSERT INTO public.invoice_charge_allocations (user_id, draft_id, settings_id, charge_id, quantity, state)
      VALUES (uid, d.id, (line->>'settings_id')::uuid, line->>'charge_id', (line->>'quantity')::numeric, 'reserved');
    END IF;
  END LOOP;
  RETURN private.billing_remember(p_op_key, 'save_draft', p_draft, to_jsonb(d));
END $$;

CREATE OR REPLACE FUNCTION public.billing_discard_draft(p_op_key text, p_draft_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE prior jsonb; payload jsonb := jsonb_build_object('id', p_draft_id);
BEGIN
  prior := private.billing_replay(p_op_key, 'discard_draft', payload);
  IF prior IS NOT NULL THEN RETURN prior; END IF;
  DELETE FROM public.invoice_drafts WHERE id = p_draft_id AND user_id = auth.uid(); -- cascades its reservations
  RETURN private.billing_remember(p_op_key, 'discard_draft', payload, jsonb_build_object('ok', true));
END $$;

-- ── Issue: recheck, recompute, number, snapshot and finalize in one commit. ─
CREATE OR REPLACE FUNCTION public.billing_issue(p_op_key text, p_draft jsonb, p_issue jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid(); payload jsonb := jsonb_build_object('draft', p_draft, 'issue', p_issue);
  prior jsonb; lines jsonb; line jsonb; x jsonb; inv public.invoices; item_id uuid; total numeric := 0; pos int := 0;
BEGIN
  prior := private.billing_replay(p_op_key, 'issue', payload);
  IF prior IS NOT NULL THEN RETURN prior; END IF;
  IF length(trim(coalesce(p_issue->>'invoice_number', ''))) = 0 THEN RAISE EXCEPTION 'Add an invoice number'; END IF;
  IF (p_issue->>'due_date')::date < (p_issue->>'issue_date')::date THEN RAISE EXCEPTION 'The due date is before the issue date'; END IF;
  PERFORM private.billing_check_draft(p_draft);
  lines := private.billing_check_lines(p_draft->'lines', p_draft->>'client_key', p_draft->>'currency', (p_draft->>'id')::uuid);
  SELECT coalesce(sum((l->>'amount')::numeric), 0) INTO total FROM jsonb_array_elements(lines) l;

  PERFORM set_config('spacetime.ledger_write', 'on', true);
  INSERT INTO public.invoices (id, user_id, invoice_number, client_name, client_id, client_key, status, currency, subtotal, total,
    notes, issued_at, issue_date, due_date, snapshot, ledger_version)
  VALUES ((p_draft->>'id')::uuid, uid, trim(p_issue->>'invoice_number'), p_draft->>'client_name', (p_draft->>'client_id')::uuid,
    p_draft->>'client_key', 'invoiced', p_draft->>'currency', total, total, coalesce(p_issue->>'notes', ''), now(),
    (p_issue->>'issue_date')::date, (p_issue->>'due_date')::date, p_issue->'snapshot', 2)
  RETURNING * INTO inv;

  FOR line IN SELECT * FROM jsonb_array_elements(lines) LOOP
    pos := pos + 1;
    INSERT INTO public.invoice_items (invoice_id, user_id, tag_value, description, rate_type, hours, rate, amount,
      position, unit, line_kind, settings_id, charge_id, adjustment)
    VALUES (inv.id, uid, coalesce(line->>'project_tag', ''), line->>'description',
      CASE WHEN line->>'kind' = 'time' THEN 'hourly' ELSE 'flat' END,
      CASE WHEN line->>'kind' = 'time' THEN round((line->>'minutes')::numeric / 60, 2) ELSE (line->>'quantity')::numeric END,
      (line->>'rate')::numeric, (line->>'amount')::numeric, pos,
      CASE WHEN line->>'kind' = 'time' THEN 'hour' ELSE nullif(regexp_replace(btrim(coalesce(line->>'unit', '')), '\s+', ' ', 'g'), '') END,
      line->>'kind',
      (line->>'settings_id')::uuid, line->>'charge_id', coalesce((line->>'adjustment')::numeric, 0))
    RETURNING id INTO item_id;
    FOR x IN SELECT * FROM jsonb_array_elements(line->'sources') LOOP
      INSERT INTO public.invoice_work_allocations (user_id, invoice_id, item_id, task_id, work_date, project_tag, minutes, state)
      SELECT uid, inv.id, item_id, k.id, k.date::date, line->>'project_tag', (x->>'minutes')::int, 'issued'
      FROM public.tasks k WHERE k.id = (x->>'task_id')::uuid AND k.user_id = uid;
    END LOOP;
    IF line->>'kind' = 'charge' THEN
      INSERT INTO public.invoice_charge_allocations (user_id, invoice_id, item_id, settings_id, charge_id, quantity, state)
      VALUES (uid, inv.id, item_id, (line->>'settings_id')::uuid, line->>'charge_id', (line->>'quantity')::numeric, 'issued');
    END IF;
    IF line ? 'balance' THEN
      INSERT INTO public.invoice_balance_allocations (user_id, balance_id, invoice_id, item_id, minutes, state)
      SELECT uid, b.id, inv.id, item_id, (line->'balance'->>'minutes')::int, 'issued'
      FROM public.billing_earlier_balances b WHERE b.user_id = uid AND b.balance_key = line->'balance'->>'key';
    END IF;
  END LOOP;
  DELETE FROM public.invoice_drafts WHERE id = (p_draft->>'id')::uuid AND user_id = uid; -- releases its reservations
  RETURN private.billing_remember(p_op_key, 'issue', payload, to_jsonb(inv));
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'That invoice number is already used for this client' USING ERRCODE = '23505';
END $$;

-- ── Payments, reversals, sent and void. ─────────────────────────────────────
CREATE OR REPLACE FUNCTION private.billing_net_paid(p_invoice uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT coalesce(sum(CASE WHEN reverses IS NULL THEN amount ELSE -amount END), 0) FROM public.invoice_payments WHERE invoice_id = p_invoice
$$;

CREATE OR REPLACE FUNCTION public.billing_record_payment(p_op_key text, p_invoice_id uuid, p_amount numeric, p_currency text, p_received_on date, p_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE payload jsonb := jsonb_build_object('i', p_invoice_id, 'a', p_amount, 'c', p_currency, 'd', p_received_on, 'r', p_reference);
  prior jsonb; inv public.invoices; p public.invoice_payments; paid numeric;
BEGIN
  prior := private.billing_replay(p_op_key, 'payment', payload);
  IF prior IS NOT NULL THEN RETURN prior; END IF;
  SELECT * INTO inv FROM public.invoices WHERE id = p_invoice_id AND user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not found' USING ERRCODE = '42501'; END IF;
  IF inv.ledger_version <> 2 THEN RAISE EXCEPTION 'Older invoices are reviewed before recording new payments'; END IF;
  IF inv.status = 'void' THEN RAISE EXCEPTION 'Payments can only be recorded on issued invoices'; END IF;
  IF p_currency <> inv.currency THEN RAISE EXCEPTION 'This invoice is in %', inv.currency; END IF;
  IF p_amount <= 0 OR p_amount <> round(p_amount, 2) THEN RAISE EXCEPTION 'Enter an amount greater than zero'; END IF;
  paid := private.billing_net_paid(inv.id);
  IF paid + p_amount > inv.total THEN RAISE EXCEPTION 'That is more than the balance'; END IF;
  INSERT INTO public.invoice_payments (user_id, invoice_id, amount, currency, received_on, reference)
  VALUES (auth.uid(), inv.id, p_amount, p_currency, p_received_on, nullif(trim(p_reference), '')) RETURNING * INTO p;
  PERFORM set_config('spacetime.ledger_write', 'on', true);
  UPDATE public.invoices SET status = CASE WHEN paid + p_amount = total THEN 'paid' ELSE 'invoiced' END,
    paid_at = CASE WHEN paid + p_amount = total THEN p_received_on::timestamptz ELSE NULL END WHERE id = inv.id;
  RETURN private.billing_remember(p_op_key, 'payment', payload, to_jsonb(p));
END $$;

CREATE OR REPLACE FUNCTION public.billing_reverse_payment(p_op_key text, p_payment_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE payload jsonb := jsonb_build_object('p', p_payment_id, 'r', p_reason); prior jsonb; orig public.invoice_payments; r public.invoice_payments;
BEGIN
  prior := private.billing_replay(p_op_key, 'reversal', payload);
  IF prior IS NOT NULL THEN RETURN prior; END IF;
  SELECT * INTO orig FROM public.invoice_payments WHERE id = p_payment_id AND user_id = auth.uid() AND reverses IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not found' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM public.invoices WHERE id = orig.invoice_id FOR UPDATE;
  INSERT INTO public.invoice_payments (user_id, invoice_id, amount, currency, received_on, reverses, reason)
  VALUES (auth.uid(), orig.invoice_id, orig.amount, orig.currency, current_date, orig.id, p_reason) RETURNING * INTO r; -- UNIQUE(reverses) blocks a second reversal
  IF private.billing_net_paid(orig.invoice_id) < 0 THEN RAISE EXCEPTION 'Reversing this would leave a negative balance'; END IF;
  PERFORM set_config('spacetime.ledger_write', 'on', true);
  UPDATE public.invoices SET status = 'invoiced', paid_at = NULL WHERE id = orig.invoice_id;
  RETURN private.billing_remember(p_op_key, 'reversal', payload, to_jsonb(r));
END $$;

CREATE OR REPLACE FUNCTION public.billing_mark_sent(p_op_key text, p_invoice_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE payload jsonb := jsonb_build_object('i', p_invoice_id); prior jsonb; inv public.invoices;
BEGIN
  prior := private.billing_replay(p_op_key, 'sent', payload);
  IF prior IS NOT NULL THEN RETURN prior; END IF;
  PERFORM set_config('spacetime.ledger_write', 'on', true);
  UPDATE public.invoices SET sent_at = coalesce(sent_at, now()) WHERE id = p_invoice_id AND user_id = auth.uid() AND status <> 'void' RETURNING * INTO inv;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not found' USING ERRCODE = '42501'; END IF;
  RETURN private.billing_remember(p_op_key, 'sent', payload, to_jsonb(inv));
END $$;

CREATE OR REPLACE FUNCTION public.billing_void_invoice(p_op_key text, p_invoice_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE payload jsonb := jsonb_build_object('i', p_invoice_id, 'r', p_reason); prior jsonb; inv public.invoices;
BEGIN
  prior := private.billing_replay(p_op_key, 'void', payload);
  IF prior IS NOT NULL THEN RETURN prior; END IF;
  SELECT * INTO inv FROM public.invoices WHERE id = p_invoice_id AND user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not found' USING ERRCODE = '42501'; END IF;
  IF inv.ledger_version <> 2 THEN RAISE EXCEPTION 'Older invoices are reviewed, not voided'; END IF;
  IF inv.status = 'void' THEN RETURN private.billing_remember(p_op_key, 'void', payload, to_jsonb(inv)); END IF;
  IF private.billing_net_paid(inv.id) > 0 THEN RAISE EXCEPTION 'Reverse its payments before voiding this invoice'; END IF;
  PERFORM set_config('spacetime.ledger_write', 'on', true);
  UPDATE public.invoices SET status = 'void', voided_at = now(), void_reason = p_reason WHERE id = inv.id RETURNING * INTO inv;
  -- Release its work exactly once; the rows stay as evidence.
  UPDATE public.invoice_work_allocations SET state = 'released' WHERE invoice_id = inv.id AND state = 'issued';
  UPDATE public.invoice_charge_allocations SET state = 'released' WHERE invoice_id = inv.id AND state = 'issued';
  UPDATE public.invoice_balance_allocations SET state = 'released' WHERE invoice_id = inv.id AND state = 'issued';
  RETURN private.billing_remember(p_op_key, 'void', payload, to_jsonb(inv));
END $$;

-- ── Account deletion: one owner's ledger rows, in dependency order, at once. ─
-- Issued invoices are guarded and payments and allocations restrict deletes,
-- so the delete-account function calls this first. It runs in one
-- transaction: on any failure nothing is removed and the account stays intact.
-- Callable by the service role only.
CREATE OR REPLACE FUNCTION public.billing_delete_account_ledger(p_user uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE counts jsonb := '{}'::jsonb; n integer;
BEGIN
  IF p_user IS NULL THEN RAISE EXCEPTION 'An account is required'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('spacetime:billing:' || p_user::text, 0));
  DELETE FROM private.billing_ledger_access WHERE user_id = p_user;
  PERFORM set_config('spacetime.ledger_write', 'on', true);
  DELETE FROM public.billing_operations WHERE user_id = p_user; GET DIAGNOSTICS n = ROW_COUNT; counts := counts || jsonb_build_object('billing_operations', n);
  DELETE FROM public.billing_legacy_reviews WHERE user_id = p_user; GET DIAGNOSTICS n = ROW_COUNT; counts := counts || jsonb_build_object('billing_legacy_reviews', n);
  -- A reversal points at the payment it reverses: reversals first.
  DELETE FROM public.invoice_payments WHERE user_id = p_user AND reverses IS NOT NULL; GET DIAGNOSTICS n = ROW_COUNT; counts := counts || jsonb_build_object('payment_reversals', n);
  DELETE FROM public.invoice_payments WHERE user_id = p_user; GET DIAGNOSTICS n = ROW_COUNT; counts := counts || jsonb_build_object('invoice_payments', n);
  DELETE FROM public.invoice_charge_allocations WHERE user_id = p_user; GET DIAGNOSTICS n = ROW_COUNT; counts := counts || jsonb_build_object('invoice_charge_allocations', n);
  DELETE FROM public.invoice_balance_allocations WHERE user_id = p_user; GET DIAGNOSTICS n = ROW_COUNT; counts := counts || jsonb_build_object('invoice_balance_allocations', n);
  DELETE FROM public.billing_earlier_balances WHERE user_id = p_user; GET DIAGNOSTICS n = ROW_COUNT; counts := counts || jsonb_build_object('billing_earlier_balances', n);
  DELETE FROM public.invoice_work_allocations WHERE user_id = p_user; GET DIAGNOSTICS n = ROW_COUNT; counts := counts || jsonb_build_object('invoice_work_allocations', n);
  DELETE FROM public.invoice_drafts WHERE user_id = p_user; GET DIAGNOSTICS n = ROW_COUNT; counts := counts || jsonb_build_object('invoice_drafts', n);
  DELETE FROM public.invoice_items WHERE user_id = p_user; GET DIAGNOSTICS n = ROW_COUNT; counts := counts || jsonb_build_object('invoice_items', n);
  DELETE FROM public.invoices WHERE user_id = p_user; GET DIAGNOSTICS n = ROW_COUNT; counts := counts || jsonb_build_object('invoices', n);
  RETURN counts;
END $$;
-- Establish one project's earlier balance, once. The server recomputes what
-- the records support (owned eligible work through the cutoff, less matching
-- earlier hourly lines and newer task claims on that work) and refuses more.
-- A balance never changes afterwards; a changed history needs a new review.
-- p_balance: {key, settings_id, cutoff, minutes, evidence}
CREATE OR REPLACE FUNCTION public.billing_establish_balance(p_op_key text, p_balance jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid(); prior jsonb; s public.tag_billing_settings; b public.billing_earlier_balances;
  cutoff date; minutes int; work_minutes int; recorded int; claimed int;
BEGIN
  prior := private.billing_replay(p_op_key, 'establish_balance', p_balance);
  IF prior IS NOT NULL THEN RETURN prior; END IF;
  IF coalesce(p_balance->>'minutes', '') !~ '^[0-9]+$' OR coalesce(p_balance->>'cutoff', '') !~ '^\d{4}-\d{2}-\d{2}$' THEN
    RAISE EXCEPTION 'Enter a valid earlier balance';
  END IF;
  minutes := (p_balance->>'minutes')::int;
  cutoff := (p_balance->>'cutoff')::date;
  SELECT * INTO s FROM public.tag_billing_settings WHERE id = (p_balance->>'settings_id')::uuid AND user_id = uid FOR UPDATE;
  IF NOT FOUND OR NOT s.billable OR s.rate_type <> 'hourly' THEN RAISE EXCEPTION 'Only an hourly project can carry an earlier balance'; END IF;
  IF p_balance->>'key' IS DISTINCT FROM 'earlier:' || s.tag_value || '|' || upper(s.currency) THEN
    RAISE EXCEPTION 'This earlier balance belongs to another project' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO b FROM public.billing_earlier_balances WHERE user_id = uid AND balance_key = p_balance->>'key' FOR UPDATE;
  IF FOUND THEN
    IF b.minutes = minutes AND b.cutoff = cutoff AND b.settings_id = s.id THEN
      RETURN private.billing_remember(p_op_key, 'establish_balance', p_balance, to_jsonb(b));
    END IF;
    RAISE EXCEPTION 'This earlier balance is already established; a change needs a new review' USING ERRCODE = '40001';
  END IF;

  -- Owned, eligible work through the cutoff (nearest billing settings, as the app attributes it).
  WITH owned AS (
    SELECT k.id, coalesce(k.duration, 30) AS mins FROM public.tasks k
    WHERE k.user_id = uid AND k.completed AND coalesce(k.archive_reason, '') NOT IN ('deleted', 'archived')
      AND NOT coalesce(k.in_waiting_room, false) AND k.date::date <= cutoff AND k.category IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.tasks child WHERE child.user_id = uid AND child.group_id = k.id)
      AND (SELECT nearest.id FROM public.tag_billing_settings nearest
           WHERE nearest.user_id = uid AND (k.category = nearest.tag_value OR starts_with(k.category, nearest.tag_value || '/'))
           ORDER BY length(nearest.tag_value) DESC LIMIT 1) = s.id
  )
  SELECT coalesce(sum(o.mins), 0),
         coalesce((SELECT sum(a.minutes) FROM public.invoice_work_allocations a WHERE a.user_id = uid AND a.state <> 'released' AND a.task_id IN (SELECT id FROM owned)), 0)
    INTO work_minutes, claimed FROM owned o;
  -- Earlier hourly lines for this project, whoever they went to and in any
  -- currency: a project that changed clients keeps its history, so hours
  -- invoiced to a previous client are never offered again.
  SELECT coalesce(sum(round(i.hours * 60)), 0)::int INTO recorded
  FROM public.invoice_items i JOIN public.invoices v ON v.id = i.invoice_id
  WHERE v.user_id = uid AND coalesce(v.ledger_version, 1) = 1 AND v.status <> 'void' AND i.rate_type = 'hourly'
    AND (SELECT nearest.id FROM public.tag_billing_settings nearest
         WHERE nearest.user_id = uid AND (i.tag_value = nearest.tag_value OR starts_with(i.tag_value, nearest.tag_value || '/'))
         ORDER BY length(nearest.tag_value) DESC LIMIT 1) = s.id;
  IF minutes > work_minutes - recorded - claimed THEN
    RAISE EXCEPTION 'The earlier balance is larger than the records support' USING ERRCODE = '22023';
  END IF;

  PERFORM set_config('spacetime.ledger_write', 'on', true);
  INSERT INTO public.billing_earlier_balances (user_id, balance_key, settings_id, project_tag, currency, cutoff, minutes, evidence)
  VALUES (uid, p_balance->>'key', s.id, s.tag_value, upper(s.currency), cutoff, minutes,
    coalesce(p_balance->'evidence', '{}'::jsonb) || jsonb_build_object('work_minutes', work_minutes, 'recorded_minutes', recorded, 'claimed_minutes', claimed))
  RETURNING * INTO b;
  RETURN private.billing_remember(p_op_key, 'establish_balance', p_balance, to_jsonb(b));
END $$;
REVOKE ALL ON FUNCTION public.billing_establish_balance(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.billing_establish_balance(text, jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.billing_delete_account_ledger(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.billing_delete_account_ledger(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.billing_save_draft(text, jsonb), public.billing_discard_draft(text, uuid),
  public.billing_issue(text, jsonb, jsonb), public.billing_record_payment(text, uuid, numeric, text, date, text),
  public.billing_reverse_payment(text, uuid, text), public.billing_mark_sent(text, uuid),
  public.billing_void_invoice(text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.billing_save_draft(text, jsonb), public.billing_discard_draft(text, uuid),
  public.billing_issue(text, jsonb, jsonb), public.billing_record_payment(text, uuid, numeric, text, date, text),
  public.billing_reverse_payment(text, uuid, text), public.billing_mark_sent(text, uuid),
  public.billing_void_invoice(text, uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION private.billing_check_lines(jsonb, text, text, uuid), private.billing_replay(text, text, jsonb),
  private.billing_remember(text, text, jsonb, jsonb), private.billing_check_draft(jsonb),
  private.guard_issued_invoice() FROM PUBLIC, anon, authenticated;

COMMIT;
