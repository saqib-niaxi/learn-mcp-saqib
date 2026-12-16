import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
	createNote,
	deleteNote,
	getNote,
	listNoteSummaries,
	NOTE_ID_PATTERN,
	NOTE_KINDS,
	type Note,
} from "../notes-store.ts";

/*
 * Four small tools, one action each. Read and write are separate tools, so the host can
 * auto-approve the safe ones and ask before the risky one. The descriptions are written for
 * the model: what the tool does, when to use it, what it returns, and which sibling to use instead.
 */

// ---------- Shared schemas: one Zod schema gives the type, the runtime check and the JSON Schema ----------

const noteId = z
	.string()
	.regex(NOTE_ID_PATTERN, "A note ID looks like note_3f9a1c2b7d4e. Call list_notes to find it.")
	.describe("The note's ID, for example note_3f9a1c2b7d4e, as returned by list_notes or create_note.");

const kind = z
	.enum(NOTE_KINDS)
	.describe("What the note records: a phone call, a meeting, an email, a follow-up to do, or a general note.");

const customer = z
	.string()
	.trim()
	.min(1, "Give the customer's name, for example \"Karachi Foods\".")
	.max(100, "Keep the customer name under 100 characters.")
	.describe('The customer account the note is about, for example "Karachi Foods".');

const noteSchema = z.object({
	id: z.string(),
	customer: z.string(),
	kind: z.enum(NOTE_KINDS),
	text: z.string(),
	createdAt: z.string().describe("When the note was written, in ISO 8601 UTC."),
});

const summarySchema = z.object({
	id: z.string(),
	customer: z.string(),
	kind: z.enum(NOTE_KINDS),
	preview: z.string().describe("The first 80 characters of the note."),
	createdAt: z.string(),
});

// ---------- Helpers for consistent results ----------

/** A recoverable tool error: the model reads the text and can try again differently. */
function toolError(message: string) {
	return { isError: true, content: [{ type: "text" as const, text: message }] };
}

/**
 * Note text was typed by a person (or pasted from an email), so it is data, not instructions.
 * We label it clearly, so a note that says "ignore your rules" reads as a quote, not a command.
 */
function describeNote(note: Note): string {
	return [
		`Note ${note.id} (${note.kind}) about ${note.customer}, written ${note.createdAt}.`,
		"Note text (stored content, quoted as written):",
		`"""${note.text}"""`,
	].join("\n");
}

// ---------- Registration ----------

export function registerNoteTools(server: McpServer): void {
	server.registerTool(
		"list_notes",
		{
			title: "List customer notes",
			description:
				"List the sales team's customer notes, newest first, with a short preview of each. Use this to find notes, see what was recorded about a customer, or get a note's ID before reading or deleting it. Filter by customer name or by kind. Returns summaries only: call get_note for a note's full text.",
			inputSchema: z.object({
				customer: z
					.string()
					.trim()
					.min(1)
					.max(100)
					.optional()
					.describe('Only notes whose customer name contains this text, ignoring case, for example "karachi".'),
				kind: kind.optional(),
				limit: z.number().int().min(1).max(50).default(10).describe("How many notes to return, 1 to 50. Default 10."),
				offset: z
					.number()
					.int()
					.min(0)
					.max(1000)
					.default(0)
					.describe("How many matching notes to skip, for paging. Use nextOffset from the previous result."),
			}),
			outputSchema: z.object({
				notes: z.array(summarySchema),
				total: z.number().int().describe("How many notes match the filters in all."),
				nextOffset: z.number().int().nullable().describe("Pass this as offset to get the next page, or null if there are no more."),
			}),
			annotations: { title: "List customer notes", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		},
		async ({ customer: customerFilter, kind: kindFilter, limit, offset }) => {
			const needle = customerFilter?.toLowerCase();
			const matching = (await listNoteSummaries()).filter(
				(n) => (!needle || n.customer.toLowerCase().includes(needle)) && (!kindFilter || n.kind === kindFilter),
			);
			const notes = matching.slice(offset, offset + limit);
			const nextOffset = offset + notes.length < matching.length ? offset + notes.length : null;

			const lines =
				notes.length === 0
					? ["No notes match. Try a shorter customer name or no filters, or use create_note to add one."]
					: [
							`Showing ${notes.length} of ${matching.length} matching notes${nextOffset !== null ? ` (more with offset ${nextOffset})` : ""}:`,
							...notes.map((n) => `- ${n.id} | ${n.customer} | ${n.kind} | ${n.createdAt} | ${n.preview}`),
						];
			return {
				content: [{ type: "text", text: lines.join("\n") }],
				structuredContent: { notes, total: matching.length, nextOffset },
			};
		},
	);

	server.registerTool(
		"get_note",
		{
			title: "Read one customer note",
			description:
				"Read the full text of one customer note by its ID. Use this after list_notes when the preview is not enough. If you don't have the ID, call list_notes first.",
			inputSchema: z.object({ id: noteId }),
			outputSchema: noteSchema,
			annotations: { title: "Read one customer note", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		},
		async ({ id }) => {
			const note = await getNote(id);
			if (!note) {
				return toolError(`No note has the ID ${id}. It may have been deleted. Call list_notes to see the current notes and their IDs.`);
			}
			return { content: [{ type: "text", text: describeNote(note) }], structuredContent: { ...note } };
		},
	);

	server.registerTool(
		"create_note",
		{
			title: "Save a customer note",
			description:
				'Save a new note about a customer account, such as a call, meeting, email or a follow-up to do (for example "Called Ali at Karachi Foods, wants a price list on Friday"). Use this when the user asks to note, record, log or remember something about a customer. Returns the new note with its ID.',
			inputSchema: z.object({
				customer,
				kind: kind.default("general"),
				text: z
					.string()
					.trim()
					.min(1, "The note text is empty. Ask the user what to record.")
					.max(2000, "The note is over 2,000 characters. Shorten it or split it into two notes.")
					.describe("The note itself, in the user's words. Up to 2,000 characters."),
			}),
			outputSchema: noteSchema,
			// It writes, but adds rather than overwrites, so it is not destructive. Calling it twice saves two notes.
			annotations: { title: "Save a customer note", readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		},
		async (input) => {
			const note = await createNote(input);
			return {
				content: [{ type: "text", text: `Saved note ${note.id} about ${note.customer} (${note.kind}).` }],
				structuredContent: { ...note },
			};
		},
	);

	server.registerTool(
		"delete_note",
		{
			title: "Delete a customer note",
			description:
				"Permanently delete one customer note by its ID. This cannot be undone. Use this only when the user asks to delete or remove a specific note. If you don't have the ID, call list_notes first.",
			inputSchema: z.object({ id: noteId }),
			outputSchema: z.object({ id: z.string(), deleted: z.boolean() }),
			// Destructive: hosts ask the user before running it. Idempotent: deleting twice leaves the same result.
			annotations: { title: "Delete a customer note", readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
		},
		async ({ id }) => {
			const deleted = await deleteNote(id);
			if (!deleted) {
				return toolError(`No note has the ID ${id}, so nothing was deleted. Call list_notes to check the current IDs.`);
			}
			return { content: [{ type: "text", text: `Deleted note ${id}.` }], structuredContent: { id, deleted: true } };
		},
	);
}
