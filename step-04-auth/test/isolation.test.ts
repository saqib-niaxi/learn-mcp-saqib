import { env } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";
import { callTool, listTools, rpc, useToken } from "./helpers.ts";
import { addMember, connectTo, postJson, send, signUp, tokenRequest } from "./sign-in.ts";

async function saveNote(token: string, text: string): Promise<string> {
	useToken(token);
	const reply = await callTool("create_note", { customer: "Karachi Foods", text });
	return reply.result?.structuredContent?.id as string;
}

async function noteIds(token: string): Promise<string[]> {
	useToken(token);
	const reply = await callTool("list_notes", {});
	return (reply.result?.structuredContent?.notes as { id: string }[]).map((n) => n.id);
}

const pingStatus = async (token: string): Promise<number> =>
	(
		await send("/mcp", {
			method: "POST",
			headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
		})
	).status;

describe("notes belong to one person in one company", () => {
	it("hides a note from another person, through every tool and resource", async () => {
		const [sana, bilal] = await Promise.all([signUp("Sana"), signUp("Bilal")]);
		const id = await saveNote(sana.token, "Private to Sana.");

		expect(await noteIds(bilal.token)).toEqual([]);
		expect((await callTool("get_note", { id })).result?.isError).toBe(true);
		expect((await callTool("delete_note", { id })).result?.isError).toBe(true);
		const uri = `note://${id}`;
		expect((await rpc("resources/read", { uri }, uri)).error).toBeDefined();
		const listed = await rpc<{ resources: unknown[]; cacheScope?: string }>("resources/list", {});
		expect(listed.result?.resources).toEqual([]);
		// Nobody but the caller may keep a copy of a personal list.
		expect(listed.result?.cacheScope).toBe("private");

		// Bilal's delete changed nothing.
		expect(await noteIds(sana.token)).toEqual([id]);
	});

	it("hides a note from a colleague, even from the company's admin", async () => {
		const [sana, bilal] = await Promise.all([signUp("Sana"), signUp("Bilal")]);
		await addMember(sana.orgId, bilal.userId, "member");
		const id = await saveNote(await connectTo(bilal, sana.orgId), "Bilal's note at Sana's company.");
		useToken(sana.token);
		expect((await callTool("get_note", { id })).result?.isError).toBe(true);
	});

	it("keeps one person's notes apart in two companies", async () => {
		const [sana, bilal] = await Promise.all([signUp("Sana"), signUp("Bilal")]);
		await addMember(sana.orgId, bilal.userId, "member");
		const atSanas = await connectTo(bilal, sana.orgId);
		const id = await saveNote(atSanas, "Only in Sana's company.");
		expect(await noteIds(atSanas)).toEqual([id]);
		expect(await noteIds(bilal.token)).toEqual([]);
	});

	it("stores each note under its company and user", async () => {
		const sana = await signUp("Sana");
		const id = await saveNote(sana.token, "Where am I?");
		expect(await env.NOTES.get(`org:${sana.orgId}:user:${sana.userId}:note:${id}`)).not.toBeNull();
	});

	it("ignores a company or user ID sent as a tool argument", async () => {
		const [sana, bilal] = await Promise.all([signUp("Sana"), signUp("Bilal")]);
		const id = await saveNote(sana.token, "Private to Sana.");
		useToken(bilal.token);
		const reply = await callTool("get_note", { id, orgId: sana.orgId, userId: sana.userId });
		expect(reply.result?.isError).toBe(true);
	});
});

describe("roles", () => {
	it("lets an admin list members, and only of their own company", async () => {
		const [sana, bilal] = await Promise.all([signUp("Sana"), signUp("Bilal")]);
		useToken(sana.token);
		const reply = await callTool("list_company_members", {});
		const members = reply.result?.structuredContent?.members as { email: string; role: string }[];
		expect(members).toEqual([{ name: "Sana", email: sana.email, role: "admin" }]);
		expect(JSON.stringify(reply)).not.toContain(bilal.email);
	});

	it("gives a member a clear 403 when they call the admin tool", async () => {
		const [sana, bilal] = await Promise.all([signUp("Sana"), signUp("Bilal")]);
		await addMember(sana.orgId, bilal.userId, "member");
		useToken(await connectTo(bilal, sana.orgId));
		const reply = await callTool("list_company_members", {});
		expect(reply.result?.isError).toBe(true);
		expect(reply.result?.content[0]?.text).toContain("403 Forbidden");
		expect(JSON.stringify(reply)).not.toContain(sana.email);
	});

	it("applies a demotion on the very next call, with the same token", async () => {
		const sana = await signUp("Sana");
		useToken(sana.token);
		expect((await callTool("list_company_members", {})).result?.isError).toBeFalsy();
		await env.AUTH_DB.prepare('UPDATE "member" SET "role" = ? WHERE "userId" = ?').bind("member", sana.userId).run();
		expect((await callTool("list_company_members", {})).result?.isError).toBe(true);
	});

	it("shuts out a removed member at once, and won't renew their token", async () => {
		const sana = await signUp("Sana");
		expect(await pingStatus(sana.token)).toBe(200);
		await env.AUTH_DB.prepare('DELETE FROM "member" WHERE "userId" = ?').bind(sana.userId).run();
		expect(await pingStatus(sana.token)).toBe(403);
		const renewed = await tokenRequest({ grant_type: "refresh_token", refresh_token: sana.refreshToken, client_id: sana.clientId });
		expect(renewed.status).toBe(400);
		expect(((await renewed.json()) as { error: string }).error).toBe("invalid_grant");
	});

	it("won't let anyone choose a company they don't belong to", async () => {
		const [sana, bilal] = await Promise.all([signUp("Sana"), signUp("Bilal")]);
		const response = await postJson("/api/auth/organization/set-active", { organizationId: sana.orgId }, bilal.cookie);
		expect(response.status).toBe(403);
	});

	it("never takes a company or user ID as a tool input", async () => {
		useToken((await signUp("Sana")).token);
		const tools = (await listTools()) as { name: string; inputSchema?: { properties?: Record<string, unknown> } }[];
		for (const tool of tools) {
			expect(Object.keys(tool.inputSchema?.properties ?? {}).filter((k) => /org|company|user|tenant/i.test(k))).toEqual([]);
		}
	});
});
