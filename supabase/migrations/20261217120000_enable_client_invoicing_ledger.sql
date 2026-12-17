-- Enable client invoicing ledger access for existing and newly registered accounts
-- and expose an authenticated status check so the client activates ledger mode cleanly.

BEGIN;

CREATE OR REPLACE FUNCTION public.billing_ledger_enabled()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM private.billing_ledger_access
    WHERE user_id = auth.uid() AND enabled
  )
$$;

REVOKE ALL ON FUNCTION public.billing_ledger_enabled() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.billing_ledger_enabled() TO authenticated;

CREATE OR REPLACE FUNCTION private.enroll_user_in_billing_ledger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO private.billing_ledger_access (user_id, enabled)
  VALUES (NEW.id, true)
  ON CONFLICT (user_id) DO UPDATE SET enabled = true;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.enroll_user_in_billing_ledger() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created_billing_ledger ON auth.users;
CREATE TRIGGER on_auth_user_created_billing_ledger
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION private.enroll_user_in_billing_ledger();

INSERT INTO private.billing_ledger_access (user_id, enabled)
SELECT id, true FROM auth.users
ON CONFLICT (user_id) DO UPDATE SET enabled = true;

COMMIT;
