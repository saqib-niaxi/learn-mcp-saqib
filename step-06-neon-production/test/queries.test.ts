import { afterEach, beforeAll, expect, it, vi } from "vite-plus/test";
import { database, forTenant } from "../src/db.ts";
import { callerOf, EXAMPLE_CALLS, ownerUrl, twoCompanies } from "./companies.ts";
import { callTool, useToken } from "./helpers.ts";
import type { Person } from "./sign-in.ts";

/*
 * The check of the queries themselves. Row-level security hides a query that forgot its company
 * filter, so the data matrix can't notice one. Here the server connects as the owner, which skips
 * every policy, so each query has only its own WHERE clause to keep the companies apart.
 * This runs on the throwaway test database only.
 */

const policiesOff = () => vi.spyOn(database, "url").mockReturnValue(ownerUrl);
afterEach(() => {
	vi.restoreAllMocks();
});

let bilal: Person;
beforeAll(async () => {
	({ bilal } = await twoCompanies());
	useToken(bilal.token);
});

it("really runs without row-level security, or it would prove nothing", async () => {
	const companiesSeen = () => forTenant(callerOf(bilal), async (db) => (await db.query("SELECT DISTINCT org_id FROM orders")).rowCount);
	expect(await companiesSeen()).toBe(1);
	policiesOff();
	expect(await companiesSeen()).toBeGreaterThan(1);
});

for (const [tool, calls] of Object.entries(EXAMPLE_CALLS)) {
	it(`${tool} gives the same answers with the policies off`, async () => {
		const ask = () => Promise.all(calls.map(async (args) => (await callTool(tool, args)).result));
		const guarded = await ask();
		policiesOff();
		const unguarded = await ask();
		calls.forEach((args, i) => expect(unguarded[i], JSON.stringify(args)).toEqual(guarded[i]));
	});
}

it("create_order saves with only its own company's numbers and prices, with the policies off", async () => {
	policiesOff();
	const reply = await callTool("create_order", { customer: "Bilal's Buyer", items: [{ product: "Dried Fish", quantity: 2 }] });
	// Another company's orders go up to SO-1120, so a query without its filter would give SO-1121.
	expect(reply.result?.structuredContent).toMatchObject({ orderNo: "SO-1001", total: 1000 });
});
