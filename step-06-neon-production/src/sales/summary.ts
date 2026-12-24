import type { Client } from "pg";
import { answerQuestion, type QuestionName, type Row } from "./questions.ts";

/** Each grouping is a question answer_business_question already knows, so there is one SQL text to keep right. */
export const GROUPINGS = { month: "monthly_revenue", product: "top_products", customer: "best_customers" } satisfies Record<string, QuestionName>;
export type Grouping = keyof typeof GROUPINGS;
export const GROUPING_NAMES = Object.keys(GROUPINGS) as [Grouping, ...Grouping[]];

export interface Summary {
	total: { orders: number; revenue: number };
	rows: Row[];
	hasMore: boolean;
}

export async function summarizeSales(db: Client, orgId: string, by: Grouping, period: { from: string; to: string }, limit: number): Promise<Summary> {
	const all = await answerQuestion(db, orgId, "average_order_value", period, 1);
	const groups = await answerQuestion(db, orgId, GROUPINGS[by], period, limit);
	return { total: { orders: Number(all.rows[0]?.orders ?? 0), revenue: Number(all.rows[0]?.revenue ?? 0) }, ...groups };
}
