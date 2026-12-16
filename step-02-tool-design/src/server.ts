import { McpServer } from "@modelcontextprotocol/server";
import { registerNoteTools } from "./tools/notes.ts";

/**
 * The factory the handler calls on every request: a fresh server with its tools.
 * Keep it cheap and keep it pure. Anything that must last between requests belongs
 * in a store (here Workers KV), never in a module-level variable.
 */
export function buildServer(): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-02", version: "1.0.0" });
	registerNoteTools(server);
	return server;
}
