import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { targetDatabase } from "./target.ts";

/*
 * Applies the numbered SQL files in db/migrations/ in order, and records each one in the table
 * schema_migrations, so every database ends up the same and no file runs twice.
 * Run it with: npm run db:migrate            (the practice branch)
 *              npm run db:migrate -- --live  (the live branch)
 */

const FOLDER = join(import.meta.dirname, "../db/migrations");

export async function migrate(connectionString: string, log: (line: string) => void = console.log): Promise<void> {
	const client = new pg.Client({ connectionString });
	client.on("error", (error) => console.error("Database connection dropped:", error.message));
	await client.connect();
	try {
		// Only one migration run at a time. A second run waits here until the first one disconnects.
		await client.query("SELECT pg_advisory_lock(5005)");
		await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
			name text PRIMARY KEY,
			checksum text NOT NULL,
			applied_at timestamptz NOT NULL DEFAULT now()
		)`);
		const { rows } = await client.query<{ name: string; checksum: string }>("SELECT name, checksum FROM schema_migrations");
		const applied = new Map(rows.map((row) => [row.name, row.checksum]));

		const files = (await readdir(FOLDER)).filter((name) => /^\d{3}_.+\.sql$/.test(name)).sort();
		for (const name of files) {
			// Git on Windows may change line endings, which is not a real change to the file.
			const sql = (await readFile(join(FOLDER, name), "utf8")).replaceAll("\r\n", "\n");
			const checksum = createHash("sha256").update(sql).digest("hex");
			const before = applied.get(name);
			if (before === checksum) continue;
			if (before) throw new Error(`${name} was edited after it ran. Put it back, and make the change in a new numbered file.`);

			// The file and its record succeed or fail together, so a half-finished migration can't be left behind.
			await client.query("BEGIN");
			try {
				await client.query(sql);
				await client.query("INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)", [name, checksum]);
				await client.query("COMMIT");
			} catch (error) {
				await client.query("ROLLBACK");
				throw new Error(`${name} failed, and nothing from it was kept: ${(error as Error).message}`);
			}
			log(`applied ${name}`);
		}
		log(`Up to date: ${files.length} migration(s).`);
	} finally {
		await client.end();
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	await migrate(targetDatabase());
}
