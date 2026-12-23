import { createMcpHandler, type StatelessMcpHandler } from "agents/mcp/server";
import { buildServer } from "./server.ts";

// Created ONCE, when the Worker starts. The handler holds no request data, so sharing it
// across requests is safe. It calls buildServer for every request, so each request gets
// its own McpServer and nothing about one request can leak into another.
//
// The handler also owns the "notify" controls: handler.notify.resourcesChanged() sends
// notifications/resources/list_changed to every client holding a subscriptions/listen stream
// open on THIS handler. We hand the tools a small callback so they can say "the notes list
// changed" without knowing anything about streams. The callback reads mcpHandler only when
// a tool runs, long after this line has finished, so referring to it here is safe.
const mcpHandler: StatelessMcpHandler = createMcpHandler(
	() => buildServer({ notesChanged: () => mcpHandler.notify.resourcesChanged() }),
	{ route: "/mcp" },
);

export default {
	fetch(request, env, ctx): Promise<Response> | Response {
		const { pathname } = new URL(request.url);
		if (pathname === "/mcp") {
			return mcpHandler(request, env, ctx);
		}
		return new Response("This is an MCP server. Connect an MCP client to /mcp.\n", {
			status: 404,
			headers: { "content-type": "text/plain; charset=utf-8" },
		});
	},
} satisfies ExportedHandler;
