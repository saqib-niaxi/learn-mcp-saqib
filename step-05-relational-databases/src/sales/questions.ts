import type { Client } from "pg";

/*
 * The ten questions the model can ask. The SQL is fixed and reviewed here; the model only picks a
 * name and the values below, which travel as parameters and are never pasted into the SQL:
 *   $1 the company (from the verified token), $2 first day, $3 last day, $4 how many rows
 */

export type Row = Record<string, string | number>;

// Every question starts from the same joined order lines, so the company filter is written once and
// no question can forget it. Joins match on org_id too, like the foreign keys.
const LINES = `
WITH lines AS (
	SELECT o.order_id, o.order_no, o.order_date, c.customer_id, c.name AS customer, c.city,
		p.product_id, p.name AS product, g.name AS category, i.quantity, i.unit_price, i.quantity * i.unit_price AS amount
	FROM orders AS o
	JOIN customers AS c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
	JOIN order_items AS i ON i.org_id = o.org_id AND i.order_id = o.order_id
	JOIN products AS p ON p.org_id = i.org_id AND p.product_id = i.product_id
	JOIN categories AS g ON g.org_id = p.org_id AND g.category_id = p.category_id
	WHERE o.org_id = $1 AND o.order_date BETWEEN $2::date AND $3::date
)`;

interface Question {
	meaning: string;
	sql: string;
}

export const QUESTIONS = {
	monthly_revenue: {
		meaning: "Revenue and number of orders in each month, oldest first",
		sql: `SELECT to_char(order_date, 'YYYY-MM') AS month, count(DISTINCT order_id)::int AS orders, sum(amount)::float8 AS revenue
			FROM lines GROUP BY month ORDER BY month`,
	},
	top_products: {
		meaning: "Products by revenue, highest first",
		sql: `SELECT product, category, sum(quantity)::int AS units, sum(amount)::float8 AS revenue
			FROM lines GROUP BY product_id, product, category ORDER BY revenue DESC, product`,
	},
	best_customers: {
		meaning: "Customers by how much they spent, highest first",
		sql: `SELECT customer, city, count(DISTINCT order_id)::int AS orders, sum(amount)::float8 AS revenue
			FROM lines GROUP BY customer_id, customer, city ORDER BY revenue DESC, customer`,
	},
	revenue_by_category: {
		meaning: "Revenue of each product category and its share of the total",
		sql: `SELECT category, sum(amount)::float8 AS revenue,
				round(100 * sum(amount) / nullif(sum(sum(amount)) OVER (), 0), 1)::float8 AS percent_of_revenue
			FROM lines GROUP BY category ORDER BY revenue DESC, category`,
	},
	revenue_by_city: {
		meaning: "Revenue by the city each customer is in today",
		sql: `SELECT city, count(DISTINCT customer_id)::int AS customers, sum(amount)::float8 AS revenue
			FROM lines GROUP BY city ORDER BY revenue DESC, city`,
	},
	average_order_value: {
		meaning: "Number of orders, total revenue and the average value of one order",
		sql: `SELECT count(DISTINCT order_id)::int AS orders, sum(amount)::float8 AS revenue,
				round(sum(amount) / count(DISTINCT order_id), 2)::float8 AS average_order_value
			FROM lines HAVING count(*) > 0`,
	},
	largest_orders: {
		meaning: "Single orders by value, highest first",
		sql: `SELECT order_no, order_date::text AS order_date, customer, sum(amount)::float8 AS revenue
			FROM lines GROUP BY order_id, order_no, order_date, customer ORDER BY revenue DESC, order_no`,
	},
	repeat_customers: {
		meaning: "Customers who ordered more than once, most orders first",
		sql: `SELECT customer, count(DISTINCT order_id)::int AS orders, min(order_date)::text AS first_order, max(order_date)::text AS last_order
			FROM lines GROUP BY customer_id, customer HAVING count(DISTINCT order_id) > 1 ORDER BY orders DESC, customer`,
	},
	quiet_customers: {
		meaning: "Customers by days since their last order, counted to the period's last day, longest first",
		sql: `SELECT customer, max(order_date)::text AS last_order, ($3::date - max(order_date))::int AS days_since_last_order
			FROM lines GROUP BY customer_id, customer ORDER BY days_since_last_order DESC, customer`,
	},
	price_changes: {
		meaning: "Products whose sale price changed, with the first and last price in the period",
		sql: `SELECT product, first_price::float8, last_price::float8, round(100 * (last_price - first_price) / nullif(first_price, 0), 1)::float8 AS percent_change
			FROM (
				SELECT product, (array_agg(unit_price ORDER BY order_date, order_id))[1] AS first_price,
					(array_agg(unit_price ORDER BY order_date DESC, order_id DESC))[1] AS last_price
				FROM lines GROUP BY product_id, product
			) AS prices
			WHERE first_price <> last_price ORDER BY abs(last_price - first_price) DESC, product`,
	},
} satisfies Record<string, Question>;

export type QuestionName = keyof typeof QUESTIONS;
export const QUESTION_NAMES = Object.keys(QUESTIONS) as [QuestionName, ...QuestionName[]];

export async function answerQuestion(
	db: Client,
	orgId: string,
	name: QuestionName,
	period: { from: string; to: string },
	limit: number,
): Promise<{ rows: Row[]; hasMore: boolean }> {
	// Asks for one row more than needed, only to learn whether there are more.
	const { rows } = await db.query<Row>(`${LINES} ${QUESTIONS[name].sql} LIMIT $4::int`, [orgId, period.from, period.to, limit + 1]);
	return { rows: rows.slice(0, limit), hasMore: rows.length > limit };
}
