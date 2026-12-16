import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// One Zod schema gives the TypeScript type, the runtime check and the JSON Schema clients see.
const inputSchema = z.object({
	name: z
		.string()
		.trim()
		.min(1)
		.max(100)
		.describe("The name of the person to greet, for example \"Saqib\"."),
});

const outputSchema = z.object({
	greeting: z.string().describe("The greeting text."),
});

export function registerGreet(server: McpServer): void {
	server.registerTool(
		"greet",
		{
			title: "Greet someone",
			description:
				"Say hello to a person by name. Use this when the user asks to greet, welcome or say hi to someone. It returns a short, friendly greeting. It does not tell the time; use get_time for that.",
			inputSchema,
			outputSchema,
			// Nothing changes anywhere when this runs, and it talks to no outside system.
			annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		},
		async ({ name }) => {
			const result = { greeting: `Hello, ${name}! Welcome to Stockroom's MCP server.` };
			return {
				content: [{ type: "text", text: result.greeting }],
				structuredContent: result,
			};
		},
	);
}
