// tests/migration_check.ts: applies ALL migrations to a throwaway in-memory Postgres (PGlite, nothing live)
// and checks business isolation. Run: deno run -A tests/migration_check.ts .
import { PGlite } from "npm:@electric-sql/pglite@0.2";
const root = Deno.args[0];
const db = new PGlite();
// Supabase built-ins the migrations rely on
await db.exec(`create role service_role; create role authenticated; create role anon;
  create schema auth; create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;`);
const files = [...Deno.readDirSync(`${root}/supabase/migrations`)].map((f) => f.name).sort();
// Some live rows first, as the live DB has them (users, a pending entry, a log line)
for (const f of files) {
  await db.exec(Deno.readTextFileSync(`${root}/supabase/migrations/${f}`));
  console.log("applied", f);
  if (f.startsWith("20261127000003")) {
    await db.exec(`insert into users(name, phone, role) values ('Samagra','910000000001','owner'), ('Dhruv','910000000002','sales_stock');
      insert into pending_entries(user_id, entry_type, extracted_json) values (1,'sale','{}');
      insert into messages_log(user_id, direction, type, body) values (1,'in','text','hi');`);
    console.log("  + sample live rows");
  }
}
const q = async (sql: string) => (await db.query(sql)).rows;
const expectFail = async (what: string, sql: string) => {
  try { await db.exec(sql); console.log("❌ NOT blocked:", what); } catch (e) { console.log("✅ blocked:", what, "-", String((e as Error).message).slice(0, 90)); }
};
console.log("existing rows ->", JSON.stringify(await q("select 'users' t, business_id, count(*)::int from users group by 2 union all select 'items', business_id, count(*)::int from items group by 2 union all select 'pending', business_id, count(*)::int from pending_entries group by 2 union all select 'log', business_id, count(*)::int from messages_log group by 2 union all select 'categories', business_id, count(*)::int from expense_categories group by 2")));
console.log("channels ->", JSON.stringify(await q("select name, default_channel from users order by id")));
// Old live code (no business_id) still works thanks to the temporary default
await db.exec(`insert into messages_log(user_id, direction, type, body) values (1,'out','text','old code still works')`);
console.log("✅ old code insert without business_id works (temporary default)");
// Second business
await db.exec(`insert into businesses(name) values ('Sharma Sweets');
  insert into users(business_id, name, phone, role) values (2,'Sharma','910000000009','owner');
  insert into items(business_id, name) values (2,'Ladoo'), (2,'Bottle');
  insert into expense_categories(business_id, name) values (2,'other');`);
console.log("✅ business 2 can have its own 'Bottle' and its own 'other' category");
await expectFail("sale of business 1 pointing at business 2's item", `insert into sales(business_id, item_id, quantity, unit_price, total) values (1, (select id from items where business_id=2 limit 1), 1, 10, 10)`);
await expectFail("pending entry of business 2 for business 1's user", `insert into pending_entries(business_id, user_id, entry_type, extracted_json) values (2, 1, 'sale', '{}')`);
await expectFail("same phone in two businesses (v1 rule)", `insert into users(business_id, name, phone, role) values (2,'X','910000000001','owner')`);
await expectFail("expense with another business's category", `insert into expenses(business_id, amount, category) values (2, 100, 'rent')`);
await expectFail("old channel name dhruv_direct", `insert into sales(business_id, item_id, quantity, unit_price, total, channel) values (1, 1, 1, 10, 10, 'dhruv_direct')`);
await db.exec(`insert into sales(business_id, item_id, quantity, unit_price, total, channel) values (1, 1, 1, 10, 10, 'staff_direct')`);
console.log("✅ same-business sale with staff_direct works");
// RLS for a logged-in user of business 2
await db.exec(`grant usage on schema public, auth to authenticated; grant select, insert on all tables in schema public to authenticated; grant execute on all functions in schema public, auth to authenticated;`);
await db.exec(`set role authenticated; select set_config('request.jwt.claims', '{"business_id":"2"}', false);`);
console.log("RLS as business 2 -> items:", JSON.stringify(await q("select name from items order by name")), "users:", JSON.stringify(await q("select name from users")), "businesses:", JSON.stringify(await q("select name from businesses")));
await expectFail("business 2 login inserting a business 1 item", `insert into items(business_id, name) values (1, 'Hack')`);
await db.exec(`reset role`);
// Final step (after the code deploy): drop defaults
await db.exec(Deno.readTextFileSync(`${root}/supabase/later/20261129000002_multi_business_drop_defaults.sql`));
await expectFail("after the final step: a row without business_id", `insert into messages_log(user_id, direction, type) values (1,'out','text')`);
