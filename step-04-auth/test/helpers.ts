import { exports } from "cloudflare:workers";

// Every MCP request under the 2026-07-28 spec describes itself: the protocol version and the
// client's capabilities travel in _meta, and Mcp-Method / Mcp-Name repeat the method and tool.
const META = {
	"io.modelcontextprotocol/protocolVersion": "2026-07-28",
	"io.modelcontextprotocol/clientCapabilities": {},
	"io.modelcontextprotocol/clientInfo": { name: "vitest", version: "1.0.0" },
};

export interface ToolReply {
	id: number;
	result?: {
		isError?: boolean;
		content: { type: string; text: string }[];
		structuredContent?: Record<string, unknown>;
	};
	error?: { code: number; message: string };
}

let nextId = 1;
let currentToken = "";

/** Chooses whose token the requests below carry. */
export function useToken(token: string): void {
	currentToken = token;
}

async function post(method: string, params: Record<string, unknown>, name?: string): Promise<Response> {
	const headers: Record<string, string> = {
		"content-type": "application/json",
		authorization: `Bearer ${currentToken}`,
		accept: "application/json, text/event-stream",
		"mcp-protocol-version": "2026-07-28",
		"mcp-method": method,
	};
	if (name) headers["mcp-name"] = name;
	return exports.default.fetch("https://example.com/mcp", {
		method: "POST",
		headers,
		body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params: { ...params, _meta: META } }),
	});
}

/** Any MCP request, for methods without a typed helper. Returns the parsed JSON-RPC reply. */
export async function rpc<T = unknown>(
	method: string,
	params: Record<string, unknown>,
	name?: string,
): Promise<{ result?: T; error?: { code: number; message: string } }> {
	return (await (await post(method, params, name)).json()) as { result?: T; error?: { code: number; message: string } };
}

/**
 * Opens a subscriptions/listen stream, the 2026-07-28 way for a client to hear about changes.
 * The response stays open as Server-Sent Events; read it with readEvents.
 */
export async function openListenStream(notifications: Record<string, unknown>): Promise<Response> {
	return post("subscriptions/listen", { notifications });
}

/** Reads SSE "data:" messages from a stream until `until` matches one, or the timeout passes. */
export async function readEvents(
	response: Response,
	until: (message: { method?: string }) => boolean,
	timeoutMs = 3000,
): Promise<{ method?: string }[]> {
	const reader = response.body!.getReader();
	const decoder = new TextDecoder();
	const seen: { method?: string }[] = [];
	let buffer = "";
	const deadline = Date.now() + timeoutMs;
	try {
		while (Date.now() < deadline) {
			const chunk = await Promise.race([
				reader.read(),
				new Promise<null>((resolve) => setTimeout(() => resolve(null), deadline - Date.now())),
			]);
			if (chunk === null || chunk.done) break;
			buffer += decoder.decode(chunk.value, { stream: true });
			let end: number;
			while ((end = buffer.indexOf("\n\n")) !== -1) {
				const frame = buffer.slice(0, end);
				buffer = buffer.slice(end + 2);
				const data = frame
					.split("\n")
					.filter((line) => line.startsWith("data:"))
					.map((line) => line.slice(5).trim())
					.join("");
				if (!data) continue;
				const message = JSON.parse(data) as { method?: string };
				seen.push(message);
				if (until(message)) return seen;
			}
		}
		return seen;
	} finally {
		await reader.cancel();
	}
}

export async function callTool(name: string, args: Record<string, unknown>): Promise<ToolReply> {
	return (await (await post("tools/call", { name, arguments: args }, name)).json()) as ToolReply;
}

export async function listTools(): Promise<{ name: string; annotations?: Record<string, unknown> }[]> {
	const reply = (await (await post("tools/list", {})).json()) as {
		result: { tools: { name: string; annotations?: Record<string, unknown> }[] };
	};
	return reply.result.tools;
}
