import { beforeAll, describe, expect, it } from "vite-plus/test";
import { callTool, listTools, useToken } from "./helpers.ts";
import { signUp } from "./sign-in.ts";

// Every request needs a signed-in person now.
beforeAll(async () => useToken((await signUp("Sana")).token));

describe("notes tools", () => {
	it("lists exactly our five tools, with the right safety annotations", async () => {
		const tools = await listTools();
		expect(tools.map((t) => t.name).sort()).toEqual(["create_note", "delete_note", "get_note", "list_company_members", "list_notes"]);
		const byName = Object.fromEntries(tools.map((t) => [t.name, t.annotations]));
		expect(byName.list_notes?.readOnlyHint).toBe(true);
		expect(byName.get_note?.readOnlyHint).toBe(true);
		expect(byName.create_note?.readOnlyHint).toBe(false);
		expect(byName.delete_note?.destructiveHint).toBe(true);
	});

	it("creates, reads, lists and deletes a note", async () => {
		const created = await callTool("create_note", {
			customer: "Karachi Foods",
			kind: "call",
			text: "Called Ali, wants a price list on Friday.",
		});
		expect(created.result?.isError).toBeFalsy();
		const id = created.result?.structuredContent?.id as string;
		expect(id).toMatch(/^note_[a-f0-9]{12}$/);

		const read = await callTool("get_note", { id });
		expect(read.result?.structuredContent?.text).toBe("Called Ali, wants a price list on Friday.");

		const listed = await callTool("list_notes", { customer: "karachi" });
		const ids = (listed.result?.structuredContent?.notes as { id: string }[]).map((n) => n.id);
		expect(ids).toContain(id);

		const deleted = await callTool("delete_note", { id });
		expect(deleted.result?.structuredContent).toEqual({ id, deleted: true });

		const gone = await callTool("get_note", { id });
		expect(gone.result?.isError).toBe(true);
		expect(gone.result?.content[0]?.text).toContain("list_notes");
	});

	it("filters by kind and pages with offset", async () => {
		for (let i = 0; i < 3; i++) {
			await callTool("create_note", { customer: "Lahore Traders", kind: "follow_up", text: `Follow-up ${i}` });
		}
		const page1 = await callTool("list_notes", { customer: "lahore", kind: "follow_up", limit: 2 });
		expect((page1.result?.structuredContent?.notes as unknown[]).length).toBe(2);
		expect(page1.result?.structuredContent?.nextOffset).toBe(2);
		const page2 = await callTool("list_notes", { customer: "lahore", kind: "follow_up", limit: 2, offset: 2 });
		expect((page2.result?.structuredContent?.notes as unknown[]).length).toBe(1);
		expect(page2.result?.structuredContent?.nextOffset).toBeNull();
	});

	it("returns recoverable errors instead of throwing", async () => {
		const badId = await callTool("get_note", { id: "42" });
		expect(badId.result?.isError).toBe(true);
		expect(badId.result?.content[0]?.text).toContain("note_");

		const missing = await callTool("delete_note", { id: "note_000000000000" });
		expect(missing.result?.isError).toBe(true);
		expect(missing.result?.content[0]?.text).toContain("nothing was deleted");

		const badKind = await callTool("create_note", { customer: "X", kind: "party", text: "hi" });
		expect(badKind.result?.isError).toBe(true);

		const empty = await callTool("create_note", { customer: "X", text: "   " });
		expect(empty.result?.isError).toBe(true);
	});

	it("keeps 20 concurrent create_note calls apart (no shared state in the Worker)", async () => {
		const customers = Array.from({ length: 20 }, (_, i) => `Customer ${i + 1}`);
		const replies = await Promise.all(customers.map((c) => callTool("create_note", { customer: c, text: `Note for ${c}` })));
		const ids = new Set<string>();
		replies.forEach((reply, i) => {
			expect(reply.result?.structuredContent?.customer).toBe(customers[i]);
			expect(reply.result?.structuredContent?.text).toBe(`Note for ${customers[i]}`);
			ids.add(reply.result?.structuredContent?.id as string);
		});
		expect(ids.size).toBe(20);
	});
});
