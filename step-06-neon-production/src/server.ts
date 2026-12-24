import { McpServer } from "@modelcontextprotocol/server";
import type { Caller } from "./caller.ts";
import { registerCompanyTools } from "./tools/company.ts";
import { registerOrderTools } from "./tools/orders.ts";
import { registerSalesTools } from "./tools/sales.ts";

/**
 * Builds a fresh server for one request and one verified caller. The tools receive the caller
 * here, so none of them can forget who is asking.
 * Keep it cheap: anything that must last between requests belongs in a store (Neon or D1).
 */
export function buildServer(caller: Caller): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-06", version: "1.0.0" });
	registerSalesTools(server, caller);
	registerOrderTools(server, caller);
	registerCompanyTools(server, caller);
	return server;
}
