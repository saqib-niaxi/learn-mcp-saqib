import { DatabaseSync } from "node:sqlite";
import { betterAuth } from "better-auth";
import { buildAuthOptions } from "../src/auth/options.ts";

// Used only by `npm run auth:generate`. The CLI runs in Node, where D1 doesn't exist, so an empty
// in-memory SQLite database stands in for it. The CLI compares it with the plugins and writes the SQL.
export const auth = betterAuth(
	buildAuthOptions({
		database: new DatabaseSync(":memory:"),
		// Never called while generating the schema.
		db: undefined as unknown as D1Database,
		origin: "https://example.com",
		secret: "only-for-generating-the-schema-never-deployed",
	}),
);
