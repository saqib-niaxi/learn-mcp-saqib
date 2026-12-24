import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Caller } from "../caller.ts";
import { databaseErrorCode, forTenant } from "../db.ts";
import { createOrder, fromCursor, listOrders, OrderRefused } from "../sales/orders.ts";
import { GROUPING_NAMES, summarizeSales } from "../sales/summary.ts";
import { formatRow, readOnly, toolError, tryRead, UNAVAILABLE } from "./shared.ts";

const day = (offset = 0): string => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const from = z.iso.date().default("2000-01-01").describe("First day to include, as YYYY-MM-DD. Leave out for all history.");
const to = z.iso.date().optional().describe("Last day to include, as YYYY-MM-DD. Leave out for today.");
const name = z.string().trim().min(1).max(200);

export function registerOrderTools(server: McpServer, caller: Caller): void {
	server.registerTool(
		"list_orders",
		{
			title: "List orders",
			description:
				"List the signed-in user's own company's orders, newest first, one page at a time. Use it to browse or find single orders, by date, customer or product. For the next page, call it again with the same filters and the nextCursor you were given. For totals use get_sales_summary: don't page through orders to add them up. Money is in Pakistani rupees (PKR).",
			inputSchema: z.object({
				from,
				to,
				customer: name.optional().describe("Only orders from customers whose name contains this text."),
				product: name.optional().describe("Only orders that include a product whose name contains this text."),
				limit: z.number().int().min(1).max(50).default(10).describe("Orders per page, 1 to 50. Default 10."),
				cursor: z.string().max(200).optional().describe("nextCursor from the previous page. Leave out for the first page."),
			}),
			outputSchema: z.object({
				currency: z.literal("PKR"),
				orders: z.array(
					z.object({
						orderNo: z.string(),
						orderDate: z.string(),
						customer: z.string(),
						products: z.number().int().describe("How many different products are in the order."),
						total: z.number(),
					}),
				),
				nextCursor: z.string().nullable().describe("Pass this as cursor to get the next page, or null if this is the last page."),
			}),
			annotations: { title: "List orders", ...readOnly },
		},
		async ({ from, to: requestedTo, customer, product, limit, cursor }) => {
			const to = requestedTo ?? day();
			if (from > to) return toolError(`The first day (${from}) is after the last day (${to}). Swap them and try again.`);
			const after = cursor ? fromCursor(cursor) : null;
			if (cursor && !after) return toolError("That cursor is not valid. Use nextCursor exactly as you received it, or leave it out to start from the first page.");

			const page = await tryRead(caller, (db) => listOrders(db, caller.orgId, { from, to, customer, product }, after, limit));
			if (!page) return toolError(UNAVAILABLE);
			const lines =
				page.orders.length === 0
					? ["No orders match. Try a longer period or a shorter name."]
					: [
							`${page.orders.length} orders, newest first, in PKR:`,
							...page.orders.map((o) => `- ${o.orderNo} | ${o.orderDate} | ${o.customer} | products: ${o.products} | total: ${o.total}`),
							page.nextCursor ? `(More orders exist. For the next page, use cursor ${page.nextCursor})` : "(This is the last page.)",
						];
			return { content: [{ type: "text", text: lines.join("\n") }], structuredContent: { currency: "PKR" as const, ...page } };
		},
	);

	server.registerTool(
		"get_sales_summary",
		{
			title: "Summarize sales",
			description:
				"Give the total sales of the signed-in user's own company for a period, split by month, product or customer. Use it for an overview or a report, and for any total. For other questions, such as cities, categories, price changes or quiet customers, use answer_business_question. For single orders use list_orders. Money is in Pakistani rupees (PKR).",
			inputSchema: z.object({
				groupBy: z.enum(GROUPING_NAMES).describe("month: oldest first. product and customer: highest revenue first."),
				from,
				to,
				limit: z.number().int().min(1).max(50).default(12).describe("How many groups to return, 1 to 50. Default 12."),
			}),
			outputSchema: z.object({
				groupBy: z.enum(GROUPING_NAMES),
				currency: z.literal("PKR"),
				period: z.object({ from: z.string(), to: z.string() }),
				total: z.object({ orders: z.number().int(), revenue: z.number() }).describe("The whole period, including groups not shown."),
				rows: z.array(z.record(z.string(), z.union([z.string(), z.number()]))),
				hasMore: z.boolean().describe("True if there are more groups. Raise limit to see them."),
			}),
			annotations: { title: "Summarize sales", ...readOnly },
		},
		async ({ groupBy, from, to: requestedTo, limit }) => {
			const to = requestedTo ?? day();
			if (from > to) return toolError(`The first day (${from}) is after the last day (${to}). Swap them and try again.`);
			const summary = await tryRead(caller, (db) => summarizeSales(db, caller.orgId, groupBy, { from, to }, limit));
			if (!summary) return toolError(UNAVAILABLE);
			const text = [
				`${from} to ${to}: ${summary.total.orders} orders, PKR ${summary.total.revenue} in total. By ${groupBy}:`,
				...summary.rows.map(formatRow),
				...(summary.hasMore ? ["(More groups exist. Raise limit to see them.)"] : []),
			].join("\n");
			return {
				content: [{ type: "text", text }],
				structuredContent: { groupBy, currency: "PKR" as const, period: { from, to }, ...summary },
			};
		},
	);

	server.registerTool(
		"create_order",
		{
			title: "Create an order",
			description:
				"Record a new sales order for the signed-in user's own company. It saves the order at once and can't be undone from here, so first check the customer, products and quantities with the user. Each call makes a new order, so never repeat a call that succeeded. Prices come from the company's price list: you can't set them. The customer and products must already exist.",
			inputSchema: z.object({
				customer: name.describe("The customer's full name or email, as the company has it."),
				items: z
					.array(
						z.object({
							product: name.describe("The product's full name, as the company has it."),
							quantity: z.number().int().min(1).max(10_000).describe("How many units, 1 to 10000."),
						}),
					)
					.min(1)
					.max(50)
					.describe("The products in the order, each one once. 1 to 50 lines."),
				orderDate: z.iso.date().optional().describe("The day of the sale, as YYYY-MM-DD. Leave out for today. It can't be in the future."),
			}),
			outputSchema: z.object({
				orderNo: z.string(),
				orderDate: z.string(),
				customer: z.string(),
				currency: z.literal("PKR"),
				items: z.array(z.object({ product: z.string(), quantity: z.number().int(), unitPrice: z.number(), amount: z.number() })),
				total: z.number(),
			}),
			// It adds a row and changes none, so it isn't destructive. Two calls make two orders, so it isn't idempotent.
			annotations: { title: "Create an order", readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		},
		async ({ customer, items, orderDate: requestedDate }) => {
			const orderDate = requestedDate ?? day();
			// This server's clock is in UTC. It may already be tomorrow where the user is.
			if (orderDate > day(1)) return toolError(`The order date (${orderDate}) is in the future. Nothing was saved. Use today or an earlier day.`);
			const seen = items.map((item) => item.product.toLowerCase());
			const repeated = items.find((item, i) => seen.indexOf(item.product.toLowerCase()) !== i);
			if (repeated) return toolError(`"${repeated.product}" is in the order twice. Nothing was saved. Put it on one line with the full quantity.`);

			try {
				const saved = await forTenant(caller, (db) => createOrder(db, caller, { customer, items, orderDate }), "write");
				const text = [
					`Saved order ${saved.orderNo} for ${saved.customer} on ${saved.orderDate}, in PKR:`,
					...saved.items.map((i) => `- ${i.product}: ${i.quantity} x ${i.unitPrice} = ${i.amount}`),
					`Total: ${saved.total}`,
				].join("\n");
				return { content: [{ type: "text", text }], structuredContent: { currency: "PKR" as const, ...saved } };
			} catch (error) {
				if (error instanceof OrderRefused) return toolError(error.message);
				console.error("create_order failed:", databaseErrorCode(error));
				// If the connection dropped while saving, the order may exist, so a blind retry could save it twice.
				return toolError("The order could not be confirmed. Before trying again, use list_orders to check whether it was saved.");
			}
		},
	);
}
