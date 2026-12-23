import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig(async () => ({
	plugins: [
		cloudflareTest({
			config: true,
			miniflare: {
				bindings: {
					// Test-only values, so the tests never need your .dev.vars.
					BETTER_AUTH_URL: "https://example.com",
					BETTER_AUTH_SECRET: "a-test-only-secret-that-is-long-enough-0123456789",
					TEST_MIGRATIONS: await readD1Migrations("./migrations"),
				},
			},
		}),
	],
	test: { setupFiles: ["./test/setup.ts"] },
}));
