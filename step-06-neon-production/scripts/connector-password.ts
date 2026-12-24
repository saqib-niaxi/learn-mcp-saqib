import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import pg from "pg";
import { targetDatabase } from "./target.ts";

/*
 * Gives the connector role a new random password and saves its connection string in .dev.vars,
 * which Git ignores. The password is never printed.
 * Run it with: npm run db:connector-password            (the practice branch)
 *              npm run db:connector-password -- --live  (the live branch: Hyperdrive then needs it too)
 */

const owner = targetDatabase();
const name = process.argv.includes("--live") ? "LIVE_CONNECTOR_DATABASE_URL" : "CONNECTOR_DATABASE_URL";
const password = randomBytes(32).toString("hex");

const client = new pg.Client({ connectionString: owner });
client.on("error", (error) => console.error("Database connection dropped:", error.message));
await client.connect();
try {
	// ALTER ROLE can't take a parameter. This value is only ever 0-9 and a-f, so it is safe to write in.
	await client.query(`ALTER ROLE connector PASSWORD '${password}'`);
} finally {
	await client.end();
}

const url = new URL(owner);
url.username = "connector";
url.password = password;
const line = `${name}="${url.href}"`;
const file = readFileSync(".dev.vars", "utf8");
const existing = new RegExp(`^${name}=.*$`, "m");
// A function, because a replacement text would treat a $ as special.
writeFileSync(".dev.vars", existing.test(file) ? file.replace(existing, () => line) : `${file.trimEnd()}\n\n${line}\n`);
console.log(`Saved ${name} in .dev.vars.`);
