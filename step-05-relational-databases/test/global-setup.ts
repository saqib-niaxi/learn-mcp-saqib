import pg from "pg";
import { migrate } from "../scripts/migrate.ts";

/** Runs one statement on the practice database, which is where databases are created and dropped. */
async function onPracticeDatabase(sql: string): Promise<void> {
	const client = new pg.Client({ connectionString: process.env.PRACTICE_DATABASE_URL });
	client.on("error", () => {});
	await client.connect();
	try {
		await client.query(sql);
	} finally {
		await client.end();
	}
}

/** Creates this run's own database, applies every migration to it, and drops it when the tests end. */
export default async function setup(): Promise<() => Promise<void>> {
	const url = process.env.TEST_DATABASE_URL;
	const name = url ? new URL(url).pathname.slice(1) : "";
	// This name goes into CREATE and DROP DATABASE, so accept only names this project makes up itself.
	if (!url || !/^test_\d+_[0-9a-f]{6}$/.test(name)) throw new Error("Refusing to use an unexpected test database name.");

	await onPracticeDatabase(`CREATE DATABASE ${name}`);
	const drop = () => onPracticeDatabase(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
	try {
		await migrate(url, () => {});
	} catch (error) {
		await drop();
		throw error;
	}
	return drop;
}
