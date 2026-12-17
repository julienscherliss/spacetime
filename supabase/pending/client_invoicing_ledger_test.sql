-- Disposable-database checks for 20261215120000_client_invoicing_ledger.sql.
-- Run only against a local throwaway Supabase/Postgres with the full schema
-- replayed (scripts/replay-owned-schema.py). Never against a hosted project.
-- Every block raises on failure; the whole file runs in one rolled-back transaction.
BEGIN;
-- Two synthetic owners.
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'owner-a@example.test'),
  ('00000000-0000-0000-0000-0000000000b2', 'owner-b@example.test');

CREATE OR REPLACE FUNCTION pg_temp.as_user(uid uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true),
         set_config('role', 'authenticated', true)
$$;

-- Owner A: Alder Films, Coast/Prep hourly $75, one 120-minute completed task.
INSERT INTO public.clients (id, user_id, name) VALUES ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'Alder Films');
INSERT INTO public.tag_billing_settings (id, user_id, tag_value, billable, rate_type, hourly_rate, client_id, currency)
  VALUES ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'coast/prep', true, 'hourly', 75, '10000000-0000-0000-0000-000000000001', 'USD');
INSERT INTO public.tasks (id, user_id, title, date, duration, completed, category, type, priority)
  VALUES ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'Prep', '2026-12-01', 120, true, 'coast/prep', 'one-time', 0);

SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
INSERT INTO public.invoices (id,user_id,invoice_number,total)
VALUES ('40000000-0000-0000-0000-0000000000a1',auth.uid(),'LEGACY-001',25);
INSERT INTO public.invoice_items (invoice_id,user_id,tag_value,rate_type,amount)
VALUES ('40000000-0000-0000-0000-0000000000a1',auth.uid(),'coast/prep','hourly',25);
DO $$ BEGIN
  PERFORM public.billing_discard_draft('op-closed-0001', '40000000-0000-0000-0000-000000000001');
  RAISE EXCEPTION 'unenrolled account wrote to ledger';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
RESET ROLE;
INSERT INTO private.billing_ledger_access (user_id, enabled) VALUES
  ('00000000-0000-0000-0000-0000000000a1', true),
  ('00000000-0000-0000-0000-0000000000b2', true);
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
DO $$ BEGIN
  BEGIN
    INSERT INTO public.invoices (user_id,invoice_number,total) VALUES (auth.uid(),'LEGACY-002',25);
    RAISE EXCEPTION 'enrolled owner could issue through the old tables';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO public.invoice_items (invoice_id,user_id,tag_value,rate_type,amount)
    VALUES ('40000000-0000-0000-0000-0000000000a1',auth.uid(),'coast/prep','hourly',25);
    RAISE EXCEPTION 'enrolled owner could add a line through the old tables';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE public.invoices SET total = 100 WHERE invoice_number = 'LEGACY-001';
  IF FOUND THEN RAISE EXCEPTION 'enrolled owner could update the old invoice'; END IF;
  DELETE FROM public.invoice_items WHERE invoice_id = '40000000-0000-0000-0000-0000000000a1';
  IF FOUND THEN RAISE EXCEPTION 'enrolled owner could delete the old invoice line'; END IF;
  IF (SELECT total FROM public.invoices WHERE invoice_number = 'LEGACY-001') IS DISTINCT FROM 25::numeric THEN
    RAISE EXCEPTION 'enrolled owner cannot read their unchanged legacy invoice';
  END IF;
END $$;
RESET ROLE;
-- Pausing B's ledger still closes the old write path for the enrolled owner.
UPDATE private.billing_ledger_access SET enabled = false
  WHERE user_id = '00000000-0000-0000-0000-0000000000b2';
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
DO $$ BEGIN
  INSERT INTO public.invoices (user_id,invoice_number,total) VALUES (auth.uid(),'LEGACY-PAUSED',25);
  RAISE EXCEPTION 'pausing ledger writes reopened the legacy write path';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
RESET ROLE;
UPDATE private.billing_ledger_access SET enabled = true
  WHERE user_id = '00000000-0000-0000-0000-0000000000b2';
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');

-- Issue 90 of 120 minutes.
SELECT public.billing_issue('op-issue-0001',
  '{"id":"40000000-0000-0000-0000-000000000001","client_id":"10000000-0000-0000-0000-000000000001","client_key":"id:10000000-0000-0000-0000-000000000001","client_name":"Alder Films","currency":"USD",
    "lines":[{"kind":"time","settings_id":"20000000-0000-0000-0000-000000000001","project_tag":"coast/prep","description":"Preproduction","unit":"hour","minutes":90,"rate":75,
              "sources":[{"task_id":"30000000-0000-0000-0000-000000000001","minutes":90}]}]}'::jsonb,
  '{"invoice_number":"INV-2026-001","issue_date":"2026-12-15","due_date":"2027-01-14","snapshot":{}}'::jsonb);

DO $$ BEGIN
  IF (SELECT total FROM public.invoices WHERE invoice_number = 'INV-2026-001') <> 112.50 THEN RAISE EXCEPTION 'server total'; END IF;
END $$;

-- Same key and payload: returns the first result, no second invoice.
SELECT public.billing_issue('op-issue-0001',
  '{"id":"40000000-0000-0000-0000-000000000001","client_id":"10000000-0000-0000-0000-000000000001","client_key":"id:10000000-0000-0000-0000-000000000001","client_name":"Alder Films","currency":"USD",
    "lines":[{"kind":"time","settings_id":"20000000-0000-0000-0000-000000000001","project_tag":"coast/prep","description":"Preproduction","unit":"hour","minutes":90,"rate":75,
              "sources":[{"task_id":"30000000-0000-0000-0000-000000000001","minutes":90}]}]}'::jsonb,
  '{"invoice_number":"INV-2026-001","issue_date":"2026-12-15","due_date":"2027-01-14","snapshot":{}}'::jsonb);
DO $$ BEGIN IF (SELECT count(*) FROM public.invoices WHERE user_id = '00000000-0000-0000-0000-0000000000a1' AND ledger_version = 2) <> 1 THEN RAISE EXCEPTION 'retry duplicated'; END IF; END $$;

-- Claiming 60 more minutes of the same task must fail: only 30 remain.
DO $$ BEGIN
  PERFORM public.billing_issue('op-issue-0002',
    '{"id":"40000000-0000-0000-0000-000000000002","client_id":"10000000-0000-0000-0000-000000000001","client_key":"id:10000000-0000-0000-0000-000000000001","client_name":"Alder Films","currency":"USD",
      "lines":[{"kind":"time","settings_id":"20000000-0000-0000-0000-000000000001","project_tag":"coast/prep","description":"More","unit":"hour","minutes":60,"rate":75,
                "sources":[{"task_id":"30000000-0000-0000-0000-000000000001","minutes":60}]}]}'::jsonb,
    '{"invoice_number":"INV-2026-002","issue_date":"2026-12-15","due_date":"2027-01-14","snapshot":{}}'::jsonb);
  RAISE EXCEPTION 'double claim accepted';
EXCEPTION WHEN serialization_failure THEN NULL; END $$;

-- Save the remaining 30 minutes and require the current draft revision on issue.
DO $$
DECLARE
  draft jsonb := '{
    "id":"40000000-0000-0000-0000-000000000003","revision":0,
    "client_id":"10000000-0000-0000-0000-000000000001","client_key":"id:10000000-0000-0000-0000-000000000001",
    "client_name":"Alder Films","currency":"USD",
    "lines":[{"kind":"time","settings_id":"20000000-0000-0000-0000-000000000001","project_tag":"coast/prep",
      "description":"Remaining prep","minutes":30,"rate":75,
      "sources":[{"task_id":"30000000-0000-0000-0000-000000000001","minutes":30}]}]
  }';
  issue jsonb := '{"invoice_number":"INV-2026-003","issue_date":"2026-12-15","due_date":"2027-01-14","snapshot":{}}';
BEGIN
  PERFORM public.billing_save_draft('op-save-0003', draft);
  IF (SELECT sum(minutes) FROM public.invoice_work_allocations WHERE state = 'reserved') IS DISTINCT FROM 30::bigint THEN
    RAISE EXCEPTION 'remaining work was not reserved';
  END IF;
  BEGIN
    PERFORM public.billing_issue('op-issue-stale-0003', draft, issue);
    RAISE EXCEPTION 'stale draft could issue';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  PERFORM public.billing_discard_draft('op-discard-0003', (draft->>'id')::uuid);
  IF EXISTS (SELECT 1 FROM public.invoice_work_allocations WHERE state = 'reserved') THEN
    RAISE EXCEPTION 'discard did not release reservations';
  END IF;
END $$;

-- Upcoming fixed charges must stay unbillable. Once ready, fractional
-- quantities are accounted for exactly across draft reservations.
UPDATE public.tag_billing_settings SET flat_items =
  '[{"id":"deposit","description":"Deposit","quantity":1.25,"amount":100,"readyAt":null}]'::jsonb
WHERE id = '20000000-0000-0000-0000-000000000001';
DO $$
DECLARE draft jsonb := '{
  "id":"40000000-0000-0000-0000-000000000005","revision":0,
  "client_id":"10000000-0000-0000-0000-000000000001","client_key":"id:10000000-0000-0000-0000-000000000001",
  "client_name":"Alder Films","currency":"USD",
  "lines":[{"kind":"charge","settings_id":"20000000-0000-0000-0000-000000000001","project_tag":"coast/prep",
    "description":"Deposit","charge_id":"deposit","quantity":0.75,"rate":100,"sources":[]}]
}'; other jsonb;
BEGIN
  BEGIN
    PERFORM public.billing_save_draft('op-upcoming-0005', draft);
    RAISE EXCEPTION 'upcoming charge was reserved';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  UPDATE public.tag_billing_settings
  SET flat_items = jsonb_set(flat_items, '{0,readyAt}', '"2026-12-16T12:00:00Z"')
  WHERE id = '20000000-0000-0000-0000-000000000001';
  PERFORM public.billing_save_draft('op-ready-0005', draft);
  other := jsonb_set(draft, '{id}', '"40000000-0000-0000-0000-000000000006"');
  BEGIN
    PERFORM public.billing_save_draft('op-excess-0006', jsonb_set(other, '{lines,0,quantity}', '0.51'));
    RAISE EXCEPTION 'fractional charge was over-reserved';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  PERFORM public.billing_save_draft('op-remainder-0006', jsonb_set(other, '{lines,0,quantity}', '0.50'));
  IF (SELECT sum(quantity) FROM public.invoice_charge_allocations WHERE state = 'reserved') IS DISTINCT FROM 1.25::numeric THEN
    RAISE EXCEPTION 'fractional fixed charge reservations do not reconcile';
  END IF;
END $$;

-- Payments: overpayment rejected, partial then full, reversal reopens.
DO $$ DECLARE inv uuid := '40000000-0000-0000-0000-000000000001'; p jsonb; BEGIN
  BEGIN PERFORM public.billing_record_payment('op-pay-over-1', inv, 200, 'USD', '2026-12-15', NULL); RAISE EXCEPTION 'overpayment accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM = 'overpayment accepted' THEN RAISE; END IF; END;
  PERFORM public.billing_record_payment('op-pay-0001', inv, 12.50, 'USD', '2026-12-15', 'deposit');
  p := public.billing_record_payment('op-pay-0002', inv, 100, 'USD', '2026-12-16', NULL);
  IF (SELECT status FROM public.invoices WHERE id = inv) <> 'paid' THEN RAISE EXCEPTION 'not paid'; END IF;
  PERFORM public.billing_reverse_payment('op-rev-0001', (p->>'id')::uuid, 'Bounced');
  IF (SELECT status FROM public.invoices WHERE id = inv) <> 'invoiced' THEN RAISE EXCEPTION 'reversal did not reopen'; END IF;
END $$;

-- Issued invoices cannot be edited or deleted directly.
DO $$ BEGIN
  PERFORM set_config('spacetime.ledger_write', 'on', true);
  UPDATE public.invoices SET total = 1 WHERE invoice_number = 'INV-2026-001';
  IF FOUND THEN RAISE EXCEPTION 'direct edit allowed'; END IF;
  IF (SELECT total FROM public.invoices WHERE invoice_number = 'INV-2026-001') IS DISTINCT FROM 112.50::numeric THEN
    RAISE EXCEPTION 'direct edit changed an issued invoice';
  END IF;
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;

-- Custom units: kept as written (spaces tidied), never part of the amount.
SELECT public.billing_issue('op-issue-unit-1',
  '{"id":"40000000-0000-0000-0000-000000000009","client_id":"10000000-0000-0000-0000-000000000001","client_key":"id:10000000-0000-0000-0000-000000000001","client_name":"Alder Films","currency":"USD",
    "lines":[{"kind":"manual","description":"Location scouting","unit":"  Half   day ","quantity":2,"rate":400,"sources":[]},
             {"kind":"manual","description":"Travel","unit":"Mile","quantity":120,"rate":0.70,"sources":[]},
             {"kind":"manual","description":"Licensing","unit":"","quantity":1,"rate":250,"sources":[]}]}'::jsonb,
  '{"invoice_number":"INV-2026-009","issue_date":"2026-12-16","due_date":"2027-01-15","snapshot":{}}'::jsonb);
DO $$ DECLARE inv uuid := '40000000-0000-0000-0000-000000000009'; BEGIN
  IF (SELECT unit FROM public.invoice_items WHERE invoice_id = inv AND description = 'Location scouting') IS DISTINCT FROM 'Half day' THEN RAISE EXCEPTION 'unit not kept'; END IF;
  IF (SELECT unit FROM public.invoice_items WHERE invoice_id = inv AND description = 'Licensing') IS NOT NULL THEN RAISE EXCEPTION 'empty unit stored'; END IF;
  IF (SELECT total FROM public.invoices WHERE id = inv) <> 1134.00 THEN RAISE EXCEPTION 'unit changed the total'; END IF;
END $$;
DO $$ BEGIN
  PERFORM public.billing_issue('op-issue-unit-2',
    '{"id":"40000000-0000-0000-0000-000000000010","client_id":"10000000-0000-0000-0000-000000000001","client_key":"id:10000000-0000-0000-0000-000000000001","client_name":"Alder Films","currency":"USD",
      "lines":[{"kind":"manual","description":"Odd","unit":"12345","quantity":1,"rate":10,"sources":[]}]}'::jsonb,
    '{"invoice_number":"INV-2026-010","issue_date":"2026-12-16","due_date":"2027-01-15","snapshot":{}}'::jsonb);
  RAISE EXCEPTION 'unit without letters accepted';
EXCEPTION WHEN raise_exception THEN IF SQLERRM = 'unit without letters accepted' THEN RAISE; END IF; END $$;

-- Earlier balances: an aggregate left by earlier (v1) invoices, billed by key.
-- Owner D: BarnBuild $100/h, 20 two-hour tasks from Mar 2 (weekly), and an
-- earlier invoice for 32h issued Jul 1. Through Jul 1: 36h of work, so 4h
-- remain on the balance; Jul 6 and Jul 13 are newer work, billed by task.
RESET ROLE;
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000d4', 'owner-d@example.test');
INSERT INTO public.clients (id, user_id, name) VALUES ('10000000-0000-0000-0000-0000000000d4', '00000000-0000-0000-0000-0000000000d4', 'Alder Films');
INSERT INTO public.tag_billing_settings (id, user_id, tag_value, billable, rate_type, hourly_rate, client_id, currency)
  VALUES ('20000000-0000-0000-0000-0000000000d4', '00000000-0000-0000-0000-0000000000d4', 'barn', true, 'hourly', 100, '10000000-0000-0000-0000-0000000000d4', 'USD');
INSERT INTO public.tasks (id, user_id, title, date, duration, completed, category, type, priority)
  SELECT ('3d000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, '00000000-0000-0000-0000-0000000000d4', 'Barn ' || n,
         to_char(date '2026-03-02' + (n - 1) * 7, 'YYYY-MM-DD'), 120, true, 'barn', 'one-time', 0
  FROM generate_series(1, 20) n;
INSERT INTO public.invoices (id, user_id, invoice_number, client_id, client_name, currency, subtotal, total, issued_at)
  VALUES ('4d000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d4', 'INV-2026-201', NULL, 'alder films ', 'USD', 3200, 3200, '2026-07-01T17:00:00Z');
INSERT INTO public.invoice_items (invoice_id, user_id, tag_value, description, rate_type, hours, rate, amount)
  VALUES ('4d000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d4', 'barn', 'barn', 'hourly', 32, 100, 3200);
INSERT INTO private.billing_ledger_access (user_id, enabled) VALUES ('00000000-0000-0000-0000-0000000000d4', true);
CREATE TEMP TABLE balance_before AS
  SELECT (SELECT jsonb_agg(to_jsonb(v) ORDER BY id) FROM public.invoices v WHERE user_id = '00000000-0000-0000-0000-0000000000d4') AS invoices,
         (SELECT jsonb_agg(to_jsonb(i) ORDER BY id) FROM public.invoice_items i WHERE user_id = '00000000-0000-0000-0000-0000000000d4') AS items,
         (SELECT jsonb_agg(to_jsonb(k) ORDER BY id) FROM public.tasks k WHERE user_id = '00000000-0000-0000-0000-0000000000d4') AS tasks;
GRANT SELECT ON balance_before TO authenticated;
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000d4');

-- More than the records support is refused; exactly what they support is accepted.
DO $$ BEGIN
  PERFORM public.billing_establish_balance('op-bal-big-0001', '{"key":"earlier:barn|USD","settings_id":"20000000-0000-0000-0000-0000000000d4","cutoff":"2026-07-01","minutes":241}'::jsonb);
  RAISE EXCEPTION 'oversized earlier balance accepted';
EXCEPTION WHEN invalid_parameter_value THEN NULL; END $$;
DO $$ BEGIN
  PERFORM public.billing_establish_balance('op-bal-key-0001', '{"key":"earlier:coast|USD","settings_id":"20000000-0000-0000-0000-0000000000d4","cutoff":"2026-07-01","minutes":60}'::jsonb);
  RAISE EXCEPTION 'balance key for another project accepted';
EXCEPTION WHEN invalid_parameter_value THEN NULL; END $$;
SELECT public.billing_establish_balance('op-bal-0001', '{"key":"earlier:barn|USD","settings_id":"20000000-0000-0000-0000-0000000000d4","cutoff":"2026-07-01","minutes":240,"evidence":{"rules":"continuity/2"}}'::jsonb);
DO $$ DECLARE first jsonb; again jsonb; BEGIN
  SELECT result INTO first FROM public.billing_operations WHERE op_key = 'op-bal-0001';
  again := public.billing_establish_balance('op-bal-0001', '{"key":"earlier:barn|USD","settings_id":"20000000-0000-0000-0000-0000000000d4","cutoff":"2026-07-01","minutes":240,"evidence":{"rules":"continuity/2"}}'::jsonb);
  IF again->>'id' IS DISTINCT FROM first->>'id' THEN RAISE EXCEPTION 'retrying the same establishment gave a different result'; END IF;
  IF (SELECT count(*) FROM public.billing_earlier_balances WHERE user_id = auth.uid()) <> 1 THEN RAISE EXCEPTION 'balance established twice'; END IF;
  IF (SELECT evidence->>'recorded_minutes' FROM public.billing_earlier_balances WHERE user_id = auth.uid()) <> '1920' THEN RAISE EXCEPTION 'name-only earlier invoice not counted once'; END IF;
  BEGIN
    PERFORM public.billing_establish_balance('op-bal-0002', '{"key":"earlier:barn|USD","settings_id":"20000000-0000-0000-0000-0000000000d4","cutoff":"2026-07-01","minutes":180}'::jsonb);
    RAISE EXCEPTION 'an established balance was changed';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  BEGIN
    INSERT INTO public.billing_earlier_balances (user_id, balance_key, settings_id, project_tag, currency, cutoff, minutes)
    VALUES (auth.uid(), 'earlier:x|USD', '20000000-0000-0000-0000-0000000000d4', 'x', 'USD', '2026-07-01', 600);
    RAISE EXCEPTION 'owner wrote a balance directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

-- Work inside the balance cannot also be claimed task by task.
DO $$ BEGIN
  PERFORM public.billing_save_draft('op-bal-task-0001',
    '{"id":"5d000000-0000-0000-0000-000000000009","client_id":"10000000-0000-0000-0000-0000000000d4","client_key":"id:10000000-0000-0000-0000-0000000000d4","client_name":"Alder Films","currency":"USD",
      "lines":[{"kind":"time","settings_id":"20000000-0000-0000-0000-0000000000d4","project_tag":"barn","description":"BarnBuild","unit":"hour","minutes":120,"rate":100,
                "sources":[{"task_id":"3d000000-0000-0000-0000-000000000003","minutes":120}]}]}'::jsonb);
  RAISE EXCEPTION 'work inside the earlier balance was claimed by task';
EXCEPTION WHEN serialization_failure THEN NULL; END $$;

-- A draft reserves 2h of the balance plus one newer task; a second draft cannot take more than the 2h left.
SELECT public.billing_save_draft('op-bal-draft-0001',
  '{"id":"5d000000-0000-0000-0000-000000000001","client_id":"10000000-0000-0000-0000-0000000000d4","client_key":"id:10000000-0000-0000-0000-0000000000d4","client_name":"Alder Films","currency":"USD",
    "lines":[{"kind":"time","settings_id":"20000000-0000-0000-0000-0000000000d4","project_tag":"barn","description":"BarnBuild","unit":"hour","minutes":240,"rate":100,
              "sources":[{"task_id":"3d000000-0000-0000-0000-000000000019","minutes":120}],"balance":{"key":"earlier:barn|USD","minutes":120}}]}'::jsonb);
DO $$ BEGIN
  IF (SELECT sum(minutes) FROM public.invoice_balance_allocations WHERE draft_id = '5d000000-0000-0000-0000-000000000001' AND state = 'reserved') <> 120 THEN
    RAISE EXCEPTION 'draft did not reserve its share of the balance';
  END IF;
  BEGIN
    PERFORM public.billing_save_draft('op-bal-draft-0002',
      '{"id":"5d000000-0000-0000-0000-000000000002","client_id":"10000000-0000-0000-0000-0000000000d4","client_key":"id:10000000-0000-0000-0000-0000000000d4","client_name":"Alder Films","currency":"USD",
        "lines":[{"kind":"time","settings_id":"20000000-0000-0000-0000-0000000000d4","project_tag":"barn","description":"BarnBuild","unit":"hour","minutes":121,"rate":100,
                  "sources":[],"balance":{"key":"earlier:barn|USD","minutes":121}}]}'::jsonb);
    RAISE EXCEPTION 'a second draft over-reserved the balance';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  BEGIN
    PERFORM public.billing_save_draft('op-bal-draft-bad1',
      '{"id":"5d000000-0000-0000-0000-000000000008","client_id":"10000000-0000-0000-0000-0000000000d4","client_key":"id:10000000-0000-0000-0000-0000000000d4","client_name":"Alder Films","currency":"USD",
        "lines":[{"kind":"time","settings_id":"20000000-0000-0000-0000-0000000000d4","project_tag":"barn","description":"BarnBuild","unit":"hour","minutes":90,"rate":100,
                  "sources":[],"balance":{"key":"earlier:barn|USD","minutes":60}}]}'::jsonb);
    RAISE EXCEPTION 'line minutes that do not add up were accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'Only completed, unbilled work can be invoiced' THEN RAISE; END IF; END;
END $$;
-- The other 2h fit in a second draft, which is then discarded and releases them.
SELECT public.billing_save_draft('op-bal-draft-0003',
  '{"id":"5d000000-0000-0000-0000-000000000002","client_id":"10000000-0000-0000-0000-0000000000d4","client_key":"id:10000000-0000-0000-0000-0000000000d4","client_name":"Alder Films","currency":"USD",
    "lines":[{"kind":"time","settings_id":"20000000-0000-0000-0000-0000000000d4","project_tag":"barn","description":"BarnBuild","unit":"hour","minutes":120,"rate":100,
              "sources":[],"balance":{"key":"earlier:barn|USD","minutes":120}}]}'::jsonb);
SELECT public.billing_discard_draft('op-bal-discard-0001', '5d000000-0000-0000-0000-000000000002');
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.invoice_balance_allocations WHERE draft_id = '5d000000-0000-0000-0000-000000000002') THEN
    RAISE EXCEPTION 'discarding a draft kept its balance reservation';
  END IF;
END $$;

-- Issue the first draft: 2h of balance + 2h of task, once, even when retried.
SELECT public.billing_issue('op-bal-issue-0001',
  '{"id":"5d000000-0000-0000-0000-000000000001","revision":1,"client_id":"10000000-0000-0000-0000-0000000000d4","client_key":"id:10000000-0000-0000-0000-0000000000d4","client_name":"Alder Films","currency":"USD",
    "lines":[{"kind":"time","settings_id":"20000000-0000-0000-0000-0000000000d4","project_tag":"barn","description":"BarnBuild","unit":"hour","minutes":240,"rate":100,
              "sources":[{"task_id":"3d000000-0000-0000-0000-000000000019","minutes":120}],"balance":{"key":"earlier:barn|USD","minutes":120}}]}'::jsonb,
  '{"invoice_number":"INV-2026-301","issue_date":"2026-12-16","due_date":"2027-01-15","snapshot":{}}'::jsonb);
SELECT public.billing_issue('op-bal-issue-0001',
  '{"id":"5d000000-0000-0000-0000-000000000001","revision":1,"client_id":"10000000-0000-0000-0000-0000000000d4","client_key":"id:10000000-0000-0000-0000-0000000000d4","client_name":"Alder Films","currency":"USD",
    "lines":[{"kind":"time","settings_id":"20000000-0000-0000-0000-0000000000d4","project_tag":"barn","description":"BarnBuild","unit":"hour","minutes":240,"rate":100,
              "sources":[{"task_id":"3d000000-0000-0000-0000-000000000019","minutes":120}],"balance":{"key":"earlier:barn|USD","minutes":120}}]}'::jsonb,
  '{"invoice_number":"INV-2026-301","issue_date":"2026-12-16","due_date":"2027-01-15","snapshot":{}}'::jsonb);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.invoices WHERE invoice_number = 'INV-2026-301') <> 1 THEN RAISE EXCEPTION 'retried issue created a second invoice'; END IF;
  IF (SELECT sum(minutes) FROM public.invoice_balance_allocations WHERE state = 'issued' AND invoice_id = '5d000000-0000-0000-0000-000000000001') <> 120 THEN
    RAISE EXCEPTION 'issue did not consume its share of the balance exactly once';
  END IF;
  IF EXISTS (SELECT 1 FROM public.invoice_balance_allocations WHERE state = 'issued' AND item_id IS NULL) THEN RAISE EXCEPTION 'balance allocation without its line'; END IF;
  IF (SELECT total FROM public.invoices WHERE invoice_number = 'INV-2026-301') <> 400.00 THEN RAISE EXCEPTION 'wrong total for 4h at $100'; END IF;
END $$;

-- Partial invoicing: the last 2h on a second invoice; then nothing is left.
SELECT public.billing_issue('op-bal-issue-0002',
  '{"id":"5d000000-0000-0000-0000-000000000003","client_id":"10000000-0000-0000-0000-0000000000d4","client_key":"id:10000000-0000-0000-0000-0000000000d4","client_name":"Alder Films","currency":"USD",
    "lines":[{"kind":"time","settings_id":"20000000-0000-0000-0000-0000000000d4","project_tag":"barn","description":"BarnBuild","unit":"hour","minutes":120,"rate":100,
              "sources":[],"balance":{"key":"earlier:barn|USD","minutes":120}}]}'::jsonb,
  '{"invoice_number":"INV-2026-302","issue_date":"2026-12-16","due_date":"2027-01-15","snapshot":{}}'::jsonb);
DO $$ BEGIN
  PERFORM public.billing_issue('op-bal-issue-0003',
    '{"id":"5d000000-0000-0000-0000-000000000004","client_id":"10000000-0000-0000-0000-0000000000d4","client_key":"id:10000000-0000-0000-0000-0000000000d4","client_name":"Alder Films","currency":"USD",
      "lines":[{"kind":"time","settings_id":"20000000-0000-0000-0000-0000000000d4","project_tag":"barn","description":"BarnBuild","unit":"hour","minutes":1,"rate":100,
                "sources":[],"balance":{"key":"earlier:barn|USD","minutes":1}}]}'::jsonb,
    '{"invoice_number":"INV-2026-303","issue_date":"2026-12-16","due_date":"2027-01-15","snapshot":{}}'::jsonb);
  RAISE EXCEPTION 'billed more of the earlier balance than it holds';
EXCEPTION WHEN serialization_failure THEN NULL; END $$;

-- Voiding the first invoice releases exactly its 2h of balance (and its task).
SELECT public.billing_void_invoice('op-bal-void-0001', '5d000000-0000-0000-0000-000000000001', 'Wrong client contact');
SELECT public.billing_void_invoice('op-bal-void-0001', '5d000000-0000-0000-0000-000000000001', 'Wrong client contact');
DO $$ BEGIN
  IF (SELECT coalesce(sum(minutes), 0) FROM public.invoice_balance_allocations WHERE state <> 'released') <> 120 THEN
    RAISE EXCEPTION 'void did not release exactly its share of the balance';
  END IF;
  PERFORM public.billing_issue('op-bal-issue-0004',
    '{"id":"5d000000-0000-0000-0000-000000000005","client_id":"10000000-0000-0000-0000-0000000000d4","client_key":"id:10000000-0000-0000-0000-0000000000d4","client_name":"Alder Films","currency":"USD",
      "lines":[{"kind":"time","settings_id":"20000000-0000-0000-0000-0000000000d4","project_tag":"barn","description":"BarnBuild","unit":"hour","minutes":120,"rate":100,
                "sources":[],"balance":{"key":"earlier:barn|USD","minutes":120}}]}'::jsonb,
    '{"invoice_number":"INV-2026-304","issue_date":"2026-12-16","due_date":"2027-01-15","snapshot":{}}'::jsonb);
END $$;

-- The earlier invoice, its line and every task are untouched by all of the above.
DO $$ DECLARE b balance_before; BEGIN
  SELECT * INTO b FROM balance_before;
  IF b.invoices IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(v) ORDER BY id) FROM public.invoices v WHERE user_id = auth.uid() AND id = '4d000000-0000-0000-0000-000000000001') THEN
    RAISE EXCEPTION 'the earlier invoice changed';
  END IF;
  IF b.items IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(i) ORDER BY id) FROM public.invoice_items i WHERE user_id = auth.uid() AND invoice_id = '4d000000-0000-0000-0000-000000000001') THEN
    RAISE EXCEPTION 'the earlier invoice line changed';
  END IF;
  IF b.tasks IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(k) ORDER BY id) FROM public.tasks k WHERE user_id = auth.uid()) THEN
    RAISE EXCEPTION 'a task changed';
  END IF;
END $$;

-- Another owner can neither use nor establish this balance.
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
DO $$ BEGIN
  BEGIN
    PERFORM public.billing_establish_balance('op-bal-other-0001', '{"key":"earlier:barn|USD","settings_id":"20000000-0000-0000-0000-0000000000d4","cutoff":"2026-07-01","minutes":0}'::jsonb);
    RAISE EXCEPTION 'another owner established a balance on someone else''s project';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'Only an hourly project can carry an earlier balance' THEN RAISE; END IF; END;
  IF EXISTS (SELECT 1 FROM public.billing_earlier_balances) THEN RAISE EXCEPTION 'another owner can read the balance'; END IF;
END $$;

-- Account deletion removes the balance and its allocations with the rest of the ledger.
RESET ROLE;
DO $$ DECLARE counts jsonb; BEGIN
  counts := public.billing_delete_account_ledger('00000000-0000-0000-0000-0000000000d4');
  IF (counts->>'billing_earlier_balances')::int <> 1 OR (counts->>'invoice_balance_allocations')::int < 3 THEN
    RAISE EXCEPTION 'account deletion left earlier balances: %', counts;
  END IF;
END $$;
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');

-- Owner E: a project that changed clients keeps its history. 6h of work;
-- 2h invoiced to the previous client and 2h to the current one: 2h remain.
RESET ROLE;
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000e5', 'owner-e@example.test');
INSERT INTO public.clients (id, user_id, name) VALUES ('10000000-0000-0000-0000-0000000000e5', '00000000-0000-0000-0000-0000000000e5', 'Alder Films');
INSERT INTO public.tag_billing_settings (id, user_id, tag_value, billable, rate_type, hourly_rate, client_id, currency)
  VALUES ('20000000-0000-0000-0000-0000000000e5', '00000000-0000-0000-0000-0000000000e5', 'barn', true, 'hourly', 30, '10000000-0000-0000-0000-0000000000e5', 'USD');
INSERT INTO public.tasks (id, user_id, title, date, duration, completed, category, type, priority)
  SELECT ('3e000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, '00000000-0000-0000-0000-0000000000e5', 'Barn ' || n,
         to_char(date '2026-03-02' + (n - 1) * 7, 'YYYY-MM-DD'), 120, true, 'barn', 'one-time', 0
  FROM generate_series(1, 3) n;
INSERT INTO public.invoices (id, user_id, invoice_number, client_id, client_name, currency, subtotal, total, issued_at) VALUES
  ('4e000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e5', 'INV-0101', NULL, 'Harbor Partners', 'USD', 60, 60, '2026-03-05T17:00:00Z'),
  ('4e000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000e5', 'INV-0207', '10000000-0000-0000-0000-0000000000e5', 'Alder Films', 'USD', 60, 60, '2026-03-20T17:00:00Z');
INSERT INTO public.invoice_items (invoice_id, user_id, tag_value, description, rate_type, hours, rate, amount) VALUES
  ('4e000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e5', 'barn', 'barn', 'hourly', 2, 30, 60),
  ('4e000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000e5', 'barn', 'barn', 'hourly', 2, 30, 60);
INSERT INTO private.billing_ledger_access (user_id, enabled) VALUES ('00000000-0000-0000-0000-0000000000e5', true);
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000e5');
DO $$ BEGIN
  PERFORM public.billing_establish_balance('op-bal-e-0001', '{"key":"earlier:barn|USD","settings_id":"20000000-0000-0000-0000-0000000000e5","cutoff":"2026-03-20","minutes":121}'::jsonb);
  RAISE EXCEPTION 'hours invoiced to the previous client were offered again';
EXCEPTION WHEN invalid_parameter_value THEN NULL; END $$;
SELECT public.billing_establish_balance('op-bal-e-0002', '{"key":"earlier:barn|USD","settings_id":"20000000-0000-0000-0000-0000000000e5","cutoff":"2026-03-20","minutes":120}'::jsonb);
DO $$ BEGIN
  IF (SELECT evidence->>'recorded_minutes' FROM public.billing_earlier_balances WHERE user_id = auth.uid()) <> '240' THEN
    RAISE EXCEPTION 'earlier invoices to both clients were not counted';
  END IF;
END $$;

-- Owner B cannot see or pay owner A's invoice.
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.invoices) THEN RAISE EXCEPTION 'cross-owner read'; END IF;
  BEGIN PERFORM public.billing_record_payment('op-b-pay-1', '40000000-0000-0000-0000-000000000001', 1, 'USD', '2026-12-15', NULL);
    RAISE EXCEPTION 'cross-owner payment';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

-- Account deletion: owners cannot call it; the service role removes one owner's
-- whole ledger (payments, reversals, allocations, issued invoices) in one step.
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
DO $$ BEGIN
  PERFORM public.billing_delete_account_ledger('00000000-0000-0000-0000-0000000000a1');
  RAISE EXCEPTION 'owner could delete the ledger directly';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
SET LOCAL ROLE service_role;
DO $$ DECLARE a uuid := '00000000-0000-0000-0000-0000000000a1'; BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.invoice_payments WHERE user_id = a) THEN RAISE EXCEPTION 'fixture has no payments to remove'; END IF;
  PERFORM public.billing_delete_account_ledger(a);
  IF EXISTS (SELECT 1 FROM public.invoices WHERE user_id = a) OR EXISTS (SELECT 1 FROM public.invoice_items WHERE user_id = a)
     OR EXISTS (SELECT 1 FROM public.invoice_payments WHERE user_id = a) OR EXISTS (SELECT 1 FROM public.invoice_work_allocations WHERE user_id = a)
     OR EXISTS (SELECT 1 FROM public.invoice_charge_allocations WHERE user_id = a) OR EXISTS (SELECT 1 FROM public.invoice_drafts WHERE user_id = a)
     OR EXISTS (SELECT 1 FROM public.billing_operations WHERE user_id = a) THEN
    RAISE EXCEPTION 'account ledger not fully removed';
  END IF;
  -- Ordinary data is left for the delete-account function's own steps.
  IF NOT EXISTS (SELECT 1 FROM public.tasks WHERE user_id = a) THEN RAISE EXCEPTION 'removed more than the ledger'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM private.billing_ledger_access WHERE user_id = '00000000-0000-0000-0000-0000000000a1') THEN
    RAISE EXCEPTION 'account kept ledger access after deletion';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM private.billing_ledger_access WHERE user_id = '00000000-0000-0000-0000-0000000000b2') THEN
    RAISE EXCEPTION 'account deletion affected another owner';
  END IF;
END $$;

ROLLBACK;
