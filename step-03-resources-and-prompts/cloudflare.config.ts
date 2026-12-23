import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// The Worker's settings, typed. cf reads this file for dev, deploy and types.
export default defineConfig({
	worker: {
		// Each step deploys as its own Worker, so earlier steps stay live while they are graded.
		name: "learn-mcp-step-03",
		// Today's date in UTC (a local date ahead of UTC is rejected). No nodejs_compat flag:
		// Node.js compatibility is on by default for dates from 2026-08-04.
		compatibilityDate: "2026-12-20",
		entrypoint,
		env: {
			// The notes live in Workers KV, which every copy of the Worker can read, never in memory.
			// Step 03 gets its OWN namespace, "learn-mcp-step-03-notes", so it never shares notes with step 02.
			// Created on 2026-12-23 with: npx cf kv namespaces create --title learn-mcp-step-03-notes
			// The id only names the namespace; it is not a secret, so it can be committed.
			// cf dev and the tests use a local simulation of it, so they never touch the live notes.
			NOTES: bindings.kv({ id: "22d017f805bb4787b6aa8749f16fda52" }),
		},
	},
});
