// tests/save_previous_test.ts: which messages mean "save the previous entry" (no Gemini)
import { asksToSavePrevious } from "../supabase/functions/whatsapp-webhook/conversation.ts";

Deno.test("'save the previous one' in many forms (incl. the founder's exact words)", () => {
  const yes = [
    "pichli save karna bhool gya tha, save kardo usse bhi", // founder, 28 Nov
    "pichli save kar do", "pehle wali bhi save karo", "woh bhi save karo", "usko bhi save kar dena",
    "purani wali save karo", "save the previous one", "save the last one too", "पिछली सेव कर दो", "वो भी सेव करो",
  ];
  const no = ["save", "haan save karo", "10 bottle 2000", "pichli mat save karo", "pichli cancel karo", "woh 2000 mila", "Verma ji"];
  const bad = [...yes.filter((t) => !asksToSavePrevious(t)).map((t) => `missed: ${t}`), ...no.filter(asksToSavePrevious).map((t) => `wrongly matched: ${t}`)];
  if (bad.length) throw new Error(bad.join("\n"));
});
