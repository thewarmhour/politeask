/* PoliteAsk — pure decision logic for the chase scheduler.
   Kept free of I/O so it can be unit-tested in Node and reused by the
   Deno scheduler (copied into supabase/functions/_shared/ by
   scripts/sync-shared.mjs).

   decideStepAction(ctx) answers: what should happen to one chase step
   on this scheduler run?

   ctx = {
     stepStatus:      'pending' | 'sent' | 'skipped' | 'cancelled' | 'failed',
     scheduledFor:    'yyyy-mm-dd',
     todayISO:        'yyyy-mm-dd' (scheduler's current calendar day, UTC),
     invoiceStatus:   'open' | 'paid',
     autoChase:       boolean (automation switched on for this invoice),
     paused:          boolean (chasing paused for this client/invoice),
     subscribed:      boolean (owner has an active subscription),
     gmailConnected:  boolean (owner connected a Gmail account),
     laterStepSent:   boolean (a higher-index step of this invoice is sent)
   }

   Returns one of:
     'send'             -> send the email now, mark the step sent
     'cancel'           -> mark the step cancelled (invoice paid / automation off)
     'supersede'        -> mark the step skipped (a later step already went out;
                           sending an earlier, softer note now would be wrong)
     'hold-paused'      -> leave pending; the user paused this client
     'hold-unsubscribed'-> leave pending; no active subscription
     'hold-no-gmail'    -> leave pending; Gmail not connected
     'not-due'          -> leave pending; its day has not come yet
     'done'             -> terminal already; nothing to do
*/
export function decideStepAction(ctx) {
  if (ctx.stepStatus !== "pending") return "done";
  if (ctx.invoiceStatus === "paid" || !ctx.autoChase) return "cancel";
  if (ctx.laterStepSent) return "supersede";
  if (ctx.scheduledFor > ctx.todayISO) return "not-due";
  if (ctx.paused) return "hold-paused";
  if (!ctx.subscribed) return "hold-unsubscribed";
  if (!ctx.gmailConnected) return "hold-no-gmail";
  return "send";
}

/* A stored subscription is trusted for this many days after its last
   successful verification; after that the scheduler re-verifies the
   license key with the provider before sending anything. */
export var SUBSCRIPTION_VERIFY_MAX_AGE_DAYS = 35;

export function subscriptionIsFresh(lastVerifiedAtISO, nowMs) {
  if (!lastVerifiedAtISO) return false;
  var age = nowMs - Date.parse(lastVerifiedAtISO);
  return age >= 0 && age <= SUBSCRIPTION_VERIFY_MAX_AGE_DAYS * 86400000;
}
