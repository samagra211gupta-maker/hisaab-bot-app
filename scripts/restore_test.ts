// =====================================================================
// scripts/restore_test.ts: PROVES a backup can be restored, and that the
// multi-business switch-over can be undone. Runs on throwaway in-memory
// Postgres (PGlite); never touches the live database.
//
//   deno run -A scripts/restore_test.ts backups/<folder>
//
// 1. Build the database from the migrations live has applied; its structure
//    must equal the live structure saved in the backup (live_schema.json).
// 2. Run restore.sql; every table must match live's fingerprint (row count +
//    md5 of all rows, computed by Postgres) exactly.
// 3. Switch-over rehearsal on the restored copy: multi-business migration ->
//    data still identical (business 1) -> undo script -> structure equals live
//    again and data still identical. Also after the final drop-defaults step.
// =====================================================================
import { PGlite } from "npm:@electric-sql/pglite@0.2";
import { fingerprintSql, SCHEMA_SQL, TABLE_ORDER } from "./backup.ts";

const dir = Deno.args[0];
const root = new URL("..", import.meta.url).pathname;
const read = (p: string) => Deno.readTextFileSync(p);
const liveMigrations: string[] = JSON.parse(read(`${dir}/live_migrations.json`));
const liveSchema = JSON.parse(read(`${dir}/live_schema.json`));
const live = JSON.parse(read(`${dir}/fingerprints.json`));
const migrationFile = (v: string) => [...Deno.readDirSync(`${root}supabase/migrations`)].find((f) => f.name.startsWith(v))!.name;
let failures = 0;
const ok = (good: boolean, what: string, detail = "") => {
  console.log(`${good ? "✅" : "❌"} ${what}${!good && detail ? "\n   " + detail : ""}`);
  if (!good) failures++;
};

async function freshDb() {
  const db = new PGlite();
  // Supabase built-ins the migrations rely on
  await db.exec(`create role service_role; create role authenticated; create role anon;
    create schema auth; create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    set timezone to '${live.timezone}';`);
  for (const v of liveMigrations) {
    if (migrationFile(v).includes("_owner_schedule")) continue; // pg_cron jobs only: no tables or data
    await db.exec(read(`${root}supabase/migrations/${migrationFile(v)}`));
  }
  return db;
}
const schemaOf = async (db: PGlite) => (await db.query<{ s: unknown }>(SCHEMA_SQL)).rows[0].s;
// Compare structures; list what differs
// (entries are compared with their fields in alphabetical order: the live copy lists them that way)
const canon = (x: any) => JSON.stringify(Object.fromEntries(Object.entries(x).sort(([p], [q]) => p.localeCompare(q))));
function schemaDiff(a: any, b: any): string[] {
  const out: string[] = [];
  for (const k of Object.keys(b)) {
    const A = new Set((a[k] ?? []).map(canon));
    const B = new Set((b[k] ?? []).map(canon));
    for (const x of B) if (!A.has(x)) out.push(`${k}: missing ${x}`);
    for (const x of A) if (!B.has(x)) out.push(`${k}: extra ${x}`);
  }
  return out;
}
async function dataMatchesLive(db: PGlite, label: string, excludeColumn?: string) {
  const bad: string[] = [];
  for (const t of TABLE_ORDER.filter((x) => live.tables[x])) { // only the tables this backup has
    const key = t === "expense_categories" ? "name" : t === "ai_usage" ? "day, x.business_id, x.model" : "id";
    // After the migration, rows have an extra business_id column: compare without it
    const sql = excludeColumn
      ? `select count(*)::int as n, md5(coalesce((select json_agg((to_jsonb(x) - '${excludeColumn}' - 'default_channel') order by x.${key})::text from public.${t} x), '[]')) as md5 from public.${t}`
      : fingerprintSql(t, key);
    const got = (await db.query<{ n: number; md5: string }>(sql)).rows[0];
    const want = live.tables[t];
    if (excludeColumn ? got.n !== want.n : (got.n !== want.n || got.md5 !== want.md5)) bad.push(`${t}: ${got.n} rows (live ${want.n})${excludeColumn ? "" : got.md5 === want.md5 ? "" : ", content differs"}`);
  }
  ok(bad.length === 0, `${label}: all ${TABLE_ORDER.filter((x) => live.tables[x]).length} tables identical to the live backup`, bad.join("; "));
}

// ---- 1 + 2: plain restore ----
const db = await freshDb();
const diff1 = schemaDiff(await schemaOf(db), liveSchema);
ok(diff1.length === 0, "structure built from the migration files = live structure", diff1.slice(0, 8).join("\n   "));
await db.exec(read(`${dir}/restore.sql`));
await dataMatchesLive(db, "restore.sql");
// restoring twice (e.g. a retry) gives the same result
await db.exec(read(`${dir}/restore.sql`));
await dataMatchesLive(db, "restore.sql run a second time");
// new rows after a restore continue after the restored ids (no id clashes)
const hasBusinesses = liveMigrations.some((v) => v.startsWith("20261129000001"));
await db.exec(hasBusinesses
  ? `insert into public.messages_log(business_id, direction, type, body) values (1, 'in', 'text', 'after restore')`
  : `insert into public.messages_log(direction, type, body) values ('in', 'text', 'after restore')`);
const { rows: [m] } = await db.query<{ id: number; max: number }>(`select (select id from public.messages_log where body = 'after restore') as id, (select max(id) from public.messages_log where body is distinct from 'after restore') as max`);
ok(m.id > m.max, "new rows after a restore get new ids (counters restored)");

// ---- 3: switch-over rehearsal + undo (only for backups taken BEFORE the switch-over) ----
const alreadySwitched = liveMigrations.some((v) => v.startsWith("20261129000001"));
if (alreadySwitched) console.log("(backup taken after the multi-business switch-over: switch-over rehearsal skipped)");
for (const finalStep of alreadySwitched ? [] : [false, true]) {
  const label = finalStep ? "after steps 1-3 (incl. drop defaults)" : "after step 1 (migration only)";
  const s = await freshDb();
  await s.exec(read(`${dir}/restore.sql`));
  await s.exec(read(`${root}supabase/migrations/20261129000001_multi_business.sql`));
  if (finalStep) await s.exec(read(`${root}supabase/migrations/20261129000002_multi_business_drop_defaults.sql`));
  ok(schemaDiff(await schemaOf(s), liveSchema).length > 0, `${label}: structure now differs from live (proves the comparison sees changes)`);
  const { rows: [b] } = await s.query<{ n: number }>(`select count(*)::int as n from public.users where business_id <> 1`);
  ok(b.n === 0, `${label}: every existing row belongs to Print Guru (#1)`);
  await dataMatchesLive(s, `${label}: data unchanged by the migration`, "business_id");
  await s.exec(read(`${root}supabase/later/rollback_multi_business.sql`));
  const d = schemaDiff(await schemaOf(s), liveSchema);
  ok(d.length === 0, `${label} -> undo: structure is exactly live's again`, d.slice(0, 8).join("\n   "));
  await dataMatchesLive(s, `${label} -> undo: data`);
}
// The undo refuses when a second business has data
if (!alreadySwitched) {
  const s = await freshDb();
  await s.exec(read(`${dir}/restore.sql`));
  await s.exec(read(`${root}supabase/migrations/20261129000001_multi_business.sql`));
  await s.exec(`insert into public.businesses(name) values ('Second')`);
  let refused = false;
  try { await s.exec(read(`${root}supabase/later/rollback_multi_business.sql`)); } catch { refused = true; await s.exec("rollback"); }
  const { rows: [c] } = await s.query<{ n: number }>(`select count(*)::int as n from information_schema.columns where table_name = 'users' and column_name = 'business_id'`);
  ok(refused && c.n === 1, "undo refuses (and changes nothing) once a second business exists");
}
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
Deno.exit(failures ? 1 : 0);
