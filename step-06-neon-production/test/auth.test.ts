import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vite-plus/test";
import { callTool, useToken } from "./helpers.ts";
import {
	authorizePath,
	nextUrl,
	ORIGIN,
	postJson,
	registerApp,
	REDIRECT_URI,
	send,
	signedQuery,
	signUp,
	tokenRequest,
} from "./sign-in.ts";

const mcpCall = (headers: Record<string, string>) =>
	send("/mcp", {
		method: "POST",
		headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
	});

describe("finding the sign-in", () => {
	it("answers 401 with the address of the discovery document when there is no token", async () => {
		const response = await mcpCall({});
		expect(response.status).toBe(401);
		const challenge = response.headers.get("www-authenticate") ?? "";
		const metadataUrl = /resource_metadata="([^"]+)"/.exec(challenge)?.[1] ?? "";
		const metadata = (await (await send(metadataUrl)).json()) as Record<string, unknown>;
		expect(metadata.resource).toBe(`${ORIGIN}/mcp`);
		expect(metadata.authorization_servers).toEqual([`${ORIGIN}/api/auth`]);
	});

	it("advertises everything Claude needs to use a Client ID Metadata Document", async () => {
		const response = await send("/.well-known/oauth-authorization-server/api/auth");
		const metadata = (await response.json()) as Record<string, unknown>;
		expect(metadata.issuer).toBe(`${ORIGIN}/api/auth`);
		expect(metadata.client_id_metadata_document_supported).toBe(true);
		expect(metadata.token_endpoint_auth_methods_supported).toContain("none");
		expect(metadata.code_challenge_methods_supported).toEqual(["S256"]);
		// The fallback for apps without a document.
		expect(metadata.registration_endpoint).toBe(`${ORIGIN}/api/auth/oauth2/register`);
	});
});

describe("tokens", () => {
	it("refuses a changed token, a made-up token and a browser cookie", async () => {
		const sana = await signUp("Sana");
		const [head, payload, signature] = sana.token.split(".");
		const claims = JSON.parse(atob(payload!.replaceAll("-", "+").replaceAll("_", "/"))) as Record<string, unknown>;
		const forged = btoa(JSON.stringify({ ...claims, org_id: "another-company" })).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
		expect((await mcpCall({ authorization: `Bearer ${head}.${forged}.${signature}` })).status).toBe(401);
		expect((await mcpCall({ authorization: "Bearer nonsense" })).status).toBe(401);
		expect((await mcpCall({ cookie: sana.cookie })).status).toBe(401);
		expect((await mcpCall({ authorization: `Bearer ${sana.token}` })).status).toBe(200);
	});

	it("makes short-lived tokens for this server and this company only, without the role", async () => {
		const sana = await signUp("Sana");
		const claims = JSON.parse(atob(sana.token.split(".")[1]!.replaceAll("-", "+").replaceAll("_", "/"))) as Record<string, unknown>;
		expect([claims.aud].flat()).toEqual([`${ORIGIN}/mcp`]);
		expect(claims.org_id).toBe(sana.orgId);
		expect(claims.sub).toBe(sana.userId);
		expect(Number(claims.exp) - Number(claims.iat)).toBe(600);
		expect(claims).not.toHaveProperty("role");
	});

	it("won't make a token for some other server", async () => {
		const clientId = await registerApp();
		const next = await nextUrl(await send(await authorizePath(clientId, { resource: "https://other.example/mcp" })));
		expect(new URL(next, ORIGIN).searchParams.get("error")).toBe("invalid_target");
	});

	it("renews a token", async () => {
		const sana = await signUp("Sana");
		const response = await tokenRequest({ grant_type: "refresh_token", refresh_token: sana.refreshToken, client_id: sana.clientId });
		const { access_token: token } = (await response.json()) as { access_token: string };
		expect((await mcpCall({ authorization: `Bearer ${token}` })).status).toBe(200);
	});
});

describe("the sign-in request", () => {
	it("refuses an address the app did not register", async () => {
		const clientId = await registerApp();
		const next = await nextUrl(await send(await authorizePath(clientId, { redirect_uri: "https://evil.example/callback" })));
		expect(next).not.toContain("evil.example/callback?");
		expect(next).toContain("invalid_redirect");
	});

	it("refuses a request without PKCE", async () => {
		const clientId = await registerApp();
		const path = (await authorizePath(clientId)).replace(/&code_challenge=[^&]+/, "").replace(/&code_challenge_method=[^&]+/, "");
		const next = new URL(await nextUrl(await send(path)), ORIGIN);
		expect(next.searchParams.get("error")).toBe("invalid_request");
		expect(next.searchParams.has("code")).toBe(false);
	});

	it("refuses an approval whose request was edited", async () => {
		const sana = await signUp("Sana");
		const consent = await nextUrl(await send(await authorizePath(sana.clientId, { prompt: "consent" }), { headers: { cookie: sana.cookie } }));
		const edited = signedQuery(consent).replace(encodeURIComponent(REDIRECT_URI), encodeURIComponent("https://evil.example/"));
		expect(edited).not.toBe(signedQuery(consent));
		const response = await postJson("/api/auth/oauth2/consent", { accept: true, oauth_query: edited }, sana.cookie);
		expect(response.status).toBe(400);
	});

	it("refuses an approval sent from another website", async () => {
		const sana = await signUp("Sana");
		const consent = await nextUrl(await send(await authorizePath(sana.clientId, { prompt: "consent" }), { headers: { cookie: sana.cookie } }));
		const response = await send("/api/auth/oauth2/consent", {
			method: "POST",
			headers: { "content-type": "application/json", origin: "https://evil.example", cookie: sana.cookie },
			body: JSON.stringify({ accept: true, oauth_query: signedQuery(consent) }),
		});
		expect(response.status).toBe(403);
	});

	it("shows an unverified app's name as plain text, with where it will send the person", async () => {
		const sana = await signUp("Sana");
		const clientId = await registerApp("<script>alert(1)</script>");
		const consent = await nextUrl(await send(await authorizePath(clientId), { headers: { cookie: sana.cookie } }));
		const page = await send(consent, { headers: { cookie: sana.cookie } });
		const html = await page.text();
		expect(page.status).toBe(200);
		expect(html).not.toContain("<script>alert");
		expect(html).toContain("&lt;script&gt;");
		expect(html).toContain("Not verified");
		// The person must know what they allow: this server can add orders, not only read.
		expect(html).toContain("record new orders");
		expect(html).not.toContain("not change it");
		expect(html).toContain("<code>localhost</code>");
		expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
	});
});

describe("a client that identifies itself with a metadata document", () => {
	it("reaches the login page with nothing registered beforehand", async () => {
		const clientId = "https://claude.ai/oauth/test-client-metadata";
		const redirectUri = "https://claude.ai/api/mcp/auth_callback";
		const fakeFetch = vi.fn(async () =>
			Response.json({
				client_id: clientId,
				client_name: "Claude",
				redirect_uris: [redirectUri],
				token_endpoint_auth_method: "none",
				grant_types: ["authorization_code", "refresh_token"],
				response_types: ["code"],
			}),
		);
		vi.stubGlobal("fetch", fakeFetch);
		try {
			const next = await nextUrl(await send(await authorizePath(clientId, { redirect_uri: redirectUri })));
			expect(next).toContain("/login?");
			expect(fakeFetch).toHaveBeenCalledOnce();
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("is refused when its host is not on the allowlist, without any fetch", async () => {
		const fakeFetch = vi.fn();
		vi.stubGlobal("fetch", fakeFetch);
		try {
			const response = await send(await authorizePath("https://evil.example/client.json"));
			const next = response.status === 302 ? (response.headers.get("location") ?? "") : "";
			expect(next).not.toContain("/login?");
			expect(fakeFetch).not.toHaveBeenCalled();
		} finally {
			vi.unstubAllGlobals();
		}
	});
});

describe("what is closed", () => {
	it("doesn't open Better Auth routes this step doesn't use", async () => {
		for (const path of ["/organization/invite-member", "/organization/update-member-role", "/organization/create", "/oauth2/create-client", "/update-user"]) {
			expect((await postJson(`/api/auth${path}`, {})).status).toBe(404);
		}
	});

	it("slows down password guessing", async () => {
		const statuses: number[] = [];
		for (let i = 0; i < 6; i++) {
			const response = await postJson("/api/auth/sign-in/email", { email: "nobody@example.com", password: `wrong-password-${i}` }, "", "203.0.113.7");
			statuses.push(response.status);
		}
		expect(statuses[0]).toBe(401);
		expect(statuses).toContain(429);
	});

	it("stores a hash, never the password", async () => {
		const sana = await signUp("Sana");
		const row = await env.AUTH_DB.prepare('SELECT "password" FROM "account" WHERE "userId" = ?').bind(sana.userId).first<{ password: string }>();
		expect(row?.password).toMatch(/^[a-f0-9]{32}:[a-f0-9]{128}$/);
	});

	it("gives a person one personal company, however many times they sign in", async () => {
		const sana = await signUp("Sana");
		const again = await postJson("/api/auth/sign-in/email", { email: sana.email, password: "correct horse battery" });
		expect(again.status).toBe(200);
		const row = await env.AUTH_DB.prepare('SELECT count(*) AS n FROM "member" WHERE "userId" = ?').bind(sana.userId).first<{ n: number }>();
		expect(row?.n).toBe(1);
		useToken(sana.token);
		expect((await callTool("list_company_members", {})).result?.structuredContent?.total).toBe(1);
	});
});
