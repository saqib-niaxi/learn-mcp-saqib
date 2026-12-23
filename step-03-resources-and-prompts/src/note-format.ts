import type { Note } from "./notes-store.ts";

/**
 * Note text was typed by a person (or pasted from an email), so it is data, not instructions.
 * We label it clearly, so a note that says "ignore your rules" reads as a quote, not a command.
 * Used by the get_note tool AND the note://{id} resource: injection can ride in any text the
 * model reads, whoever attached it, so both paths quote the note the same way.
 */
export function describeNote(note: Note): string {
	return [
		`Note ${note.id} (${note.kind}) about ${note.customer}, written ${note.createdAt}.`,
		"Note text (stored content, quoted as written):",
		`"""${note.text}"""`,
	].join("\n");
}
