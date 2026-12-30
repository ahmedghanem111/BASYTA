-- Phase 11.3.3.3: Shared transaction-scoped advisory lock coordination for
-- admin location permission mutations (admin_role_permissions, users, admin_roles, admin_permissions).
-- Lock identity: (hashtext('basyta.admin_location_permission_coordination'), 1)
-- Mutators acquire EXCLUSIVE lock via BEFORE triggers; broadcasters/subscribers acquire SHARE lock.

CREATE OR REPLACE FUNCTION basyta_acquire_admin_location_perm_exclusive_lock()
RETURNS TRIGGER
LANGUAGE plpgsql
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
AS $$
BEGIN
  IF (TG_OP = 'UPDATE' AND (OLD."role" = 'ADMIN' OR NEW."role" = 'ADMIN'))
     OR (TG_OP = 'DELETE' AND OLD."role" = 'ADMIN')
     OR (TG_OP = 'INSERT' AND NEW."role" = 'ADMIN') THEN
    PERFORM pg_advisory_xact_lock(hashtext('basyta.admin_location_permission_coordination'), 1);
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_admin_role_permissions_coord_lock
  BEFORE INSERT OR UPDATE OR DELETE ON "admin_role_permissions"
  FOR EACH ROW
  EXECUTE FUNCTION basyta_acquire_admin_location_perm_exclusive_lock();

CREATE TRIGGER trg_users_admin_coord_lock
  BEFORE INSERT OR UPDATE OF "admin_role_id", "status", "role" OR DELETE ON "users"
  FOR EACH ROW
  EXECUTE FUNCTION basyta_acquire_admin_user_perm_exclusive_lock();

CREATE TRIGGER trg_admin_roles_coord_lock
  BEFORE DELETE OR UPDATE ON "admin_roles"
  FOR EACH ROW
  EXECUTE FUNCTION basyta_acquire_admin_location_perm_exclusive_lock();

CREATE TRIGGER trg_admin_permissions_coord_lock
  BEFORE DELETE OR UPDATE ON "admin_permissions"
  FOR EACH ROW
  EXECUTE FUNCTION basyta_acquire_admin_location_perm_exclusive_lock();
