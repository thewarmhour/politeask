// PoliteAsk — POST /functions/v1/chase-run  (JWT required)
// "Chase now" button in the app: runs the chase engine for the calling
// user only, so a step due today does not have to wait for the hourly
// cron. All of the engine's gates still apply (active subscription,
// Gmail connected, not paused, not paid).
import { adminClient, json, requireUser } from "../_shared/supabase.ts";
import { runChases } from "../_shared/run-chases.ts";

Deno.serve(async (req: Request) => {
  const user = await requireUser(req);
  if (!user) return json({ error: "Not signed in" }, 401);
  const summary = await runChases(adminClient(), { userId: user.id, limit: 25 });
  return json(summary);
});
