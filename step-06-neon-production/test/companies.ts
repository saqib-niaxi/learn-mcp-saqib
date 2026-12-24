import { env } from "cloudflare:workers";
import { Client } from "pg";
import { copyDemoCompany } from "../scripts/copy-demo.ts";
import type { Caller } from "../src/caller.ts";
import { type Person, signUp } from "./sign-in.ts";

export const ownerUrl = (env as unknown as { TEST_OWNER_URL: string }).TEST_OWNER_URL;

/** Opens a connection, as the owner unless told otherwise, for test setup and for trying to break the rules. */
export async function connect<T>(work: (db: Client) => Promise<T>, url = ownerUrl): Promise<T> {
	const db = new Client({ connectionString: url });
	db.on("error", () => {});
	await db.connect();
	try {
		return await work(db);
	} finally {
		await db.end();
	}
}

export const callerOf = (person: Person): Caller => ({ userId: person.userId, orgId: person.orgId, role: "admin" });

/**
 * Two companies. Sana's has the demo sales. Bilal's has one sale, with names nobody else has, so
 * a test can tell at a glance whose rows it is looking at.
 */
export async function twoCompanies(): Promise<{ sana: Person; bilal: Person }> {
	const [sana, bilal] = await Promise.all([signUp("Sana"), signUp("Bilal")]);
	await connect(async (db) => {
		await copyDemoCompany(db, sana.orgId);
		await db.query("INSERT INTO customers (org_id, customer_id, name, email, city) VALUES ($1, 1, 'Bilal''s Buyer', 'buyer@example.com', 'Gwadar')", [bilal.orgId]);
		await db.query("INSERT INTO categories (org_id, category_id, name) VALUES ($1, 1, 'Fish')", [bilal.orgId]);
		await db.query("INSERT INTO products (org_id, product_id, category_id, name, list_price) VALUES ($1, 1, 1, 'Dried Fish', 500)", [bilal.orgId]);
		await db.query("INSERT INTO orders (org_id, order_id, order_no, customer_id, order_date) VALUES ($1, 1, 'B-1', 1, '2026-11-05')", [bilal.orgId]);
		await db.query("INSERT INTO order_items (org_id, order_id, product_id, quantity, unit_price) VALUES ($1, 1, 1, 2, 500)", [bilal.orgId]);
		await db.query(
			`INSERT INTO staging.flat_sales (org_id, row_no, order_no, order_date, customer_name, customer_email, customer_city, product_name, category, unit_price, quantity)
			VALUES ($1, 1, 'B-1', '2026-11-05', 'Bilal''s Buyer', 'buyer@example.com', 'Gwadar', 'Dried Fish', 'Fish', '500', '2')`,
			[bilal.orgId],
		);
	});
	return { sana, bilal };
}

/** One example call for every tool that reads or writes sales. A tool that is missing here fails the tests. */
export const EXAMPLE_CALLS: Record<string, Record<string, unknown>[]> = {
	answer_business_question: [
		"monthly_revenue", "top_products", "best_customers", "revenue_by_category", "revenue_by_city", "average_order_value",
		"largest_orders", "repeat_customers", "quiet_customers", "price_changes",
	].map((question) => ({ question, to: "2026-12-31", limit: 50 })),
	compare_designs: ["customers_per_city", "revenue_by_city", "revenue_by_product"].map((question) => ({ question })),
	list_orders: [{ to: "2026-12-31", limit: 50 }, { to: "2026-12-31", product: "i" }],
	get_sales_summary: ["month", "product", "customer"].map((groupBy) => ({ groupBy, to: "2026-12-31", limit: 50 })),
	// Refused on purpose: the reply lists the known names, which is where another company's could slip out.
	create_order: [
		{ customer: "Nobody At All", items: [{ product: "Dried Fish", quantity: 1 }] },
		{ customer: "Bilal's Buyer", items: [{ product: "Nothing At All", quantity: 1 }] },
		{ customer: "Karachi Foods", items: [{ product: "Nothing At All", quantity: 1 }] },
	],
};
/** Tools with no sales rows in them. */
export const NO_SALES = ["describe_schema", "list_company_members"];
