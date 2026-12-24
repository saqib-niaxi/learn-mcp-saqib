import { env } from "cloudflare:workers";
import { Client } from "pg";
import type { Caller } from "./caller.ts";

/** Where the server connects: always through Hyperdrive. An object, so that one test can point it elsewhere. */
export const database = { url: (): string => env.HYPERDRIVE.connectionString };

/**
 * The only way to the sales database: one tool call, one transaction, one company.
 *
 * The company is set for this transaction only (the `true` below), so a pooled connection can't
 * carry it over to the next caller. Row-level security then hides every other company's rows.
 * It takes the whole caller, built from the verified token, so nobody can pass it a tool input.
 *
 * Transactions are read-only unless a tool asks to write, so a reading tool can't change anything.
 * One client per call is cheap: Hyperdrive keeps the real connections to Neon open and lends one
 * to each transaction.
 */
export async function forTenant<T>(caller: Caller, work: (db: Client) => Promise<T>, access: "read" | "write" = "read"): Promise<T> {
	const client = new Client({ connectionString: database.url(), connectionTimeoutMillis: 10_000 });
	// Without this listener, a dropped connection would crash the request as an unhandled error.
	// Our own close also reports "socket closed", which is expected, so it isn't logged.
	let closing = false;
	client.on("error", (error) => {
		if (!closing) console.error("Database connection dropped:", databaseErrorCode(error));
	});
	try {
		await client.connect();
		await client.query(access === "write" ? "BEGIN" : "BEGIN READ ONLY");
		await client.query("SELECT set_config('app.tenant_id', $1, true)", [caller.orgId]);
		const result = await work(client);
		await client.query("COMMIT");
		return result;
	} finally {
		// Closing also cancels a transaction that failed half-way. A failed close must not hide the real error.
		closing = true;
		await client.end().catch(() => {});
	}
}

/** What is safe to log about a database error. Its message can quote a row's values, so only the code is kept. */
export function databaseErrorCode(error: unknown): string {
	if (!(error instanceof Error)) return "unknown error";
	return "code" in error && typeof error.code === "string" ? error.code : error.name;
}
