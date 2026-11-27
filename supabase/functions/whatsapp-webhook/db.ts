// db.ts: one shared database connection for the whole bot.
// Uses the private service-role key that Supabase provides inside Edge Functions,
// so the bot can read/write the locked tables (the public key cannot).
import { createClient } from "npm:@supabase/supabase-js@2";

export const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);
