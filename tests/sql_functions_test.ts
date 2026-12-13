// =====================================================================
// tests/sql_functions_test.ts: the Stage 4 database (variants, save_sale, delete_sale,
// set_stock) on a throwaway in-memory Postgres built from ALL the real migration files.
// Nothing live is touched. Run: ./tests/run-quick-tests.sh
// =====================================================================
// deno-lint-ignore-file no-explicit-any
import { PGlite } from "npm:@electric-sql/pglite@0.2";

const root = new URL("..", import.meta.url).pathname;
async function freshDb(seedBeforeStage4 = false) {
  const db = new PGlite();
  await db.exec(`create role service_role; create role authenticated; create role anon;
    create schema auth; create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;`);
  for (const f of [...Deno.readDirSync(`${root}supabase/migrations`)].map((x) => x.name).sort()) {
    if (f.includes("_schedule")) continue; // pg_cron jobs only (not available in the test database)
    // Live data as it is today (before Stage 4): an item with stock and cost on the item itself
    if (seedBeforeStage4 && f.startsWith("20261129000004")) await db.exec(`update items set stock_qty = 37, cost_price = 80 where name = 'Bottle'`);
    await db.exec(Deno.readTextFileSync(`${root}supabase/migrations/${f}`));
  }
  await db.exec(`insert into users(business_id, name, phone, role) values (1, 'Samagra', '910000000001', 'owner');
    insert into users(business_id, name, phone, role) values (1, 'Dhruv', '910000000002', 'sales_stock');
    insert into businesses(name) values ('Sharma Sweets');
    insert into users(business_id, name, phone, role) values (2, 'Sharma', '910000000009', 'owner');
    insert into items(business_id, name, category) values (2, 'Ladoo Box', 'sweets');
    insert into variants(business_id, item_id, name, is_general) select 2, id, 'General', true from items where business_id = 2;
`);
  if (!seedBeforeStage4) await db.exec(`update variants set cost_price = 120 where business_id = 1 and item_id = (select id from items where business_id = 1 and name = 'Bottle')`);
  return db;
}
const one = async (db: PGlite, sql: string, params: unknown[] = []) => (await db.query<any>(sql, params)).rows[0];
const eq = (got: unknown, want: unknown, what: string) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
};
// Bottle and its General variant
const bottle = async (db: PGlite) => await one(db, `select i.id as item_id, v.id, v.stock_qty from items i join variants v on v.item_id = i.id and v.is_general where i.business_id = 1 and i.name = 'Bottle'`);
async function pending(db: PGlite, user = 1, business = 1) {
  return (await one(db, `insert into pending_entries(business_id, user_id, entry_type, extracted_json) values ($1, $2, 'sale', '{}') returning id`, [business, user])).id;
}
const saleJson = (b: { item_id: number; id: number }, p: Record<string, unknown> = {}) =>
  JSON.stringify([{ item_id: b.item_id, variant_id: b.id, quantity: 10, unit_price: 200, total: 2000, amount_paid: 2000, balance_due: 0, channel: "owner_direct", ...p }]);
const save = async (db: PGlite, pid: number, sales: string, user = 1, replaces: number | null = null) =>
  (await one(db, `select save_sale(1, $1, $2, $3::jsonb, 'wamid.x', $4) as r`, [pid, user, sales, replaces])).r;
const setStock = async (db: PGlite, variantId: number, qty: number) =>
  (await one(db, `select set_stock(1, 1, $1::jsonb, 'w') as r`, [JSON.stringify([{ variant_id: variantId, qty }])])).r;

Deno.test("migration: every existing item gets ONE 'General' variant with its stock and cost", async () => {
  const db = await freshDb(true);
  eq(await one(db, `select count(*)::int n from items i where business_id = 1 and (select count(*) from variants v where v.item_id = i.id and v.is_general) <> 1`), { n: 0 }, "one General each");
  eq(await one(db, `select v.stock_qty, v.cost_price::int from variants v join items i on i.id = v.item_id where i.name = 'Bottle' and i.business_id = 1`), { stock_qty: 37, cost_price: 80 }, "stock + cost moved");
});

Deno.test("Save: sale + movement + variant stock down + no due when fully paid; a second Save does nothing", async () => {
  const db = await freshDb();
  const b = await bottle(db);
  await setStock(db, b.id, 200);
  const pid = await pending(db);
  const r = await save(db, pid, saleJson(b));
  eq([r.sales[0].stock_after, r.sales[0].stock_set, r.sales[0].variant_id], [190, true, b.id], "result");
  eq((await bottle(db)).stock_qty, 190, "variant stock");
  eq(await one(db, `select quantity, total::int, cost_price_at_sale::int, status, pending_entry_id, variant_id from sales`),
    { quantity: 10, total: 2000, cost_price_at_sale: 120, status: "active", pending_entry_id: pid, variant_id: b.id }, "sale row");
  eq((await one(db, `select count(*)::int n from receivables`)).n, 0, "no due");
  eq(await one(db, `select change_qty, type, variant_id from stock_movements where sale_id is not null`), { change_qty: -10, type: "sold", variant_id: b.id }, "movement");
  eq(await save(db, pid, saleJson(b)), null, "double tap");
  eq((await one(db, `select count(*)::int n from sales`)).n, 1, "one sale");
  eq((await bottle(db)).stock_qty, 190, "reduced once");
});

Deno.test("Save: part paid -> due; rate may be empty; a set-aside entry can be saved; below zero allowed", async () => {
  const db = await freshDb();
  const b = await bottle(db);
  const pid = await pending(db);
  await db.exec(`update pending_entries set status = 'expired' where id = ${pid}`);
  const r = await save(db, pid, saleJson(b, { unit_price: null, total: 1400, quantity: 3, amount_paid: 400, balance_due: 1000, customer_name: "Sharma ji", due_date: "2026-11-30" }));
  eq(await one(db, `select customer_name, amount::int, due_date::text, status from receivables`), { customer_name: "Sharma ji", amount: 1000, due_date: "2026-11-30", status: "pending" }, "due");
  eq(await one(db, `select unit_price, total::int from sales`), { unit_price: null, total: 1400 }, "no rate");
  eq([r.sales[0].stock_after, r.sales[0].stock_set], [-3, false], "below zero, never set");
});

Deno.test("Variants: each has its own stock; a variant of ANOTHER item is refused; all-or-nothing", async () => {
  const db = await freshDb();
  const b = await bottle(db);
  await db.exec(`insert into variants(business_id, item_id, name) values (1, ${b.item_id}, '500ml'), (1, ${b.item_id}, '200ml')`);
  const v500 = (await one(db, `select id from variants where name = '500ml'`)).id;
  await setStock(db, v500, 50);
  await save(db, await pending(db), saleJson({ item_id: b.item_id, id: v500 }, { quantity: 5, total: 1000 }));
  eq((await one(db, `select stock_qty from variants where id = $1`, [v500])).stock_qty, 45, "500ml down");
  eq((await bottle(db)).stock_qty, 0, "General untouched");
  const mugGeneral = await one(db, `select v.id from variants v join items i on i.id = v.item_id where i.name = 'White Mug' and v.is_general`);
  const pid = await pending(db);
  let failed = false;
  try { await save(db, pid, JSON.stringify([...JSON.parse(saleJson(b)), { ...JSON.parse(saleJson(b))[0], variant_id: mugGeneral.id }])); } catch { failed = true; }
  eq(failed, true, "White Mug's variant on a Bottle sale refused");
  eq((await one(db, `select count(*)::int n from sales`)).n, 1, "nothing from the failed save");
  eq((await one(db, `select status from pending_entries where id = $1`, [pid])).status, "awaiting", "entry still waiting");
  const ladoo = await one(db, `select v.id, v.item_id from variants v where business_id = 2`);
  failed = false;
  try { await save(db, await pending(db), saleJson(ladoo)); } catch { failed = true; }
  eq(failed, true, "another business's variant refused");
});

Deno.test("Split later: old sales stay on General; General can be cleared without double counting", async () => {
  const db = await freshDb();
  const b = await bottle(db);
  await setStock(db, b.id, 200);
  await save(db, await pending(db), saleJson(b));                    // old sale on General (190 left)
  await db.exec(`insert into variants(business_id, item_id, name) values (1, ${b.item_id}, '200ml'), (1, ${b.item_id}, '500ml')`);
  const vs = (await db.query<any>(`select id from variants where item_id = ${b.item_id} and not is_general order by id`)).rows;
  await one(db, `select set_stock(1, 1, $1::jsonb, 'w') as r`, [JSON.stringify([{ variant_id: vs[0].id, qty: 120 }, { variant_id: vs[1].id, qty: 70 }, { variant_id: b.id, qty: 0 }])]);
  eq((await one(db, `select sum(stock_qty)::int n from variants where item_id = $1`, [b.item_id])).n, 190, "item total still 190 (not 380)");
  eq((await one(db, `select variant_id from sales`)).variant_id, b.id, "old sale still on General");
});

Deno.test("Delete: stock back to the variant, due cancelled, kept as 'deleted'; money received needs the owner", async () => {
  const db = await freshDb();
  const b = await bottle(db);
  await save(db, await pending(db), saleJson(b, { amount_paid: 500, balance_due: 1500, customer_name: "Verma ji" }));
  const sid = (await one(db, `select id from sales`)).id;
  eq((await one(db, `select delete_sale(1, $1, 1) as r`, [sid])).r.stock_after, 0, "stock back");
  eq(await one(db, `select status from sales`), { status: "deleted" }, "kept");
  eq(await one(db, `select status from receivables`), { status: "cancelled" }, "due cancelled");
  eq((await one(db, `select delete_sale(1, $1, 1) as r`, [sid])).r, { error: "already_deleted" }, "twice");
  await save(db, await pending(db), saleJson(b, { amount_paid: 500, balance_due: 1500, customer_name: "Verma ji" }));
  const sid2 = (await one(db, `select max(id) id from sales`)).id;
  await db.exec(`update receivables set amount_received = 500, status = 'partial' where sale_id = ${sid2}`);
  eq((await one(db, `select delete_sale(1, $1, 2) as r`, [sid2])).r.needs_owner, true, "needs owner");
  eq((await one(db, `select status from sales where id = $1`, [sid2])).status, "active", "unchanged");
  eq((await one(db, `select delete_sale(1, $1, 1, true) as r`, [sid2])).r.deleted, sid2, "owner can");
});

Deno.test("Correct a saved sale: old reversed + new saved in one go, linked", async () => {
  const db = await freshDb();
  const b = await bottle(db);
  await save(db, await pending(db), saleJson(b));
  const old = (await one(db, `select id from sales`)).id;
  await save(db, await pending(db), saleJson(b, { quantity: 4, total: 800, amount_paid: 800 }), 1, old);
  eq(await one(db, `select status, replaced_by_sale_id is not null as linked from sales where id = $1`, [old]), { status: "replaced", linked: true }, "old");
  eq((await bottle(db)).stock_qty, -4, "only the corrected 4 count");
});

Deno.test("set_stock: SET, difference recorded; another business's variant refused", async () => {
  const db = await freshDb();
  const b = await bottle(db);
  await save(db, await pending(db), saleJson(b));
  const r = await setStock(db, b.id, 200);
  eq([r.items[0].old, r.items[0].new], [-10, 200], "result");
  eq((await one(db, `select change_qty, variant_id from stock_movements where type = 'correction'`)), { change_qty: 210, variant_id: b.id }, "movement +210");
  const ladoo = (await one(db, `select id from variants where business_id = 2`)).id;
  let failed = false;
  try { await setStock(db, ladoo, 5); } catch { failed = true; }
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

Deno.test("claim_strong_call: at most the daily cap per business; other businesses unaffected", async () => {
  const db = await freshDb();
  const claim = async (b: number, user: number) => (await one(db, `select claim_strong_call($1, $2, 'gemini-3.5-flash', 'unclear', 'w', 20) as id`, [b, user])).id;
  const ids = [];
  for (let k = 0; k < 21; k++) ids.push(await claim(1, 1));
  eq(ids.filter((x) => x != null).length, 20, "20 allowed");
  eq(ids[20], null, "21st refused");
  eq((await one(db, `select count(*)::int n from ai_calls where business_id = 1`)).n, 20, "20 rows counted");
  const other = await claim(2, 3);
  eq(other != null, true, "business 2 has its own cap");
  eq((await one(db, `select has_function_privilege('anon', 'public.claim_strong_call(bigint, bigint, text, text, text, integer)', 'execute') as ok`)).ok, false, "anon can't");
});

Deno.test("receive_stock: purchase + lines + stock up + cost updated (owner) in one go; double tap does nothing", async () => {
  const db = await freshDb();
  const b = await bottle(db);
  await setStock(db, b.id, 10);
  const pid = await pending(db);
  const purchase = (lines: unknown[], update = true) => JSON.stringify({ supplier_name: "Sharma Traders", bill_date: "2026-11-28", total: 8000, source_message_id: "w", update_costs: update, lines });
  const r = (await one(db, `select receive_stock(1, $1, 1, $2::jsonb) as r`, [pid, purchase([{ item_id: b.item_id, variant_id: b.id, quantity: 100, unit_cost: 85 }])])).r;
  eq([r.lines[0].stock_after, Number(r.lines[0].old_cost), Number(r.lines[0].new_cost)], [110, 120, 85], "result");
  eq(await one(db, `select stock_qty, cost_price::int from variants where id = $1`, [b.id]), { stock_qty: 110, cost_price: 85 }, "variant");
  eq(await one(db, `select supplier_name, total::int, bill_date::text from purchases`), { supplier_name: "Sharma Traders", total: 8000, bill_date: "2026-11-28" }, "purchase");
  eq(await one(db, `select quantity, unit_cost::int, line_total::int from purchase_items`), { quantity: 100, unit_cost: 85, line_total: 8500 }, "line");
  eq(await one(db, `select change_qty, type from stock_movements where type = 'received'`), { change_qty: 100, type: "received" }, "movement");
  eq((await one(db, `select receive_stock(1, $1, 1, $2::jsonb) as r`, [pid, purchase([{ item_id: b.item_id, variant_id: b.id, quantity: 100, unit_cost: 85 }])])).r, null, "double tap");
  // Staff (update_costs false): stock added, cost unchanged
  const pid2 = await pending(db, 2);
  await one(db, `select receive_stock(1, $1, 2, $2::jsonb) as r`, [pid2, purchase([{ item_id: b.item_id, variant_id: b.id, quantity: 5, unit_cost: 99 }], false)]);
  eq(await one(db, `select stock_qty, cost_price::int from variants where id = $1`, [b.id]), { stock_qty: 115, cost_price: 85 }, "staff: no cost change");
  // Another business's variant: nothing at all saved
  const ladoo = await one(db, `select id, item_id from variants where business_id = 2`);
  let failed = false;
  try { await one(db, `select receive_stock(1, $1, 1, $2::jsonb) as r`, [await pending(db), purchase([{ item_id: b.item_id, variant_id: b.id, quantity: 1, unit_cost: 1 }, { item_id: ladoo.item_id, variant_id: ladoo.id, quantity: 1, unit_cost: 1 }])]); } catch { failed = true; }
  eq(failed, true, "cross-business refused");
  eq((await one(db, `select count(*)::int n from purchases`)).n, 2, "the failed one left nothing");
});

Deno.test("receive_stock: stock from a bill counts as known (no 'stock set nahi hai'); an earlier count's time is kept", async () => {
  const db = await freshDb();
  const b = await bottle(db);
  await one(db, `update variants set stock_qty = 0, stock_set_at = null where id = $1 returning id`, [b.id]);
  const purchase = (q: number) => JSON.stringify({ supplier_name: "Yash Enterprises", bill_date: "2026-11-30", total: null, source_message_id: "w", update_costs: true, lines: [{ item_id: b.item_id, variant_id: b.id, quantity: q, unit_cost: 115 }] });
  await one(db, `select receive_stock(1, $1, 1, $2::jsonb) as r`, [await pending(db), purchase(100)]);
  const v1 = await one(db, `select stock_qty, stock_set_at from variants where id = $1`, [b.id]);
  eq([v1.stock_qty, v1.stock_set_at != null], [100, true], "new item from a bill: 100, stock known");
  await one(db, `select receive_stock(1, $1, 1, $2::jsonb) as r`, [await pending(db), purchase(5)]);
  const v2 = await one(db, `select stock_qty, stock_set_at from variants where id = $1`, [b.id]);
  eq([v2.stock_qty, String(v2.stock_set_at)], [105, String(v1.stock_set_at)], "second bill: added, time kept");
});

Deno.test("receive_stock (13 Dec): bill charges -> expenses linked to the bill; keep_cost; breakdown; owner reset still works", async () => {
  const db = await freshDb();
  const b = await bottle(db);
  const bill = JSON.stringify({ supplier_name: "KDS", bill_date: "2026-12-05", total: 14400, source_message_id: "w", update_costs: true,
    breakdown: { items: 14000, tax: 0 },
    lines: [{ item_id: b.item_id, variant_id: b.id, quantity: 500, unit_cost: 15, keep_cost: true }],
    charges: [{ amount: 400, category: "courier_transport", notes: "Courier Charge" }, { amount: 50, category: "packing", notes: "Packing" }] });
  const r = (await one(db, `select receive_stock(1, $1, 1, $2::jsonb) as r`, [await pending(db), bill])).r;
  eq(r.expense_ids.length, 2, "two expenses");
  eq((await db.query<any>(`select amount::int, category, date::text, notes, purchase_id = $1 as linked from expenses order by id`, [r.purchase_id])).rows,
    [{ amount: 400, category: "courier_transport", date: "2026-12-05", notes: "Courier Charge", linked: true },
     { amount: 50, category: "other", date: "2026-12-05", notes: "Packing", linked: true }], "courier + packing (no 'packing' category -> other)");
  eq(await one(db, `select total::int, breakdown->>'items' as items from purchases`), { total: 14400, items: "14000" }, "owed = full bill, breakdown kept");
  eq(Number((await one(db, `select cost_price from variants where id = $1`, [b.id])).cost_price), 120, "keep_cost: cost unchanged");
  eq((await one(db, `select change_qty from stock_movements where type = 'received'`)).change_qty, 500, "stock added");
  // The owner's reset deletes bills AND their charge expenses (the link does not block it)
  const owner = await one(db, `select id from users where business_id = 1 and role = 'owner' and active limit 1`);
  eq(owner != null, true, "an owner to reset with");
  await one(db, `select reset_business(1, $1, 'test') as r`, [owner.id]);
  eq((await one(db, `select (select count(*) from purchases where business_id = 1)::int p, (select count(*) from expenses where business_id = 1)::int e`)), { p: 0, e: 0 }, "reset: all gone");
});

Deno.test("reset_demo_shop (13 Dec): GST bills with CGST+SGST, courier/transport as expenses linked to the bill; Demo Shop GST registered", async () => {
  const db = await freshDb();
  await db.query(`select reset_demo_shop()`);
  const b = (await one(db, `select id, gst_registered from businesses where is_demo`));
  eq(b.gst_registered, true, "demo is GST registered");
  const bills = (await db.query<any>(`select supplier_name, total::numeric as total, (breakdown->>'items')::numeric as items, (breakdown->>'tax')::numeric as tax,
     jsonb_array_length(breakdown->'taxes') as ntax from purchases where business_id = $1 order by bill_date`, [b.id])).rows;
  eq(bills.length, 3, "3 bills");
  for (const x of bills) {
    eq(Number(x.ntax), 2, `${x.supplier_name}: CGST + SGST`);
    const charge = Number((await one(db, `select coalesce(sum(e.amount), 0) as c from expenses e join purchases p on p.id = e.purchase_id where p.business_id = $1 and p.supplier_name = $2`, [b.id, x.supplier_name])).c);
    eq(Math.abs(Number(x.items) + Number(x.tax) + charge - Number(x.total)) < 0.01, true, `${x.supplier_name}: items + GST + charges = total`);
  }
  eq((await one(db, `select count(*)::int n from expenses where business_id = $1 and purchase_id is not null`, [b.id])).n, 2, "two bill charges");
  // A second reset works (the linked expenses don't block it) and gives the same bills
  await db.query(`select reset_demo_shop()`);
  eq((await one(db, `select count(*)::int n from purchases p join businesses b on b.id = p.business_id where b.is_demo`)).n, 3, "reset twice");
});

Deno.test("receive_payment: oldest due first, partial then paid, a payments row per part; double tap does nothing", async () => {
  const db = await freshDb();
  const b = await bottle(db);
  await save(db, await pending(db), saleJson(b, { amount_paid: 0, balance_due: 600, customer_name: "Sharma ji" }));
  await save(db, await pending(db), saleJson(b, { amount_paid: 1000, balance_due: 1000, customer_name: "Sharma ji" }));
  const ids = (await db.query<any>(`select id from receivables order by id`)).rows.map((r) => r.id);
  const pid = await pending(db);
  const pay = (amount: number) => JSON.stringify({ amount, source_message_id: "w", receivable_ids: ids });
  const r = (await one(db, `select receive_payment(1, $1, 1, $2::jsonb) as r`, [pid, pay(900)])).r;
  eq(r.parts.map((p: any) => [Number(p.paid), Number(p.left)]), [[600, 0], [300, 700]], "oldest first");
  eq((await db.query<any>(`select status, amount_received::int from receivables order by id`)).rows, [{ status: "paid", amount_received: 600 }, { status: "partial", amount_received: 300 }], "dues");
  eq((await one(db, `select count(*)::int n, sum(amount)::int s from payments`)), { n: 2, s: 900 }, "payments rows");
  eq((await one(db, `select receive_payment(1, $1, 1, $2::jsonb) as r`, [pid, pay(900)])).r, null, "double tap");
  // More than is due: the rest is NOT saved, it comes back as unallocated
  const r2 = (await one(db, `select receive_payment(1, $1, 1, $2::jsonb) as r`, [await pending(db), pay(1000)])).r;
  eq(Number(r2.unallocated), 300, "300 left over");
  eq((await one(db, `select sum(amount_received)::int s from receivables`)).s, 1600, "all dues paid, no more");
  // Another business's due: refused, nothing saved
  const ladoo = await one(db, `select id, item_id from variants where business_id = 2`);
  await db.exec(`insert into pending_entries(business_id, user_id, entry_type, extracted_json) values (2, 3, 'sale', '{}')`);
  const p2 = (await one(db, `select max(id) id from pending_entries where business_id = 2`)).id;
  await one(db, `select save_sale(2, $1, 3, $2::jsonb, 'w', null) as r`, [p2, saleJson(ladoo, { amount_paid: 0, balance_due: 100, customer_name: "X" })]);
  const otherDue = (await one(db, `select id from receivables where business_id = 2`)).id;
  let failed = false;
  try { await one(db, `select receive_payment(1, $1, 1, $2::jsonb) as r`, [await pending(db), JSON.stringify({ amount: 50, receivable_ids: [otherDue] })]); } catch { failed = true; }
  eq(failed, true, "cross-business refused");
});

Deno.test("save_expense: rows + owner's new category in one go; unknown category refused; double tap does nothing", async () => {
  const db = await freshDb();
  const pid = await pending(db);
  const ex = (rows: unknown[], cats: string[] = []) => [JSON.stringify(rows), cats];
  const [rows, cats] = ex([{ amount: 200, category: "other", notes: "chai" }, { amount: 500, category: "packing", notes: "tape" }], ["packing"]);
  const r = (await one(db, `select save_expense(1, $1, 1, $2::jsonb, $3::text[], 'w') as r`, [pid, rows, cats])).r;
  eq(r.ids.length, 2, "2 saved");
  eq((await db.query<any>(`select amount::int, category, notes from expenses order by id`)).rows, [{ amount: 200, category: "other", notes: "chai" }, { amount: 500, category: "packing", notes: "tape" }], "rows");
  eq((await one(db, `select count(*)::int n from expense_categories where business_id = 1 and name = 'packing'`)).n, 1, "new category");
  eq((await one(db, `select save_expense(1, $1, 1, $2::jsonb, $3::text[], 'w') as r`, [pid, rows, cats])).r, null, "double tap");
  let failed = false;
  try { await one(db, `select save_expense(1, $1, 1, $2::jsonb, '{}'::text[], 'w') as r`, [await pending(db), JSON.stringify([{ amount: 100, category: "travel" }])]); } catch { failed = true; }
  eq(failed, true, "a category that doesn't exist is refused (foreign key)");
  eq((await one(db, `select count(*)::int n from expenses`)).n, 2, "nothing extra saved");
});

Deno.test("create_business (sign-up): business + owners + categories + items with General variant; existing business untouched", async () => {
  const db = await freshDb();
  const before = await one(db, `select count(*)::int n from users where business_id = 1`);
  const p = { name: "Gupta Gifts", description: "gift shop in Lucknow", business_type: "gift shop", city: "Lucknow", plan: "starter", payment_ref: "TEST-1",
    people: [{ name: "Ramesh", phone: "919811111111" }, { name: "Suresh", phone: "919822222222" }],
    items: [{ name: "Photo Frame", category: "frame", cost: 120 }, { name: "Mug", category: "mug", cost: null }] };
  const r = (await one(db, `select create_business($1::jsonb) as r`, [JSON.stringify(p)])).r;
  const id = r.business_id;
  eq(await one(db, `select name, city, plan, status, created_via, payment_ref from businesses where id = $1`, [id]),
    { name: "Gupta Gifts", city: "Lucknow", plan: "starter", status: "active", created_via: "signup", payment_ref: "TEST-1" }, "business");
  eq((await db.query<any>(`select name, role, welcome_pending, language_chosen from users where business_id = $1 order by id`, [id])).rows,
    [{ name: "Ramesh", role: "owner", welcome_pending: true, language_chosen: false }, { name: "Suresh", role: "owner", welcome_pending: true, language_chosen: false }], "people: all owners, welcome pending");
  eq(await one(db, `select count(*)::int n from expense_categories where business_id = $1`, [id]), { n: 7 }, "default categories");
  eq((await db.query<any>(`select i.name, v.name vname, v.is_general, v.cost_price::int cost from items i join variants v on v.item_id = i.id where i.business_id = $1 order by i.id`, [id])).rows,
    [{ name: "Photo Frame", vname: "General", is_general: true, cost: 120 }, { name: "Mug", vname: "General", is_general: true, cost: null }], "items + General variants");
  eq(await one(db, `select count(*)::int n from users where business_id = 1`), before, "Print Guru users untouched");
  eq(await one(db, `select bool_or(welcome_pending) w, bool_or(is_founder) f from users where business_id = 1`), { w: false, f: false }, "existing users: no welcome, not founder (defaults)");
});

Deno.test("create_business: a number already in ANY business is refused, nothing half-created; daily cap", async () => {
  const db = await freshDb();
  const n0 = await one(db, `select count(*)::int n from businesses`);
  let err = "";
  try {
    await db.query(`select create_business($1::jsonb)`, [JSON.stringify({ name: "X", plan: "starter", payment_ref: "TEST", people: [{ name: "A", phone: "919833333333" }, { name: "Dhruv", phone: "910000000002" }], items: [] })]);
  } catch (e) { err = String(e); }
  eq(/phone_taken:910000000002/.test(err), true, "refused with the number: " + err);
  eq(await one(db, `select count(*)::int n from businesses`), n0, "no business created");
  eq(await one(db, `select count(*)::int n from users where phone = '919833333333'`), { n: 0 }, "no user created");
  for (let i = 0; i < 20; i++) await db.query(`select create_business($1::jsonb)`, [JSON.stringify({ name: `B${i}`, plan: "starter", payment_ref: "TEST", people: [{ name: "P", phone: `91990000${String(i).padStart(4, "0")}` }] })]);
  err = "";
  try { await db.query(`select create_business($1::jsonb)`, [JSON.stringify({ name: "B21", plan: "starter", payment_ref: "TEST", people: [{ name: "P", phone: "919911119999" }] })]); } catch (e) { err = String(e); }
  eq(/signup_cap/.test(err), true, "21st sign-up in a day refused");
});

Deno.test("log_ai_usage: adds up calls and tokens per business per day per model", async () => {
  const db = await freshDb();
  await db.query(`select log_ai_usage(1, 'm', 100, 20)`);
  await db.query(`select log_ai_usage(1, 'm', 50, 5)`);
  await db.query(`select log_ai_usage(2, 'm', 7, 1)`);
  eq(await one(db, `select calls, input_tokens::int i, output_tokens::int o from ai_usage where business_id = 1`), { calls: 2, i: 150, o: 25 }, "business 1");
  eq(await one(db, `select calls from ai_usage where business_id = 2`), { calls: 1 }, "business 2 separate");
});

Deno.test("reset_demo_shop: a separate inactive Demo Shop with fictional data; Print Guru untouched; reset again = same", async () => {
  const db = await freshDb();
  const before = JSON.stringify((await db.query(`select (select count(*) from users where business_id = 1) u, (select count(*) from items where business_id = 1) i, (select coalesce(sum(stock_qty),0) from variants where business_id = 1) s`)).rows);
  const r1 = (await one(db, `select reset_demo_shop() r`)).r;
  const b = r1.business_id;
  if (b === 1) throw new Error("demo must not be business 1");
  eq(await one(db, `select name, active, is_demo from businesses where id = $1`, [b]), { name: "Demo Shop", active: false, is_demo: true }, "demo business");
  const c = await one(db, `select (select count(*)::int from sales where business_id = $1) sales,
    (select count(distinct customer_name)::int from receivables where business_id = $1 and status in ('pending','partial')) owing,
    (select count(*)::int from receivables where business_id = $1 and status in ('pending','partial') and due_date < ist_today()) overdue,
    (select count(*)::int from payments where business_id = $1) payments,
    (select count(distinct category)::int from expenses where business_id = $1) cats,
    (select count(*)::int from purchases where business_id = $1) bills,
    (select count(distinct lead_source)::int from sales where business_id = $1) sources,
    (select count(*)::int from variants where business_id = $1 and stock_qty < 0) negative,
    (select count(*)::int from variants where business_id = $1 and stock_qty < 20) low,
    (select count(*)::int from users where business_id = $1 and phone !~ '^(demo|web):') realphones`, [b]);
  if (c.sales < 55 || c.sales > 65) throw new Error(`sales ${c.sales}`);
  if (c.owing < 3 || c.overdue < 1 || c.payments < 1 || c.cats < 4 || c.bills < 2 || c.sources < 5) throw new Error(JSON.stringify(c));
  eq([c.negative, c.realphones], [0, 0], "no negative stock, no real phones");
  if (c.low < 1 || c.low > 2) throw new Error(`low stock items: ${c.low} ${JSON.stringify(r1.stock)}`);
  // A visitor's entry is wiped by the next reset, and the business id stays the same
  await db.query(`insert into users(business_id, name, phone, role, language_chosen) values ($1, 'Visitor', 'web:abc', 'owner', true)`, [b]);
  const r2 = (await one(db, `select reset_demo_shop() r`)).r;
  eq(r2.business_id, b, "same demo business");
  eq(r2.stock, r1.stock, "same stock after reset");
  eq((await one(db, `select count(*)::int n from users where phone = 'web:abc'`)).n, 0, "visitor removed");
  eq(JSON.stringify((await db.query(`select (select count(*) from users where business_id = 1) u, (select count(*) from items where business_id = 1) i, (select coalesce(sum(stock_qty),0) from variants where business_id = 1) s`)).rows), before, "Print Guru untouched");
});

Deno.test("reset_business: backup first, deletes only that business, keeps people; staff and Demo Shop refused; restore", async () => {
  const db = await freshDb();
  const b = await bottle(db);
  await db.query(`select save_sale(1, $1, 1, $2::jsonb, 'w1')`, [await pending(db), saleJson(b, { amount_paid: 500, balance_due: 1500, customer_name: "Sharma ji" })]);
  await db.query(`insert into expenses(business_id, amount, category) values (1, 200, 'other'), (2, 99, 'other')`).catch(async () => {
    await db.query(`insert into expense_categories(business_id, name) values (2, 'other')`);
    await db.query(`insert into expenses(business_id, amount, category) values (1, 200, 'other'), (2, 99, 'other')`);
  });
  const count = async (biz: number) => (await one(db, `select (select count(*)::int from sales where business_id = $1) s, (select count(*)::int from items where business_id = $1) i,
    (select count(*)::int from receivables where business_id = $1) r, (select count(*)::int from expenses where business_id = $1) e, (select count(*)::int from users where business_id = $1) u`, [biz]));
  const before1 = await count(1), before2 = await count(2);
  // staff (Dhruv, id 2) refused, nothing changes
  let err = "";
  try { await db.query(`select reset_business(1, 2, 'test')`); } catch (e) { err = String(e); }
  if (!/only an active owner/.test(err)) throw new Error("staff not refused: " + err);
  eq(await count(1), before1, "staff: nothing deleted");
  // an owner of ANOTHER business can't reset business 1
  try { await db.query(`select reset_business(1, 3, 'test')`); err = ""; } catch (e) { err = String(e); }
  if (!/only an active owner/.test(err)) throw new Error("other business owner not refused");
  // Demo Shop refused
  const demo = (await one(db, `select (reset_demo_shop())->>'business_id' b`)).b;
  const demoOwner = (await one(db, `select id from users where business_id = $1 and phone = 'demo:owner'`, [demo])).id;
  try { await db.query(`select reset_business($1, $2, 'test')`, [demo, demoOwner]); err = ""; } catch (e) { err = String(e); }
  if (!/Demo Shop/.test(err)) throw new Error("demo not refused");
  // owner resets business 1
  const r = (await one(db, `select reset_business(1, 1, 'reset_whatsapp') r`)).r;
  eq(r.counts.sales, before1.s, "sales counted in the backup");
  eq(await count(1), { s: 0, i: 0, r: 0, e: 0, u: before1.u }, "business 1 empty, people kept");
  eq(await count(2), before2, "business 2 untouched");
  const bk = await one(db, `select business_id, created_by, reason, jsonb_array_length(data->'sales') n, expires_at > now() + interval '29 days' keep from business_backups where id = $1`, [r.backup_id]);
  eq(bk, { business_id: 1, created_by: 1, reason: "reset_whatsapp", n: before1.s, keep: true }, "backup row");
  // restore puts everything back with the same ids
  await db.query(`select restore_business_backup($1)`, [r.backup_id]);
  eq(await count(1), before1, "restored");
  eq((await one(db, `select stock_qty from variants where id = $1`, [b.id])).stock_qty, b.stock_qty - 10, "stock restored");
  try { await db.query(`select restore_business_backup($1)`, [r.backup_id]); err = ""; } catch (e) { err = String(e); }
  if (!/already restored/.test(err)) throw new Error("double restore not refused");
});

Deno.test("log_ai_usage: counts which key served each call (free / paid); old 4-argument call = paid", async () => {
  const db = await freshDb();
  await db.query(`select log_ai_usage(1, 'm', 10, 1, 'free')`);
  await db.query(`select log_ai_usage(1, 'm', 10, 1, 'free')`);
  await db.query(`select log_ai_usage(1, 'm', 10, 1, 'paid')`);
  await db.query(`select log_ai_usage(1, 'm', 10, 1)`);
  eq(await one(db, `select calls, free_calls, paid_calls from ai_usage where business_id = 1`), { calls: 4, free_calls: 2, paid_calls: 2 }, "split");
});
