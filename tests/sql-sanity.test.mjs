/* Static sanity checks on the migration SQL (no Postgres is available
   in this environment, so these guard structure, not execution):
   every table exists, RLS is enabled everywhere, the owner policies
   are present, the token tables have no policies, and the step
   generation + lifecycle trigger pieces are all there. */
import assert from "node:assert";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/migrations/20261222000000_init.sql", import.meta.url), "utf8");
const lower = sql.toLowerCase().replace(/\s+/g, " ");
let checks = 0;
function has(needle, msg) { assert.ok(lower.includes(needle.toLowerCase()), msg || ("missing: " + needle)); checks++; }
function count(needle) { return lower.split(needle.toLowerCase()).length - 1; }

for (const t of ["profiles", "clients", "invoices", "chase_steps", "subscriptions", "gmail_tokens", "oauth_states"]) {
  has("create table public." + t, "table " + t);
  has("alter table public." + t + " enable row level security", "RLS on " + t);
}
eq_(count("create policy"), 13, "13 policies total (profiles 2, clients 4, invoices 4, chase_steps 2, subscriptions 1)");
function eq_(a, b, msg) { assert.strictEqual(a, b, msg); checks++; }

/* gmail_tokens / oauth_states must have NO policies (service role only). */
assert.ok(!/create policy \w+ on public\.gmail_tokens/.test(lower), "no policy on gmail_tokens"); checks++;
assert.ok(!/create policy \w+ on public\.oauth_states/.test(lower), "no policy on oauth_states"); checks++;
assert.ok(!/create policy \w+ on public\.subscriptions for insert/.test(lower), "no user insert on subscriptions"); checks++;
assert.ok(!/create policy \w+ on public\.subscriptions for update/.test(lower), "no user update on subscriptions"); checks++;

has("generate_chase_steps");
has("(0, -3), (1, 0), (2, 3), (3, 7), (4, 14)", "step offsets match js/templates.js");
has("trg_invoices_chase");
has("handle_new_user");
has("is_subscribed");
has("on conflict (invoice_id, step_index) do nothing");
has("unique (invoice_id, step_index)");
has("auth.uid()", "policies keyed on auth.uid()");

/* Balanced parentheses overall (crude but catches truncation). */
eq_(count("("), count(")"), "balanced parentheses");

console.log("sql-sanity.test.mjs: " + checks + " checks passed");
