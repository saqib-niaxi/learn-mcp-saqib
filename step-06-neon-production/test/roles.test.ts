import { describe, expect, it } from "vite-plus/test";
import { forTenant } from "../src/db.ts";

// These run through the server's own connection, so they check the role the server really uses.
const nobody = { userId: "none", orgId: "none", role: "member" as const };
const rows = async (sql: string) => (await forTenant(nobody, (db) => db.query<Record<string, unknown>>(sql))).rows;

describe("the connector role", () => {
	it("is what the server signs in as, and can't skip row-level security", async () => {
		expect(await rows("SELECT rolname, rolbypassrls, rolsuper, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = current_user")).toEqual([
			{ rolname: "connector", rolbypassrls: false, rolsuper: false, rolcreaterole: false, rolcreatedb: false },
		]);
	});

	it("belongs to no other role, so it can't borrow a stronger role's rights", async () => {
		expect(await rows("SELECT r.rolname FROM pg_auth_members AS m JOIN pg_roles AS r ON r.oid = m.roleid WHERE m.member = 'connector'::regrole")).toEqual([]);
	});

	it("can't create anything in either schema, and owns no table", async () => {
		expect(
			await rows("SELECT nspname FROM pg_namespace WHERE nspname IN ('public', 'staging') AND has_schema_privilege(current_user, oid, 'CREATE')"),
		).toEqual([]);
		expect(await rows("SELECT relname FROM pg_class WHERE relowner = 'connector'::regrole")).toEqual([]);
	});

	it("can read the sales tables, add orders, and do nothing more", async () => {
		const granted = await rows(`
			SELECT n.nspname || '.' || t.relname AS name, string_agg(p, ', ' ORDER BY p) AS rights
			FROM pg_class AS t JOIN pg_namespace AS n ON n.oid = t.relnamespace
			CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) AS p
			WHERE n.nspname IN ('public', 'staging') AND t.relkind IN ('r', 'v', 'm', 'p', 'f') AND has_table_privilege(current_user, t.oid, p)
			GROUP BY 1 ORDER BY 1`);
		expect(granted).toEqual([
			{ name: "public.categories", rights: "SELECT" },
			{ name: "public.customers", rights: "SELECT" },
			{ name: "public.order_items", rights: "INSERT, SELECT" },
			{ name: "public.orders", rights: "INSERT, SELECT" },
			{ name: "public.products", rights: "SELECT" },
			{ name: "staging.flat_sales", rights: "SELECT" },
		]);
	});
});
