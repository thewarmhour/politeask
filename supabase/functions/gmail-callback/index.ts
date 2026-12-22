// PoliteAsk — GET /functions/v1/gmail-callback  (no JWT: Google redirects here)
// Completes the Gmail connect flow: validates the one-time state,
// exchanges the code for tokens, stores the refresh token server-side
// (public.gmail_tokens, service-role only) and redirects the browser
// back to the app.
import { adminClient } from "../_shared/supabase.ts";
import { emailFromIdToken, exchangeCode } from "../_shared/gmail.ts";

const STATE_MAX_AGE_MS = 10 * 60 * 1000;

function appRedirect(appUrl: string, params: Record<string, string>): Response {
  const url = new URL(appUrl + "/app/");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return new Response(null, { status: 302, headers: { Location: url.toString() } });
}

Deno.serve(async (req: Request) => {
  const appUrl = (Deno.env.get("APP_URL") ?? "").replace(/\/$/, "");
  const fail = (reason: string) => appRedirect(appUrl, { gmail: "error", reason });

  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state) return fail("missing_code_or_state");

  const admin = adminClient();

  const { data: stateRow } = await admin
    .from("oauth_states")
    .select("user_id, created_at")
    .eq("state", state)
    .maybeSingle();
  if (!stateRow) return fail("bad_state");
  // State is single-use, whatever happens next.
  await admin.from("oauth_states").delete().eq("state", state);
  if (Date.now() - Date.parse(stateRow.created_at) > STATE_MAX_AGE_MS) {
    return fail("state_expired");
  }

  const redirectUri = (Deno.env.get("SUPABASE_URL") ?? "") + "/functions/v1/gmail-callback";
  let tokens;
  try {
    tokens = await exchangeCode(code, redirectUri);
  } catch {
    return fail("exchange_failed");
  }
  if (!tokens.refresh_token) {
    // Without prompt=consent Google sometimes omits the refresh token on
    // re-authorization; we cannot automate sending without one.
    return fail("no_refresh_token");
  }

  const email = emailFromIdToken(tokens.id_token);
  const expiresAt = new Date(Date.now() + tokens.expires_in * 1000).toISOString();

  const { error: tokErr } = await admin.from("gmail_tokens").upsert({
    user_id: stateRow.user_id,
    refresh_token: tokens.refresh_token,
    access_token: tokens.access_token,
    access_token_expires_at: expiresAt,
    scope: tokens.scope ?? null,
  });
  if (tokErr) return fail("store_failed");

  await admin
    .from("profiles")
    .update({ gmail_email: email, gmail_connected_at: new Date().toISOString() })
    .eq("id", stateRow.user_id);

  return appRedirect(appUrl, { gmail: "connected" });
});
