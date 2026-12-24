import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// The Worker's settings, typed. cf reads this file for dev, deploy and types.
// "development" is what `npm run dev` uses. The address must match what the browser and the AI app
// see, because it goes into every token.
const addressFor = (mode: string | undefined): string =>
	mode === "development" ? "http://localhost:5173" : "https://learn-mcp-step-06.saqibniazi.workers.dev";

// On this PC the server reaches the practice branch directly, signed in as the same limited role.
// The connection string holds a password, so it is read from .dev.vars and never written here.
const practiceDatabase = (mode: string | undefined): string | undefined =>
	mode === "development" && existsSync(".dev.vars") ? parseEnv(readFileSync(".dev.vars", "utf8")).CONNECTOR_DATABASE_URL : undefined;

export default defineConfig(({ mode }) => ({
	worker: {
		// Each step deploys as its own Worker, so earlier steps stay live while they are graded.
		name: "learn-mcp-step-06",
		// The newest date the installed local runtime supports (the day before this step was created). No nodejs_compat flag:
		// Node.js compatibility is on by default for dates from 2026-08-04.
		compatibilityDate: "2026-12-22",
		entrypoint,
		env: {
			// Users, sessions, companies and OAuth records live in D1. Sales never do.
			// Created on 2026-12-23 with: npx cf d1 create --name learn-mcp-step-06-auth
			AUTH_DB: bindings.d1({ id: "ce0eaf3e-e3ec-4f79-881c-ab9048c15e06" }),
			// This server's public address. Not a secret.
			BETTER_AUTH_URL: bindings.text(addressFor(mode)),
			// Declared here so a deploy knows it is needed. The value is never in this file.
			BETTER_AUTH_SECRET: bindings.secret(),
			// The connection pool in front of Neon, where the business data lives. It holds the password, so the
			// Worker never does. Query caching is off, because the cache doesn't know which company is asking.
			HYPERDRIVE: bindings.hyperdrive({ id: "aef40a703cf941608473d51743ff67ad", dev: { connectionString: practiceDatabase(mode) } }),
		},
	},
}));
