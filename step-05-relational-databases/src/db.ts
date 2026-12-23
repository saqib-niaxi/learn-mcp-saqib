import { env } from "cloudflare:workers";
import { Client } from "pg";

/**
 * Opens one connection to Neon, runs `work` in a read-only transaction, and always closes it.
 * Read-only means Postgres itself refuses any change, even if one of our queries had a mistake.
 * One connection per call, because a Worker can't share a connection between requests.
 * (Step 6 adds Hyperdrive, which keeps connections ready so this gets faster.)
 */
export async function readDatabase<T>(work: (client: Client) => Promise<T>): Promise<T> {
	const client = new Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 10_000 });
	// Without this listener, a dropped connection would crash the request as an unhandled error.
	// Our own close also reports "socket closed", which is expected, so it isn't logged.
	let closing = false;
	client.on("error", (error) => {
		if (!closing) console.error("Database connection dropped:", error.message);
	});
	try {
		await client.connect();
		await client.query("BEGIN READ ONLY");
		const result = await work(client);
		await client.query("COMMIT");
		return result;
	} finally {
		// Closing also cancels a transaction that failed half-way. A failed close must not hide the real error.
		closing = true;
		await client.end().catch(() => {});
	}
}
