// PoliteAsk — GET/POST /functions/v1/gmail-connect  (JWT required)
// Starts the "Connect Gmail" OAuth flow for the signed-in user.
// Creates a one-time state row (CSRF protection), then returns the
// Google consent URL. The browser navigates to it; Google redirects to
// gmail-callback when the user approves.
//
// Only the gmail.send scope is requested: PoliteAsk can send from the
// user's Gmail but can never read it. Subscribers only — automation is
// the paid tier.
import { adminClient, json, requireUser } from "../_shared/supabase.ts";

const SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.send",
].join(" ");

Deno.serve(async (req: Request) => {
  const user = await requireUser(req);
  if (!user) return json({ error: "Not signed in" }, 401);

  const admin = adminClient();

  const { data: sub } = await admin
    .from("subscriptions")
    .select("status")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!sub || sub.status !== "active") {
    return json({ error: "An active PoliteAsk Pro subscription is required to connect Gmail." }, 403);
  }

  const clientId = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
  if (!clientId) return json({ error: "Google OAuth is not configured on the server" }, 500);

  const state = crypto.randomUUID();
  const { error: stateErr } = await admin
    .from("oauth_states")
    .insert({ state, user_id: user.id });
  if (stateErr) return json({ error: "Could not start the connect flow" }, 500);

  const redirectUri = (Deno.env.get("SUPABASE_URL") ?? "") + "/functions/v1/gmail-callback";
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", SCOPES);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", state);

  return json({ url: url.toString() });
});
