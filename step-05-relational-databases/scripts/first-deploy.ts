import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { targetDatabase } from "./target.ts";

/*
 * Deploys this Worker for the first time, together with its secrets. Cloudflare refuses a new
 * Worker whose secrets are missing, so they have to travel with the first deploy.
 * Run it once, in your own terminal: npm run deploy:first
 * Later deploys are just: npm run deploy (Cloudflare keeps the secrets).
 */

const url = new URL(targetDatabase());
// The Worker opens many short connections, so it uses Neon's pooled address. Migrations use the direct one.
url.hostname = url.hostname.replace(/^([^.]+?)(-pooler)?\./, "$1-pooler.");

// In .cloudflare/, which Git ignores, and deleted as soon as the deploy ends.
const file = ".cloudflare/first-deploy-secrets.json";
try {
	writeFileSync(
		file,
		// The live sign-in secret is new, so the one on this PC can't unlock the live server.
		JSON.stringify({ DATABASE_URL: url.href, BETTER_AUTH_SECRET: randomBytes(32).toString("base64") }),
	);
	const { status } = spawnSync(`npx cf deploy --secrets-file ${file}`, { shell: true, stdio: "inherit" });
	process.exitCode = status ?? 1;
} finally {
	rmSync(file, { force: true });
}
