import type { Client } from "pg";
import { z } from "zod";
import type { Caller } from "../caller.ts";

/*
 * The queries behind list_orders and create_order. $1 is always the company from the verified token.
 * Row-level security would hide other companies' rows anyway; naming the company as well is the first lock.
 */

export interface OrderRow {
	orderNo: string;
	orderDate: string;
	customer: string;
	products: number;
	total: number;
}

export interface OrderFilters {
	from: string;
	to: string;
	customer?: string | undefined;
	product?: string | undefined;
}

/** Where the last page ended. The order ID settles which comes first when two orders share a date. */
interface Position {
	date: string;
	id: string;
}
const Position = z.object({ date: z.iso.date(), id: z.string().regex(/^\d{1,18}$/) });

const toCursor = (position: Position): string => btoa(JSON.stringify(position));

/** Reads a cursor back, or returns null if it isn't one of ours. It holds no company, so it opens nothing. */
export function fromCursor(cursor: string): Position | null {
	try {
		return Position.parse(JSON.parse(atob(cursor)));
	} catch {
		return null;
	}
}

export async function listOrders(
	db: Client,
	orgId: string,
	filters: OrderFilters,
	after: Position | null,
	limit: number,
): Promise<{ orders: OrderRow[]; nextCursor: string | null }> {
	// strpos looks for plain text, so a % or _ in a name is not treated as a wildcard.
	const { rows } = await db.query<OrderRow & { id: string }>(
		`WITH page AS (
			SELECT o.order_id, o.order_no, o.order_date, c.name AS customer
			FROM orders AS o
			JOIN customers AS c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
			WHERE o.org_id = $1 AND o.order_date BETWEEN $2::date AND $3::date
				AND ($4::text IS NULL OR strpos(lower(c.name), lower($4)) > 0)
				AND ($5::text IS NULL OR EXISTS (
					SELECT 1 FROM order_items AS i JOIN products AS p ON p.org_id = i.org_id AND p.product_id = i.product_id
					WHERE i.org_id = $1 AND i.order_id = o.order_id AND strpos(lower(p.name), lower($5)) > 0))
				AND ($6::date IS NULL OR (o.order_date, o.order_id) < ($6::date, $7::bigint))
			ORDER BY o.order_date DESC, o.order_id DESC LIMIT $8::int
		)
		SELECT page.order_id::text AS id, page.order_no AS "orderNo", page.order_date::text AS "orderDate", page.customer,
			count(i.product_id)::int AS products, coalesce(sum(i.quantity * i.unit_price), 0)::float8 AS total
		FROM page LEFT JOIN order_items AS i ON i.org_id = $1 AND i.order_id = page.order_id
		GROUP BY page.order_id, page.order_no, page.order_date, page.customer
		ORDER BY page.order_date DESC, page.order_id DESC`,
		// One more than asked for, only to learn whether there is another page.
		[orgId, filters.from, filters.to, filters.customer ?? null, filters.product ?? null, after?.date ?? null, after?.id ?? null, limit + 1],
	);
	const page = rows.slice(0, limit);
	const last = page.at(-1);
	return {
		orders: page.map(({ id: _, ...order }) => order),
		nextCursor: rows.length > limit && last ? toCursor({ date: last.orderDate, id: last.id }) : null,
	};
}

export interface NewOrder {
	customer: string;
	orderDate: string;
	items: { product: string; quantity: number }[];
}

export interface SavedOrder {
	orderNo: string;
	orderDate: string;
	customer: string;
	items: { product: string; quantity: number; unitPrice: number; amount: number }[];
	total: number;
}

/** A problem the model can fix. Thrown inside the transaction, so nothing of the order is kept. */
export class OrderRefused extends Error {
	override name = "OrderRefused";
}

/** Saves the order and its lines. Must run inside one write transaction, so they are kept together or not at all. */
export async function createOrder(db: Client, caller: Caller, order: NewOrder): Promise<SavedOrder> {
	const { orgId, userId } = caller;

	const customers = await db.query<{ id: string; name: string }>(
		`SELECT customer_id::text AS id, name FROM customers
		WHERE org_id = $1 AND (lower(name) = lower($2) OR lower(email) = lower($2)) LIMIT 2`,
		[orgId, order.customer],
	);
	const customer = customers.rows[0];
	if (!customer) {
		// The same reply whether the customer exists nowhere or in another company.
		const known = await db.query<{ name: string }>("SELECT name FROM customers WHERE org_id = $1 ORDER BY name LIMIT 20", [orgId]);
		throw new OrderRefused(`Customer not found: "${order.customer}". Nothing was saved. Known customers: ${names(known.rows)}.`);
	}
	if (customers.rows.length > 1) {
		throw new OrderRefused(`More than one customer is called "${order.customer}". Nothing was saved. Ask the user for the customer's email and use that.`);
	}

	const wanted = order.items.map((item) => item.product.toLowerCase());
	const products = await db.query<{ id: string; name: string }>(
		"SELECT product_id::text AS id, name FROM products WHERE org_id = $1 AND lower(name) = ANY($2::text[])",
		[orgId, wanted],
	);
	const byName = new Map(products.rows.map((p) => [p.name.toLowerCase(), p]));
	const missing = order.items.filter((item) => !byName.has(item.product.toLowerCase()));
	if (missing.length > 0) {
		const known = await db.query<{ name: string }>("SELECT name FROM products WHERE org_id = $1 ORDER BY name LIMIT 30", [orgId]);
		throw new OrderRefused(
			`Product not found: ${missing.map((item) => `"${item.product}"`).join(", ")}. Nothing was saved. Known products: ${names(known.rows)}.`,
		);
	}

	// One order at a time per company from here to the end of the transaction, so two people saving
	// at the same moment can't both get the next number.
	await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`order_no:${orgId}`]);
	const saved = await db.query<{ id: string; orderNo: string }>(
		`INSERT INTO orders (org_id, order_no, customer_id, order_date, created_by)
		SELECT $1, 'SO-' || (coalesce(max(substring(order_no FROM '^SO-([0-9]{1,9})$')::bigint), 1000) + 1), $2::bigint, $3::date, $4
		FROM orders WHERE org_id = $1
		RETURNING order_id::text AS id, order_no AS "orderNo"`,
		[orgId, customer.id, order.orderDate, userId],
	);
	const { id, orderNo } = saved.rows[0]!;

	// The price is today's list price, copied by the database. The model never supplies a price.
	const lines = await db.query<{ product_id: string; quantity: number; unitPrice: number; amount: number }>(
		`INSERT INTO order_items (org_id, order_id, product_id, quantity, unit_price)
		SELECT $1, $2::bigint, p.product_id, line.quantity, p.list_price
		FROM json_to_recordset($3::json) AS line(id bigint, quantity integer)
		JOIN products AS p ON p.org_id = $1 AND p.product_id = line.id
		RETURNING product_id::text, quantity, unit_price::float8 AS "unitPrice", (quantity * unit_price)::float8 AS amount`,
		[orgId, id, JSON.stringify(order.items.map((item) => ({ id: byName.get(item.product.toLowerCase())!.id, quantity: item.quantity })))],
	);
	if (lines.rows.length !== order.items.length) throw new Error("Some order lines were not saved.");

	const productNames = new Map(products.rows.map((p) => [p.id, p.name]));
	const items = lines.rows.map(({ product_id, ...line }) => ({ product: productNames.get(product_id)!, ...line }));
	return { orderNo, orderDate: order.orderDate, customer: customer.name, items, total: items.reduce((sum, item) => sum + item.amount, 0) };
}

const names = (rows: { name: string }[]): string => rows.map((row) => row.name).join(", ") || "none yet";
