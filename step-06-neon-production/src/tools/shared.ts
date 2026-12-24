import type { Client } from "pg";
import type { Caller } from "../caller.ts";
import { databaseErrorCode, forTenant } from "../db.ts";
import type { Row } from "../sales/questions.ts";

export const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

/** A recoverable tool error: the model reads the text and can try again differently. */
export function toolError(message: string) {
	return { isError: true, content: [{ type: "text" as const, text: message }] };
}

/** Runs read-only queries for the caller's company, or returns null after logging the reason. Database details never reach the model. */
export async function tryRead<T>(caller: Caller, work: (db: Client) => Promise<T>): Promise<T | null> {
	try {
		return await forTenant(caller, work);
	} catch (error) {
		console.error("Sales query failed:", databaseErrorCode(error));
		return null;
	}
}
export const UNAVAILABLE = "The sales database could not answer. Wait a few seconds and try once more. If it fails again, tell the user it is unavailable.";

export const formatRow = (row: Row): string =>
	`- ${Object.entries(row)
		.map(([key, value]) => `${key}: ${value}`)
		.join(" | ")}`;
