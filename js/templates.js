/* PoliteAsk — chase sequence definition + the 15 email templates.
   Ported verbatim from the v0 app (5 steps x 3 tones). This file is the
   single source of truth for both the browser app and the Supabase
   scheduler; scripts/sync-shared.mjs copies it into
   supabase/functions/_shared/. Do not edit the copy there.

   Tokens: {firstName} {inv} {Inv} {amount} {dueDate} {paymentLink} {sender}
   The "Payment link: {paymentLink}" line is removed automatically when an
   invoice has no payment link. */
import { fmtMoney, fmtDate, parseDate, addDays, toISODate } from "./utils.js";

export var STEPS = [
  { offset: -3, label: "Friendly heads-up",   when: "3 days before the due date" },
  { offset: 0,  label: "Due-date note",       when: "On the due date" },
  { offset: 3,  label: "Gentle check-in",     when: "3 days after the due date" },
  { offset: 7,  label: "One-week follow-up",  when: "7 days after the due date" },
  { offset: 14, label: "Firm but polite",     when: "14 days after the due date" }
];

export var TEMPLATES = {
  soft: [
    { subject: "A little heads-up about {inv}",
      body: "Hi {firstName},\n\nNo rush at all — just a gentle heads-up that {inv} for {amount} comes due on {dueDate}.\n\nPayment link: {paymentLink}\n\nIf it's already sorted, thank you, and please ignore this. And if anything looks wrong, just tell me and I'll fix it straight away.\n\nWith thanks,\n{sender}" },
    { subject: "{Inv} is due today — no rush, just flagging it",
      body: "Hi {firstName},\n\nJust flagging that {inv} for {amount} is due today, {dueDate}. No pressure at all — I know these things sit in busy inboxes.\n\nPayment link: {paymentLink}\n\nIf it's already on its way, thank you so much.\n\nWarmly,\n{sender}" },
    { subject: "A gentle check-in on {inv}",
      body: "Hi {firstName},\n\nI hope all is well with you. I noticed {inv} for {amount} (due {dueDate}) hasn't come through yet — it may simply have slipped by, which happens to everyone.\n\nPayment link: {paymentLink}\n\nIf you've already paid, just ignore me. If the timing is tricky, I'm happy to talk — no awkwardness at all.\n\nWarm regards,\n{sender}" },
    { subject: "Checking in again on {inv}",
      body: "Hi {firstName},\n\nI hope you're doing okay. I'm checking in once more on {inv} for {amount}, which was due on {dueDate} — it's a week past due now, and I want to make sure it hasn't got lost.\n\nPayment link: {paymentLink}\n\nIf something has come up, please do tell me. I'd much rather find a plan together than let this hang over either of us.\n\nThank you,\n{sender}" },
    { subject: "Can we settle {inv} this week?",
      body: "Hi {firstName},\n\nI wanted to check in properly about {inv} for {amount}, due on {dueDate} and now two weeks past due. I haven't heard back, so I hope everything is alright at your end.\n\nIf you could pay this week, or let me know when to expect it, I'd really appreciate it.\n\nPayment link: {paymentLink}\n\nIf there's a problem of any kind, please tell me — I'm sure we can work it out. Getting this settled simply keeps everything between us easy.\n\nWith appreciation,\n{sender}" }
  ],
  standard: [
    { subject: "A friendly heads-up: {inv} is due on {dueDate}",
      body: "Hi {firstName},\n\nI hope you're well. This is just a friendly heads-up that {inv} for {amount} is due on {dueDate} — three days from now.\n\nPayment link: {paymentLink}\n\nIf you've already taken care of it, please ignore this note, and thank you. And if anything on the invoice looks off, just reply and I'll sort it out right away.\n\nThanks so much,\n{sender}" },
    { subject: "{Inv} for {amount} is due today",
      body: "Hi {firstName},\n\nA quick note to say that {inv} for {amount} is due today, {dueDate}.\n\nPayment link: {paymentLink}\n\nIf payment is already on its way, thank you — no need to reply. And if you have any questions about the invoice, I'm happy to help.\n\nBest,\n{sender}" },
    { subject: "Just checking in on {inv}",
      body: "Hi {firstName},\n\nI hope you're doing well. I'm just checking in on {inv} for {amount}, which was due on {dueDate}. It may well have crossed with this email, but I haven't seen it come through yet.\n\nPayment link: {paymentLink}\n\nIf you've already paid, thank you, and please disregard this. If there's an issue with the invoice, or the timing is difficult, just let me know and we can talk it through.\n\nWarm regards,\n{sender}" },
    { subject: "Following up on {inv}, now a week overdue",
      body: "Hi {firstName},\n\nI'm following up on {inv} for {amount}, due on {dueDate}. It's now a week past due, and I want to make sure it hasn't got lost somewhere along the way.\n\nPayment link: {paymentLink}\n\nIf you've paid already, could you let me know the date so I can match it up on my side? And if something is holding it up, I'd genuinely rather know — I'm sure we can find a way forward together.\n\nThank you for your attention to this,\n{sender}" },
    { subject: "{Inv} is two weeks overdue — can we resolve it this week?",
      body: "Hi {firstName},\n\nI need to flag {inv} for {amount}, which was due on {dueDate} and is now two weeks overdue. I haven't heard back on my previous notes, so I also want to check everything is okay at your end.\n\nPlease could you pay it this week, or let me know when I can expect payment?\n\nPayment link: {paymentLink}\n\nIf there's a problem — a dispute, a missing purchase order number, anything — please tell me now so we can resolve it. I'd much rather keep working together smoothly, and clearing this is the simplest way to do that.\n\nI appreciate your help in closing this out.\n\nRegards,\n{sender}" }
  ],
  firm: [
    { subject: "Reminder: {inv} is due on {dueDate}",
      body: "Hi {firstName},\n\nThis is a reminder that {inv} for {amount} is due on {dueDate}, in three days.\n\nPlease arrange payment by the due date.\n\nPayment link: {paymentLink}\n\nIf payment is already scheduled, thank you — no action needed. If you foresee any problem meeting the date, please tell me now rather than after it passes.\n\nRegards,\n{sender}" },
    { subject: "Payment due today: {inv} for {amount}",
      body: "Hi {firstName},\n\n{Inv} for {amount} is due today, {dueDate}, and I haven't received payment yet.\n\nPlease pay today.\n\nPayment link: {paymentLink}\n\nIf you have already sent payment, please disregard this and accept my thanks. Otherwise, I'd appreciate confirmation of when it will be made.\n\nRegards,\n{sender}" },
    { subject: "{Inv} is now 3 days overdue",
      body: "Hi {firstName},\n\n{Inv} for {amount} was due on {dueDate} and is now three days overdue. I have not received payment or heard from you.\n\nPlease pay today, or reply with the date payment will be made.\n\nPayment link: {paymentLink}\n\nIf you believe this invoice is incorrect, tell me specifically what is wrong so we can resolve it now.\n\nRegards,\n{sender}" },
    { subject: "{Inv} is one week overdue — payment required",
      body: "Hi {firstName},\n\n{Inv} for {amount}, due {dueDate}, is now one week overdue. My previous reminders have not resulted in payment.\n\nPlease settle it today.\n\nPayment link: {paymentLink}\n\nIf payment is genuinely not possible this week, I need a specific date from you. Vague delays make it hard to plan my own commitments.\n\nRegards,\n{sender}" },
    { subject: "{Inv} is two weeks overdue — final reminder",
      body: "Hi {firstName},\n\nThis is a final reminder about {inv} for {amount}, due on {dueDate} and now two weeks overdue, despite several previous notes.\n\nPlease pay in full this week.\n\nPayment link: {paymentLink}\n\nIf I don't receive payment or a firm payment date, I will need to pause any further work and consider the options available to me for recovering the amount, which I'd much rather avoid. If there is a genuine problem, this is the moment to tell me so we can agree a plan in writing.\n\nRegards,\n{sender}" }
  ]
};

export var TONES = ["soft", "standard", "firm"];

export function stepDateISO(inv, i) {
  return toISODate(addDays(parseDate(inv.dueDate), STEPS[i].offset));
}

/* inv: {clientName, ref, amount, currency, dueDate, paymentLink}
   senderName: the user's sign-off name (may be ""). */
export function fillTemplate(inv, stepIdx, senderName) {
  var tone = TEMPLATES[inv.tone] ? inv.tone : "standard";
  var t = TEMPLATES[tone][stepIdx];
  var ref = (inv.ref || "").trim();
  var invLower = ref ? "invoice " + ref : "your invoice";
  var invCap = ref ? "Invoice " + ref : "Your invoice";
  var first = (inv.clientName || "").trim().split(/\s+/)[0] || "there";
  function fill(s) {
    s = s.split("{firstName}").join(first)
         .split("{inv}").join(invLower)
         .split("{Inv}").join(invCap)
         .split("{amount}").join(fmtMoney(inv.amount, inv.currency))
         .split("{dueDate}").join(fmtDate(inv.dueDate))
         .split("{sender}").join(senderName || "");
    if (inv.paymentLink) {
      s = s.split("{paymentLink}").join(inv.paymentLink);
    } else {
      s = s.replace(/\n\nPayment link: \{paymentLink\}/g, "").split("{paymentLink}").join("");
    }
    return s.replace(/[ \t]+\n/g, "\n").trim();
  }
  return { subject: fill(t.subject), body: fill(t.body) };
}
