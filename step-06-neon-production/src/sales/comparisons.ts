import type { Client } from "pg";

/*
 * The same question asked of both designs. Each pair of queries returns a label and a value, so the
 * answers can be put side by side. $1 is always the company from the verified token.
 */

interface Comparison {
	meaning: string;
	flat: string;
	normalized: string;
}

// A cell such as '160; 780' is not a number, so a sum over the spreadsheet has to skip that row.
const READABLE = "unit_price NOT LIKE '%;%' AND quantity NOT LIKE '%;%'";
// CASE makes sure Postgres never tries to turn a list into a number.
const FLAT_AMOUNT = `CASE WHEN ${READABLE} THEN unit_price::numeric * quantity::int END`;

export const COMPARISONS = {
	customers_per_city: {
		meaning: "How many customers are in each city",
		flat: "SELECT customer_city AS label, count(DISTINCT customer_email)::float8 AS value FROM staging.flat_sales WHERE org_id = $1 GROUP BY label",
		normalized: "SELECT city AS label, count(*)::float8 AS value FROM customers WHERE org_id = $1 GROUP BY label",
	},
	revenue_by_city: {
		meaning: "Revenue in each customer city",
		flat: `SELECT customer_city AS label, coalesce(sum(${FLAT_AMOUNT}), 0)::float8 AS value FROM staging.flat_sales WHERE org_id = $1 GROUP BY label`,
		normalized: `SELECT c.city AS label, sum(i.quantity * i.unit_price)::float8 AS value
			FROM customers AS c
			JOIN orders AS o ON o.org_id = c.org_id AND o.customer_id = c.customer_id
			JOIN order_items AS i ON i.org_id = o.org_id AND i.order_id = o.order_id
			WHERE c.org_id = $1 GROUP BY label`,
	},
	revenue_by_product: {
		meaning: "Revenue of each product",
		flat: `SELECT product_name AS label, coalesce(sum(${FLAT_AMOUNT}), 0)::float8 AS value FROM staging.flat_sales WHERE org_id = $1 GROUP BY label`,
		normalized: `SELECT p.name AS label, sum(i.quantity * i.unit_price)::float8 AS value
			FROM products AS p JOIN order_items AS i ON i.org_id = p.org_id AND i.product_id = p.product_id
			WHERE p.org_id = $1 GROUP BY label`,
	},
} satisfies Record<string, Comparison>;

export type ComparisonName = keyof typeof COMPARISONS;
export const COMPARISON_NAMES = Object.keys(COMPARISONS) as [ComparisonName, ...ComparisonName[]];

export interface Difference {
	label: string;
	/** null means this design has no such row. */
	spreadsheet: number | null;
	normalized: number | null;
}

export interface Anomalies {
	customersWithSeveralCities: { customer: string; cities: string[]; cityInNormalizedDesign: string }[];
	rowsWithSeveralProducts: { rowNo: number; orderNo: string; products: string }[];
	customersLostIfOneOrderIsDeleted: string[];
}

export async function compareDesigns(
	db: Client,
	orgId: string,
	name: ComparisonName,
): Promise<{ same: number; differences: Difference[]; anomalies: Anomalies }> {
	const { flat, normalized } = COMPARISONS[name];
	// One after another, because a single connection runs one query at a time.
	const answers = async (sql: string) =>
		new Map((await db.query<{ label: string; value: number }>(sql, [orgId])).rows.map((row) => [row.label, row.value]));
	const flatAnswer = await answers(flat);
	const normalizedAnswer = await answers(normalized);

	const labels = [...new Set([...flatAnswer.keys(), ...normalizedAnswer.keys()])].sort();
	const differences = labels
		.map((label) => ({ label, spreadsheet: flatAnswer.get(label) ?? null, normalized: normalizedAnswer.get(label) ?? null }))
		.filter((row) => row.spreadsheet !== row.normalized);

	return { same: labels.length - differences.length, differences, anomalies: await findAnomalies(db, orgId) };
}

// Each list stops at 20, so a large messy spreadsheet can't flood the model's context.
async function findAnomalies(db: Client, orgId: string): Promise<Anomalies> {
	const cities = await db.query<Anomalies["customersWithSeveralCities"][number]>(
		`SELECT c.name AS customer, array_agg(DISTINCT f.customer_city ORDER BY f.customer_city) AS cities, c.city AS "cityInNormalizedDesign"
		FROM staging.flat_sales AS f
		JOIN customers AS c ON c.org_id = f.org_id AND c.email = f.customer_email
		WHERE f.org_id = $1
		GROUP BY c.customer_id, c.name, c.city
		HAVING count(DISTINCT f.customer_city) > 1
		ORDER BY c.name LIMIT 20`,
		[orgId],
	);
	const lists = await db.query<Anomalies["rowsWithSeveralProducts"][number]>(
		`SELECT row_no AS "rowNo", order_no AS "orderNo", product_name AS products
		FROM staging.flat_sales WHERE org_id = $1 AND product_name LIKE '%;%' ORDER BY row_no LIMIT 20`,
		[orgId],
	);
	const fragile = await db.query<{ customer: string }>(
		`SELECT min(customer_name) AS customer FROM staging.flat_sales
		WHERE org_id = $1 GROUP BY customer_email HAVING count(DISTINCT order_no) = 1 ORDER BY customer LIMIT 20`,
		[orgId],
	);
	return {
		customersWithSeveralCities: cities.rows,
		rowsWithSeveralProducts: lists.rows,
		customersLostIfOneOrderIsDeleted: fragile.rows.map((row) => row.customer),
	};
}
