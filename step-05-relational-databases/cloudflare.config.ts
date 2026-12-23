import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// The Worker's settings, typed. cf reads this file for dev, deploy and types.
// "development" is what `npm run dev` uses. The address must match what the browser and the AI app
// see, because it goes into every token.
const addressFor = (mode: string | undefined): string =>
	mode === "development" ? "http://localhost:5173" : "https://learn-mcp-step-05.saqibniazi.workers.dev";

export default defineConfig(({ mode }) => ({
	worker: {
		// Each step deploys as its own Worker, so earlier steps stay live while they are graded.
		name: "learn-mcp-step-05",
		// The newest date the installed local runtime supports (the day before this step was created). No nodejs_compat flag:
		// Node.js compatibility is on by default for dates from 2026-08-04.
		compatibilityDate: "2026-12-22",
		entrypoint,
		env: {
			// Users, sessions, companies and OAuth records live in D1. Sales never do.
			// Created on 2026-12-23 with: npx cf d1 create --name learn-mcp-step-05-auth
			AUTH_DB: bindings.d1({ id: "d9af5ef8-ba4f-4239-a60e-0bbe1e403855" }),
			// This server's public address. Not a secret.
			BETTER_AUTH_URL: bindings.text(addressFor(mode)),
			// Declared here so a deploy knows it is needed. The value is never in this file.
			BETTER_AUTH_SECRET: bindings.secret(),
			// The Neon connection string, which contains a password. Business data lives there, never in D1.
			DATABASE_URL: bindings.secret(),
		},
	},
}));
