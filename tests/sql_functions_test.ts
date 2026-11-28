// =====================================================================
// tests/sql_functions_test.ts: the Stage 4 database functions (save_sale, delete_sale,
// set_stock) on a throwaway in-memory Postgres built from ALL the real migration files.
// Nothing live is touched. Run: ./tests/run-quick-tests.sh
// =====================================================================
// deno-lint-ignore-file no-explicit-any
import { PGlite } from "npm:@electric-sql/pglite@0.2";

const root = new URL("..", import.meta.url).pathname;
async function freshDb() {
  const db = new PGlite();
  await db.exec(`create role service_role; create role authenticated; create role anon;
    create schema auth; create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;`);
  for (const f of [...Deno.readDirSync(`${root}supabase/migrations`)].map((x) => x.name).sort()) {
    await db.exec(Deno.readTextFileSync(`${root}supabase/migrations/${f}`));
  }
  // Business 1 = Print Guru (from the migration), its owner, and a second business
  await db.exec(`insert into users(business_id, name, phone, role) values (1, 'Samagra', '910000000001', 'owner');
    insert into users(business_id, name, phone, role) values (1, 'Dhruv', '910000000002', 'sales_stock');
    insert into businesses(name) values ('Sharma Sweets');
    insert into users(business_id, name, phone, role) values (2, 'Sharma', '910000000009', 'owner');
    insert into items(business_id, name, category) values (2, 'Ladoo Box', 'sweets');
    update items set cost_price = 120 where business_id = 1 and name = 'Bottle';`);
  return db;
}
const one = async (db: PGlite, sql: string, params: unknown[] = []) => (await db.query<any>(sql, params)).rows[0];
const eq = (got: unknown, want: unknown, what: string) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
};
const bottle = async (db: PGlite) => (await one(db, `select id, stock_qty from items where business_id = 1 and name = 'Bottle'`));
async function pending(db: PGlite, user = 1, business = 1) {
  return (await one(db, `insert into pending_entries(business_id, user_id, entry_type, extracted_json) values ($1, $2, 'sale', '{}') returning id`, [business, user])).id;
}
const saleJson = (item_id: number, p: Record<string, unknown> = {}) =>
  JSON.stringify([{ item_id, quantity: 10, unit_price: 200, total: 2000, amount_paid: 2000, balance_due: 0, channel: "owner_direct", ...p }]);
const save = async (db: PGlite, pid: number, sales: string, user = 1, replaces: number | null = null) =>
  (await one(db, `select save_sale(1, $1, $2, $3::jsonb, 'wamid.x', $4) as r`, [pid, user, sales, replaces])).r;

Deno.test("Save: sale + stock movement + stock down + no due when fully paid; a second Save does nothing", async () => {
  const db = await freshDb();
  await db.exec(`select set_stock(1, 1, (select jsonb_agg(jsonb_build_object('item_id', id, 'qty', 200)) from items where business_id = 1 and name = 'Bottle'), 'wamid.s')`);
  const b = await bottle(db);
  const pid = await pending(db);
  const r = await save(db, pid, saleJson(b.id));
  eq(r.sales[0].stock_after, 190, "stock after"); eq(r.sales[0].stock_set, true, "stock was set");
  eq((await bottle(db)).stock_qty, 190, "items.stock_qty");
  const s = await one(db, `select quantity, total::int, cost_price_at_sale::int, status, pending_entry_id, sold_by_user_id from sales`);
  eq(s, { quantity: 10, total: 2000, cost_price_at_sale: 120, status: "active", pending_entry_id: pid, sold_by_user_id: 1 }, "sale row");
  eq((await one(db, `select count(*)::int n from receivables`)).n, 0, "no due");
  eq((await one(db, `select change_qty, type from stock_movements where sale_id is not null`)), { change_qty: -10, type: "sold" }, "movement");
  eq((await one(db, `select status from pending_entries where id = $1`, [pid])).status, "confirmed", "entry confirmed");
  eq(await save(db, pid, saleJson(b.id)), null, "double tap");
  eq((await one(db, `select count(*)::int n from sales`)).n, 1, "still one sale");
  eq((await bottle(db)).stock_qty, 190, "stock reduced once");
});

Deno.test("Save: part paid -> due created; rate may be empty (total is what counts); a set-aside entry can be saved", async () => {
  const db = await freshDb();
  const b = await bottle(db);
  const pid = await pending(db);
  await db.exec(`update pending_entries set status = 'expired' where id = ${pid}`); // set aside
  await save(db, pid, saleJson(b.id, { unit_price: null, total: 1400, quantity: 3, amount_paid: 400, balance_due: 1000, customer_name: "Sharma ji", due_date: "2026-11-30" }));
  eq(await one(db, `select customer_name, amount::int, due_date::text, status from receivables`), { customer_name: "Sharma ji", amount: 1000, due_date: "2026-11-30", status: "pending" }, "due");
  eq(await one(db, `select unit_price, total::int from sales`), { unit_price: null, total: 1400 }, "no rate, total kept");
});

Deno.test("Stock below zero is allowed (the sale happened); stock unknown until set", async () => {
  const db = await freshDb();
  const b = await bottle(db);
  const r = await save(db, await pending(db), saleJson(b.id));
  eq([r.sales[0].stock_after, r.sales[0].stock_set], [-10, false], "never set: -10, not set");
});

Deno.test("A photo with 2 sales: both saved together (or neither)", async () => {
  const db = await freshDb();
  const b = await bottle(db);
  const two = JSON.stringify([...JSON.parse(saleJson(b.id)), ...JSON.parse(saleJson(b.id, { quantity: 5, total: 1000 }))]);
  eq((await save(db, await pending(db), two)).sales.length, 2, "both");
  // A bad second sale (another business's item) -> nothing at all is saved
  const ladoo = (await one(db, `select id from items where business_id = 2`)).id;
  const bad = JSON.stringify([...JSON.parse(saleJson(b.id)), ...JSON.parse(saleJson(ladoo))]);
  const pid = await pending(db);
  let failed = false;
  try { await save(db, pid, bad); } catch { failed = true; }
  eq(failed, true, "another business's item refused");
  eq((await one(db, `select count(*)::int n from sales`)).n, 2, "nothing from the failed save");
  eq((await one(db, `select status from pending_entries where id = $1`, [pid])).status, "awaiting", "entry still waiting");
});

Deno.test("Delete: stock back, due cancelled, sale kept as 'deleted'; with money received it needs the owner", async () => {
  const db = await freshDb();
  const b = await bottle(db);
  await save(db, await pending(db), saleJson(b.id, { amount_paid: 500, balance_due: 1500, customer_name: "Verma ji" }));
  const sid = (await one(db, `select id from sales`)).id;
  const d = (await one(db, `select delete_sale(1, $1, 1) as r`, [sid])).r;
  eq(d.stock_after, 0, "stock back to 0");
  eq(await one(db, `select status from sales`), { status: "deleted" }, "kept as deleted");
  eq(await one(db, `select status from receivables`), { status: "cancelled" }, "due cancelled");
  eq((await one(db, `select delete_sale(1, $1, 1) as r`, [sid])).r, { error: "already_deleted" }, "twice");
  // Money already received against the due
  await save(db, await pending(db), saleJson(b.id, { amount_paid: 500, balance_due: 1500, customer_name: "Verma ji" }));
  const sid2 = (await one(db, `select max(id) id from sales`)).id;
  await db.exec(`update receivables set amount_received = 500, status = 'partial' where sale_id = ${sid2}`);
  eq((await one(db, `select delete_sale(1, $1, 2) as r`, [sid2])).r.needs_owner, true, "needs owner");
  eq((await one(db, `select status from sales where id = $1`, [sid2])).status, "active", "unchanged");
  eq((await one(db, `select delete_sale(1, $1, 1, true) as r`, [sid2])).r.deleted, sid2, "owner can");
});

Deno.test("Correct a saved sale: old reversed + new saved in one go, linked", async () => {
  const db = await freshDb();
  const b = await bottle(db);
  await save(db, await pending(db), saleJson(b.id));
  const old = (await one(db, `select id from sales`)).id;
  await save(db, await pending(db), saleJson(b.id, { quantity: 4, total: 800, amount_paid: 800 }), 1, old);
  eq(await one(db, `select status, replaced_by_sale_id is not null as linked from sales where id = $1`, [old]), { status: "replaced", linked: true }, "old");
  eq((await bottle(db)).stock_qty, -4, "stock = only the corrected 4");
});

Deno.test("set_stock: stock SET, difference recorded; another business's item refused", async () => {
  const db = await freshDb();
  const b = await bottle(db);
  await save(db, await pending(db), saleJson(b.id)); // -10
  const r = (await one(db, `select set_stock(1, 1, $1::jsonb, 'w') as r`, [JSON.stringify([{ item_id: b.id, qty: 200 }])])).r;
  eq([r.items[0].item_id, r.items[0].old, r.items[0].new], [b.id, -10, 200], "result");
  eq((await bottle(db)).stock_qty, 200, "stock");
  eq((await one(db, `select change_qty from stock_movements where type = 'correction'`)).change_qty, 210, "movement +210");
  const ladoo = (await one(db, `select id from items where business_id = 2`)).id;
  let failed = false;
  try { await db.exec(`select set_stock(1, 1, '[{"item_id": ${ladoo}, "qty": 5}]'::jsonb, 'w')`); } catch { failed = true; }
  eq(failed, true, "cross-business refused");
});

Deno.test("only the bot (service_role) can run the functions", async () => {
  const db = await freshDb();
  for (const [fn, args] of [["save_sale", "bigint, bigint, bigint, jsonb, text, bigint"], ["delete_sale", "bigint, bigint, bigint, boolean, text"], ["set_stock", "bigint, bigint, jsonb, text"]]) {
    for (const role of ["anon", "authenticated"]) {
      eq((await one(db, `select has_function_privilege('${role}', 'public.${fn}(${args})', 'execute') as ok`)).ok, false, `${role} on ${fn}`);
    }
    eq((await one(db, `select has_function_privilege('service_role', 'public.${fn}(${args})', 'execute') as ok`)).ok, true, `service_role on ${fn}`);
  }
});
