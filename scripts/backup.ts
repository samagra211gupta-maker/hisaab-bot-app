// =====================================================================
// scripts/backup.ts: full READ-ONLY backup of the live database's data.
//
//   deno run -A scripts/backup.ts backups/<folder>
//
// For every table in "public": all rows as JSON (data/<table>.json), plus a
// fingerprint (row count + md5 of all rows, computed BY THE DATABASE) so a
// restore can be proven identical. Also writes restore.sql, which puts all
// rows back exactly (same ids), and live_schema.json (columns, constraints,
// indexes, policies) to compare with what the migration files build.
// Uses only `supabase db query --read-only` (no password, no Docker).
// Prints counts only, never the data (it contains phone numbers and messages).
// =====================================================================

const REF = "bblczmjfeocphnmdjtzu";
const out = Deno.args[0];
if (!out) throw new Error("usage: deno run -A scripts/backup.ts backups/<folder>");

// Parents before children (foreign keys), so restore.sql inserts in a valid order
export const TABLE_ORDER = ["businesses", "users", "items", "variants", "ai_calls", "misunderstood_messages", "purchases", "purchase_items", "dashboard_tokens", "dashboard_sessions", "sales", "stock_movements", "receivables", "payments",
  "expense_categories", "expenses", "pending_entries", "messages_log", "alerts_log", "ai_usage", "demo_hits", "business_backups",
  "learning_signals", "bill_line_memory", "learning_reports"];
export const keyOf = (t: string) => (t === "expense_categories" ? "name" : t === "ai_usage" ? "day, x.business_id, x.model" : t === "demo_hits" ? "day, x.ip_hash" : t === "bill_line_memory" ? "business_id, x.words" : "id");

// deno-lint-ignore no-explicit-any
async function query(sql: string): Promise<any[]> {
  const cmd = new Deno.Command("supabase", { args: ["db", "query", `--remote=${REF}`, "--read-only", sql], stdout: "piped", stderr: "piped" });
  const r = await cmd.output();
  if (!r.success) throw new Error("query failed: " + new TextDecoder().decode(r.stderr).slice(-400));
  return JSON.parse(new TextDecoder().decode(r.stdout)).rows;
}

// The same fingerprint SQL is run on the restored copy (scripts/restore_test.ts)
export const fingerprintSql = (t: string, key: string) =>
  `select count(*)::int as n, md5(coalesce((select json_agg(x order by x.${key})::text from public.${t} x), '[]')) as md5 from public.${t}`;
export const SCHEMA_SQL = `select json_build_object(
  'columns', (select json_agg(json_build_object('t', table_name, 'c', column_name, 'type', data_type, 'null', is_nullable, 'default', column_default) order by table_name, column_name) from information_schema.columns where table_schema = 'public'),
  'constraints', (select json_agg(json_build_object('t', conrelid::regclass::text, 'name', conname, 'def', pg_get_constraintdef(oid)) order by conrelid::regclass::text, conname) from pg_constraint where connamespace = 'public'::regnamespace),
  'indexes', (select json_agg(json_build_object('t', tablename, 'name', indexname, 'def', indexdef) order by tablename, indexname) from pg_indexes where schemaname = 'public'),
  'policies', (select coalesce(json_agg(json_build_object('t', tablename, 'name', policyname) order by tablename, policyname), '[]') from pg_policies where schemaname = 'public'),
  'rls', (select json_agg(json_build_object('t', relname, 'on', relrowsecurity) order by relname) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r')
) as s`;

if (import.meta.main) {
  await Deno.mkdir(`${out}/data`, { recursive: true });
  const tables = (await query(`select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE'`)).map((r) => r.table_name).sort();
  const unknown = tables.filter((t: string) => !TABLE_ORDER.includes(t));
  if (unknown.length) throw new Error("tables this script doesn't know yet (add them to TABLE_ORDER): " + unknown.join(", "));

  const tz = (await query("show timezone"))[0].TimeZone;
  const fingerprints: Record<string, { n: number; md5: string }> = {};
  let restore = `-- restore.sql: puts back EVERY row exactly as in this backup (same ids).\n-- DESTRUCTIVE: it first empties these tables. Only run it with the founder's OK.\n-- Made by scripts/backup.ts on ${new Date().toISOString()}\nbegin;\nset local timezone to '${tz}';\n`;
  // Only tables that exist (a table added by a migration not applied yet is skipped)
  const order = TABLE_ORDER.filter((t) => tables.includes(t));
  restore += `truncate ${order.map((t) => "public." + t).join(", ")} restart identity cascade;\n`;
  for (const t of order) {
    const key = keyOf(t);
    const rows = (await query(`select coalesce(json_agg(x order by x.${key}), '[]'::json) as data from public.${t} x`))[0].data;
    fingerprints[t] = (await query(fingerprintSql(t, key)))[0];
    if (rows.length !== fingerprints[t].n) throw new Error(`${t}: got ${rows.length} rows but the database counts ${fingerprints[t].n}`);
    const json = JSON.stringify(rows);
    await Deno.writeTextFile(`${out}/data/${t}.json`, json);
    const tag = "$bk" + crypto.randomUUID().replace(/-/g, "").slice(0, 12) + "$";
    if (json.includes(tag)) throw new Error("quote tag clash, rerun");
    const override = key === "id" ? " overriding system value" : "";
    restore += `insert into public.${t}${override} select * from jsonb_populate_recordset(null::public.${t}, ${tag}${json}${tag}::jsonb);\n`;
    if (key === "id") restore += `select setval(pg_get_serial_sequence('public.${t}', 'id'), coalesce((select max(id) from public.${t}), 1), (select count(*) > 0 from public.${t}));\n`;
    console.log(`${t.padEnd(20)} ${String(rows.length).padStart(5)} rows`);
  }
  restore += "commit;\n";
  await Deno.writeTextFile(`${out}/restore.sql`, restore);
  await Deno.writeTextFile(`${out}/fingerprints.json`, JSON.stringify({ timezone: tz, tables: fingerprints }, null, 1));
  await Deno.writeTextFile(`${out}/live_schema.json`, JSON.stringify((await query(SCHEMA_SQL))[0].s, null, 1));
  const migrations = (await query("select version from supabase_migrations.schema_migrations order by version")).map((r) => r.version);
  await Deno.writeTextFile(`${out}/live_migrations.json`, JSON.stringify(migrations));
  console.log(`done: ${out} (timezone ${tz}; migrations applied on live: ${migrations.join(", ")})`);
}
