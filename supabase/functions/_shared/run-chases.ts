// PoliteAsk — the chase engine. Used by:
//   chase-scheduler (pg_cron, all users) and chase-run (one user, JWT).
//
// For every pending chase step whose day has arrived it decides (via the
// pure logic in chase-logic.js) whether to send, cancel, supersede or
// hold, and sends due emails from the USER's own Gmail account.
//
// Safety properties:
//   - Nothing sends without an active subscription (re-verified with the
//     billing provider when the stored verification is stale).
//   - Nothing sends when the invoice is paid, automation is off, the
//     client is paused, or Gmail is not connected — steps simply wait.
//   - A step is marked sent only after Gmail accepts the message.
//   - Failures retry on later runs; after MAX_ATTEMPTS a step is marked
//     'failed' and left for the user to see, never silently dropped.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
// @ts-ignore: plain-JS shared modules, single source of truth in /js
import { fillTemplate } from "./templates.js";
// @ts-ignore: plain-JS shared modules, single source of truth in /js
import { decideStepAction, subscriptionIsFresh } from "./chase-logic.js";
import { refreshAccessToken, sendGmail } from "./gmail.ts";
import { verifyLicense } from "./providers.ts";

const MAX_ATTEMPTS = 5;

export interface ChaseSummary {
  considered: number;
  sent: number;
  cancelled: number;
  superseded: number;
  held: number;
  failed: number;
  errors: string[];
}

interface StepRow {
  id: string;
  invoice_id: string;
  user_id: string;
  step_index: number;
  scheduled_for: string;
  status: string;
  attempts: number;
}

interface InvoiceRow {
  id: string;
  status: string;
  auto_chase: boolean;
  paused: boolean;
  tone: string;
  client_name: string;
  client_email: string;
  amount: number;
  currency: string;
  due_date: string;
  ref: string;
  payment_link: string;
}

function todayUTC(): string {
  return new Date().toISOString().slice(0, 10);
}

function toTemplateInvoice(inv: InvoiceRow) {
  return {
    clientName: inv.client_name,
    ref: inv.ref,
    amount: Number(inv.amount),
    currency: inv.currency,
    dueDate: inv.due_date,
    paymentLink: inv.payment_link,
    tone: inv.tone,
  };
}

/** Get a usable Gmail access token for a user, refreshing (and storing)
 *  when the stored one is missing or near expiry. Returns null when the
 *  user has no Gmail connection. Throws on refresh failure so the caller
 *  can record the error against the step. */
async function usableAccessToken(
  admin: SupabaseClient,
  userId: string,
): Promise<{ accessToken: string; email: string | null } | null> {
  const { data: tok } = await admin
    .from("gmail_tokens")
    .select("refresh_token, access_token, access_token_expires_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (!tok) return null;

  const { data: profile } = await admin
    .from("profiles")
    .select("gmail_email")
    .eq("id", userId)
    .maybeSingle();

  const expiresAt = tok.access_token_expires_at ? Date.parse(tok.access_token_expires_at) : 0;
  if (tok.access_token && expiresAt > Date.now() + 60_000) {
    return { accessToken: tok.access_token, email: profile?.gmail_email ?? null };
  }
  const fresh = await refreshAccessToken(tok.refresh_token);
  const newExpiry = new Date(Date.now() + fresh.expires_in * 1000).toISOString();
  await admin
    .from("gmail_tokens")
    .update({ access_token: fresh.access_token, access_token_expires_at: newExpiry })
    .eq("user_id", userId);
  return { accessToken: fresh.access_token, email: profile?.gmail_email ?? null };
}

/** Resolve whether a user currently has an active subscription,
 *  re-verifying with the provider when the stored check is stale. */
async function resolveSubscribed(admin: SupabaseClient, userId: string): Promise<boolean> {
  const { data: sub } = await admin
    .from("subscriptions")
    .select("status, provider, license_key, last_verified_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (!sub || sub.status !== "active") return false;
  if (subscriptionIsFresh(sub.last_verified_at, Date.now())) return true;
  if (!sub.license_key) return true; // nothing to re-verify with; trust until a check says otherwise
  const check = await verifyLicense(sub.provider ?? "gumroad", sub.license_key);
  await admin
    .from("subscriptions")
    .update({
      status: check.status,
      provider_subscription_id: check.providerSubscriptionId,
      last_verified_at: new Date().toISOString(),
    })
    .eq("user_id", userId);
  return check.active;
}

export async function runChases(
  admin: SupabaseClient,
  opts: { userId?: string; limit?: number } = {},
): Promise<ChaseSummary> {
  const limit = opts.limit ?? 50;
  const today = todayUTC();
  const summary: ChaseSummary = { considered: 0, sent: 0, cancelled: 0, superseded: 0, held: 0, failed: 0, errors: [] };

  let query = admin
    .from("chase_steps")
    .select("id, invoice_id, user_id, step_index, scheduled_for, status, attempts")
    .eq("status", "pending")
    .lte("scheduled_for", today)
    .order("scheduled_for", { ascending: true })
    .limit(limit);
  if (opts.userId) query = query.eq("user_id", opts.userId);

  const { data: steps, error } = await query;
  if (error) {
    summary.errors.push("step query failed: " + error.message);
    return summary;
  }
  if (!steps || steps.length === 0) return summary;

  // Per-run caches so a busy user costs one lookup, not one per step.
  const subscribedCache = new Map<string, boolean>();
  const tokenCache = new Map<string, { accessToken: string; email: string | null } | null>();
  const senderCache = new Map<string, string>();

  for (const step of steps as StepRow[]) {
    summary.considered++;
    try {
      const { data: inv } = await admin
        .from("invoices")
        .select("id, status, auto_chase, paused, tone, client_name, client_email, amount, currency, due_date, ref, payment_link")
        .eq("id", step.invoice_id)
        .maybeSingle();
      if (!inv) {
        await admin.from("chase_steps").update({ status: "cancelled" }).eq("id", step.id);
        summary.cancelled++;
        continue;
      }
      const invoice = inv as InvoiceRow;

      // Has a later step of this invoice already gone out?
      const { data: laterSent } = await admin
        .from("chase_steps")
        .select("id")
        .eq("invoice_id", step.invoice_id)
        .eq("status", "sent")
        .gt("step_index", step.step_index)
        .limit(1);
      const laterStepSent = !!(laterSent && laterSent.length > 0);

      if (!subscribedCache.has(step.user_id)) {
        subscribedCache.set(step.user_id, await resolveSubscribed(admin, step.user_id));
      }
      const subscribed = subscribedCache.get(step.user_id) ?? false;

      if (!tokenCache.has(step.user_id)) {
        // Only probe the token when a send is plausible; a missing token
        // is a hold, not an error.
        let tok: { accessToken: string; email: string | null } | null = null;
        if (subscribed && invoice.status === "open" && invoice.auto_chase && !invoice.paused) {
          tok = await usableAccessToken(admin, step.user_id);
        }
        tokenCache.set(step.user_id, tok);
      }
      const token = tokenCache.get(step.user_id) ?? null;

      const action = decideStepAction({
        stepStatus: step.status,
        scheduledFor: step.scheduled_for,
        todayISO: today,
        invoiceStatus: invoice.status,
        autoChase: invoice.auto_chase,
        paused: invoice.paused,
        subscribed,
        gmailConnected: token !== null,
        laterStepSent,
      });

      if (action === "cancel") {
        await admin.from("chase_steps").update({ status: "cancelled" }).eq("id", step.id);
        summary.cancelled++;
        continue;
      }
      if (action === "supersede") {
        await admin.from("chase_steps").update({ status: "skipped" }).eq("id", step.id);
        summary.superseded++;
        continue;
      }
      if (action !== "send") {
        summary.held++;
        continue;
      }

      // action === 'send' — token is guaranteed non-null by the logic.
      if (!invoice.client_email) {
        await admin
          .from("chase_steps")
          .update({ status: "failed", attempts: step.attempts + 1, last_error: "Invoice has no client email address" })
          .eq("id", step.id);
        summary.failed++;
        continue;
      }
      if (!senderCache.has(step.user_id)) {
        const { data: profile } = await admin
          .from("profiles")
          .select("sender_name")
          .eq("id", step.user_id)
          .maybeSingle();
        senderCache.set(step.user_id, profile?.sender_name ?? "");
      }
      const mail = fillTemplate(toTemplateInvoice(invoice), step.step_index, senderCache.get(step.user_id) ?? "");
      const messageId = await sendGmail(token!.accessToken, {
        to: invoice.client_email,
        subject: mail.subject,
        body: mail.body,
      });
      await admin
        .from("chase_steps")
        .update({ status: "sent", sent_at: new Date().toISOString(), gmail_message_id: messageId, last_error: null })
        .eq("id", step.id);
      summary.sent++;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      summary.errors.push("step " + step.id + ": " + message);
      const attempts = step.attempts + 1;
      await admin
        .from("chase_steps")
        .update({
          attempts,
          last_error: message.slice(0, 500),
          ...(attempts >= MAX_ATTEMPTS ? { status: "failed" } : {}),
        })
        .eq("id", step.id);
      if (attempts >= MAX_ATTEMPTS) summary.failed++;
    }
  }
  return summary;
}
