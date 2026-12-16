import { McpServer } from "@modelcontextprotocol/server";
import { registerGetTime } from "./tools/get-time.ts";
import { registerGreet } from "./tools/greet.ts";

/**
 * The factory the handler calls on every request: a fresh server with its tools.
 * Keep it cheap and keep it pure. Anything that must last between requests belongs
 * in a store (KV, D1, Neon, a Durable Object), never in a module-level variable.
 */
export function buildServer(): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-01", version: "1.0.0" });
	registerGreet(server);
	registerGetTime(server);
	return server;
}
