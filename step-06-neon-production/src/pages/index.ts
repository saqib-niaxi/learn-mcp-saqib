import { env } from "cloudflare:workers";
import type { Auth } from "../auth/index.ts";
import { listCompanies } from "../auth/companies.ts";
import { AUTH_CSS, AUTH_JS } from "./assets.ts";
import { escapeHtml, htmlPage, staticFile } from "./html.ts";

/*
 * The three pages a person sees while connecting an AI app:
 *   /login           sign in, or create an account
 *   /choose-company  only for people who belong to more than one company
 *   /consent         "allow this app to read your sales?"
 */

/** Returns the page for this path, or null if the path is not one of ours. */
export async function handlePage(request: Request, getAuth: () => Auth): Promise<Response | null> {
	if (request.method !== "GET") return null;
	const url = new URL(request.url);
	switch (url.pathname) {
		case "/auth.css":
			return staticFile(AUTH_CSS, "text/css");
		case "/auth.js":
			return staticFile(AUTH_JS, "text/javascript");
		case "/login":
			return loginPage();
		case "/choose-company":
		case "/consent": {
			const session = await getAuth().api.getSession({ headers: request.headers });
			if (!session) return htmlPage("Please sign in", "<p>Go back to your AI app and connect again.</p>", 401);
			const companies = await listCompanies(env.AUTH_DB, session.user.id);
			if (url.pathname === "/choose-company") return chooseCompanyPage(companies);
			const company = companies.find((c) => c.id === session.session.activeOrganizationId);
			return consentPage(url.searchParams, session.user.email, company?.name);
		}
		default:
			return null;
	}
}

function loginPage(): Response {
	return htmlPage(
		"Sign in to Stockroom sales",
		`<form data-path="/sign-in/email" method="post">
<label>Email <input name="email" type="email" autocomplete="username" required></label>
<label>Password <input name="password" type="password" autocomplete="current-password" required></label>
<button>Sign in</button>
</form>
<details>
<summary>New here? Create an account</summary>
<form data-path="/sign-up/email" method="post">
<label>Your name <input name="name" autocomplete="name" maxlength="100" required></label>
<label>Email <input name="email" type="email" autocomplete="username" required></label>
<label>Password, at least 12 characters <input name="password" type="password" autocomplete="new-password" minlength="12" maxlength="128" required></label>
<button>Create account</button>
</form>
</details>`,
	);
}

function chooseCompanyPage(companies: { id: string; name: string }[]): Response {
	const buttons = companies
		.map((c) => `<p><button data-company="${escapeHtml(c.id)}">${escapeHtml(c.name)}</button></p>`)
		.join("\n");
	return htmlPage("Choose a company", `<p>This connection will only see this company's data.</p>\n${buttons}`);
}

async function consentPage(query: URLSearchParams, email: string, company: string | undefined): Promise<Response> {
	const clientId = query.get("client_id") ?? "";
	const redirect = query.get("redirect_uri") ?? "";
	const client = await env.AUTH_DB.prepare('SELECT "name", "clientDiscoveryId" FROM "oauthClient" WHERE "clientId" = ?')
		.bind(clientId)
		.first<{ name: string | null; clientDiscoveryId: string | null }>();
	if (!client || !company || !URL.canParse(redirect)) {
		return htmlPage("This link doesn't work", "<p>Go back to your AI app and connect again.</p>", 400);
	}
	// An app that registered itself can claim any name, so always show where the person will be sent.
	const { hostname } = new URL(redirect);
	const local = ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
	const identity = client.clientDiscoveryId
		? `<p>Verified: this app is published by <code>${escapeHtml(new URL(clientId).hostname)}</code>.</p>`
		: "<p><strong>Not verified:</strong> this app chose its own name. Continue only if you just started this yourself.</p>";
	return htmlPage(
		`Allow ${client.name || "this app"}?`,
		`<p>It will be able to read the <strong>sales data</strong> of <strong>${escapeHtml(company)}</strong> and record new orders. It can't change or delete what is already there. If you are an admin, it can also list the company's members.</p>
${identity}
<p>You will be sent to: <code>${escapeHtml(hostname)}</code>${local ? " (a program on this computer)" : ""}</p>
<p>Signed in as ${escapeHtml(email)}</p>
<button data-accept="yes">Allow</button><button data-accept="no">Cancel</button>`,
	);
}
