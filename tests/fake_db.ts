// =====================================================================
// tests/fake_db.ts: an in-memory stand-in for the Supabase database.
//
// The bot code imports "./db.ts"; for tests, tests/import_map.json swaps that
// file for this one. It supports only the few query shapes the bot uses
// (select / insert / update with eq, in, order, single, maybeSingle).
// Every scenario calls resetDb() so it starts from a clean state.
// =====================================================================

// deno-lint-ignore-file no-explicit-any

const STARTING_ITEMS = [
  { id: 1, name: "White Mug", category: "mug" },
  { id: 2, name: "Magic Mug", category: "mug" },
  { id: 3, name: "Bottle", category: "bottle" },
  { id: 4, name: "Keychain", category: "keychain" },
  { id: 5, name: "Thermos", category: "thermos" },
];

export const T: Record<string, any[]> = {};
let nextId = 1;

export function resetDb() {
  for (const k of Object.keys(T)) delete T[k];
  T.items = structuredClone(STARTING_ITEMS);
  // The test user: owner, Hinglish already chosen (scenarios can change this)
  T.users = [{ id: 1, name: "Samagra", role: "owner", phone: "910000000000", active: true,
    language: "hinglish", language_chosen: true, held_message: null }];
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
    eq: (k: string, v: any) => { filters.push(["eq", k, v]); return b; },
    in: (k: string, v: any[]) => { filters.push(["in", k, v]); return b; },
    single: () => { single = true; return b; },
    maybeSingle: () => { maybe = true; return b; },
    then: (res: any, rej: any) => Promise.resolve().then(() => {
      const rows = (T[table] ??= []);
      const match = (r: any) => filters.every(([f, k, v]) => (f === "eq" ? r[k] === v : v.includes(r[k])));
      let out: any[];
      if (op === "insert") {
        const row = { id: nextId++, created_at: new Date().toISOString(), ...structuredClone(vals) };
        rows.push(row);
        out = [row];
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

export const supabase = { from: (t: string) => builder(t) };
