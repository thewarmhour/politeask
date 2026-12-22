// PoliteAsk — POST /functions/v1/gmail-disconnect  (JWT required)
// Revokes the user's Google token at Google (best effort), deletes our
// stored copy, and clears the Gmail state on the profile. Pending chase
// steps are left alone — the scheduler will simply hold them while no
// Gmail is connected.
import { adminClient, json, requireUser } from "../_shared/supabase.ts";
import { revokeToken } from "../_shared/gmail.ts";

Deno.serve(async (req: Request) => {
  const user = await requireUser(req);
  if (!user) return json({ error: "Not signed in" }, 401);

  const admin = adminClient();
  const { data: tok } = await admin
    .from("gmail_tokens")
    .select("refresh_token")
    .eq("user_id", user.id)
    .maybeSingle();
  if (tok?.refresh_token) await revokeToken(tok.refresh_token);

  await admin.from("gmail_tokens").delete().eq("user_id", user.id);
  await admin
    .from("profiles")
    .update({ gmail_email: null, gmail_connected_at: null })
    .eq("id", user.id);

  return json({ ok: true });
});
