import type { McpServer } from "@modelcontextprotocol/server";
import type { Client } from "pg";
import { z } from "zod";
import type { Caller } from "../caller.ts";
import { readDatabase } from "../db.ts";
import { COMPARISON_NAMES, COMPARISONS, compareDesigns } from "../sales/comparisons.ts";
import { answerQuestion, QUESTION_NAMES, QUESTIONS, type Row } from "../sales/questions.ts";
import { describeTables } from "../sales/schema.ts";

/*
 * Three read-only tools over the sales data. None of them accepts SQL: the model picks from a list
 * of names, and the company always comes from the verified token.
 */

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

/** A recoverable tool error: the model reads the text and can try again differently. */
function toolError(message: string) {
	return { isError: true, content: [{ type: "text" as const, text: message }] };
}

/** Runs the queries, or returns null after logging the reason. Database details never reach the model. */
async function tryRead<T>(work: (db: Client) => Promise<T>): Promise<T | null> {
	try {
		return await readDatabase(work);
	} catch (error) {
		console.error("Sales query failed:", error instanceof Error ? error.message : error);
		return null;
	}
}
const UNAVAILABLE = "The sales database could not answer. Wait a few seconds and try once more. If it fails again, tell the user it is unavailable.";

const list = (names: readonly string[], meanings: Record<string, { meaning: string }>): string =>
	names.map((name) => `${name}: ${meanings[name]?.meaning}`).join(". ");

const formatRow = (row: Row): string =>
	`- ${Object.entries(row)
		.map(([key, value]) => `${key}: ${value}`)
		.join(" | ")}`;

export function registerSalesTools(server: McpServer, caller: Caller): void {
	server.registerTool(
		"describe_schema",
		{
			title: "Describe the sales database",
			description:
				"Show how the sales database is designed: its tables, columns, primary keys, foreign keys and rules. Use it when the user asks how the data is organised, how tables are linked, or why the design is the way it is. It returns no sales figures: use answer_business_question for those.",
			inputSchema: z.object({}),
			outputSchema: z.object({
				tables: z.array(
					z.object({
						name: z.string(),
						purpose: z.string(),
						columns: z.array(z.object({ name: z.string(), type: z.string(), required: z.boolean() })),
						keys: z.array(z.string()).describe("Primary key, foreign keys, unique rules and checks, as Postgres writes them."),
					}),
				),
			}),
			annotations: { title: "Describe the sales database", ...readOnly },
		},
		async () => {
			const tables = await tryRead(describeTables);
			if (!tables) return toolError(UNAVAILABLE);
			const text = tables
				.map((t) => [`${t.name}: ${t.purpose}`, `  columns: ${t.columns.map((c) => c.name).join(", ")}`, ...t.keys.map((k) => `  ${k}`)].join("\n"))
				.join("\n");
			return { content: [{ type: "text", text }], structuredContent: { tables } };
		},
	);

	server.registerTool(
		"answer_business_question",
		{
			title: "Answer a sales question",
			description: `Answer a question about the signed-in user's own company's sales, using exact totals from the database. Use it for revenue, products, customers, orders and prices. Pick the closest question. ${list(QUESTION_NAMES, QUESTIONS)}. For "last month" or "this quarter", work out the dates and pass from and to. Money is in Pakistani rupees (PKR).`,
			inputSchema: z.object({
				question: z.enum(QUESTION_NAMES).describe("Which question to answer."),
				from: z.iso.date().default("2000-01-01").describe("First day to include, as YYYY-MM-DD. Leave out for all history."),
				to: z.iso.date().optional().describe("Last day to include, as YYYY-MM-DD. Leave out for today."),
				limit: z.number().int().min(1).max(50).default(12).describe("How many rows to return, 1 to 50. Default 12."),
			}),
			outputSchema: z.object({
				question: z.enum(QUESTION_NAMES),
				meaning: z.string(),
				currency: z.literal("PKR"),
				period: z.object({ from: z.string(), to: z.string() }),
				rows: z.array(z.record(z.string(), z.union([z.string(), z.number()]))),
				hasMore: z.boolean().describe("True if there are more rows. Raise limit to see them."),
			}),
			annotations: { title: "Answer a sales question", ...readOnly },
		},
		async ({ question, from, to: requestedTo, limit }) => {
			const to = requestedTo ?? new Date().toISOString().slice(0, 10);
			if (from > to) return toolError(`The first day (${from}) is after the last day (${to}). Swap them and try again.`);

			const answer = await tryRead((db) => answerQuestion(db, caller.orgId, question, { from, to }, limit));
			if (!answer) return toolError(UNAVAILABLE);
			const { meaning } = QUESTIONS[question];
			const lines =
				answer.rows.length === 0
					? ["Nothing matches in this period. The company may have no sales then. Try a longer period."]
					: [`${meaning}, ${from} to ${to}, in PKR:`, ...answer.rows.map(formatRow), ...(answer.hasMore ? ["(More rows exist. Raise limit to see them.)"] : [])];
			return {
				content: [{ type: "text", text: lines.join("\n") }],
				structuredContent: { question, meaning, currency: "PKR" as const, period: { from, to }, ...answer },
			};
		},
	);

	server.registerTool(
		"compare_designs",
		{
			title: "Compare the old spreadsheet with the database",
			description: `Ask the same question of the company's old sales spreadsheet and of the clean database, and show where the answers differ and why. Use it when the user asks why the spreadsheet was wrong, why a customer had two cities, or what the new design fixed. For ordinary sales questions use answer_business_question. ${list(COMPARISON_NAMES, COMPARISONS)}.`,
			inputSchema: z.object({ question: z.enum(COMPARISON_NAMES).describe("Which question to ask of both designs.") }),
			outputSchema: z.object({
				question: z.enum(COMPARISON_NAMES),
				meaning: z.string(),
				same: z.number().int().describe("How many rows gave the same answer in both designs."),
				differences: z.array(z.object({ label: z.string(), spreadsheet: z.number().nullable(), normalized: z.number().nullable() })),
				anomalies: z.object({
					customersWithSeveralCities: z.array(z.object({ customer: z.string(), cities: z.array(z.string()), cityInNormalizedDesign: z.string() })),
					rowsWithSeveralProducts: z.array(z.object({ rowNo: z.number().int(), orderNo: z.string(), products: z.string() })),
					customersLostIfOneOrderIsDeleted: z.array(z.string()),
				}),
			}),
			annotations: { title: "Compare the old spreadsheet with the database", ...readOnly },
		},
		async ({ question }) => {
			const result = await tryRead((db) => compareDesigns(db, caller.orgId, question));
			if (!result) return toolError(UNAVAILABLE);
			const { meaning } = COMPARISONS[question];
			const { same, differences, anomalies } = result;
			const show = (value: number | null) => (value === null ? "no such row" : String(value));
			const text = [
				same + differences.length === 0
					? "This company has no sales data to compare."
					: `${meaning}: ${differences.length} answers differ and ${same} are the same.`,
				...differences.map((d) => `- ${d.label}: spreadsheet ${show(d.spreadsheet)}, database ${show(d.normalized)}`),
				...anomalies.customersWithSeveralCities.map(
					(c) => `Update anomaly: ${c.customer} is in ${c.cities.join(" and ")} in the spreadsheet, because the city repeats on every row and some rows were missed. The database keeps one city: ${c.cityInNormalizedDesign}.`,
				),
				...anomalies.rowsWithSeveralProducts.map((r) => `Several values in one cell: row ${r.rowNo} (${r.orderNo}) holds "${r.products}", so the spreadsheet's totals skip it.`),
				...anomalies.customersLostIfOneOrderIsDeleted.map((c) => `Delete anomaly: ${c} has one order, so deleting it from the spreadsheet loses the customer too.`),
			].join("\n");
			return { content: [{ type: "text", text }], structuredContent: { question, meaning, ...result } };
		},
	);
}
