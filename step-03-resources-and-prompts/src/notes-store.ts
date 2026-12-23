import { env } from "cloudflare:workers";

/**
 * All Workers KV access for notes lives here, so the tools never build keys themselves.
 *
 * Why KV and not a variable in memory: Cloudflare runs many copies (isolates) of this Worker
 * around the world and may start or stop them at any moment. A note kept in memory would exist
 * only in the copy that created it, and would vanish when that copy is recycled. KV is shared
 * by every copy. It is eventually consistent: a change can take up to a minute to show up in
 * other regions, which is fine for notes (business data moves to Postgres in step 5).
 */

export const NOTE_KINDS = ["call", "meeting", "email", "follow_up", "general"] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

export interface Note {
	id: string;
	customer: string;
	kind: NoteKind;
	text: string;
	createdAt: string;
}

/** A short summary kept in the KV key's metadata, so listing needs no extra reads. */
export interface NoteSummary {
	id: string;
	customer: string;
	kind: NoteKind;
	preview: string;
	createdAt: string;
}

// Note IDs look like note_3f9a1c2b7d4e: easy for the model to copy, and checkable by a regex.
export const NOTE_ID_PATTERN = /^note_[a-f0-9]{12}$/;
const KEY_PREFIX = "note:";
// Enough for a notes demo. Real data with real volume moves to Postgres in step 5.
const MAX_KEYS_SCANNED = 1000;

const keyFor = (id: string): string => `${KEY_PREFIX}${id}`;

function newNoteId(): string {
	return `note_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
}

function previewOf(text: string): string {
	return text.length > 80 ? `${text.slice(0, 77)}...` : text;
}

export async function createNote(input: { customer: string; kind: NoteKind; text: string }): Promise<Note> {
	const note: Note = { id: newNoteId(), ...input, createdAt: new Date().toISOString() };
	const metadata: NoteSummary = {
		id: note.id,
		customer: note.customer,
		kind: note.kind,
		preview: previewOf(note.text),
		createdAt: note.createdAt,
	};
	await env.NOTES.put(keyFor(note.id), JSON.stringify(note), { metadata });
	return note;
}

export async function getNote(id: string): Promise<Note | null> {
	return env.NOTES.get<Note>(keyFor(id), "json");
}

/** Returns false if there was no such note. */
export async function deleteNote(id: string): Promise<boolean> {
	const existing = await env.NOTES.get(keyFor(id));
	if (existing === null) return false;
	await env.NOTES.delete(keyFor(id));
	return true;
}

/** Every note's summary, newest first. */
export async function listNoteSummaries(): Promise<NoteSummary[]> {
	const summaries: NoteSummary[] = [];
	let cursor: string | undefined;
	do {
		const page = await env.NOTES.list<NoteSummary>({ prefix: KEY_PREFIX, cursor });
		for (const key of page.keys) {
			if (key.metadata) summaries.push(key.metadata);
		}
		cursor = page.list_complete ? undefined : page.cursor;
	} while (cursor && summaries.length < MAX_KEYS_SCANNED);
	return summaries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
