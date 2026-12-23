import { McpServer } from "@modelcontextprotocol/server";
import type { Caller } from "./caller.ts";
import { registerNotePrompts } from "./prompts/notes.ts";
import { registerNoteResources } from "./resources/notes.ts";
import { registerCompanyTools } from "./tools/company.ts";
import { registerNoteTools } from "./tools/notes.ts";

/**
 * Builds a fresh server for one request and one verified caller. The tools and resources
 * receive the caller here, so none of them can forget who is asking.
 * Keep it cheap: anything that must last between requests belongs in a store (KV or D1).
 */
export function buildServer(caller: Caller): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-04", version: "1.0.0" });
	registerNoteTools(server, caller);
	registerNoteResources(server, caller);
	registerNotePrompts(server);
	registerCompanyTools(server, caller);
	return server;
}
