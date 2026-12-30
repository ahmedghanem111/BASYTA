-- Phase 11.3.3.5: Explicit OLD/NEW branching, search_path safety, and TRUNCATE protection
-- Lock identity preserved: (hashtext('basyta.admin_location_permission_coordination'), 1)

CREATE OR REPLACE FUNCTION basyta_acquire_admin_location_perm_exclusive_lock()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('basyta.admin_location_permission_coordination'), 1);
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION basyta_acquire_admin_user_perm_exclusive_lock()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
  should_lock boolean := false;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD."role" = 'ADMIN' OR NEW."role" = 'ADMIN' THEN
      should_lock := true;
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD."role" = 'ADMIN' THEN
      should_lock := true;
    END IF;
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW."role" = 'ADMIN' THEN
      should_lock := true;
    END IF;
  END IF;

  IF should_lock THEN
    PERFORM pg_advisory_xact_lock(hashtext('basyta.admin_location_permission_coordination'), 1);
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION basyta_acquire_admin_location_perm_truncate_lock()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('basyta.admin_location_permission_coordination'), 1);
  RETURN NULL;
END;
$$;

-- Defense-in-depth: revoke TRUNCATE from PUBLIC (protects non-owner runtime roles)
REVOKE TRUNCATE ON TABLE
  "public"."admin_role_permissions",
  "public"."users",
  "public"."admin_roles",
  "public"."admin_permissions"
FROM PUBLIC;

-- Statement-level BEFORE TRUNCATE triggers cover owner/superuser TRUNCATE bypass
CREATE TRIGGER trg_admin_role_permissions_truncate_coord_lock
  BEFORE TRUNCATE ON "public"."admin_role_permissions"
  FOR EACH STATEMENT
  EXECUTE FUNCTION basyta_acquire_admin_location_perm_truncate_lock();

CREATE TRIGGER trg_users_admin_truncate_coord_lock
  BEFORE TRUNCATE ON "public"."users"
  FOR EACH STATEMENT
  EXECUTE FUNCTION basyta_acquire_admin_location_perm_truncate_lock();

CREATE TRIGGER trg_admin_roles_truncate_coord_lock
  BEFORE TRUNCATE ON "public"."admin_roles"
  FOR EACH STATEMENT
  EXECUTE FUNCTION basyta_acquire_admin_location_perm_truncate_lock();

CREATE TRIGGER trg_admin_permissions_truncate_coord_lock
  BEFORE TRUNCATE ON "public"."admin_permissions"
  FOR EACH STATEMENT
  EXECUTE FUNCTION basyta_acquire_admin_location_perm_truncate_lock();
