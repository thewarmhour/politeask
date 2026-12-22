// PoliteAsk — POST /functions/v1/delete-account  (JWT required)
// Deletes the caller's account completely: revokes the Gmail token at
// Google (best effort), then deletes the auth user. Every public table
// references profiles(id) / auth.users with ON DELETE CASCADE, so the
// profile, clients, invoices, chase steps, subscription, Gmail tokens
// and OAuth states all go with it. Local-mode data lives in the user's
// browser and is theirs to clear.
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

  const { error } = await admin.auth.admin.deleteUser(user.id);
  if (error) return json({ error: "Account deletion failed: " + error.message }, 500);

  return json({ ok: true });
});
