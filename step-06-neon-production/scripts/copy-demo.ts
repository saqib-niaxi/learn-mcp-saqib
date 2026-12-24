import type { Client } from "pg";

// Parents before children, because a foreign key needs the row it points to.
const TABLES = {
	"staging.flat_sales":
		"row_no, order_no, order_date, customer_name, customer_email, customer_city, product_name, category, unit_price, quantity",
	customers: "customer_id, name, email, city",
	categories: "category_id, name",
	products: "product_id, category_id, name, list_price",
	orders: "order_id, order_no, customer_id, order_date",
	order_items: "order_id, product_id, quantity, unit_price",
};
const DEMO = "org_demo";

/**
 * Copies the demo company's sales into another company, all or nothing.
 * Returns false, and changes nothing, if that company already has customers.
 *
 * It sets the company as the server does, so it also works for a role that row-level security holds.
 * One company is set at a time, so it reads as the demo company, then writes as the other one.
 */
export async function copyDemoCompany(client: Client, orgId: string): Promise<boolean> {
	const actAs = (company: string) => client.query("SELECT set_config('app.tenant_id', $1, true)", [company]);
	await client.query("BEGIN");
	try {
		await actAs(orgId);
		const existing = await client.query("SELECT 1 FROM customers WHERE org_id = $1 LIMIT 1", [orgId]);
		if (!existing.rowCount) {
			for (const [table, columns] of Object.entries(TABLES)) {
				// The table and column names come from the list above; the company and the rows are parameters.
				// The other IDs can stay the same, because every key also includes the company.
				await actAs(DEMO);
				const { rows } = await client.query<{ data: string }>(
					`SELECT coalesce(json_agg(t), '[]')::text AS data FROM (SELECT ${columns} FROM ${table} WHERE org_id = $1) AS t`,
					[DEMO],
				);
				await actAs(orgId);
				await client.query(
					`INSERT INTO ${table} (org_id, ${columns}) SELECT $1, ${columns} FROM json_populate_recordset(NULL::${table}, $2::json)`,
					[orgId, rows[0]!.data],
				);
			}
		}
		await client.query("COMMIT");
		return !existing.rowCount;
	} catch (error) {
		await client.query("ROLLBACK");
		throw error;
	}
}
