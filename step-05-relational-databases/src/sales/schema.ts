import type { Client } from "pg";

export interface TableInfo {
	name: string;
	purpose: string;
	columns: { name: string; type: string; required: boolean }[];
	/** Keys and rules as Postgres writes them, for example "PRIMARY KEY (org_id, order_id)". */
	keys: string[];
}

/** Reads the design from the live database, so the answer can't drift away from the real tables. */
export async function describeTables(db: Client): Promise<TableInfo[]> {
	const { rows } = await db.query<TableInfo>(`
		SELECT CASE WHEN n.nspname = 'public' THEN t.relname ELSE n.nspname || '.' || t.relname END AS name,
			coalesce(obj_description(t.oid, 'pg_class'), '') AS purpose,
			(SELECT json_agg(json_build_object('name', a.attname, 'type', format_type(a.atttypid, a.atttypmod), 'required', a.attnotnull) ORDER BY a.attnum)
				FROM pg_attribute AS a WHERE a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped) AS columns,
			(SELECT coalesce(json_agg(pg_get_constraintdef(k.oid) ORDER BY array_position(ARRAY['p', 'f', 'u', 'c'], k.contype::text), k.conname), '[]')
				FROM pg_constraint AS k WHERE k.conrelid = t.oid AND k.contype IN ('p', 'f', 'u', 'c')) AS keys
		FROM pg_class AS t
		JOIN pg_namespace AS n ON n.oid = t.relnamespace
		WHERE t.relkind = 'r'
			AND (n.nspname || '.' || t.relname) IN
				('public.customers', 'public.categories', 'public.products', 'public.orders', 'public.order_items', 'staging.flat_sales')
		ORDER BY n.nspname, t.relname`);
	return rows;
}
