// PoliteAsk — billing provider abstraction.
// The rest of the system only ever asks "is this license active?" and
// stores the normalized result in public.subscriptions. To swap or add a
// provider (Paddle is planned once its product-website review and the
// owner's ID verification are done), implement verifyLicense() for it
// here and pass provider: "<name>" to the verify-license function.

export interface LicenseCheck {
  active: boolean;
  status: "active" | "inactive";
  providerSubscriptionId: string | null;
  detail: string;
}

/** Gumroad license verification.
 *  POST https://api.gumroad.com/v2/licenses/verify
 *  { product_permalink, license_key, increment_uses_count: false }
 *
 *  A membership is active when the license verifies, the purchase was
 *  not refunded or charged back, and the subscription has not ended.
 *  A cancelled subscription stays active until its period end, which
 *  Gumroad reports as subscription_ended_at — so cancellation alone
 *  does not deactivate; a passed ended_at does. A failed payment
 *  (subscription_failed_at) is Gumroad's dunning state; access follows
 *  ended_at, so we do the same. */
async function verifyGumroad(licenseKey: string): Promise<LicenseCheck> {
  const permalink = Deno.env.get("GUMROAD_PRODUCT_PERMALINK") ?? "";
  if (!permalink) {
    return { active: false, status: "inactive", providerSubscriptionId: null, detail: "GUMROAD_PRODUCT_PERMALINK is not configured" };
  }
  const res = await fetch("https://api.gumroad.com/v2/licenses/verify", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      product_permalink: permalink,
      license_key: licenseKey,
      increment_uses_count: "false",
    }),
  });
  const data = await res.json().catch(() => ({} as Record<string, unknown>));
  if (!res.ok || !data || data.success !== true || !data.purchase) {
    return { active: false, status: "inactive", providerSubscriptionId: null, detail: "License key not recognized by Gumroad" };
  }
  const p = data.purchase as Record<string, unknown>;
  const now = Date.now();
  const endedAt = typeof p.subscription_ended_at === "string" ? Date.parse(p.subscription_ended_at) : NaN;

  if (p.refunded === true || p.chargebacked === true || p.disputed === true) {
    return { active: false, status: "inactive", providerSubscriptionId: strOrNull(p.subscription_id), detail: "Purchase was refunded or charged back" };
  }
  if (!Number.isNaN(endedAt) && endedAt <= now) {
    return { active: false, status: "inactive", providerSubscriptionId: strOrNull(p.subscription_id), detail: "Subscription has ended" };
  }
  return { active: true, status: "active", providerSubscriptionId: strOrNull(p.subscription_id), detail: "Subscription active" };
}

function strOrNull(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

/** Paddle placeholder — intentionally not implemented. Paddle goes
 *  live only after its product-website review passes and the account
 *  owner completes ID verification (see DEPLOY.md). */
async function verifyPaddle(_licenseKey: string): Promise<LicenseCheck> {
  return { active: false, status: "inactive", providerSubscriptionId: null, detail: "Paddle billing is not enabled yet" };
}

export async function verifyLicense(provider: string, licenseKey: string): Promise<LicenseCheck> {
  switch (provider) {
    case "gumroad":
      return verifyGumroad(licenseKey);
    case "paddle":
      return verifyPaddle(licenseKey);
    default:
      return { active: false, status: "inactive", providerSubscriptionId: null, detail: "Unknown billing provider: " + provider };
  }
}
