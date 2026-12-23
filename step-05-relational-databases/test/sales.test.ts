import { env } from "cloudflare:workers";
import { Client } from "pg";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { copyDemoCompany } from "../scripts/copy-demo.ts";
import { readDatabase } from "../src/db.ts";
import { callTool, listTools, useToken } from "./helpers.ts";
import { addMember, connectTo, type Person, signUp } from "./sign-in.ts";

/** Opens an ordinary (not read-only) connection, for test setup and for trying to break the rules. */
async function withOwner<T>(work: (db: Client) => Promise<T>): Promise<T> {
	const db = new Client({ connectionString: env.DATABASE_URL });
	db.on("error", () => {});
	await db.connect();
	try {
		return await work(db);
	} finally {
		await db.end();
	}
}

const ask = async (args: Record<string, unknown>) => {
	const reply = await callTool("answer_business_question", args);
	return reply.result?.structuredContent?.rows as Record<string, string | number>[];
};

let sana: Person; // has the demo sales
let bilal: Person; // has one sale of his own

beforeAll(async () => {
	[sana, bilal] = await Promise.all([signUp("Sana"), signUp("Bilal")]);
	await withOwner(async (db) => {
		await copyDemoCompany(db, sana.orgId);
		await db.query("INSERT INTO customers (org_id, customer_id, name, email, city) VALUES ($1, 1, 'Bilal''s Buyer', 'buyer@example.com', 'Gwadar')", [bilal.orgId]);
		await db.query("INSERT INTO categories (org_id, category_id, name) VALUES ($1, 1, 'Fish')", [bilal.orgId]);
		await db.query("INSERT INTO products (org_id, product_id, category_id, name, list_price) VALUES ($1, 1, 1, 'Dried Fish', 500)", [bilal.orgId]);
		await db.query("INSERT INTO orders (org_id, order_id, order_no, customer_id, order_date) VALUES ($1, 1, 'B-1', 1, '2026-11-05')", [bilal.orgId]);
		await db.query("INSERT INTO order_items (org_id, order_id, product_id, quantity, unit_price) VALUES ($1, 1, 1, 2, 500)", [bilal.orgId]);
	});
});

describe("the tools", () => {
	it("are the three sales tools and the company tool, all read-only, and none takes SQL", async () => {
		useToken(sana.token);
		const tools = (await listTools()) as { name: string; annotations?: Record<string, unknown>; inputSchema?: { properties?: object } }[];
		expect(tools.map((t) => t.name).sort()).toEqual(["answer_business_question", "compare_designs", "describe_schema", "list_company_members"]);
		expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
		expect(tools.flatMap((t) => Object.keys(t.inputSchema?.properties ?? {})).filter((k) => /sql|query/i.test(k))).toEqual([]);
	});

	it("describe_schema returns the live tables with their keys", async () => {
		useToken(sana.token);
		const reply = await callTool("describe_schema", {});
		const tables = reply.result?.structuredContent?.tables as { name: string; purpose: string; keys: string[] }[];
		expect(tables.map((t) => t.name)).toEqual(["categories", "customers", "order_items", "orders", "products", "staging.flat_sales"]);
		expect(tables.every((t) => t.purpose !== "")).toBe(true);
		expect(tables.find((t) => t.name === "orders")?.keys).toContain(
			"FOREIGN KEY (org_id, customer_id) REFERENCES customers(org_id, customer_id)",
		);
	});
});

describe("answer_business_question", () => {
	it("matches totals worked out from the spreadsheet in plain TypeScript, not SQL", async () => {
		const { rows } = await readDatabase((db) =>
			db.query<Record<string, string>>(
				"SELECT order_date::text, customer_name, product_name, unit_price, quantity FROM staging.flat_sales WHERE org_id = $1",
				[sana.orgId],
			),
		);
		const byMonth = new Map<string, number>();
		const byCustomer = new Map<string, number>();
		const byProduct = new Map<string, number>();
		const add = (totals: Map<string, number>, key: string, amount: number) => totals.set(key, (totals.get(key) ?? 0) + amount);
		for (const row of rows) {
			const quantities = row.quantity!.split("; ");
			const products = row.product_name!.split("; ");
			row.unit_price!.split("; ").forEach((price, i) => {
				const amount = Number(price) * Number(quantities[i]);
				add(byMonth, row.order_date!.slice(0, 7), amount);
				add(byCustomer, row.customer_name!, amount);
				add(byProduct, products[i]!, amount);
			});
		}
		useToken(sana.token);
		const period = { to: "2026-12-31", limit: 50 };
		const totals = (answer: Record<string, string | number>[], key: string) => new Map(answer.map((r) => [r[key], r.revenue]));
		expect(totals(await ask({ question: "monthly_revenue", ...period }), "month")).toEqual(byMonth);
		expect(totals(await ask({ question: "best_customers", ...period }), "customer")).toEqual(byCustomer);
		expect(totals(await ask({ question: "top_products", ...period }), "product")).toEqual(byProduct);
	});

	it("answers all ten questions", async () => {
		useToken(sana.token);
		const tools = (await listTools()) as unknown as { name: string; inputSchema: { properties: { question?: { enum: string[] } } } }[];
		const questions = tools.find((t) => t.name === "answer_business_question")!.inputSchema.properties.question!.enum;
		expect(questions).toHaveLength(10);
		const answers = await Promise.all(questions.map((question) => ask({ question, to: "2026-12-31" })));
		answers.forEach((rows, i) => expect(rows?.length, questions[i]).toBeGreaterThan(0));
	});

	it("includes both ends of the period, and says when there is more", async () => {
		useToken(sana.token);
		const months = await ask({ question: "monthly_revenue", from: "2026-11-01", to: "2026-11-30" });
		expect(months.map((m) => m.month)).toEqual(["2026-11"]);
		const reply = await callTool("answer_business_question", { question: "top_products", to: "2026-12-31", limit: 3 });
		expect(reply.result?.structuredContent).toMatchObject({ hasMore: true });
		expect((reply.result?.structuredContent?.rows as unknown[]).length).toBe(3);
	});

	it("refuses a made-up question, a bad date and a backwards period", async () => {
		useToken(sana.token);
		for (const args of [
			{ question: "SELECT * FROM customers" },
			{ question: "top_products", from: "2026-02-31" },
			{ question: "top_products", from: "2026-05-01", to: "2026-04-01" },
		]) {
			const reply = await callTool("answer_business_question", args);
			expect(reply.error !== undefined || reply.result?.isError === true).toBe(true);
		}
	});
});

describe("compare_designs", () => {
	it("shows why the spreadsheet gave one customer two cities", async () => {
		useToken(sana.token);
		const reply = await callTool("compare_designs", { question: "customers_per_city" });
		expect(reply.result?.structuredContent).toMatchObject({
			// Karachi Foods moved to Lahore, and the spreadsheet counts it in both.
			differences: [{ label: "Karachi", spreadsheet: 2, normalized: 1 }],
			anomalies: {
				customersWithSeveralCities: [{ customer: "Karachi Foods", cities: ["Karachi", "Lahore"], cityInNormalizedDesign: "Lahore" }],
				customersLostIfOneOrderIsDeleted: ["Quetta Dry Fruits"],
			},
		});
		const anomalies = reply.result?.structuredContent?.anomalies as { rowsWithSeveralProducts: unknown[] };
		expect(anomalies.rowsWithSeveralProducts).toHaveLength(3);
	});

	it("answers the revenue questions too", async () => {
		useToken(sana.token);
		for (const question of ["revenue_by_city", "revenue_by_product"]) {
			const reply = await callTool("compare_designs", { question });
			expect((reply.result?.structuredContent?.differences as unknown[]).length).toBeGreaterThan(0);
		}
	});
});

describe("companies stay apart", () => {
	it("shows each person only their own company's sales, in every tool that returns data", async () => {
		useToken(bilal.token);
		expect(await ask({ question: "best_customers", to: "2026-12-31" })).toEqual([{ customer: "Bilal's Buyer", city: "Gwadar", orders: 1, revenue: 1000 }]);
		expect(JSON.stringify(await callTool("compare_designs", { question: "customers_per_city" }))).not.toContain("Karachi");
		useToken(sana.token);
		expect(JSON.stringify(await ask({ question: "best_customers", to: "2026-12-31" }))).not.toContain("Bilal");
	});

	it("follows the company chosen at sign-in, not the person", async () => {
		await addMember(sana.orgId, bilal.userId, "member");
		useToken(await connectTo(bilal, sana.orgId));
		expect(JSON.stringify(await ask({ question: "best_customers", to: "2026-12-31" }))).not.toContain("Bilal");
	});

	it("ignores a company ID sent as a tool argument", async () => {
		useToken(bilal.token);
		expect(await ask({ question: "best_customers", to: "2026-12-31", orgId: sana.orgId, org_id: sana.orgId })).toHaveLength(1);
	});

	it("won't let one company's order point at another company's customer", async () => {
		await expect(
			withOwner((db) =>
				// Customer 2 exists for Sana, but not for Bilal.
				db.query("INSERT INTO orders (org_id, order_no, customer_id, order_date) VALUES ($1, 'B-2', 2, '2026-11-06')", [bilal.orgId]),
			),
		).rejects.toThrow(/foreign key/);
	});
});

describe("the database's own rules", () => {
	it("refuses any change through the server's connection", async () => {
		await expect(readDatabase((db) => db.query("DELETE FROM order_items"))).rejects.toThrow(/read-only transaction/);
	});

	it("refuses a quantity below one, a repeated email, and deleting a customer who has orders", async () => {
		await withOwner(async (db) => {
			await expect(db.query("UPDATE order_items SET quantity = -3 WHERE org_id = $1", [bilal.orgId])).rejects.toThrow(/check constraint/);
			await expect(
				db.query("INSERT INTO customers (org_id, name, email, city) VALUES ($1, 'Copy', 'buyer@example.com', 'Gwadar')", [bilal.orgId]),
			).rejects.toThrow(/unique constraint/);
			await expect(db.query("DELETE FROM customers WHERE org_id = $1", [bilal.orgId])).rejects.toThrow(/foreign key/);
		});
	});

	it("keeps a quote in a value as data, because values travel as parameters", async () => {
		const name = "O'Brien'; DROP TABLE customers; --";
		const { rows } = await readDatabase((db) => db.query("SELECT $1::text AS name", [name]));
		expect(rows[0].name).toBe(name);
	});
});
