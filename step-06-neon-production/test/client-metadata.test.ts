import { describe, expect, it, vi } from "vite-plus/test";
import { fetchClientMetadata, isTrustedClientUrl } from "../src/auth/client-metadata.ts";

const DOCUMENT = "https://claude.ai/oauth/client-metadata";
const answering = (status: number) =>
	vi.fn<typeof fetch>(async () => new Response(status === 304 ? null : "{}", { status, headers: { location: "https://evil.example/" } }));

describe("fetching a client metadata document", () => {
	it.each([301, 302, 303, 307, 308])("refuses a %i redirect", async (status) => {
		const fetcher = answering(status);
		await expect(fetchClientMetadata(DOCUMENT, {}, fetcher)).rejects.toThrow("must not redirect");
		expect(fetcher).toHaveBeenCalledOnce();
	});

	it("lets 304 Not Modified through, and passes on If-None-Match", async () => {
		const fetcher = answering(304);
		const response = await fetchClientMetadata(DOCUMENT, { headers: { "if-none-match": '"v1"' } }, fetcher);
		expect(response.status).toBe(304);
		const sent = fetcher.mock.calls[0]?.[0] as Request;
		expect(sent.headers.get("if-none-match")).toBe('"v1"');
		expect(sent.redirect).toBe("manual");
	});

	it("returns an ordinary document", async () => {
		expect((await fetchClientMetadata(DOCUMENT, {}, answering(200))).status).toBe(200);
	});

	it.each([
		"http://claude.ai/x",
		"https://claude.ai:8443/x",
		"https://user:pw@claude.ai/x",
		"https://claude.ai.evil.example/x",
		"https://evil.example/claude.ai",
		"https://127.0.0.1/x",
		"https://169.254.169.254/latest/meta-data",
		"not a url",
	])("never fetches %s", async (url) => {
		expect(isTrustedClientUrl(url)).toBe(false);
		const fetcher = answering(200);
		await expect(fetchClientMetadata(url, {}, fetcher)).rejects.toThrow();
		expect(fetcher).not.toHaveBeenCalled();
	});
});
