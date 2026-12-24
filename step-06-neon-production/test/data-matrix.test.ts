import { env } from "cloudflare:workers";
import type { Client } from "pg";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { forTenant } from "../src/db.ts";
import { callerOf, connect, EXAMPLE_CALLS, NO_SALES, twoCompanies } from "./companies.ts";
import { callTool, listTools, useToken } from "./helpers.ts";
import type { Person } from "./sign-in.ts";

/*
 * The data matrix: act as one company, and try to reach the other's rows through every table and
 * every tool. It runs as the connector role, exactly as the live server does.
 * The tables and tools are read from the database and the server, so a new one is tested too.
 */

let sana: Person;
let bilal: Person;
let tables: string[];
beforeAll(async () => {
	({ sana, bilal } = await twoCompanies());
	tables = await connect(async (db) =>
		(
			await db.query<{ name: string }>(`
				SELECT n.nspname || '.' || t.relname AS name FROM pg_class AS t JOIN pg_namespace AS n ON n.oid = t.relnamespace
				WHERE n.nspname IN ('public', 'staging') AND t.relkind IN ('r', 'p') AND t.relname <> 'schema_migrations' ORDER BY 1`)
		).rows.map((row) => row.name),
	);
});

const setCompany = (db: Client, orgId: string) => db.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
const asConnector = <T>(work: (db: Client) => Promise<T>) => connect(work, env.HYPERDRIVE.connectionString);

describe("every table", () => {
	it("has forced row-level security, with the company in both halves of its only policy", async () => {
		const rule = "(org_id = current_setting('app.tenant_id'::text, true))";
		const found = await connect((db) =>
			db.query(`
				SELECT n.nspname || '.' || t.relname AS name, t.relrowsecurity AND t.relforcerowsecurity AS forced,
					(SELECT json_agg(json_build_object('command', p.polcmd, 'using', pg_get_expr(p.polqual, t.oid), 'check', pg_get_expr(p.polwithcheck, t.oid)))
						FROM pg_policy AS p WHERE p.polrelid = t.oid) AS policies
				FROM pg_class AS t JOIN pg_namespace AS n ON n.oid = t.relnamespace
				WHERE n.nspname || '.' || t.relname = ANY($1) ORDER BY 1`, [tables]),
		);
		expect(tables).toHaveLength(6);
		expect(found.rows).toEqual(tables.map((name) => ({ name, forced: true, policies: [{ command: "*", using: rule, check: rule }] })));
	});

	it("shows no rows when no company is set", async () => {
		await asConnector(async (db) => {
			for (const table of tables) expect((await db.query(`SELECT 1 FROM ${table} LIMIT 1`)).rowCount, table).toBe(0);
		});
	});

	it("shows each company its own rows and no others, with no filter in the query", async () => {
		for (const person of [sana, bilal]) {
			await forTenant(callerOf(person), async (db) => {
				for (const table of tables) {
					const { rows } = await db.query<{ org_id: string }>(`SELECT DISTINCT org_id FROM ${table}`);
					expect(rows, table).toEqual([{ org_id: person.orgId }]);
				}
			});
		}
	});

	it("refuses to write a row for another company", async () => {
		const writes = {
			orders: "INSERT INTO orders (org_id, order_no, customer_id, order_date) VALUES ($1, 'STOLEN', 1, '2026-11-06')",
			order_items: "INSERT INTO order_items (org_id, order_id, product_id, quantity, unit_price) VALUES ($1, 1, 1, 1, 1)",
		};
		for (const [table, sql] of Object.entries(writes)) {
			await expect(forTenant(callerOf(sana), (db) => db.query(sql, [bilal.orgId]), "write"), table).rejects.toThrow(/row-level security policy/);
		}
	});

	it("won't let an order point at another company's customer", async () => {
		// Customer 999 exists only for Sana. Bilal's order may not use it.
		await connect((db) => db.query("INSERT INTO customers (org_id, customer_id, name, email, city) VALUES ($1, 999, 'Only Sana', 'only@example.com', 'Multan')", [sana.orgId]));
		const sql = "INSERT INTO orders (org_id, order_no, customer_id, order_date) VALUES ($1, 'B-9', 999, '2026-11-06')";
		await expect(forTenant(callerOf(bilal), (db) => db.query(sql, [bilal.orgId]), "write")).rejects.toThrow(/foreign key/);
	});

	it("can't be changed, deleted from or emptied by the server's role", async () => {
		await asConnector(async (db) => {
			await setCompany(db, sana.orgId);
			for (const table of tables) {
				for (const sql of [`UPDATE ${table} SET org_id = org_id`, `DELETE FROM ${table}`, `TRUNCATE ${table}`]) {
					await expect(db.query(sql), sql).rejects.toThrow(/permission denied/);
				}
			}
		});
	});
});

describe("ways around the policies", () => {
	it("are closed: no SECURITY DEFINER function, owner's view or materialized view is in reach", async () => {
		const { rows } = await asConnector((db) =>
			db.query(`
				SELECT p.oid::regprocedure::text AS way FROM pg_proc AS p JOIN pg_namespace AS n ON n.oid = p.pronamespace
				WHERE p.prosecdef AND n.nspname IN ('public', 'staging') AND has_function_privilege(current_user, p.oid, 'EXECUTE')
				UNION ALL
				SELECT t.oid::regclass::text FROM pg_class AS t JOIN pg_namespace AS n ON n.oid = t.relnamespace
				WHERE n.nspname IN ('public', 'staging') AND has_table_privilege(current_user, t.oid, 'SELECT')
					AND (t.relkind = 'm' OR (t.relkind = 'v' AND NOT coalesce(t.reloptions::text[] && ARRAY['security_invoker=true', 'security_invoker=on'], false)))`),
		);
		expect(rows).toEqual([]);
	});
});

describe("one shared connection", () => {
	it("forgets the company at the end of each transaction", async () => {
		await asConnector(async (db) => {
			for (let i = 0; i < 20; i++) {
				const person = i % 2 ? sana : bilal;
				await db.query("BEGIN");
				await setCompany(db, person.orgId);
				expect((await db.query("SELECT DISTINCT org_id FROM orders")).rows).toEqual([{ org_id: person.orgId }]);
				await db.query("COMMIT");
				expect((await db.query("SELECT 1 FROM orders LIMIT 1")).rowCount).toBe(0);
			}
		});
	});
});

describe("every tool", () => {
	// Words that appear in only one company's sales.
	const SANA_ONLY = /Karachi|Lahore|Basmati|Black Tea|SO-10\d\d|Groceries/;
	const BILAL_ONLY = /Bilal's Buyer|Dried Fish|Gwadar|B-1\b/;

	it("has an example call here", async () => {
		useToken(sana.token);
		expect((await listTools()).map((t) => t.name).sort()).toEqual([...Object.keys(EXAMPLE_CALLS), ...NO_SALES].sort());
	});

	it("answers with the caller's own rows and nothing of the other company's", async () => {
		for (const [person, own, other] of [
			[sana, SANA_ONLY, BILAL_ONLY],
			[bilal, BILAL_ONLY, SANA_ONLY],
		] as const) {
			useToken(person.token);
			for (const [tool, calls] of Object.entries(EXAMPLE_CALLS)) {
				const replies = await Promise.all(calls.map((args) => callTool(tool, args)));
				// The caller's own words come back in a refusal, so take them out before looking for a leak.
				const text = replies.map((reply, i) => withoutInput(JSON.stringify(reply), calls[i]!)).join("\n");
				expect(text, `${tool} should show ${person.orgId} its own rows`).toMatch(own);
				expect(text, `${tool} leaks to ${person.orgId}`).not.toMatch(other);
			}
		}
	});

	it("gives the same reply for a name nobody has and a name another company has", async () => {
		useToken(bilal.token);
		const reply = async (customer: string, product: string) => {
			const result = await callTool("create_order", { customer, items: [{ product, quantity: 1 }] });
			return JSON.stringify(result.result).replaceAll(customer, "X").replaceAll(product, "Y");
		};
		expect(await reply("Karachi Foods", "Dried Fish")).toBe(await reply("Nobody At All", "Dried Fish"));
		expect(await reply("Bilal's Buyer", "Black Tea 900g")).toBe(await reply("Bilal's Buyer", "Nothing At All"));
	});

	it("keeps callers apart when both companies ask at the same moment", async () => {
		const totals = await Promise.all(
			Array.from({ length: 20 }, (_, i) =>
				forTenant(callerOf(i % 2 ? sana : bilal), async (db) => (await db.query<{ n: number }>("SELECT count(DISTINCT org_id)::int AS n, min(org_id) AS org FROM orders")).rows[0]),
			),
		);
		totals.forEach((row, i) => expect(row).toEqual({ n: 1, org: (i % 2 ? sana : bilal).orgId }));
	});
});

function withoutInput(text: string, args: Record<string, unknown>): string {
	const { customer, items } = args as { customer?: string; items?: { product: string }[] };
	const spoken = [customer, ...(items ?? []).map((item) => item.product)].filter((word) => word !== undefined);
	return spoken.reduce((rest, word) => rest.replaceAll(`not found: \\"${word}\\"`, "not found"), text);
}
