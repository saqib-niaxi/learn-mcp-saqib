import { type McpServer, ResourceNotFoundError, ResourceTemplate } from "@modelcontextprotocol/server";
import type { Caller } from "../caller.ts";
import { describeNote } from "../note-format.ts";
import { getNote, listNoteSummaries, NOTE_ID_PATTERN } from "../notes-store.ts";

/*
 * RESOURCES: read-only data at an address (a URI) that the app or the user chooses to attach.
 *
 * A tool is something the model decides to call. A resource is something the host app shows
 * in a picker (an "attach" or "+" menu) so a person can add it to the chat on purpose, like
 * attaching a file. Here every note is a resource at note://<id>.
 *
 * One registration covers every note through a resource TEMPLATE, note://{id} (RFC 6570).
 *   - resources/templates/list tells the client the pattern exists.
 *   - resources/list returns concrete URIs (the newest notes) for the picker.
 *   - resources/read fills the template: note://note_3f9a1c2b7d4e -> { id: "note_3f9a1c2b7d4e" }.
 *
 * Reading a resource must change nothing: no "mark as read", no counters. A client may read
 * it at any time, more than once, without asking anyone. Anything with an effect is a tool.
 */

// The SDK's McpServer does not page resources/list, so we list only the newest notes.
// The template still lets a client read any of the CALLER'S notes by ID, listed or not.
const MAX_LISTED = 50;

export function registerNoteResources(server: McpServer, caller: Caller): void {
	server.registerResource(
		"note",
		new ResourceTemplate("note://{id}", {
			list: async () => {
				const summaries = (await listNoteSummaries(caller)).slice(0, MAX_LISTED);
				return {
					resources: summaries.map((n) => ({
						uri: `note://${n.id}`,
						name: n.id,
						// The title is what a person sees in the attach menu, so make it recognisable.
						title: `${n.customer}: ${n.kind} (${n.createdAt.slice(0, 10)})`,
						description: n.preview,
						mimeType: "text/plain",
					})),
				};
			},
			// Lets clients (the MCP Inspector, for example) autocomplete a note ID while typing.
			complete: {
				id: async (value) =>
					(await listNoteSummaries(caller))
						.map((n) => n.id)
						.filter((id) => id.startsWith(value))
						.slice(0, 20),
			},
		}),
		{
			title: "Customer note",
			description:
				"One of your own customer notes, as plain text: who it is about, what kind of note it is, when it was written, and the note itself. Attach it to give the conversation that note's full text.",
			mimeType: "text/plain",
			// Notes change whenever someone creates or deletes one, so nobody may cache a read
			// (ttlMs 0), and only the caller may keep it (private). Notes belong to
			// a user, and a shared cache must never hand one user's note to another.
			cacheHint: { ttlMs: 0, cacheScope: "private" },
		},
		async (uri, { id }) => {
			// The SDK fills the template variables as string | string[]; one {id} gives one string.
			const noteId = Array.isArray(id) ? id[0] : id;
			// A URI is an address, not a permission. Someone else's note gives the same
			// "not found" as a note that doesn't exist, so an ID can't be used to probe for notes.
			const note = noteId && NOTE_ID_PATTERN.test(noteId) ? await getNote(caller, noteId) : null;
			if (!note) {
				throw new ResourceNotFoundError(
					uri.href,
					`No note at ${uri.href}. It may have been deleted. List resources, or call list_notes, to see the current notes.`,
				);
			}
			return {
				contents: [{ uri: uri.href, mimeType: "text/plain", text: describeNote(note) }],
			};
		},
	);
}
