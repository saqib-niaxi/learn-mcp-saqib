import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import type { BetterAuthOptions } from "better-auth";
import { APIError } from "better-auth/api";
import { jwt, organization } from "better-auth/plugins";
import { adminAc, memberAc } from "better-auth/plugins/organization/access";
import { fetchClientMetadata, isTrustedClientUrl } from "./client-metadata.ts";
import { ensurePersonalCompany, getRole, listCompanies } from "./companies.ts";

/** The one permission a token can carry. Roles, not scopes, decide what a person may do. */
export const SALES_SCOPE = "sales";
/** The company claim inside our access tokens. */
export const COMPANY_CLAIM = "org_id";

export interface AuthSettings {
	/** Where Better Auth keeps its tables: D1 in the Worker, an in-memory SQLite for the CLI. */
	database: BetterAuthOptions["database"];
	/** The same D1 database, for our own membership queries. */
	db: D1Database;
	/** This server's public origin, for example https://learn-mcp-step-05.<you>.workers.dev */
	origin: string;
	/** Signs cookies and encrypts the token signing key. Lives in .dev.vars and Worker secrets only. */
	secret: string;
}

/**
 * Every Better Auth setting, in one place. The Worker (auth/index.ts) and the schema generator
 * (scripts/auth-cli.ts) both use it, so the database tables always match the plugins below.
 */
export function buildAuthOptions({ database, db, origin, secret }: AuthSettings) {
	return {
		appName: "Stockroom sales",
		// Better Auth's routes live under /api/auth. This full URL is also the "issuer" inside tokens.
		baseURL: origin,
		basePath: "/api/auth",
		secret,
		database,
		telemetry: { enabled: false },

		// Email and password: no extra account needed. Only a salted scrypt hash is stored.
		// Emails are NOT verified (that needs an email service), so nothing may trust an email address.
		emailAndPassword: { enabled: true, minPasswordLength: 12 },

		// Slows down password guessing. Counters live in D1 because each Worker copy has its own memory.
		rateLimit: { enabled: true, storage: "database" },
		advanced: {
			// On Cloudflare the caller's real address is in this header, and callers can't forge it.
			ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
			// We build Better Auth per request, so this check would inspect every table on every
			// request. The tests run against the real migrations instead.
			database: { validateSchema: false },
		},

		databaseHooks: {
			session: {
				create: {
					// Runs at every sign-in, before the session is saved.
					before: async (session) => {
						await ensurePersonalCompany(db, session.userId);
						const [first] = await listCompanies(db, session.userId);
						return { data: { ...session, activeOrganizationId: first?.id ?? null } };
					},
				},
			},
		},

		plugins: [
			// Signs access tokens and publishes the public keys at /api/auth/jwks.
			// The header option would copy a token onto ordinary responses, which we never need.
			jwt({ disableSettingJwtHeader: true }),

			// Companies, members and roles. Only two roles exist here: admin and member.
			organization({ roles: { admin: adminAc, member: memberAc }, creatorRole: "admin" }),

			// The OAuth server itself. It also publishes the discovery documents clients look for.
			mcp({
				loginPage: "/login",
				consentPage: "/consent",
				// Tokens are made for this exact address, and refused anywhere else.
				resource: `${origin}/mcp`,
				// offline_access lets the app renew its token without asking the person again.
				scopes: [SALES_SCOPE, "offline_access"],
				accessTokenExpiresIn: 10 * 60,
				refreshTokenExpiresIn: 30 * 24 * 60 * 60,

				// Dynamic Client Registration: the older fallback, for apps without a metadata document
				// (such as the MCP Inspector). Anyone can register an app, but an app gets nothing until
				// a signed-in person approves it on the consent page.
				allowDynamicClientRegistration: true,
				allowUnauthenticatedClientRegistration: true,
				// Desktop tools listen on localhost and often don't say they are "native" apps.
				clientRegistrationDefaultApplicationType: "infer",

				// After sign-in, a person in several companies picks one for this connection.
				postLogin: {
					page: "/choose-company",
					shouldRedirect: async ({ user, session, isContinuation }) => {
						const companies = await listCompanies(db, user.id);
						if (companies.length > 1 && !isContinuation) return true;
						return !companies.some((c) => c.id === session.activeOrganizationId);
					},
					// Ties the approval, and every token made from it, to the chosen company.
					consentReferenceId: async ({ user, session }) => {
						const orgId = session.activeOrganizationId;
						if (typeof orgId !== "string" || !(await getRole(db, orgId, user.id))) {
							throw new APIError("FORBIDDEN", { message: "Choose a company you belong to." });
						}
						return orgId;
					},
				},

				// Runs each time a token is issued or renewed. A removed member can't renew.
				// The role is left out on purpose: it is looked up fresh on every request instead.
				customAccessTokenClaims: async ({ user, referenceId }) => {
					if (!user || !referenceId || !(await getRole(db, referenceId, user.id))) {
						throw new APIError("BAD_REQUEST", {
							error: "invalid_grant",
							error_description: "This user is no longer a member of the company.",
						});
					}
					return { [COMPANY_CLAIM]: referenceId };
				},
			}),

			// Client ID Metadata Documents: the way Claude and ChatGPT identify themselves.
			cimd({
				fetchClientMetadataResource: (input, init) => fetchClientMetadata(input, init),
				isMetadataDocumentUrlAllowed: isTrustedClientUrl,
				metadataProfile: "mcp-2026-07-28",
			}),
		],
	} satisfies BetterAuthOptions;
}
