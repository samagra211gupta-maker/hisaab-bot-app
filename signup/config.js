// =====================================================================
// Sign-up site settings: change these freely (no other file needs editing).
// =====================================================================
window.SIGNUP_CONFIG = {
  productName: "Hisaab Bot",                 // PLACEHOLDER product name
  logoText: "HB",                            // PLACEHOLDER logo (2 letters); or set logoUrl
  logoUrl: "",                               // e.g. "logo.png" (put the file in this folder)
  tagline: "WhatsApp pe dukaan ka hisaab · Your business accounts on WhatsApp",
  apiUrl: "https://bblczmjfeocphnmdjtzu.supabase.co/functions/v1/signup-api",
  botNumber: "",                             // leave empty: read automatically from WhatsApp
  businessTypes: ["Retail shop / Dukaan", "Wholesale / Trading", "Gifts & Printing", "Kirana / FMCG", "Manufacturer", "Services", "Other"],
  // PLACEHOLDER plans (the price is only shown; payment is a TEST for now)
  plans: [
    { id: "pilot", name: "Free pilot", price: 0, period: "30 din / 30 days", features: ["Sab features / All features", "Feedback ke badle / For your feedback"] },
    { id: "starter", name: "Starter", price: 499, period: "/ mahina / month", features: ["Sale, payment, kharcha, stock", "Roz ka hisaab / Daily report", "2 log / 2 people"] },
    { id: "business", name: "Business", price: 999, period: "/ mahina / month", features: ["Starter ke sab / All of Starter", "Dashboard + insights", "5 log / 5 people"] },
  ],
  maxTeam: 4,                                // extra people besides the owner
};
