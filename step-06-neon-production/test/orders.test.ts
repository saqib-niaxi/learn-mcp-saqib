import { beforeAll, describe, expect, it } from "vite-plus/test";
import { forTenant } from "../src/db.ts";
import { createOrder } from "../src/sales/orders.ts";
import { callerOf, connect, twoCompanies } from "./companies.ts";
import { callTool, listTools, useToken } from "./helpers.ts";
import type { Person } from "./sign-in.ts";

let sana: Person;
let bilal: Person;
beforeAll(async () => {
	({ sana, bilal } = await twoCompanies());
});

interface Listed {
	orders: { orderNo: string; orderDate: string; customer: string; products: number; total: number }[];
	nextCursor: string | null;
}
const list = async (args: Record<string, unknown>) => (await callTool("list_orders", args)).result?.structuredContent as unknown as Listed;
const textOf = async (tool: string, args: Record<string, unknown>) => {
	const reply = await callTool(tool, args);
	return { refused: reply.error !== undefined || reply.result?.isError === true, text: reply.result?.content[0]?.text ?? reply.error?.message ?? "" };
};
const countOrders = async (orgId: string) =>
	connect(async (db) => (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM orders WHERE org_id = $1", [orgId])).rows[0]!.n);

describe("list_orders", () => {
	it("pages through every order once, newest first", async () => {
		useToken(sana.token);
		const all: Listed["orders"] = [];
		let cursor: string | null = null;
		do {
			const page: Listed = await list({ to: "2026-12-31", limit: 50, ...(cursor ? { cursor } : {}) });
			all.push(...page.orders);
			cursor = page.nextCursor;
		} while (cursor);
		expect(all).toHaveLength(120);
		expect(new Set(all.map((o) => o.orderNo)).size).toBe(120);
		expect(all.map((o) => o.orderDate)).toEqual(all.map((o) => o.orderDate).sort().reverse());
		// The known total of the demo sales, worked out in step 5 from the spreadsheet.
		expect(all.reduce((sum, o) => sum + o.total, 0)).toBe(1_792_500);
	});

	it("filters by date, customer and product, and treats % as plain text", async () => {
		useToken(sana.token);
		const november = await list({ from: "2026-11-01", to: "2026-11-30", limit: 50 });
		expect(november.orders.length).toBeGreaterThan(0);
		expect(november.orders.every((o) => o.orderDate.startsWith("2026-11"))).toBe(true);
		const karachi = await list({ customer: "karachi", limit: 50 });
		expect(new Set(karachi.orders.map((o) => o.customer))).toEqual(new Set(["Karachi Foods"]));
		const tea = await list({ product: "black tea", to: "2026-12-31", limit: 50 });
		expect(tea.orders.length).toBeGreaterThan(0);
		expect(tea.orders.length).toBeLessThan(50);
		expect((await list({ customer: "%" })).orders).toEqual([]);
	});

	it("refuses a made-up cursor and a backwards period", async () => {
		useToken(sana.token);
		expect(await textOf("list_orders", { cursor: "nonsense" })).toMatchObject({ refused: true, text: expect.stringContaining("cursor is not valid") });
		expect((await textOf("list_orders", { from: "2026-05-01", to: "2026-04-01" })).refused).toBe(true);
	});
});

describe("get_sales_summary", () => {
	it("gives the same total however it is split", async () => {
		useToken(sana.token);
		for (const groupBy of ["month", "product", "customer"]) {
			const reply = await callTool("get_sales_summary", { groupBy, to: "2026-12-31", limit: 50 });
			const summary = reply.result?.structuredContent as { total: object; rows: { revenue: number }[]; hasMore: boolean };
			expect(summary.total).toEqual({ orders: 120, revenue: 1_792_500 });
			expect(summary.rows.reduce((sum, row) => sum + row.revenue, 0)).toBe(1_792_500);
			expect(summary.hasMore).toBe(false);
		}
	});

	it("still gives the whole total when it shows only some groups", async () => {
		useToken(sana.token);
		const reply = await callTool("get_sales_summary", { groupBy: "product", to: "2026-12-31", limit: 2 });
		expect(reply.result?.structuredContent).toMatchObject({ total: { orders: 120, revenue: 1_792_500 }, hasMore: true });
	});
});

// These use Bilal's company, so the totals above stay as they are.
describe("create_order", () => {
	it("saves the order with today's list price and who recorded it, and list_orders shows it", async () => {
		useToken(bilal.token);
		const reply = await callTool("create_order", { customer: "bilal's buyer", items: [{ product: "dried fish", quantity: 3 }], orderDate: "2026-12-01" });
		expect(reply.result?.structuredContent).toEqual({
			orderNo: "SO-1001",
			orderDate: "2026-12-01",
			customer: "Bilal's Buyer",
			currency: "PKR",
			items: [{ product: "Dried Fish", quantity: 3, unitPrice: 500, amount: 1500 }],
			total: 1500,
		});
		expect((await list({ from: "2026-12-01", to: "2026-12-01" })).orders).toMatchObject([{ orderNo: "SO-1001", total: 1500 }]);
		const { rows } = await connect((db) => db.query("SELECT created_by FROM orders WHERE org_id = $1 AND order_no = 'SO-1001'", [bilal.orgId]));
		expect(rows).toEqual([{ created_by: bilal.userId }]);
	});

	it("gives orders saved at the same moment different numbers", async () => {
		useToken(bilal.token);
		const order = { customer: "Bilal's Buyer", items: [{ product: "Dried Fish", quantity: 1 }], orderDate: "2026-12-02" };
		const replies = await Promise.all([1, 2, 3, 4].map(() => callTool("create_order", order)));
		expect(new Set(replies.map((r) => r.result?.structuredContent?.orderNo)).size).toBe(4);
	});

	it("explains what to fix when it refuses, and saves nothing", async () => {
		useToken(bilal.token);
		const before = await countOrders(bilal.orgId);
		const good = { customer: "Bilal's Buyer", items: [{ product: "Dried Fish", quantity: 1 }] };
		const cases: [Record<string, unknown>, string][] = [
			[{ ...good, customer: "Nobody" }, "Known customers: Bilal's Buyer"],
			[{ ...good, items: [{ product: "Gold", quantity: 1 }] }, "Known products: Dried Fish"],
			[{ ...good, items: [...good.items, { product: "DRIED FISH", quantity: 2 }] }, "twice"],
			[{ ...good, orderDate: "2099-01-01" }, "in the future"],
			[{ ...good, items: [] }, ""],
			[{ ...good, items: [{ product: "Dried Fish", quantity: 0 }] }, ""],
			[{ ...good, items: [{ product: "Dried Fish", quantity: 1.5 }] }, ""],
		];
		for (const [args, expected] of cases) {
			const { refused, text } = await textOf("create_order", args);
			expect(refused, JSON.stringify(args)).toBe(true);
			expect(text).toContain(expected);
		}
		expect(await countOrders(bilal.orgId)).toBe(before);
	});

	it("keeps no order when something fails after it was written", async () => {
		const before = await countOrders(bilal.orgId);
		await expect(
			forTenant(
				callerOf(bilal),
				async (db) => {
					await createOrder(db, callerOf(bilal), { customer: "Bilal's Buyer", items: [{ product: "Dried Fish", quantity: 1 }], orderDate: "2026-12-03" });
					throw new Error("the connection dropped");
				},
				"write",
			),
		).rejects.toThrow("the connection dropped");
		expect(await countOrders(bilal.orgId)).toBe(before);
	});

	it("tells the model it writes, and that a second call makes a second order", async () => {
		useToken(bilal.token);
		const tool = (await listTools()).find((t) => t.name === "create_order");
		expect(tool?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false });
	});
});
