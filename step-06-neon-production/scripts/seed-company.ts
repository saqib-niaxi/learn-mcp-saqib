import pg from "pg";
import { copyDemoCompany } from "./copy-demo.ts";
import { targetDatabase } from "./target.ts";

/*
 * Copies the demo company's sales into your own company, so your signed-in account has data.
 * Run it with: npm run db:seed -- <your company ID>
 * Add --live after the ID to use the live branch. Running it twice changes nothing.
 */

const orgId = process.argv[2];
if (!orgId || orgId.startsWith("-") || orgId === "org_demo") throw new Error("Give your own company ID: npm run db:seed -- <company ID>");

const client = new pg.Client({ connectionString: targetDatabase() });
client.on("error", (error) => console.error("Database connection dropped:", error.message));
await client.connect();
try {
	const copied = await copyDemoCompany(client, orgId);
	console.log(copied ? "Copied the demo sales into this company." : "This company already has customers, so nothing was copied.");
} finally {
	await client.end();
}
