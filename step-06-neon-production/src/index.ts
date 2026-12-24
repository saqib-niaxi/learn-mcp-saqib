import { env } from "cloudflare:workers";
import { requireMcpAuth } from "@better-auth/mcp";
import { createMcpHandler } from "agents/mcp/server";
import { type Auth, authOrigin, createAuth } from "./auth/index.ts";
import { getRole } from "./auth/companies.ts";
import { COMPANY_CLAIM, SALES_SCOPE } from "./auth/options.ts";
import { callerFrom, toAuthInfo } from "./caller.ts";
import { handlePage } from "./pages/index.ts";
import { buildServer } from "./server.ts";

// Created ONCE, when the Worker starts. It holds no request data. For every request it calls
// buildServer with that request's verified caller, so nothing leaks from one person to another.
const mcpHandler = createMcpHandler((ctx) => buildServer(callerFrom(ctx.authInfo)), {
	route: "/mcp",
	// Claude and ChatGPT call /mcp from their own servers, not from a web page, so no
	// other website needs permission to read our answers in a browser.
	corsOptions: false,
});

/**
 * The only Better Auth routes open to the internet. The plugins add many more (inviting members,
 * changing roles, managing OAuth apps). This step doesn't use those, so they stay closed.
 */
const OPEN_AUTH_ROUTES: ReadonlySet<string> = new Set([
	"POST /api/auth/sign-in/email",
	"POST /api/auth/sign-up/email",
	"POST /api/auth/organization/set-active",
	"GET /api/auth/oauth2/authorize",
	"POST /api/auth/oauth2/continue",
	"POST /api/auth/oauth2/consent",
	"POST /api/auth/oauth2/token",
	"POST /api/auth/oauth2/register",
	"POST /api/auth/oauth2/revoke",
	"GET /api/auth/jwks",
	"GET /api/auth/error",
]);

/** The discovery documents: "who signs people in for /mcp?" and "how does that sign-in work?" */
const DISCOVERY_PATHS: ReadonlySet<string> = new Set([
	"/.well-known/oauth-protected-resource",
	"/.well-known/oauth-protected-resource/mcp",
	"/.well-known/oauth-authorization-server/api/auth",
]);

/** Lets a request reach the MCP server only with a valid token from a current company member. */
function handleMcp(request: Request, auth: Auth): Promise<Response> {
	// Checks the token's signature, issuer, expiry and audience (was it made for THIS server?).
	// Without a valid token it answers 401 with the address of our discovery document, and that
	// is what makes Claude or ChatGPT open the sign-in page.
	const protectedHandler = requireMcpAuth(
		auth,
		async (verified, claims) => {
			const userId = claims.sub;
			const orgId = claims[COMPANY_CLAIM];
			if (!userId || typeof orgId !== "string") return forbidden("This token has no user or company.");

			// The company comes from the token. The role comes from the database, on every request,
			// so removing or demoting someone takes effect on their very next call.
			const role = await getRole(env.AUTH_DB, orgId, userId);
			if (!role) return forbidden("You are no longer a member of this company. Disconnect and connect again.");

			const token = {
				value: verified.headers.get("authorization")?.replace(/^\S+\s+/, "") ?? "",
				clientId: String(claims.azp),
				scopes: String(claims.scope ?? "").split(" "),
			};
			return mcpHandler.fetch(verified, { authInfo: toAuthInfo({ userId, orgId, role }, token) });
		},
		{ resource: `${authOrigin()}/mcp`, requiredScopes: [SALES_SCOPE] },
	);
	return protectedHandler(request);
}

function forbidden(message: string): Response {
	return Response.json({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }, { status: 403 });
}

export default {
	async fetch(request): Promise<Response> {
		const { pathname } = new URL(request.url);
		if (pathname === "/mcp") return handleMcp(request, createAuth());
		if (OPEN_AUTH_ROUTES.has(`${request.method} ${pathname}`) || DISCOVERY_PATHS.has(pathname)) {
			return createAuth().handler(request);
		}
		const page = await handlePage(request, createAuth);
		return (
			page ??
			new Response("This is an MCP server. Connect an MCP client to /mcp.\n", {
				status: 404,
				headers: { "content-type": "text/plain; charset=utf-8" },
			})
		);
	},
} satisfies ExportedHandler;
