/**
 * Companies (tenants) and memberships, read straight from Better Auth's tables in D1.
 * Every function takes the company or user ID from the server's own code, never from a tool argument.
 */

export type Role = "admin" | "member";

export interface Company {
	id: string;
	name: string;
}

export interface CompanyMember {
	name: string;
	email: string;
	role: Role;
}

// Anything that is not exactly "admin" gets the lesser rights, so an unknown value can't grant power.
const toRole = (value: string): Role => (value === "admin" ? "admin" : "member");

/** The user's CURRENT role in a company, or null if they are not (or no longer) a member. */
export async function getRole(db: D1Database, orgId: string, userId: string): Promise<Role | null> {
	const row = await db
		.prepare('SELECT role FROM "member" WHERE "organizationId" = ? AND "userId" = ?')
		.bind(orgId, userId)
		.first<{ role: string }>();
	return row ? toRole(row.role) : null;
}

export async function listCompanies(db: D1Database, userId: string): Promise<Company[]> {
	const { results } = await db
		.prepare(
			'SELECT o."id", o."name" FROM "member" m JOIN "organization" o ON o."id" = m."organizationId" WHERE m."userId" = ? ORDER BY m."createdAt", o."id"',
		)
		.bind(userId)
		.all<Company>();
	return results;
}

export async function listMembers(
	db: D1Database,
	orgId: string,
	page: { limit: number; offset: number },
): Promise<{ members: CompanyMember[]; total: number }> {
	const [rows, count] = await Promise.all([
		db
			.prepare(
				'SELECT u."name", u."email", m."role" FROM "member" m JOIN "user" u ON u."id" = m."userId" WHERE m."organizationId" = ? ORDER BY u."name", u."id" LIMIT ? OFFSET ?',
			)
			.bind(orgId, page.limit, page.offset)
			.all<{ name: string; email: string; role: string }>(),
		db.prepare('SELECT count(*) AS total FROM "member" WHERE "organizationId" = ?').bind(orgId).first<{ total: number }>(),
	]);
	return { members: rows.results.map((m) => ({ ...m, role: toRole(m.role) })), total: count?.total ?? 0 };
}

/**
 * Gives a new user a company of their own, with them as its admin. Runs on every sign-in, but
 * creates the company only once: its slug is built from the user's ID and slugs are unique.
 * The two inserts run as one D1 batch, so there is never a company without its admin.
 */
export async function ensurePersonalCompany(db: D1Database, userId: string): Promise<void> {
	const slug = `personal-${userId}`;
	const exists = () => db.prepare('SELECT 1 FROM "organization" WHERE "slug" = ?').bind(slug).first();
	if (await exists()) return;

	const user = await db.prepare('SELECT "name" FROM "user" WHERE "id" = ?').bind(userId).first<{ name: string }>();
	if (!user) return;
	const orgId = crypto.randomUUID();
	const now = new Date().toISOString();
	try {
		await db.batch([
			db
				.prepare('INSERT INTO "organization" ("id", "name", "slug", "createdAt") VALUES (?, ?, ?, ?)')
				.bind(orgId, `${user.name}'s company`, slug, now),
			db
				.prepare('INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt") VALUES (?, ?, ?, ?, ?)')
				.bind(crypto.randomUUID(), orgId, userId, "admin", now),
		]);
	} catch (error) {
		// Two sign-ins at the same moment: the other one created it first, which is fine.
		if (!(await exists())) throw error;
	}
}
