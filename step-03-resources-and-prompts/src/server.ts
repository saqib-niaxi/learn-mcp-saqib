import { McpServer } from "@modelcontextprotocol/server";
import { registerNotePrompts } from "./prompts/notes.ts";
import { registerNoteResources } from "./resources/notes.ts";
import { registerNoteTools } from "./tools/notes.ts";

/** What the server needs from the outside world: a way to say "the notes list changed". */
export interface ServerHooks {
	notesChanged: () => void;
}

/**
 * The factory the handler calls on every request: a fresh server with all three MCP primitives.
 *   - Tools (model-controlled): the model decides when to call them.
 *   - Resources (application-controlled): the app or the user decides what to attach.
 *   - Prompts (user-controlled): a person picks one, often from a slash menu.
 * Keep it cheap and keep it pure. Anything that must last between requests belongs
 * in a store (here Workers KV), never in a module-level variable.
 */
export function buildServer(hooks: ServerHooks): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-03", version: "1.0.0" });
	registerNoteTools(server, hooks);
	registerNoteResources(server);
	registerNotePrompts(server);
	return server;
}
