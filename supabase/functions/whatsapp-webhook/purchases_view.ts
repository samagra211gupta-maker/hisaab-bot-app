// =====================================================================
// purchases_view.ts: supplier bills line by line, with GST (owner only: the dashboard's Purchases table,
// the "GST input credit" card and the WhatsApp report line). Pure functions: no database here.
//
// One row per bill line: Date · Supplier · Item · Qty × Rate · Amount (before GST) · GST (amount + rate) · Total.
//  - GST is written per BILL on most bills, not per line: it is split across the item lines by their amount
//    (rows say so: gstSplit = true)
//  - a business that does NOT claim GST credit stores item costs WITH GST: the amount before GST is worked back
//  - charges on the bill (courier...) are their own rows, GST "—"
//  - bills saved before 13 Dec 2026 have no GST breakdown: GST "—" and a note with the bill's own total
// Item cost for profit is NOT changed here (it stays as saved: before GST for GST-registered shops).
// =====================================================================

// deno-lint-ignore no-explicit-any
type Row = any;
const r2 = (n: number) => Math.round(n * 100) / 100;

export interface PurchaseRow {
  billId: number; date: string; supplier: string | null; item: string; qty: number | null; rate: number | null;
  amount: number; gst: number | null; gstRate: number | null; total: number; kind: "item" | "charge";
  gstSplit?: boolean; note?: string;
}

/** GST written on a bill (input credit), for the bills given */
export function gstOnBill(p: Row): { tax: number; credit: boolean } {
  const bd = p?.breakdown;
  const tax = bd && Number(bd.tax) > 0 ? Number(bd.tax) : 0;
  return { tax, credit: tax > 0 && bd.gst_input_credit !== false };
}
/** "GST input credit (this period)": GST on the bills of GST-registered purchases */
export const gstCreditOf = (purchases: Row[]) => r2(purchases.reduce((a, p) => { const g = gstOnBill(p); return a + (g.credit ? g.tax : 0); }, 0));

export function purchaseRows(purchases: Row[], lines: Row[], charges: Row[], itemName: (variantId: number, itemId: number) => string): PurchaseRow[] {
  const out: PurchaseRow[] = [];
  const bills = [...purchases].sort((a, b) => String(b.bill_date).localeCompare(String(a.bill_date)) || b.id - a.id);
  for (const p of bills) {
    const L = lines.filter((l) => l.purchase_id === p.id);
    const bd = p.breakdown ?? null;
    const { tax } = gstOnBill(p);
    const credit = bd ? bd.gst_input_credit !== false : true;
    const stored = L.map((l) => Number(l.line_total ?? Number(l.quantity) * Number(l.unit_cost ?? 0)));
    const storedSum = stored.reduce((a, b) => a + b, 0);
    // Amount before GST: as stored, unless the cost was saved WITH GST (business not claiming credit)
    const before = stored.map((x) => (tax > 0 && !credit && storedSum > 0 ? x * (storedSum - tax) / storedSum : x));
    const beforeSum = before.reduce((a, b) => a + b, 0);
    const rates = Array.isArray(bd?.taxes) ? bd.taxes.map((x: Row) => Number(x.rate)).filter((x: number) => x > 0) : [];
    const gstRate = tax > 0 ? (rates.length ? r2(rates.reduce((a: number, b: number) => a + b, 0)) : beforeSum > 0 ? r2(tax / beforeSum * 100) : null) : null;
    L.forEach((l, i) => {
      const amount = r2(before[i]);
      const gst = tax > 0 && beforeSum > 0 ? r2(tax * before[i] / beforeSum) : null;
      const qty = Number(l.quantity);
      out.push({
        billId: p.id, date: p.bill_date, supplier: p.supplier_name ?? null, item: itemName(l.variant_id, l.item_id),
        qty, rate: qty ? r2(amount / qty) : null, amount, gst, gstRate: gst != null ? gstRate : null, total: r2(amount + (gst ?? 0)), kind: "item",
        ...(gst != null && L.length > 1 ? { gstSplit: true } : {}),
      });
    });
    for (const c of charges.filter((e) => e.purchase_id === p.id)) {
      const amount = r2(Number(c.amount));
      out.push({ billId: p.id, date: p.bill_date, supplier: p.supplier_name ?? null, item: c.notes || "Charge", qty: null, rate: null, amount, gst: null, gstRate: null, total: amount, kind: "charge" });
    }
    // Saved before the bill fix: no breakdown, and the bill total is more than its lines (GST / charges not recorded)
    if (!bd && p.total != null && Number(p.total) - storedSum > 1) {
      const first = out.find((x) => x.billId === p.id);
      if (first) first.note = `old_bill:${r2(Number(p.total))}`;
    }
  }
  return out;
}

export function purchaseTotals(rows: PurchaseRow[]) {
  return { amount: r2(rows.reduce((a, x) => a + x.amount, 0)), gst: r2(rows.reduce((a, x) => a + (x.gst ?? 0), 0)), total: r2(rows.reduce((a, x) => a + x.total, 0)) };
}
