-- The role the server signs in with. It can read the sales and add rows, and nothing else.
-- Made here in SQL, not in the Neon console, because a console role gets BYPASSRLS, which skips
-- every row-level security policy.
--
-- It has no password yet, so nobody can sign in with it. scripts/connector-password.ts sets one,
-- because a password must never be in a file that Git keeps.

-- A role belongs to the whole Neon branch, not to one database, so it may already exist here
-- (each test run makes its own database on the practice branch).
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'connector') THEN
		CREATE ROLE connector LOGIN NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
	END IF;
END
$$;

GRANT USAGE ON SCHEMA public, staging TO connector;
GRANT SELECT ON customers, categories, products, orders, order_items, staging.flat_sales TO connector;
-- Only what create_order writes. No tool changes or deletes a row, so there is no UPDATE or DELETE,
-- and no TRUNCATE, which row-level security would not stop.
GRANT INSERT ON orders, order_items TO connector;
