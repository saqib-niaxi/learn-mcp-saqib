import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

/*
 * Creates the Hyperdrive config from hyperdrive.json, which has a placeholder where the password
 * goes. The real one is read from .dev.vars here and never written to that file or printed.
 * Run it once, in your own terminal: npm run hyperdrive:create
 */

const url = process.env.LIVE_CONNECTOR_DATABASE_URL;
if (!url) throw new Error("LIVE_CONNECTOR_DATABASE_URL is missing. Run: npm run db:connector-password -- --live");

const body = JSON.parse(readFileSync("hyperdrive.json", "utf8")) as { origin: { password: string; host: string }; caching: { disabled: boolean } };
if (body.origin.host !== new URL(url).hostname) throw new Error("hyperdrive.json and .dev.vars name different databases.");
if (!body.caching.disabled) throw new Error("Query caching must be off: the cache doesn't know which company is asking.");
body.origin.password = decodeURIComponent(new URL(url).password);

// Runs cf through Node, not a shell, so the quotes in the JSON survive on Windows.
const { status } = spawnSync(process.execPath, ["node_modules/cf/bin/cf", "hyperdrive", "create", "--body", JSON.stringify(body)], { stdio: "inherit" });
process.exitCode = status ?? 1;
