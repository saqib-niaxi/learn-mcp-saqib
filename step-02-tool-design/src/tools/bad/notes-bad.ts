import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createNote, deleteNote, getNote, listNoteSummaries, type NoteKind } from "../../notes-store.ts";

/*
 * DELIBERATELY BAD. A teaching example for TOOL-DESIGN.md, never registered on the live server
 * (src/server.ts does not import it). It does the same job as the four tools in ../notes.ts,
 * squeezed into one vague tool. See TOOL-DESIGN.md for what is wrong with it.
 */
export function registerBadNotesTool(server: McpServer): void {
	server.registerTool(
		"notes", // Vague name: no verb, and none of the words users say ("save", "customer", "delete").
		{
			// No title, no description, no annotations: the model and the host must guess.
			inputSchema: z.object({
				action: z.string(), // Free text: "add", "new", "remove", "show"... which ones work?
				data: z.record(z.string(), z.unknown()).optional(), // Anything goes, nothing is described.
			}),
		},
		async ({ action, data }) => {
			// One tool that both reads and deletes, so a host can't auto-approve the safe calls.
			if (action === "create") {
				const note = await createNote({
					customer: String(data?.customer ?? ""),
					kind: (data?.kind as NoteKind) ?? "general", // Unchecked: any string gets stored.
					text: String(data?.text ?? ""),
				});
				return { content: [{ type: "text", text: JSON.stringify(note) }] };
			}
			if (action === "get") {
				const note = await getNote(String(data?.id));
				return { content: [{ type: "text", text: JSON.stringify(note) }] }; // "null" if missing: no hint what to do.
			}
			if (action === "delete") {
				await deleteNote(String(data?.id));
				return { content: [{ type: "text", text: "ok" }] }; // "ok" even when nothing was deleted.
			}
			if (action === "list") {
				return { content: [{ type: "text", text: JSON.stringify(await listNoteSummaries()) }] }; // Every note, unpaged.
			}
			throw new Error("bad action"); // Opaque: the model can't tell which actions exist.
		},
	);
}
