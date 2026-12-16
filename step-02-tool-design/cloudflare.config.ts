import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// The Worker's settings, typed. cf reads this file for dev, deploy and types.
export default defineConfig({
	worker: {
		// Each step deploys as its own Worker, so earlier steps stay live while they are graded.
		name: "learn-mcp-step-02",
		// Today's date in UTC (a local date ahead of UTC is rejected). No nodejs_compat flag:
		// Node.js compatibility is on by default for dates from 2026-08-04.
		compatibilityDate: "2026-12-16",
		entrypoint,
		env: {
			// The notes live in Workers KV, which every copy of the Worker can read, never in memory.
			// Namespace "learn-mcp-step-02-notes", created with: npx cf kv namespaces create --title learn-mcp-step-02-notes
			// cf dev uses a local simulation of it, so local testing never touches the real notes.
			NOTES: bindings.kv({ id: "71734d1bfc054a87815e040be4cbf05f" }),
		},
	},
});
