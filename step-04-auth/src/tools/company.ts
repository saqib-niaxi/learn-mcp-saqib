import { env } from "cloudflare:workers";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { listMembers } from "../auth/companies.ts";
import type { Caller } from "../caller.ts";

export function registerCompanyTools(server: McpServer, caller: Caller): void {
	server.registerTool(
		"list_company_members",
		{
			title: "List company members",
			description:
				"List the people in the signed-in user's own company, with their name, email and role. Only company admins may use this. Use it when an admin asks who is in their company or who has access. It always uses the company the user connected with and can't show any other company.",
			// No company ID here on purpose: the company comes from the verified token.
			inputSchema: z.object({
				limit: z.number().int().min(1).max(100).default(50).describe("How many members to return, 1 to 100. Default 50."),
				offset: z.number().int().min(0).default(0).describe("How many members to skip. Use nextOffset from the previous result."),
			}),
			outputSchema: z.object({
				members: z.array(z.object({ name: z.string(), email: z.string(), role: z.enum(["admin", "member"]) })),
				total: z.number().int(),
				nextOffset: z.number().int().nullable().describe("Pass this as offset to get the next page, or null if there are no more."),
			}),
			annotations: { title: "List company members", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		},
		async ({ limit, offset }) => {
			// The check is here, inside the call. Hiding the tool from a list would not stop anyone.
			if (caller.role !== "admin") {
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: "403 Forbidden: only company admins can list members, and you are signed in as a member. Ask a company admin. Trying again won't help.",
						},
					],
				};
			}
			const { members, total } = await listMembers(env.AUTH_DB, caller.orgId, { limit, offset });
			const nextOffset = offset + members.length < total ? offset + members.length : null;
			const lines = members.map((m) => `- ${m.name} | ${m.email} | ${m.role}`);
			return {
				content: [{ type: "text", text: [`Showing ${members.length} of ${total} members:`, ...lines].join("\n") }],
				structuredContent: { members, total, nextOffset },
			};
		},
	);
}
