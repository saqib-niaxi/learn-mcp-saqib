import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

// Each test run gets its own new database on the practice branch (test/global-setup.ts creates and
// drops it). It is real Postgres, not a mock, because a mock can't catch a wrong SQL statement.
const practiceUrl =
	process.env.DATABASE_URL ?? (existsSync(".dev.vars") ? parseEnv(readFileSync(".dev.vars", "utf8")).DATABASE_URL : undefined);
if (!practiceUrl) throw new Error("The tests need DATABASE_URL in .dev.vars. See .dev.vars.example.");
const testUrl = new URL(practiceUrl);
testUrl.pathname = `/test_${Date.now()}_${randomBytes(3).toString("hex")}`;
process.env.PRACTICE_DATABASE_URL = practiceUrl;
process.env.TEST_DATABASE_URL = testUrl.href;

export default defineConfig(async () => ({
	plugins: [
		cloudflareTest({
			config: true,
			miniflare: {
				bindings: {
					// Test-only values for sign-in.
					BETTER_AUTH_URL: "https://example.com",
					BETTER_AUTH_SECRET: "a-test-only-secret-that-is-long-enough-0123456789",
					DATABASE_URL: testUrl.href,
					TEST_MIGRATIONS: await readD1Migrations("./migrations"),
				},
			},
		}),
	],
	// Each query travels to Neon and back, so a slow connection needs more than the default 5 seconds.
	test: { testTimeout: 30_000, hookTimeout: 60_000, globalSetup: ["./test/global-setup.ts"], setupFiles: ["./test/setup.ts"] },
}));
