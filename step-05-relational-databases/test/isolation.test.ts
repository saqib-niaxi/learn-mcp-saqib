import { env } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";
import { callTool, listTools, useToken } from "./helpers.ts";
import { addMember, connectTo, postJson, send, signUp, tokenRequest } from "./sign-in.ts";

const pingStatus = async (token: string): Promise<number> =>
	(
		await send("/mcp", {
			method: "POST",
			headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
		})
	).status;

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
