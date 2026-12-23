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

/**
 * Copies the demo company's sales into another company, all or nothing.
 * Returns false, and changes nothing, if that company already has customers.
 */
export async function copyDemoCompany(client: Client, orgId: string): Promise<boolean> {
	await client.query("BEGIN");
	try {
		const existing = await client.query("SELECT 1 FROM customers WHERE org_id = $1 LIMIT 1", [orgId]);
		if (!existing.rowCount) {
			for (const [table, columns] of Object.entries(TABLES)) {
				// The table and column names come from the list above; only the company ID is a parameter.
				// The other IDs can stay the same, because every key also includes the company.
				await client.query(
					`INSERT INTO ${table} (org_id, ${columns}) SELECT $1, ${columns} FROM ${table} WHERE org_id = 'org_demo'`,
					[orgId],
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
