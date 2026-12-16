import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

const inputSchema = z.object({
	timezone: z
		.string()
		.min(1)
		.max(64)
		.optional()
		.describe(
			"An IANA time zone name such as \"Asia/Karachi\", \"Europe/London\" or \"America/New_York\". Leave it out for UTC.",
		),
});

const outputSchema = z.object({
	timezone: z.string().describe("The IANA time zone the time is shown in."),
	localTime: z.string().describe("The current date and time in that zone, in a readable form."),
	iso: z.string().describe("The current instant in ISO 8601 UTC, for example 2026-12-16T08:30:00.000Z."),
});

/** Returns true if the runtime knows this IANA zone. */
function isValidTimeZone(zone: string): boolean {
	try {
		new Intl.DateTimeFormat("en-US", { timeZone: zone });
		return true;
	} catch {
		return false;
	}
}

export function registerGetTime(server: McpServer): void {
	server.registerTool(
		"get_time",
		{
			title: "Get the current time",
			description:
				"Get the current date and time, optionally in a given IANA time zone (for example \"Asia/Karachi\" for Lahore or Karachi). Use this when the user asks what time or date it is anywhere. For a city, pass its IANA zone name. Without a timezone it returns UTC.",
			inputSchema,
			outputSchema,
			annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		},
		async ({ timezone }) => {
			const zone = timezone ?? "UTC";
			if (!isValidTimeZone(zone)) {
				// A clear, recoverable error: the model can read it and retry with a valid zone.
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: `"${zone}" is not a known IANA time zone. Use a name like "Asia/Karachi" or "Europe/London", or leave timezone out for UTC.`,
						},
					],
				};
			}
			const now = new Date();
			const localTime = new Intl.DateTimeFormat("en-GB", {
				timeZone: zone,
				dateStyle: "full",
				timeStyle: "long",
			}).format(now);
			const result = { timezone: zone, localTime, iso: now.toISOString() };
			return {
				content: [{ type: "text", text: `It is ${localTime} (${zone}).` }],
				structuredContent: result,
			};
		},
	);
}
