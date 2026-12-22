// PoliteAsk — POST /functions/v1/verify-license  (JWT required)
// Body: { license_key: string, provider?: "gumroad" | "paddle" }
// Verifies the caller's license key with the billing provider and stores
// the normalized result in public.subscriptions (service role — users
// cannot write that table themselves). The provider is chosen here, in
// one place, so swapping Gumroad for Paddle later touches only
// _shared/providers.ts and this default.
import { adminClient, json, requireUser } from "../_shared/supabase.ts";
import { verifyLicense } from "../_shared/providers.ts";

Deno.serve(async (req: Request) => {
  const user = await requireUser(req);
  if (!user) return json({ error: "Not signed in" }, 401);

  let body: { license_key?: string; provider?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }
  const licenseKey = (body.license_key ?? "").trim();
  const provider = (body.provider ?? "gumroad").trim().toLowerCase();
  if (!licenseKey) return json({ error: "license_key is required" }, 400);

  const check = await verifyLicense(provider, licenseKey);

  const admin = adminClient();
  const { error } = await admin.from("subscriptions").upsert(
    {
      user_id: user.id,
      provider,
      plan: "solo",
      status: check.status,
      license_key: licenseKey,
      license_last4: licenseKey.slice(-4),
      provider_subscription_id: check.providerSubscriptionId,
      last_verified_at: new Date().toISOString(),
    },
    { onConflict: "user_id" },
  );
  if (error) return json({ error: "Could not save the subscription" }, 500);

  return json({ active: check.active, status: check.status, detail: check.detail });
});
