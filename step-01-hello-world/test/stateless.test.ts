import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";

// Every MCP request under the 2026-07-28 spec describes itself: the protocol version and the
// client's capabilities travel in _meta, and the Mcp-Method / Mcp-Name headers repeat the
// method and tool name so a proxy can route without reading the body.
const META = {
	"io.modelcontextprotocol/protocolVersion": "2026-07-28",
	"io.modelcontextprotocol/clientCapabilities": {},
	"io.modelcontextprotocol/clientInfo": { name: "vitest", version: "1.0.0" },
};

async function callTool(id: number, name: string, args: Record<string, unknown>) {
	const response = await exports.default.fetch("https://example.com/mcp", {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			"mcp-protocol-version": "2026-07-28",
			"mcp-method": "tools/call",
			"mcp-name": name,
		},
		body: JSON.stringify({
			jsonrpc: "2.0",
			id,
			method: "tools/call",
			params: { name, arguments: args, _meta: META },
		}),
	});
	expect(response.status).toBe(200);
	return (await response.json()) as {
		id: number;
		result: { isError?: boolean; structuredContent?: Record<string, string> };
	};
}

describe("stateless MCP server", () => {
	it("keeps 20 concurrent greet calls apart", async () => {
		const names = Array.from({ length: 20 }, (_, i) => `Person ${i + 1}`);
		// Fire all 20 at once, so any state shared between requests would show up as a mix-up.
		const replies = await Promise.all(names.map((name, i) => callTool(i + 1, "greet", { name })));

		replies.forEach((reply, i) => {
			expect(reply.id).toBe(i + 1);
			expect(reply.result.structuredContent?.greeting).toContain(`Hello, ${names[i]}!`);
			// No other person's name may appear in this reply.
			for (const other of names) {
				if (other !== names[i]) {
					expect(reply.result.structuredContent?.greeting).not.toContain(`${other}!`);
				}
			}
		});
	});

	it("returns a recoverable error for an unknown time zone", async () => {
		const reply = await callTool(99, "get_time", { timezone: "Mars/Base" });
		expect(reply.result.isError).toBe(true);
	});

	it("answers 404 outside /mcp", async () => {
		const response = await exports.default.fetch("https://example.com/");
		expect(response.status).toBe(404);
	});
});
