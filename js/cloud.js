/* PoliteAsk — cloud data layer (Supabase).
   Loaded lazily by the app only when js/config.js has been filled in.
   If the config is empty or the CDN import fails (offline), the app
   stays in local mode — identical to v0.

   All reads/writes go through supabase-js with the signed-in user's JWT;
   row-level security in the database is the enforcement layer. Billing
   state, Gmail tokens and the scheduler live behind Edge Functions. */

const SUPABASE_CDN = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

let clientPromise = null;

export function cloudConfigured() {
  const c = window.POLITEASK_CONFIG || {};
  return Boolean(c.supabaseUrl && c.supabaseAnonKey);
}

export function getClient() {
  if (!cloudConfigured()) return Promise.resolve(null);
  if (!clientPromise) {
    clientPromise = import(/* @vite-ignore */ SUPABASE_CDN)
      .then(({ createClient }) => {
        const c = window.POLITEASK_CONFIG;
        return createClient(c.supabaseUrl, c.supabaseAnonKey, {
          auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
        });
      })
      .catch(() => null);
  }
  return clientPromise;
}

/* ------------------------------- auth ------------------------------- */
export async function getSession(sb) {
  const { data } = await sb.auth.getSession();
  return data.session || null;
}

export function onAuthChange(sb, cb) {
  return sb.auth.onAuthStateChange((_event, session) => cb(session));
}

export async function signUp(sb, email, password) {
  const { data, error } = await sb.auth.signUp({ email, password });
  if (error) throw error;
  return data;
}

export async function signIn(sb, email, password) {
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

export async function signInWithGoogle(sb) {
  const redirectTo = window.location.origin + window.location.pathname;
  const { data, error } = await sb.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo },
  });
  if (error) throw error;
  return data;
}

export async function signOut(sb) {
  const { error } = await sb.auth.signOut();
  if (error) throw error;
}

/* ------------------------------- state ------------------------------ */
/* Loads everything the app renders, in the shapes the UI expects. */
export async function fetchState(sb, userId) {
  const [profileRes, clientsRes, invoicesRes, subRes] = await Promise.all([
    sb.from("profiles").select("*").eq("id", userId).maybeSingle(),
    sb.from("clients").select("*").order("created_at", { ascending: true }),
    sb
      .from("invoices")
      .select("*, chase_steps(*)")
      .order("due_date", { ascending: true }),
    sb.from("subscriptions").select("*").eq("user_id", userId).maybeSingle(),
  ]);
  if (profileRes.error) throw profileRes.error;
  if (clientsRes.error) throw clientsRes.error;
  if (invoicesRes.error) throw invoicesRes.error;
  if (subRes.error) throw subRes.error;
  return {
    profile: profileRes.data || null,
    clients: clientsRes.data || [],
    invoices: invoicesRes.data || [],
    subscription: subRes.data || null,
  };
}

export async function updateSenderName(sb, userId, name) {
  const { error } = await sb.from("profiles").update({ sender_name: name }).eq("id", userId);
  if (error) throw error;
}

/* ------------------------------ clients ----------------------------- */
export async function insertClient(sb, userId, data) {
  const { data: row, error } = await sb
    .from("clients")
    .insert({ user_id: userId, name: data.name, email: data.email || "", tone: data.tone || "standard", paused: Boolean(data.paused) })
    .select()
    .single();
  if (error) throw error;
  return row;
}

/* Editing a client also refreshes the denormalized snapshot on that
   client's open invoices, which is what the scheduler reads. */
export async function updateClient(sb, clientId, userId, patch) {
  const { data: row, error } = await sb
    .from("clients")
    .update(patch)
    .eq("id", clientId)
    .select()
    .single();
  if (error) throw error;
  const snapshot = {};
  if (patch.name !== undefined) snapshot.client_name = patch.name;
  if (patch.email !== undefined) snapshot.client_email = patch.email;
  if (patch.tone !== undefined) snapshot.tone = patch.tone;
  if (patch.paused !== undefined) snapshot.paused = patch.paused;
  if (Object.keys(snapshot).length) {
    const { error: syncErr } = await sb
      .from("invoices")
      .update(snapshot)
      .eq("client_id", clientId)
      .eq("user_id", userId);
    if (syncErr) throw syncErr;
  }
  return row;
}

/* Find the client for (email, else name) or create it. Tone/pause for a
   brand-new client come from the invoice form. */
export async function findOrCreateClient(sb, userId, clients, data) {
  const email = (data.clientEmail || "").trim().toLowerCase();
  const name = (data.clientName || "").trim().toLowerCase();
  let found = null;
  if (email) found = clients.find((c) => (c.email || "").trim().toLowerCase() === email);
  if (!found && name) found = clients.find((c) => (c.name || "").trim().toLowerCase() === name);
  if (found) return found;
  return insertClient(sb, userId, {
    name: data.clientName,
    email: data.clientEmail || "",
    tone: data.tone || "standard",
    paused: false,
  });
}

/* ------------------------------ invoices ---------------------------- */
export function invoiceToRow(userId, client, data) {
  return {
    user_id: userId,
    client_id: client ? client.id : null,
    client_name: data.clientName,
    client_email: data.clientEmail || "",
    tone: data.tone || "standard",
    amount: data.amount,
    currency: (data.currency || "USD").toUpperCase(),
    due_date: data.dueDate,
    ref: data.ref || "",
    payment_link: data.paymentLink || "",
    notes: data.notes || "",
    auto_chase: data.autoChase !== false,
  };
}

export async function insertInvoice(sb, userId, client, data) {
  const { data: row, error } = await sb
    .from("invoices")
    .insert(invoiceToRow(userId, client, data))
    .select("*, chase_steps(*)")
    .single();
  if (error) throw error;
  return row;
}

export async function updateInvoice(sb, invoiceId, patch) {
  const { data: row, error } = await sb
    .from("invoices")
    .update(patch)
    .eq("id", invoiceId)
    .select("*, chase_steps(*)")
    .single();
  if (error) throw error;
  return row;
}

export async function deleteInvoice(sb, invoiceId) {
  const { error } = await sb.from("invoices").delete().eq("id", invoiceId);
  if (error) throw error;
}

export async function skipStep(sb, stepId) {
  const { error } = await sb.from("chase_steps").update({ status: "skipped" }).eq("id", stepId);
  if (error) throw error;
}

/* --------------------------- edge functions -------------------------- */
async function invoke(sb, name, body) {
  const { data, error } = await sb.functions.invoke(name, { body: body || {} });
  if (error) {
    let detail = error.message || "Request failed";
    try {
      const ctx = await error.context?.json?.();
      if (ctx && ctx.error) detail = ctx.error;
    } catch { /* keep the generic message */ }
    throw new Error(detail);
  }
  return data;
}

export function verifyLicense(sb, licenseKey, provider) {
  return invoke(sb, "verify-license", { license_key: licenseKey, provider: provider || "gumroad" });
}

export async function connectGmail(sb) {
  const data = await invoke(sb, "gmail-connect", {});
  if (!data || !data.url) throw new Error("The server did not return a Google sign-in link.");
  window.location.href = data.url;
}

export function disconnectGmail(sb) {
  return invoke(sb, "gmail-disconnect", {});
}

export function runChasesNow(sb) {
  return invoke(sb, "chase-run", {});
}

export function deleteAccount(sb) {
  return invoke(sb, "delete-account", {});
}
