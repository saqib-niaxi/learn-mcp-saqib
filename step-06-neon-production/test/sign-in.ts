import { env, exports } from "cloudflare:workers";

/*
 * Goes through the REAL sign-in, the way an AI app and a browser do it together: register an app,
 * create an account, approve the app, and trade the code for a token. No test makes its own token.
 */

export const ORIGIN = "https://example.com";
export const REDIRECT_URI = "http://localhost:4567/callback";
const VERIFIER = "test-verifier-test-verifier-test-verifier-test-verifier";
const PASSWORD = "correct horse battery";

export interface Tokens {
	access_token: string;
	refresh_token: string;
	expires_in: number;
}

export interface Person {
	userId: string;
	orgId: string;
	email: string;
	cookie: string;
	clientId: string;
	token: string;
	refreshToken: string;
}

export const send = (path: string, init?: RequestInit): Promise<Response> =>
	exports.default.fetch(new URL(path, ORIGIN).href, { redirect: "manual", ...init });

// Each person gets their own address, so the sign-in rate limit doesn't mix them up.
const newAddress = () => Array.from(crypto.getRandomValues(new Uint8Array(3))).join(".");

export function postJson(path: string, body: unknown, cookie = "", address = `10.${newAddress()}`): Promise<Response> {
	return send(path, {
		method: "POST",
		headers: { "content-type": "application/json", origin: ORIGIN, cookie, "cf-connecting-ip": address },
		body: JSON.stringify(body),
	});
}

const cookiesFrom = (response: Response): string =>
	response.headers
		.getSetCookie()
		.map((c) => c.split(";")[0])
		.join("; ");

export async function registerApp(name = "Test app", redirectUri = REDIRECT_URI): Promise<string> {
	const response = await postJson("/api/auth/oauth2/register", {
		client_name: name,
		redirect_uris: [redirectUri],
		token_endpoint_auth_method: "none",
		grant_types: ["authorization_code", "refresh_token"],
		response_types: ["code"],
	});
	const body = (await response.json()) as { client_id?: string };
	if (!body.client_id) throw new Error(`Registration failed: ${response.status} ${JSON.stringify(body)}`);
	return body.client_id;
}

export async function authorizePath(clientId: string, changes: Record<string, string> = {}): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(VERIFIER));
	const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replaceAll("=", "");
	const query = new URLSearchParams({
		response_type: "code",
		client_id: clientId,
		redirect_uri: REDIRECT_URI,
		scope: "sales offline_access",
		state: "test-state",
		code_challenge: challenge,
		code_challenge_method: "S256",
		resource: `${ORIGIN}/mcp`,
		...changes,
	});
	return `/api/auth/oauth2/authorize?${query}`;
}

/** The signed query on a page's address, which the page sends back as oauth_query. */
export const signedQuery = (location: string): string => new URL(location, ORIGIN).search.slice(1);

export async function nextUrl(response: Response): Promise<string> {
	if (response.status === 302) return response.headers.get("location") ?? "";
	const body = (await response.json()) as { url?: string };
	if (!body.url) throw new Error(`No next page: ${response.status} ${JSON.stringify(body)}`);
	return body.url;
}

export function tokenRequest(fields: Record<string, string>): Promise<Response> {
	return send("/api/auth/oauth2/token", {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": `10.${newAddress()}` },
		body: new URLSearchParams({ resource: `${ORIGIN}/mcp`, ...fields }),
	});
}

/** Approves the app on the consent page and trades the code for tokens. */
export async function approve(consentUrl: string, cookie: string, clientId: string): Promise<Tokens> {
	const accepted = await postJson("/api/auth/oauth2/consent", { accept: true, oauth_query: signedQuery(consentUrl) }, cookie);
	const callback = new URL(await nextUrl(accepted));
	const response = await tokenRequest({
		grant_type: "authorization_code",
		code: callback.searchParams.get("code") ?? "",
		code_verifier: VERIFIER,
		client_id: clientId,
		redirect_uri: REDIRECT_URI,
	});
	const tokens = (await response.json()) as Tokens;
	if (!tokens.access_token) throw new Error(`No token: ${response.status} ${JSON.stringify(tokens)}`);
	return tokens;
}

export async function signUp(name: string): Promise<Person> {
	const email = `${name.toLowerCase()}-${crypto.randomUUID()}@example.com`;
	const clientId = await registerApp();
	const login = await nextUrl(await send(await authorizePath(clientId)));
	const created = await postJson("/api/auth/sign-up/email", {
		name,
		email,
		password: PASSWORD,
		oauth_query: signedQuery(login),
	});
	const cookie = cookiesFrom(created);
	const tokens = await approve(await nextUrl(created), cookie, clientId);
	const row = await env.AUTH_DB.prepare(
		'SELECT u."id" AS userId, m."organizationId" AS orgId FROM "user" u JOIN "member" m ON m."userId" = u."id" WHERE u."email" = ?',
	)
		.bind(email)
		.first<{ userId: string; orgId: string }>();
	if (!row) throw new Error("The new user has no company.");
	return { ...row, email, cookie, clientId, token: tokens.access_token, refreshToken: tokens.refresh_token };
}

export async function addMember(orgId: string, userId: string, role: "admin" | "member"): Promise<void> {
	await env.AUTH_DB.prepare(
		'INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt") VALUES (?, ?, ?, ?, ?)',
	)
		.bind(crypto.randomUUID(), orgId, userId, role, new Date().toISOString())
		.run();
}

/** Connects again and picks a company on the "Choose a company" page. */
export async function connectTo(person: Person, orgId: string): Promise<string> {
	const choose = await nextUrl(await send(await authorizePath(person.clientId), { headers: { cookie: person.cookie } }));
	if (!choose.startsWith("/choose-company") && !choose.includes("/choose-company?")) throw new Error(`Expected a choice, got ${choose}`);
	const active = await postJson("/api/auth/organization/set-active", { organizationId: orgId }, person.cookie);
	if (!active.ok) throw new Error(`Could not pick the company: ${active.status}`);
	const consent = await nextUrl(
		await postJson("/api/auth/oauth2/continue", { postLogin: true, oauth_query: signedQuery(choose) }, person.cookie),
	);
	return (await approve(consent, person.cookie, person.clientId)).access_token;
}
