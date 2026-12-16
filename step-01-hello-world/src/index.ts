import { createMcpHandler } from "agents/mcp/server";
import { buildServer } from "./server.ts";

// Created ONCE, when the Worker starts. The handler holds no request data, so sharing it
// across requests is safe. It calls buildServer for every request, so each request gets
// its own McpServer and nothing about one request can leak into another.
const mcpHandler = createMcpHandler(buildServer, { route: "/mcp" });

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
