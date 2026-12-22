/* Templates: parity between the browser copy and the Supabase _shared
   copy, and clean output (no leftover tokens) across the full matrix. */
import assert from "node:assert";
import * as browser from "../js/templates.js";
import * as shared from "../supabase/functions/_shared/templates.js";

let checks = 0;
function eq(a, b, msg) { assert.strictEqual(a, b, msg); checks++; }
function ok(v, msg) { assert.ok(v, msg); checks++; }

eq(browser.STEPS.length, 5, "5 steps");
eq(JSON.stringify(browser.STEPS), JSON.stringify(shared.STEPS), "STEPS identical in both copies");
eq(JSON.stringify(browser.TEMPLATES), JSON.stringify(shared.TEMPLATES), "TEMPLATES identical in both copies");
for (const tone of ["soft", "standard", "firm"]) {
  eq(browser.TEMPLATES[tone].length, 5, tone + " has 5 templates");
}

const invoices = [
  { clientName: "Bright Studio Ltd", ref: "#1042", amount: 1200, currency: "USD", dueDate: "2026-12-20", paymentLink: "https://buy.stripe.com/abc", tone: "soft" },
  { clientName: "Sam", ref: "", amount: 49.5, currency: "EUR", dueDate: "2027-01-03", paymentLink: "", tone: "standard" },
  { clientName: "Northwind Traders Inc", ref: "INV-77", amount: 9800, currency: "GBP", dueDate: "2026-11-30", paymentLink: "https://paypal.me/example", tone: "firm" },
  { clientName: "No Tone Co", ref: "", amount: 10, currency: "USD", dueDate: "2026-12-22", paymentLink: "", tone: "bogus" },
];

for (const inv of invoices) {
  for (let step = 0; step < 5; step++) {
    const a = browser.fillTemplate(inv, step, "Alex Rivera Design");
    const b = shared.fillTemplate(inv, step, "Alex Rivera Design");
    eq(a.subject, b.subject, "subject parity step " + step);
    eq(a.body, b.body, "body parity step " + step);
    ok(!/[{}]/.test(a.subject), "no tokens left in subject: " + a.subject);
    ok(!/[{}]/.test(a.body), "no tokens left in body for step " + step);
    ok(a.subject.length > 5 && a.body.length > 50, "non-trivial output");
    if (inv.paymentLink) ok(a.body.includes(inv.paymentLink), "payment link present");
    else ok(!a.body.includes("Payment link:"), "payment-link line removed when no link");
  }
}

/* Step dates: -3, 0, +3, +7, +14 around the due date. */
const probe = { dueDate: "2026-12-20" };
eq(browser.stepDateISO(probe, 0), "2026-12-17");
eq(browser.stepDateISO(probe, 1), "2026-12-20");
eq(browser.stepDateISO(probe, 2), "2026-12-23");
eq(browser.stepDateISO(probe, 3), "2026-12-27");
eq(browser.stepDateISO(probe, 4), "2027-01-03");

console.log("templates.test.mjs: " + checks + " checks passed");
