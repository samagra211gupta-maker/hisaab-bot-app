// Indian mobile numbers -> the form WhatsApp uses: "919876543210" (91 + 10 digits starting 6-9).
// Accepts "98765 43210", "+91 98765-43210", "09876543210", "919876543210". Anything else: null.
export function indianMobile(input: string): string | null {
  let d = String(input ?? "").replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  return /^[6-9]\d{9}$/.test(d) ? `91${d}` : null;
}
