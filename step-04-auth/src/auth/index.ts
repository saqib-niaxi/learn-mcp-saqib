import { env } from "cloudflare:workers";
import { betterAuth } from "better-auth";
import { buildAuthOptions } from "./options.ts";

/** This server's public origin, with no slash at the end. */
export const authOrigin = (): string => new URL(env.BETTER_AUTH_URL).origin;

/**
 * Builds Better Auth for ONE request. It is not kept in a module variable, because its start-up
 * reads D1, and a Worker request must not wait on work that another request started.
 */
export function createAuth() {
	return betterAuth(
		buildAuthOptions({
			database: env.AUTH_DB,
			db: env.AUTH_DB,
			origin: authOrigin(),
			secret: env.BETTER_AUTH_SECRET,
		}),
	);
}

export type Auth = ReturnType<typeof createAuth>;
