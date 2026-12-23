import { beforeAll, describe, expect, it } from "vite-plus/test";
import { callTool, openListenStream, readEvents, rpc, useToken } from "./helpers.ts";
import { signUp } from "./sign-in.ts";

// Every request needs a signed-in person now.
beforeAll(async () => useToken((await signUp("Sana")).token));

interface ResourceList {
	resources: { uri: string; name: string; title?: string; mimeType?: string }[];
}
interface ReadResult {
	contents: { uri: string; mimeType?: string; text: string }[];
}

async function createNote(customer: string, text: string, kind = "call"): Promise<string> {
	const reply = await callTool("create_note", { customer, kind, text });
	return reply.result?.structuredContent?.id as string;
}

describe("notes as resources", () => {
	it("advertises the note://{id} template", async () => {
		const reply = await rpc<{ resourceTemplates: { uriTemplate: string; name: string }[] }>("resources/templates/list", {});
		expect(reply.result?.resourceTemplates.map((t) => t.uriTemplate)).toContain("note://{id}");
	});

	it("creates a note, lists it as a resource, and reads it back over MCP", async () => {
		const id = await createNote("Quetta Wholesale", "Asked for a quote on 200 cartons.");

		const listed = await rpc<ResourceList>("resources/list", {});
		const entry = listed.result?.resources.find((r) => r.uri === `note://${id}`);
		expect(entry).toBeDefined();
		expect(entry?.title).toContain("Quetta Wholesale");
		expect(entry?.mimeType).toBe("text/plain");

		const uri = `note://${id}`;
		const read = await rpc<ReadResult>("resources/read", { uri }, uri);
		expect(read.error).toBeUndefined();
		expect(read.result?.contents[0]?.uri).toBe(uri);
		// The note's text is quoted as data, the same way get_note shows it.
		expect(read.result?.contents[0]?.text).toContain('"""Asked for a quote on 200 cartons."""');
	});

	it("answers a missing or malformed note with a not-found error", async () => {
		for (const uri of ["note://note_000000000000", "note://not-a-note-id"]) {
			const read = await rpc<ReadResult>("resources/read", { uri }, uri);
			expect(read.result).toBeUndefined();
			expect(read.error?.message).toBeDefined();
		}
	});

	it("stops listing a note once it is deleted", async () => {
		const id = await createNote("Multan Mills", "Wrong customer, delete me.");
		await callTool("delete_note", { id });
		const listed = await rpc<ResourceList>("resources/list", {});
		expect(listed.result?.resources.some((r) => r.uri === `note://${id}`)).toBe(false);
	});

	it("accepts a subscriptions/listen stream for resource list changes", async () => {
		// The server declares resources.listChanged, so it honours this filter and acknowledges it.
		// Watching the list_changed notice itself arrive is a manual curl check (see NOTES.md):
		// in the test runtime, a stream opened by one request can't be written to by another
		// request and then read by the test, so vitest can't observe the cross-request push.
		const stream = await openListenStream({ resourcesListChanged: true });
		expect(stream.headers.get("content-type")).toContain("text/event-stream");
		const seen = await readEvents(stream, (m) => m.method === "notifications/subscriptions/acknowledged");
		const ack = seen.find((m) => m.method === "notifications/subscriptions/acknowledged") as
			| { params?: { notifications?: Record<string, unknown> } }
			| undefined;
		expect(ack?.params?.notifications).toEqual({ resourcesListChanged: true });
	});
});

describe("the summarize_notes prompt", () => {
	interface PromptList {
		prompts: { name: string; arguments?: { name: string; required?: boolean }[] }[];
	}
	interface PromptResult {
		messages: { role: string; content: { type: string; text: string } }[];
	}

	it("is listed with one optional tag argument", async () => {
		const reply = await rpc<PromptList>("prompts/list", {});
		const prompt = reply.result?.prompts.find((p) => p.name === "summarize_notes");
		expect(prompt).toBeDefined();
		expect(prompt?.arguments).toEqual([expect.objectContaining({ name: "tag" })]);
		expect(prompt?.arguments?.[0]?.required).toBeFalsy();
	});

	it("returns messages that point the model at the notes tools, with and without a tag", async () => {
		const all = await rpc<PromptResult>("prompts/get", { name: "summarize_notes", arguments: {} }, "summarize_notes");
		const text = all.result?.messages[0]?.content.text ?? "";
		expect(all.result?.messages[0]?.role).toBe("user");
		expect(text).toContain("list_notes");
		expect(text).toContain("note://{id}");

		const byKind = await rpc<PromptResult>(
			"prompts/get",
			{ name: "summarize_notes", arguments: { tag: "follow_up" } },
			"summarize_notes",
		);
		expect(byKind.result?.messages[0]?.content.text).toContain('kind: "follow_up"');

		const byCustomer = await rpc<PromptResult>(
			"prompts/get",
			{ name: "summarize_notes", arguments: { tag: "Karachi" } },
			"summarize_notes",
		);
		expect(byCustomer.result?.messages[0]?.content.text).toContain('customer: "Karachi"');
	});
});
