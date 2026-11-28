// =====================================================================
// tests/fake_db.ts: an in-memory stand-in for the Supabase database.
//
// The bot code imports "./db.ts"; for tests, tests/import_map.json swaps that
// file for this one. It supports only the few query shapes the bot uses
// (select / insert / update with eq, in, order, single, maybeSingle).
// Every scenario calls resetDb() so it starts from a clean state.
// =====================================================================

// deno-lint-ignore-file no-explicit-any

// Business #1 = Print Guru (as after the multi-business migration)
const STARTING_BUSINESSES = [
  { id: 1, name: "Print Guru", short_description: "a small trading business in India selling printed mugs, magic mugs, bottles, keychains and thermos",
    whatsapp_phone_number_id: null, active: true },
];
const STARTING_ITEMS = [
  { id: 1, business_id: 1, name: "White Mug", category: "mug" },
  { id: 2, business_id: 1, name: "Magic Mug", category: "mug" },
  { id: 3, business_id: 1, name: "Bottle", category: "bottle" },
  { id: 4, business_id: 1, name: "Keychain", category: "keychain" },
  { id: 5, business_id: 1, name: "Thermos", category: "thermos" },
];
// Like the real database: these tables need a business_id (NOT NULL), and a user_id must be a
// user of the SAME business (composite foreign key)
const BUSINESS_TABLES = ["users", "items", "sales", "stock_movements", "receivables", "payments",
  "expense_categories", "expenses", "pending_entries", "messages_log", "alerts_log"];

export const T: Record<string, any[]> = {};
let nextId = 1;

export function resetDb() {
  for (const k of Object.keys(T)) delete T[k];
  T.businesses = structuredClone(STARTING_BUSINESSES);
  T.items = structuredClone(STARTING_ITEMS);
  // The test user: owner, Hinglish already chosen (scenarios can change this)
  T.users = [{ id: 1, business_id: 1, name: "Samagra", role: "owner", phone: "910000000000", active: true,
    language: "hinglish", language_chosen: true, held_message: null, default_channel: "owner_direct" }];
  T.pending_entries = [];
  T.messages_log = [];
  nextId = 100;
}
resetDb();

function builder(table: string) {
  let op = "select", vals: any = null, single = false, maybe = false, ascending = true;
  const filters: [string, string, any][] = [];
  const b: any = {
    select: () => b,
    order: (_col: string, opts?: { ascending?: boolean }) => { ascending = opts?.ascending ?? true; return b; },
    insert: (v: any) => { op = "insert"; vals = v; return b; },
    update: (v: any) => { op = "update"; vals = v; return b; },
    upsert: (v: any) => { op = "insert"; vals = v; return b; },
    delete: () => { op = "delete"; return b; },
    eq: (k: string, v: any) => { filters.push(["eq", k, v]); return b; },
    in: (k: string, v: any[]) => { filters.push(["in", k, v]); return b; },
    lt: (k: string, v: any) => { filters.push(["lt", k, v]); return b; },
    single: () => { single = true; return b; },
    maybeSingle: () => { maybe = true; return b; },
    then: (res: any, rej: any) => Promise.resolve().then(() => {
      const rows = (T[table] ??= []);
      const match = (r: any) => filters.every(([f, k, v]) =>
        f === "eq" ? r[k] === v : f === "lt" ? String(r[k] ?? "") < String(v) : v.includes(r[k]));
      let out: any[];
      if (op === "insert") {
        const row = { id: nextId++, created_at: new Date().toISOString(), ...structuredClone(vals) };
        const err = checkRow(table, row);
        if (err) return { data: null, error: { message: err } };
        rows.push(row);
        out = [row];
      } else if (op === "delete") {
        out = rows.filter(match);
        T[table] = rows.filter((r) => !match(r));
      } else if (op === "update") {
        out = rows.filter(match);
        out.forEach((r) => Object.assign(r, structuredClone(vals)));
      } else {
        out = rows.filter(match).sort((a, b) => (ascending ? a.id - b.id : b.id - a.id));
      }
      const data = single || maybe ? (out[0] ? structuredClone(out[0]) : null) : structuredClone(out);
      return { data, error: null };
    }).then(res, rej),
  };
  return b;
}

// The database's own rules for business data (see the multi-business migration)
function checkRow(table: string, row: any): string | null {
  if (!BUSINESS_TABLES.includes(table)) return null;
  if (row.business_id == null) return `null value in column "business_id" of relation "${table}"`;
  if (row.user_id != null) {
    const u = (T.users ?? []).find((x) => x.id === row.user_id);
    if (!u || u.business_id !== row.business_id) return `${table}: user ${row.user_id} is not in business ${row.business_id}`;
  }
  return null;
}

export const supabase = { from: (t: string) => builder(t) };
