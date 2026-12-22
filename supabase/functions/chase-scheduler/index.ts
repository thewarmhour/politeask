// PoliteAsk — POST /functions/v1/chase-scheduler  (no JWT; cron only)
// Invoked hourly by pg_cron (see supabase/cron.sql). Protected by the
// x-cron-secret header, which must match the CRON_SECRET function
// secret. Runs the chase engine for every user.
import { adminClient, json } from "../_shared/supabase.ts";
import { runChases } from "../_shared/run-chases.ts";

Deno.serve(async (req: Request) => {
  const secret = Deno.env.get("CRON_SECRET") ?? "";
  const given = req.headers.get("x-cron-secret") ?? "";
  if (!secret || given !== secret) {
    return json({ error: "Forbidden" }, 403);
  }
  const summary = await runChases(adminClient(), { limit: 50 });
  return json(summary);
});
