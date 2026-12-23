/**
 * Fetches a Client ID Metadata Document: the small JSON file in which an AI app describes itself.
 *
 * With this kind of client, the app's client_id IS a URL, and our server fetches it. A stranger
 * can put any URL there, so this fetch is a classic way to trick a server into calling addresses
 * it should not (server-side request forgery). Three rules keep it safe:
 *   1. Only hosts on a short allowlist are ever fetched, over HTTPS on the default port.
 *   2. Redirects are refused, so an allowed host can't bounce us somewhere else.
 *      304 Not Modified is not a redirect. It means "your cached copy is still good".
 *   3. Better Auth adds a 5 second timeout and a 5 KB size limit around this function.
 *
 * Better Auth's own Node version resolves DNS and pins the address. A Worker can't do that with
 * fetch, which is why the allowlist is the main control here.
 */

/** Anthropic (claude.ai, Claude Desktop, Claude Code) and OpenAI (ChatGPT) publish their documents here. */
export const TRUSTED_CLIENT_HOSTS: ReadonlySet<string> = new Set(["claude.ai", "chatgpt.com"]);

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

export function isTrustedClientUrl(value: string): boolean {
	if (!URL.canParse(value)) return false;
	const url = new URL(value);
	return (
		url.protocol === "https:" && url.port === "" && !url.username && !url.password && TRUSTED_CLIENT_HOSTS.has(url.hostname)
	);
}

export async function fetchClientMetadata(
	input: string | URL | Request,
	init?: RequestInit,
	// Tests pass a fake here, so they never touch the network.
	fetcher: typeof fetch = fetch,
): Promise<Response> {
	const request = new Request(input, { ...init, redirect: "manual" });
	if (!isTrustedClientUrl(request.url)) {
		throw new TypeError("This client metadata host is not on the allowlist.");
	}
	const response = await fetcher(request);
	if (REDIRECT_STATUSES.has(response.status)) {
		await response.body?.cancel();
		throw new TypeError("Client metadata must not redirect.");
	}
	return response;
}
