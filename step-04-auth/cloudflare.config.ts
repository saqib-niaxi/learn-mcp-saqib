import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// The Worker's settings, typed. cf reads this file for dev, deploy and types.
// "development" is what `npm run dev` uses. The address must match what the browser and the AI app
// see, because it goes into every token.
const addressFor = (mode: string | undefined): string =>
	mode === "development" ? "http://localhost:5173" : "https://learn-mcp-step-04.saqibniazi.workers.dev";

export default defineConfig(({ mode }) => ({
	worker: {
		// Each step deploys as its own Worker, so earlier steps stay live while they are graded.
		name: "learn-mcp-step-04",
		// The newest date the installed local runtime supports (the day before this step was created). No nodejs_compat flag:
		// Node.js compatibility is on by default for dates from 2026-08-04.
		compatibilityDate: "2026-12-22",
		entrypoint,
		env: {
			// The notes live in Workers KV, which every copy of the Worker can read, never in memory.
			// Step 04 gets its OWN namespace, "learn-mcp-step-04-notes", so it never shares notes with an earlier step.
			// Created on 2026-12-23 with: npx cf kv namespaces create --title learn-mcp-step-04-notes
			// The id only names the namespace; it is not a secret, so it can be committed.
			// cf dev and the tests use a local simulation of it, so they never touch the live notes.
			NOTES: bindings.kv({ id: "55ddccbb43be4a478b986d8f639fe6c2" }),
			// Users, sessions, companies and OAuth records live in D1. Notes never do.
			// Created on 2026-12-23 with: npx cf d1 create --name learn-mcp-step-04-auth
			AUTH_DB: bindings.d1({ id: "68c37b10-50f4-42bb-9412-ac40e92fcd8a" }),
			// This server's public address. Not a secret.
			BETTER_AUTH_URL: bindings.text(addressFor(mode)),
			// Declared here so a deploy knows it is needed. The value is never in this file.
			BETTER_AUTH_SECRET: bindings.secret(),
		},
	},
}));
