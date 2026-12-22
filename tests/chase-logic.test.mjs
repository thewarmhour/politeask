/* Scheduler decision logic truth table. */
import assert from "node:assert";
import { decideStepAction, subscriptionIsFresh } from "../js/chase-logic.js";
import { decideStepAction as sharedDecide } from "../supabase/functions/_shared/chase-logic.js";

let checks = 0;
function eq(a, b, msg) { assert.strictEqual(a, b, msg); checks++; }

const base = {
  stepStatus: "pending",
  scheduledFor: "2026-12-20",
  todayISO: "2026-12-20",
  invoiceStatus: "open",
  autoChase: true,
  paused: false,
  subscribed: true,
  gmailConnected: true,
  laterStepSent: false,
};
const run = (patch) => decideStepAction({ ...base, ...patch });

eq(run({}), "send", "happy path sends");
eq(run({ stepStatus: "sent" }), "done");
eq(run({ stepStatus: "skipped" }), "done");
eq(run({ stepStatus: "failed" }), "done");
eq(run({ invoiceStatus: "paid" }), "cancel", "paid cancels");
eq(run({ autoChase: false }), "cancel", "automation off cancels");
eq(run({ laterStepSent: true }), "supersede", "later step sent supersedes");
eq(run({ scheduledFor: "2026-12-21" }), "not-due", "future step waits");
eq(run({ paused: true }), "hold-paused");
eq(run({ subscribed: false }), "hold-unsubscribed");
eq(run({ gmailConnected: false }), "hold-no-gmail");

/* Priority: paid beats everything; supersede beats not-due (a stale
   earlier step should be cleaned up even if somehow re-dated). */
eq(run({ invoiceStatus: "paid", paused: true, subscribed: false }), "cancel");
eq(run({ laterStepSent: true, scheduledFor: "2027-01-01" }), "supersede");
/* Holds never fire before the due day arrives. */
eq(run({ scheduledFor: "2026-12-25", paused: true }), "not-due");

/* The _shared copy decides identically. */
for (const patch of [{}, { invoiceStatus: "paid" }, { paused: true }, { subscribed: false }, { laterStepSent: true }]) {
  eq(sharedDecide({ ...base, ...patch }), run(patch), "shared copy agrees");
}

/* Subscription freshness: 35-day window. */
const now = Date.parse("2026-12-22T00:00:00Z");
eq(subscriptionIsFresh("2026-12-21T00:00:00Z", now), true);
eq(subscriptionIsFresh("2026-11-01T00:00:00Z", now), false);
eq(subscriptionIsFresh(null, now), false);
eq(subscriptionIsFresh("2027-01-01T00:00:00Z", now), false, "future timestamps are not fresh");

console.log("chase-logic.test.mjs: " + checks + " checks passed");
