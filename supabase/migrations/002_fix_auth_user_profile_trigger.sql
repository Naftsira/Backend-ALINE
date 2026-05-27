-- Align Supabase Auth user creation with the backend-managed public.users flow.
-- The trigger is intentionally idempotent and non-blocking when metadata is incomplete:
-- backend code remains responsible for the authoritative public.users upsert.

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
DROP TRIGGER IF EXISTS on_auth_user_created_insert_profile ON auth.users;

CREATE OR REPLACE FUNCTION public.aline_handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  metadata jsonb;
  metadata_company_id uuid;
  metadata_full_name text;
  metadata_role public.user_role;
BEGIN
  metadata := COALESCE(NEW.raw_user_meta_data, '{}'::jsonb);
  metadata_full_name := NULLIF(metadata->>'full_name', '');

  IF metadata ? 'company_id' AND NULLIF(metadata->>'company_id', '') IS NOT NULL THEN
    metadata_company_id := (metadata->>'company_id')::uuid;
  END IF;

  IF metadata ? 'role' AND NULLIF(metadata->>'role', '') IS NOT NULL THEN
    metadata_role := (metadata->>'role')::public.user_role;
  ELSE
    metadata_role := 'inspector'::public.user_role;
  END IF;

  IF metadata_company_id IS NULL OR metadata_full_name IS NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.users (
    id,
    company_id,
    email,
    full_name,
    role
  )
  VALUES (
    NEW.id,
    metadata_company_id,
    NEW.email,
    metadata_full_name,
    metadata_role
  )
  ON CONFLICT (id) DO UPDATE SET
    company_id = EXCLUDED.company_id,
    email = EXCLUDED.email,
    full_name = EXCLUDED.full_name,
    role = EXCLUDED.role;

  RETURN NEW;
EXCEPTION
  WHEN invalid_text_representation OR foreign_key_violation THEN
    RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.aline_handle_new_auth_user();
