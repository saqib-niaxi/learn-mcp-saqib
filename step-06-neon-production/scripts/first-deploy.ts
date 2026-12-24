import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";

/*
 * Deploys this Worker for the first time, together with its sign-in secret. Cloudflare refuses a new
 * Worker whose secrets are missing, so it has to travel with the first deploy. The database password is
 * not here: only Hyperdrive has it.
 * Run it once, in your own terminal: npm run deploy:first
 * Later deploys are just: npm run deploy (Cloudflare keeps the secret).
 */

// In .cloudflare/, which Git ignores, and deleted as soon as the deploy ends.
const file = ".cloudflare/first-deploy-secrets.json";
try {
	writeFileSync(
		file,
		// The live sign-in secret is new, so the one on this PC can't unlock the live server.
		JSON.stringify({ BETTER_AUTH_SECRET: randomBytes(32).toString("base64") }),
	);
	const { status } = spawnSync(`npx cf deploy --secrets-file ${file}`, { shell: true, stdio: "inherit" });
	process.exitCode = status ?? 1;
} finally {
	rmSync(file, { force: true });
}
