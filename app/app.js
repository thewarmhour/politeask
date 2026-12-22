"use strict";
/* PoliteAsk app — two modes, one UI.
 *
 * LOCAL mode (the free tier, exactly the v0 behaviour): invoices live in
 * this browser's localStorage, reminders are sent by hand from the
 * user's own email app (mailto), up to FREE_ACTIVE_LIMIT active
 * invoices.
 *
 * CLOUD mode (signed in): invoices live in Supabase (row-level
 * security), the 5-step sequence is stored server-side, and — for Pro
 * subscribers who connect Gmail — the scheduler sends each step
 * automatically from the user's own Gmail and stops when paid.
 *
 * Cloud is only attempted when js/config.js has been filled in; with an
 * empty config (or offline) the app is purely the local tool. */
import { STEPS, TEMPLATES, fillTemplate, stepDateISO } from "../js/templates.js";
import {
  esc, uid, parseDate, todayStart, addDays, fmtDate, fmtShort, fmtMoney,
  daysOverdue, totalsByCurrency, parseCSV, parseCsvDate,
} from "../js/utils.js";
import * as cloud from "../js/cloud.js";

var FREE_ACTIVE_LIMIT = 3;
var PRO_ACTIVE_LIMIT = 30;

/* ============================ Local store ============================ */
var LS_INV = "paidnudge.invoices.v1";
var LS_SET = "paidnudge.settings.v1";

function loadInvoices() {
  try { var v = JSON.parse(localStorage.getItem(LS_INV) || "[]"); return Array.isArray(v) ? v : []; }
  catch (e) { return []; }
}
function saveInvoices(list) { localStorage.setItem(LS_INV, JSON.stringify(list)); }
function loadSettings() {
  try { return JSON.parse(localStorage.getItem(LS_SET) || "{}") || {}; } catch (e) { return {}; }
}
function saveSettings(s) { localStorage.setItem(LS_SET, JSON.stringify(s)); }

/* ============================== State =============================== */
var mode = "local"; // "local" | "cloud"
var invoices = loadInvoices();
var settings = loadSettings();
var editingId = null;
var openDetailId = null;

var sb = null;            // Supabase client (cloud mode)
var session = null;       // Supabase session
var profile = null;       // profiles row
var clients = [];         // clients rows (cloud mode)
var subscription = null;  // subscriptions row (cloud mode)

function isSubscribed() {
  return mode === "cloud" && subscription && subscription.status === "active";
}
function gmailConnected() {
  return mode === "cloud" && profile && Boolean(profile.gmail_connected_at);
}
function activeLimit() { return isSubscribed() ? PRO_ACTIVE_LIMIT : FREE_ACTIVE_LIMIT; }
function activeCount() {
  return invoices.filter(function (i) { return i.status !== "paid"; }).length;
}
function senderName() { return settings.senderName || ""; }

/* ============================== Toast =============================== */
var toastTimer = null;
function toast(msg) {
  var el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { el.classList.remove("show"); }, 3600);
}
function copyText(text, msg) {
  function done() { toast(msg || "Copied to clipboard."); }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done, function () { fallback(); });
  } else { fallback(); }
  function fallback() {
    var ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); done(); }
    catch (e) { toast("Copy didn't work in this browser."); }
    document.body.removeChild(ta);
  }
}
function fail(err) {
  toast("Something went wrong: " + (err && err.message ? err.message : String(err)));
}

/* ========================= Cloud normalization ======================= */
function normalizeCloudInvoice(row) {
  var steps = (row.chase_steps || []).slice().sort(function (a, b) { return a.step_index - b.step_index; });
  var sent = {};
  steps.forEach(function (s) { if (s.status === "sent") sent[s.step_index] = s.sent_at; });
  return {
    id: row.id,
    clientId: row.client_id,
    clientName: row.client_name,
    clientEmail: row.client_email || "",
    amount: Number(row.amount),
    currency: row.currency || "USD",
    dueDate: row.due_date,
    ref: row.ref || "",
    paymentLink: row.payment_link || "",
    notes: row.notes || "",
    tone: row.tone || "standard",
    paused: Boolean(row.paused),
    status: row.status,
    paidDate: row.paid_date,
    autoChase: row.auto_chase !== false,
    steps: steps.map(function (s) {
      return { id: s.id, stepIndex: s.step_index, status: s.status, scheduledFor: s.scheduled_for, sentAt: s.sent_at, lastError: s.last_error };
    }),
    sent: sent,
    createdAt: row.created_at,
  };
}

async function reloadCloud() {
  var state = await cloud.fetchState(sb, session.user.id);
  profile = state.profile;
  clients = state.clients;
  subscription = state.subscription;
  invoices = state.invoices.map(normalizeCloudInvoice);
  if (profile && profile.sender_name !== undefined && profile.sender_name !== null) {
    settings.senderName = profile.sender_name;
    document.getElementById("senderName").value = settings.senderName || "";
  }
  renderAll();
}

function enterLocal() {
  mode = "local";
  session = null; profile = null; clients = []; subscription = null;
  invoices = loadInvoices();
  settings = loadSettings();
  document.getElementById("senderName").value = settings.senderName || "";
  renderAll();
}

async function enterCloud(newSession) {
  session = newSession;
  mode = "cloud";
  try {
    await reloadCloud();
  } catch (e) {
    fail(e);
    enterLocal();
  }
}

/* ============================ Rendering ============================= */
function totalsHtml(list) {
  var map = totalsByCurrency(list);
  var codes = Object.keys(map);
  if (!codes.length) return '<div class="total">—</div>';
  return codes.map(function (c) {
    return '<div class="total">' + esc(fmtMoney(map[c], c)) + "</div>";
  }).join("");
}
function groupOf(inv) {
  if (inv.status === "paid") return "paid";
  return Object.keys(inv.sent || {}).length > 0 ? "chasing" : "outstanding";
}
function stepDate(inv, i) { return addDays(parseDate(inv.dueDate), STEPS[i].offset); }

function renderAccount() {
  var bar = document.getElementById("accountBar");
  var authPanel = document.getElementById("authPanel");
  var proPanel = document.getElementById("proPanel");
  var badge = document.getElementById("modeBadge");
  var hint = document.getElementById("storageHint");
  var footerNote = document.getElementById("footerNote");
  authPanel.hidden = true;
  proPanel.hidden = true;

  if (!cloud.cloudConfigured()) {
    badge.textContent = "Free local mode";
    bar.innerHTML =
      "<p class='hint' style='margin:0'>You are using the <strong>free local mode</strong>: up to " + FREE_ACTIVE_LIMIT +
      " active invoices, data only in this browser, reminders sent by hand from your own email app. " +
      "Accounts and automatic chasing are rolling out with PoliteAsk Pro.</p>";
    return;
  }

  if (mode === "local") {
    badge.textContent = "Free local mode";
    hint.innerHTML = 'In local mode, everything on this page is stored only in this browser. <a href="../privacy.html">How that works</a>.';
    footerNote.textContent = "PoliteAsk — in local mode, your data never leaves this browser.";
    bar.innerHTML =
      '<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center">' +
      "<span>Want PoliteAsk to <strong>send the chases for you</strong>? Sign in to sync your invoices and turn on automation.</span>" +
      '<span style="flex:1"></span>' +
      '<button class="btn small" id="showAuth" type="button">Sign in / Create account</button></div>';
    document.getElementById("showAuth").addEventListener("click", function () {
      authPanel.hidden = !authPanel.hidden;
    });
    return;
  }

  // Cloud mode.
  var email = session && session.user ? session.user.email : "";
  badge.textContent = isSubscribed() ? "Pro" : "Free account";
  badge.className = "badge" + (isSubscribed() ? "" : " grey");
  hint.innerHTML = "Signed in: your invoices are stored in your PoliteAsk account and sync across devices. <a href=\"../privacy.html\">Privacy</a>.";
  footerNote.textContent = "PoliteAsk — signed in as " + email + ".";
  bar.innerHTML =
    '<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center">' +
    "<span>Signed in as <strong>" + esc(email) + "</strong> · " +
    (isSubscribed() ? "Pro is active." : "Free plan — automation needs Pro.") + "</span>" +
    '<span style="flex:1"></span>' +
    '<button class="btn small secondary" id="togglePro" type="button">Pro &amp; automation</button>' +
    '<button class="btn ghost small" id="signOutBtn" type="button">Sign out</button></div>';
  document.getElementById("togglePro").addEventListener("click", function () {
    proPanel.hidden = !proPanel.hidden;
    if (!proPanel.hidden) renderPro();
  });
  document.getElementById("signOutBtn").addEventListener("click", async function () {
    try { await cloud.signOut(sb); } catch (e) { fail(e); }
    // onAuthStateChange switches us back to local mode.
  });
}

function renderPro() {
  var body = document.getElementById("proBody");
  if (mode !== "cloud") { body.innerHTML = ""; return; }
  var checkout = (window.POLITEASK_CONFIG || {}).gumroadCheckoutUrl || "";
  var html = "";

  /* ---- subscription ---- */
  html += '<div class="pro-block"><h3>PoliteAsk Pro — $19/month</h3>';
  if (isSubscribed()) {
    html += "<p>Pro is <strong>active</strong>" +
      (subscription.license_last4 ? " (license ••••" + esc(subscription.license_last4) + ")" : "") +
      ". Billing is handled by Gumroad; manage or cancel it from your Gumroad library.</p>";
  } else {
    html += "<p>Pro removes the " + FREE_ACTIVE_LIMIT + "-invoice limit and switches on automatic chasing from your own Gmail (up to " + PRO_ACTIVE_LIMIT + " active invoices).</p>" +
      '<div class="form-actions" style="margin-top:8px">' +
      (checkout
        ? '<a class="btn" href="' + esc(checkout) + '" target="_blank" rel="noopener">Subscribe on Gumroad — $19/mo</a>'
        : '<span class="hint">Checkout opens shortly — email <a href="mailto:nwiffofficial@gmail.com">nwiffofficial@gmail.com</a> for early access.</span>') +
      "</div>" +
      '<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-top:14px">' +
      '<div class="field" style="flex:1 1 280px"><label for="licenseKey">Already subscribed? Paste your license key</label>' +
      '<input type="text" id="licenseKey" placeholder="XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX" autocomplete="off"></div>' +
      '<button class="btn secondary" id="activateLicense" type="button">Activate Pro</button></div>' +
      '<div class="form-error" id="licenseError"></div>';
  }
  html += "</div>";

  /* ---- gmail ---- */
  html += '<div class="pro-block"><h3>Automatic chasing from your Gmail</h3>';
  if (!isSubscribed()) {
    html += "<p class='hint' style='margin:0'>Connect Gmail unlocks with Pro. PoliteAsk asks Google only for permission to <strong>send</strong> mail — it can never read your inbox.</p>";
  } else if (!gmailConnected()) {
    html += "<p>Connect the Gmail account you invoice from. PoliteAsk will send each step of the sequence for you, on the day it is due, and stop the moment an invoice is marked paid.</p>" +
      '<div class="form-actions" style="margin-top:8px"><button class="btn" id="connectGmail" type="button">Connect Gmail</button></div>' +
      '<div class="form-error" id="gmailError"></div>';
  } else {
    html += "<p>Connected: <strong>" + esc(profile.gmail_email || "your Gmail") + "</strong>. Due steps are sent automatically (checked hourly), or right away:</p>" +
      '<div class="form-actions" style="margin-top:8px">' +
      '<button class="btn" id="chaseNow" type="button">Chase now</button>' +
      '<button class="btn secondary" id="disconnectGmail" type="button">Disconnect Gmail</button></div>' +
      '<div class="form-error" id="gmailError"></div>';
  }
  html += "</div>";

  /* ---- danger zone ---- */
  html += '<div class="pro-block"><h3>Your account</h3>' +
    "<p class='hint'>Deleting your account removes your profile, clients, invoices and Gmail connection from our servers. It does not cancel a Gumroad subscription — cancel that at Gumroad too.</p>" +
    '<button class="btn danger small" id="deleteAccount" type="button">Delete my account</button></div>';

  body.innerHTML = html;

  var act = document.getElementById("activateLicense");
  if (act) act.addEventListener("click", async function () {
    var key = document.getElementById("licenseKey").value.trim();
    var err = document.getElementById("licenseError");
    if (!key) { err.textContent = "Paste the license key from your Gumroad receipt."; return; }
    err.textContent = "";
    try {
      var res = await cloud.verifyLicense(sb, key, "gumroad");
      if (res && res.active) {
        toast("Pro is active — welcome aboard.");
        await reloadCloud();
        document.getElementById("proPanel").hidden = false;
        renderPro();
      } else {
        err.textContent = (res && res.detail) || "That key did not verify as an active subscription.";
      }
    } catch (e) { err.textContent = e.message || String(e); }
  });

  var cg = document.getElementById("connectGmail");
  if (cg) cg.addEventListener("click", async function () {
    var err = document.getElementById("gmailError");
    try { await cloud.connectGmail(sb); }
    catch (e) { if (err) err.textContent = e.message || String(e); }
  });
  var dg = document.getElementById("disconnectGmail");
  if (dg) dg.addEventListener("click", async function () {
    try {
      await cloud.disconnectGmail(sb);
      toast("Gmail disconnected. Automatic sending is off.");
      await reloadCloud();
      document.getElementById("proPanel").hidden = false;
      renderPro();
    } catch (e) { fail(e); }
  });
  var cn = document.getElementById("chaseNow");
  if (cn) cn.addEventListener("click", async function () {
    try {
      var s = await cloud.runChasesNow(sb);
      toast("Chase run complete: " + (s.sent || 0) + " sent, " + (s.held || 0) + " waiting, " + (s.cancelled || 0) + " stopped.");
      await reloadCloud();
      document.getElementById("proPanel").hidden = false;
      renderPro();
    } catch (e) { fail(e); }
  });
  var da = document.getElementById("deleteAccount");
  if (da) da.addEventListener("click", async function () {
    if (!window.confirm("Delete your PoliteAsk account and all cloud data? This cannot be undone.")) return;
    if (!window.confirm("Really delete everything? Your local-mode data in this browser is not affected.")) return;
    try {
      await cloud.deleteAccount(sb);
      await cloud.signOut(sb).catch(function () {});
      toast("Your account has been deleted.");
    } catch (e) { fail(e); }
  });
}

/* ------------------------- invoice rendering ------------------------ */
function chaseTodayItems() {
  var today = todayStart();
  var items = [];
  if (mode === "cloud") {
    invoices.forEach(function (inv) {
      if (inv.status === "paid" || inv.paused || !inv.steps) return;
      var due = inv.steps.filter(function (s) {
        return s.status === "pending" && parseDate(s.scheduledFor) <= today;
      });
      if (due.length) {
        var latest = due[due.length - 1];
        items.push({ inv: inv, step: latest.stepIndex, date: parseDate(latest.scheduledFor) });
      }
    });
  } else {
    invoices.forEach(function (inv) {
      if (inv.status === "paid" || inv.paused) return;
      var sent = inv.sent || {};
      var latest = -1;
      for (var i = 0; i < STEPS.length; i++) {
        if (!sent[i] && stepDate(inv, i) <= today) latest = i;
      }
      if (latest >= 0) items.push({ inv: inv, step: latest, date: stepDate(inv, latest) });
    });
  }
  items.sort(function (a, b) { return a.date - b.date; });
  return items;
}

function localTimelineHtml(inv) {
  var today = todayStart();
  var sent = inv.sent || {};
  var rows = STEPS.map(function (step, i) {
    var d = stepDate(inv, i);
    var isSent = !!sent[i];
    var isDue = !isSent && d <= today && inv.status !== "paid";
    var cls = isSent ? "done" : (isDue ? "due" : "");
    var dot = isSent ? "✓" : String(i + 1);
    var state;
    if (inv.status === "paid") state = isSent ? "Sent " + fmtShort(new Date(sent[i])) : "Not needed — invoice paid";
    else if (isSent) state = "Sent " + fmtShort(new Date(sent[i]));
    else if (inv.paused) state = "Chasing paused for this client";
    else if (isDue) state = d < today ? "Due — overdue to send" : "Due today";
    else state = "Scheduled";
    var actions = "";
    if (inv.status !== "paid" && !inv.paused) {
      if (isSent) {
        actions = '<button class="btn ghost small" data-act="unmark" data-id="' + inv.id + '" data-step="' + i + '">Undo</button>';
      } else {
        actions =
          '<button class="btn small" data-act="send" data-id="' + inv.id + '" data-step="' + i + '"' + (inv.clientEmail ? "" : " disabled title=\"No client email on this invoice\"") + '>Send with my email app</button>' +
          '<button class="btn secondary small" data-act="copy" data-id="' + inv.id + '" data-step="' + i + '">Copy email</button>' +
          '<button class="btn ghost small" data-act="mark" data-id="' + inv.id + '" data-step="' + i + '">Mark sent</button>';
      }
    }
    return '<li class="' + cls + '"><span class="dot">' + dot + '</span>' +
      '<span class="t-main"><span class="t-title">' + esc(step.label) + '</span> ' +
      '<span class="t-date">· ' + fmtShort(d) + " · " + esc(step.when) + " · " + esc(state) + "</span></span>" +
      '<span class="t-actions">' + actions + "</span></li>";
  }).join("");
  return '<ul class="timeline">' + rows + "</ul>";
}

function cloudTimelineHtml(inv) {
  var today = todayStart();
  var byIndex = {};
  (inv.steps || []).forEach(function (s) { byIndex[s.stepIndex] = s; });
  var rows = STEPS.map(function (step, i) {
    var s = byIndex[i];
    var d = s ? parseDate(s.scheduledFor) : stepDate(inv, i);
    var status = s ? s.status : "pending";
    var isSent = status === "sent";
    var isDue = status === "pending" && d <= today && inv.status !== "paid";
    var cls = isSent ? "done" : (isDue ? "due" : "");
    var dot = isSent ? "✓" : String(i + 1);
    var state;
    if (status === "sent") state = "Sent" + (s.sentAt ? " " + fmtShort(new Date(s.sentAt)) : "") + " — automatically";
    else if (status === "skipped") state = "Skipped";
    else if (status === "cancelled") state = inv.status === "paid" ? "Not needed — invoice paid" : "Cancelled";
    else if (status === "failed") state = "Sending failed" + (s.lastError ? " — " + s.lastError : "");
    else if (inv.status === "paid") state = "Not needed — invoice paid";
    else if (inv.paused) state = "Chasing paused for this client";
    else if (!inv.autoChase) state = "Automation off for this invoice";
    else if (isDue) state = gmailConnected() && isSubscribed() ? "Due — will be sent automatically" : "Due — automation is not fully switched on";
    else state = "Scheduled";
    var actions = "";
    if (s && status === "pending" && inv.status !== "paid") {
      actions = '<button class="btn ghost small" data-act="skipstep" data-step-id="' + s.id + '">Skip this step</button>' +
        '<button class="btn secondary small" data-act="copy" data-id="' + inv.id + '" data-step="' + i + '">Copy email</button>';
    }
    return '<li class="' + cls + '"><span class="dot">' + dot + '</span>' +
      '<span class="t-main"><span class="t-title">' + esc(step.label) + '</span> ' +
      '<span class="t-date">· ' + fmtShort(d) + " · " + esc(step.when) + " · " + esc(state) + "</span></span>" +
      '<span class="t-actions">' + actions + "</span></li>";
  }).join("");
  return '<ul class="timeline">' + rows + "</ul>";
}

function timelineHtml(inv) {
  return mode === "cloud" ? cloudTimelineHtml(inv) : localTimelineHtml(inv);
}

function detailHtml(inv) {
  var paid = inv.status === "paid";
  var od = daysOverdue(inv);
  var dueNote = paid ? "" : (od > 0
    ? ' · <span class="overdue">' + od + " day" + (od === 1 ? "" : "s") + " overdue</span>"
    : (od === 0 ? " · Due today" : " · Due in " + (-od) + " days"));
  var controls =
    '<div style="display:flex;gap:14px;flex-wrap:wrap;align-items:center;margin:10px 0 4px">' +
    (paid ? "" :
      '<label class="inline-control"><span class="switch"><input type="checkbox" data-act="pause" data-id="' + inv.id + '"' + (inv.paused ? " checked" : "") + '><span class="track"></span></span> Pause chasing this client</label>' +
      '<label class="inline-control">Tone <select class="mini" data-act="tone" data-id="' + inv.id + '">' +
        ["soft", "standard", "firm"].map(function (t) {
          return '<option value="' + t + '"' + (inv.tone === t ? " selected" : "") + ">" + t[0].toUpperCase() + t.slice(1) + "</option>";
        }).join("") +
      "</select></label>" +
      (mode === "cloud"
        ? '<label class="inline-control"><span class="switch"><input type="checkbox" data-act="auto" data-id="' + inv.id + '"' + (inv.autoChase ? " checked" : "") + '><span class="track"></span></span> Automated chasing</label>'
        : "")) +
    '<span style="flex:1"></span>' +
    (paid
      ? '<button class="btn secondary small" data-act="reopen" data-id="' + inv.id + '">Mark unpaid</button>'
      : '<button class="btn small" data-act="paid" data-id="' + inv.id + '" style="background:var(--green)">Mark paid</button>') +
    '<button class="btn secondary small" data-act="edit" data-id="' + inv.id + '">Edit</button>' +
    '<button class="btn danger small" data-act="delete" data-id="' + inv.id + '">Delete</button>' +
    "</div>";
  var meta =
    '<div style="font-size:14px;color:var(--ink-soft)">' +
    (inv.clientEmail ? "Email: " + esc(inv.clientEmail) + " · " : "") +
    "Due " + esc(fmtDate(inv.dueDate)) + dueNote +
    (inv.paymentLink ? ' · <a href="' + esc(inv.paymentLink) + '" target="_blank" rel="noopener">Payment link</a>' : " · No payment link") +
    (paid && inv.paidDate ? " · Paid " + esc(fmtDate(inv.paidDate)) : "") +
    (inv.notes ? '<br>Notes: ' + esc(inv.notes) : "") +
    "</div>";
  return controls + meta + (paid ? "" : timelineHtml(inv));
}

function groupTable(list, groupName) {
  if (!list.length) return "";
  var rows = list.map(function (inv) {
    var od = daysOverdue(inv);
    var statusBadge;
    if (inv.status === "paid") statusBadge = '<span class="badge">Paid</span>';
    else if (inv.paused) statusBadge = '<span class="badge grey">Paused</span>';
    else if (od > 0) statusBadge = '<span class="badge amber">' + od + "d overdue</span>";
    else if (groupOf(inv) === "chasing") statusBadge = '<span class="badge blue">Chasing</span>';
    else statusBadge = '<span class="badge grey">Outstanding</span>';
    var main =
      '<tr class="inv-row" data-act="toggle" data-id="' + inv.id + '"><td><strong>' + esc(inv.clientName) + "</strong>" +
      (inv.ref ? ' <span style="color:var(--muted)">' + esc(inv.ref) + "</span>" : "") + "</td>" +
      "<td>" + esc(fmtMoney(inv.amount, inv.currency)) + "</td>" +
      "<td>" + esc(fmtShort(parseDate(inv.dueDate))) + "</td>" +
      "<td>" + statusBadge + "</td></tr>";
    var detail = openDetailId === inv.id
      ? '<tr class="detail-row"><td colspan="4">' + detailHtml(inv) + "</td></tr>" : "";
    return main + detail;
  }).join("");
  return '<div class="panel"><h2>' + groupName + ' <span style="color:var(--muted);font-size:15px">(' + list.length + ")</span></h2>" +
    '<div style="overflow-x:auto"><table class="inv"><thead><tr><th>Client</th><th>Amount</th><th>Due</th><th>Status</th></tr></thead><tbody>' +
    rows + "</tbody></table></div></div>";
}

function renderMain() {
  var main = document.getElementById("mainArea");
  if (!invoices.length) {
    main.innerHTML =
      '<div class="empty"><h3>No invoices yet — and no fake ones, either</h3>' +
      "<p>PoliteAsk starts empty on purpose. Add the first invoice a client hasn't paid, and it will build the chase plan, write the emails, and " +
      (mode === "cloud" ? "send them for you once automation is on." : "tell you each day what needs a nudge.") + "</p>" +
      '<button class="btn" id="emptyAdd" type="button">Add your first invoice</button> ' +
      '<label class="btn secondary" for="csvFile" style="cursor:pointer">Import a CSV instead</label></div>';
    var b = document.getElementById("emptyAdd");
    if (b) b.addEventListener("click", function () { openForm(null); });
    return;
  }
  var groups = { outstanding: [], chasing: [], paid: [] };
  invoices.forEach(function (inv) { groups[groupOf(inv)].push(inv); });
  var sortOpen = function (a, b) { return parseDate(a.dueDate) - parseDate(b.dueDate); };
  groups.outstanding.sort(sortOpen); groups.chasing.sort(sortOpen);
  groups.paid.sort(function (a, b) { return String(b.paidDate || "").localeCompare(String(a.paidDate || "")); });

  var owedCount = groups.outstanding.length + groups.chasing.length;
  var summary =
    '<div class="summary">' +
    '<div class="card"><div class="label">Outstanding</div>' + totalsHtml(groups.outstanding) +
      '<div class="count">' + groups.outstanding.length + " invoice" + (groups.outstanding.length === 1 ? "" : "s") + " not yet chased</div></div>" +
    '<div class="card"><div class="label">Chasing</div>' + totalsHtml(groups.chasing) +
      '<div class="count">' + groups.chasing.length + " invoice" + (groups.chasing.length === 1 ? "" : "s") + " in the sequence</div></div>" +
    '<div class="card"><div class="label">Total still owed to you</div>' + totalsHtml(groups.outstanding.concat(groups.chasing)) +
      '<div class="count">Across ' + owedCount + " open invoice" + (owedCount === 1 ? "" : "s") + "</div></div>" +
    '<div class="card"><div class="label">Paid</div>' + totalsHtml(groups.paid) +
      '<div class="count">' + groups.paid.length + " invoice" + (groups.paid.length === 1 ? "" : "s") + " collected</div></div>" +
    "</div>";

  var chase = chaseTodayItems();
  var chaseHtml;
  if (!chase.length) {
    chaseHtml = '<div class="panel"><h2>Chase today</h2><p class="hint" style="margin:0">Nothing to chase today. Every due nudge is handled — check back tomorrow.</p></div>';
  } else if (mode === "cloud") {
    var ready = isSubscribed() && gmailConnected();
    chaseHtml = '<div class="panel"><h2>Chase today</h2><p class="hint">' +
      (ready
        ? "These nudges are due and will be sent automatically from your Gmail. Use Pro &amp; automation → Chase now to send them immediately."
        : "These nudges are due. Automatic sending needs Pro and a connected Gmail (see Pro &amp; automation above) — until then, copy the email and send it yourself.") +
      "</p>" +
      chase.map(function (item) {
        var inv = item.inv, od = daysOverdue(inv);
        return '<div class="chase-item"><div><span class="who">' + esc(inv.clientName) + "</span> " +
          '<span class="meta">' + esc(fmtMoney(inv.amount, inv.currency)) + " · due " + esc(fmtShort(parseDate(inv.dueDate))) +
          (od > 0 ? ' · <span class="overdue">' + od + "d overdue</span>" : "") + "<br>Step " + (item.step + 1) + ": " + esc(STEPS[item.step].label) + " (" + esc(STEPS[item.step].when.toLowerCase()) + ")</span></div>" +
          '<span class="actions">' +
          '<button class="btn secondary small" data-act="copy" data-id="' + inv.id + '" data-step="' + item.step + '">Copy email</button>' +
          '<button class="btn secondary small" data-act="paid" data-id="' + inv.id + '">Mark paid</button>' +
          "</span></div>";
      }).join("") + "</div>";
  } else {
    chaseHtml = '<div class="panel"><h2>Chase today</h2><p class="hint">These nudges are due. Send the one that fits — earlier unsent steps for the same invoice are folded into the latest one.</p>' +
      chase.map(function (item) {
        var inv = item.inv, od = daysOverdue(inv);
        return '<div class="chase-item"><div><span class="who">' + esc(inv.clientName) + "</span> " +
          '<span class="meta">' + esc(fmtMoney(inv.amount, inv.currency)) + " · due " + esc(fmtShort(parseDate(inv.dueDate))) +
          (od > 0 ? ' · <span class="overdue">' + od + "d overdue</span>" : "") + "<br>Step " + (item.step + 1) + ": " + esc(STEPS[item.step].label) + " (" + esc(STEPS[item.step].when.toLowerCase()) + ")</span></div>" +
          '<span class="actions">' +
          '<button class="btn small" data-act="send" data-id="' + inv.id + '" data-step="' + item.step + '"' + (inv.clientEmail ? "" : " disabled title=\"No client email on this invoice\"") + '>Send with my email app</button>' +
          '<button class="btn secondary small" data-act="copy" data-id="' + inv.id + '" data-step="' + item.step + '">Copy email</button>' +
          '<button class="btn secondary small" data-act="paid" data-id="' + inv.id + '">Mark paid</button>' +
          "</span></div>";
      }).join("") + "</div>";
  }

  main.innerHTML = summary + chaseHtml +
    groupTable(groups.outstanding, "Outstanding") +
    groupTable(groups.chasing, "Chasing") +
    groupTable(groups.paid, "Paid");
}

function renderAll() {
  renderAccount();
  renderMain();
}

/* ============================ Actions =============================== */
function findInv(id) { return invoices.find(function (i) { return i.id === id; }); }
function persistLocal() { saveInvoices(invoices); renderMain(); }

function limitReached() {
  if (activeCount() < activeLimit()) return false;
  toast(isSubscribed()
    ? "You have reached the Pro plan's " + PRO_ACTIVE_LIMIT + " active invoices. Mark some paid or delete them to add more."
    : "The free plan covers " + FREE_ACTIVE_LIMIT + " active invoices. PoliteAsk Pro raises that to " + PRO_ACTIVE_LIMIT + " and sends the chases for you.");
  return true;
}

/* Local-mode actions (v0 behaviour). */
function markSentLocal(id, stepIdx, silent) {
  var inv = findInv(id); if (!inv) return;
  inv.sent = inv.sent || {};
  inv.sent[stepIdx] = new Date().toISOString();
  persistLocal();
  if (!silent) toast("Marked as sent. The sequence moves on to the next step.");
}
function unmarkSentLocal(id, stepIdx) {
  var inv = findInv(id); if (!inv) return;
  if (inv.sent) delete inv.sent[stepIdx];
  persistLocal();
}
function sendStepLocal(id, stepIdx) {
  var inv = findInv(id); if (!inv) return;
  if (!inv.clientEmail) { toast("This invoice has no client email — use Copy email instead."); return; }
  var mail = fillTemplate(inv, stepIdx, senderName());
  var href = "mailto:" + encodeURIComponent(inv.clientEmail) +
    "?subject=" + encodeURIComponent(mail.subject) +
    "&body=" + encodeURIComponent(mail.body);
  markSentLocal(id, stepIdx, true);
  window.location.href = href;
  toast("Opening your email app — the step is marked as sent. Undo it in the timeline if you change your mind.");
}
function copyStep(id, stepIdx) {
  var inv = findInv(id); if (!inv) return;
  var mail = fillTemplate(inv, stepIdx, senderName());
  copyText("Subject: " + mail.subject + "\n\n" + mail.body, "Email copied — paste it wherever you like.");
}

/* Mode-dispatching actions. Cloud ones round-trip through Supabase and
   re-render from the server's state. */
async function markPaid(id) {
  var inv = findInv(id); if (!inv) return;
  if (mode === "cloud") {
    try {
      await cloud.updateInvoice(sb, id, { status: "paid", paid_date: new Date().toISOString().slice(0, 10) });
      toast("Paid — chasing stopped for this invoice. Nice one.");
      await reloadCloud();
    } catch (e) { fail(e); }
    return;
  }
  inv.status = "paid";
  inv.paidDate = new Date().toISOString().slice(0, 10);
  persistLocal();
  toast("Paid — chasing stopped for this invoice. Nice one.");
}
async function reopenInvoice(id) {
  var inv = findInv(id); if (!inv) return;
  if (mode === "cloud") {
    try {
      await cloud.updateInvoice(sb, id, { status: "open", paid_date: null });
      await reloadCloud();
    } catch (e) { fail(e); }
    return;
  }
  inv.status = "open"; inv.paidDate = null;
  persistLocal();
}
async function deleteInvoice(id) {
  var inv = findInv(id); if (!inv) return;
  if (!window.confirm("Delete the invoice for " + inv.clientName + " (" + fmtMoney(inv.amount, inv.currency) + ")? This cannot be undone.")) return;
  if (mode === "cloud") {
    try {
      await cloud.deleteInvoice(sb, id);
      if (openDetailId === id) openDetailId = null;
      await reloadCloud();
      toast("Invoice deleted.");
    } catch (e) { fail(e); }
    return;
  }
  invoices = invoices.filter(function (i) { return i.id !== id; });
  if (openDetailId === id) openDetailId = null;
  persistLocal();
  toast("Invoice deleted.");
}
async function setPaused(id, value) {
  var inv = findInv(id); if (!inv) return;
  if (mode === "cloud") {
    try {
      if (inv.clientId) await cloud.updateClient(sb, inv.clientId, session.user.id, { paused: value });
      else await cloud.updateInvoice(sb, id, { paused: value });
      toast(value ? "Chasing paused for " + inv.clientName + "." : "Chasing resumed for " + inv.clientName + ".");
      await reloadCloud();
    } catch (e) { fail(e); }
    return;
  }
  inv.paused = value;
  persistLocal();
  toast(value ? "Chasing paused for " + inv.clientName + "." : "Chasing resumed for " + inv.clientName + ".");
}
async function setTone(id, value) {
  var inv = findInv(id); if (!inv) return;
  if (mode === "cloud") {
    try {
      if (inv.clientId) await cloud.updateClient(sb, inv.clientId, session.user.id, { tone: value });
      else await cloud.updateInvoice(sb, id, { tone: value });
      toast("Tone set to " + value + " for " + inv.clientName + ".");
      await reloadCloud();
    } catch (e) { fail(e); }
    return;
  }
  inv.tone = value;
  persistLocal();
  toast("Tone set to " + value + " for " + inv.clientName + ".");
}
async function setAuto(id, value) {
  var inv = findInv(id); if (!inv || mode !== "cloud") return;
  try {
    await cloud.updateInvoice(sb, id, { auto_chase: value });
    toast(value ? "Automated chasing on for " + inv.clientName + "." : "Automated chasing off for " + inv.clientName + ".");
    await reloadCloud();
  } catch (e) { fail(e); }
}
async function skipStep(stepId) {
  try {
    await cloud.skipStep(sb, stepId);
    toast("Step skipped. The sequence moves on.");
    await reloadCloud();
  } catch (e) { fail(e); }
}

/* ============================== Form ================================ */
var formPanel = document.getElementById("formPanel");
function openForm(inv) {
  editingId = inv ? inv.id : null;
  document.getElementById("formTitle").textContent = inv ? "Edit invoice" : "Add an invoice";
  document.getElementById("formError").textContent = "";
  document.getElementById("fClient").value = inv ? inv.clientName : "";
  document.getElementById("fEmail").value = inv ? (inv.clientEmail || "") : "";
  document.getElementById("fAmount").value = inv ? inv.amount : "";
  document.getElementById("fCurrency").value = inv ? (inv.currency || "USD") : "USD";
  document.getElementById("fDue").value = inv ? inv.dueDate : "";
  document.getElementById("fRef").value = inv ? (inv.ref || "") : "";
  document.getElementById("fLink").value = inv ? (inv.paymentLink || "") : "";
  document.getElementById("fNotes").value = inv ? (inv.notes || "") : "";
  document.getElementById("fTone").value = inv ? (inv.tone || "standard") : ((profile && profile.default_tone) || "standard");
  document.getElementById("fAutoField").hidden = mode !== "cloud";
  document.getElementById("fAuto").checked = inv ? inv.autoChase !== false : true;
  formPanel.hidden = false;
  formPanel.scrollIntoView({ behavior: "smooth", block: "start" });
  document.getElementById("fClient").focus();
}
function closeForm() { formPanel.hidden = true; editingId = null; }
document.getElementById("addBtn").addEventListener("click", function () {
  if (!editingId && limitReached()) return;
  openForm(null);
});
document.getElementById("cancelForm").addEventListener("click", closeForm);
document.getElementById("saveInvoice").addEventListener("click", async function () {
  var err = document.getElementById("formError");
  var client = document.getElementById("fClient").value.trim();
  var amount = parseFloat(document.getElementById("fAmount").value);
  var due = document.getElementById("fDue").value;
  if (!client) { err.textContent = "Please add the client's name."; return; }
  if (isNaN(amount) || amount < 0) { err.textContent = "Please add a valid amount."; return; }
  if (!due) { err.textContent = "Please pick the due date."; return; }
  var data = {
    clientName: client,
    clientEmail: document.getElementById("fEmail").value.trim(),
    amount: Math.round(amount * 100) / 100,
    currency: (document.getElementById("fCurrency").value.trim() || "USD").toUpperCase(),
    dueDate: due,
    ref: document.getElementById("fRef").value.trim(),
    paymentLink: document.getElementById("fLink").value.trim(),
    notes: document.getElementById("fNotes").value.trim(),
    tone: document.getElementById("fTone").value,
    autoChase: document.getElementById("fAuto").checked,
  };

  if (mode === "cloud") {
    try {
      if (editingId) {
        var existing = findInv(editingId);
        var patch = {
          client_name: data.clientName, client_email: data.clientEmail,
          amount: data.amount, currency: data.currency, due_date: data.dueDate,
          ref: data.ref, payment_link: data.paymentLink, notes: data.notes,
          auto_chase: data.autoChase,
        };
        // Tone lives on the client when there is one; keep the invoice
        // snapshot in step either way.
        patch.tone = data.tone;
        if (existing && existing.clientId) {
          await cloud.updateClient(sb, existing.clientId, session.user.id, { name: data.clientName, email: data.clientEmail, tone: data.tone });
        }
        await cloud.updateInvoice(sb, editingId, patch);
        toast("Invoice updated.");
      } else {
        if (limitReached()) return;
        var clientRow = await cloud.findOrCreateClient(sb, session.user.id, clients, data);
        await cloud.insertInvoice(sb, session.user.id, clientRow, data);
        toast("Invoice added — the chase plan is set.");
      }
      closeForm();
      await reloadCloud();
    } catch (e) { err.textContent = e.message || String(e); }
    return;
  }

  if (editingId) {
    var inv = findInv(editingId);
    Object.keys(data).forEach(function (k) { if (k !== "autoChase") inv[k] = data[k]; });
    toast("Invoice updated.");
  } else {
    if (limitReached()) return;
    data.id = uid();
    data.status = "open";
    data.paidDate = null;
    data.paused = false;
    data.sent = {};
    data.steps = null;
    data.clientId = null;
    data.autoChase = true;
    data.createdAt = new Date().toISOString();
    invoices.push(data);
    toast("Invoice added — the chase plan is set.");
  }
  closeForm();
  persistLocal();
});

/* ============================ CSV import ============================ */
document.getElementById("csvFile").addEventListener("change", function (e) {
  var file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  var reader = new FileReader();
  reader.onload = async function () {
    var rows = parseCSV(String(reader.result || ""));
    var report = document.getElementById("importReport");
    var text = document.getElementById("importText");
    if (rows.length < 2) {
      report.hidden = false;
      text.textContent = "That file doesn't look like a CSV with a header row and at least one invoice row. Expected columns: client, amount, due date, payment link (plus optional email, currency, invoice #, notes).";
      return;
    }
    var headers = rows[0].map(function (h) { return String(h).trim().toLowerCase(); });
    function col() {
      for (var a = 0; a < arguments.length; a++) {
        var idx = headers.indexOf(arguments[a]);
        if (idx >= 0) return idx;
      }
      return -1;
    }
    var ci = {
      client: col("client", "client name", "name", "customer"),
      email: col("email", "client email", "client e-mail", "e-mail"),
      amount: col("amount", "total", "invoice amount", "value"),
      due: col("due date", "due", "due_date", "payment due"),
      link: col("payment link", "payment_link", "link", "url", "payment url"),
      currency: col("currency", "curr"),
      ref: col("invoice #", "invoice", "invoice number", "invoice no", "ref", "reference", "#"),
      notes: col("notes", "note", "description"),
    };
    var parsed = [];
    var skipped = [];
    for (var r = 1; r < rows.length; r++) {
      var row = rows[r];
      function get(idx) { return idx >= 0 ? String(row[idx] || "").trim() : ""; }
      var clientName = get(ci.client);
      var amount = parseFloat(get(ci.amount).replace(/[^0-9.\-]/g, ""));
      var due = parseCsvDate(get(ci.due));
      if (!clientName || isNaN(amount) || !due) { skipped.push(r + 1); continue; }
      parsed.push({
        clientName: clientName,
        clientEmail: get(ci.email),
        amount: Math.round(amount * 100) / 100,
        currency: (get(ci.currency) || "USD").toUpperCase().slice(0, 3),
        dueDate: due,
        ref: get(ci.ref),
        paymentLink: get(ci.link),
        notes: get(ci.notes),
        tone: "standard",
        autoChase: true,
      });
    }

    var added = 0;
    var limitHit = false;
    if (mode === "cloud") {
      try {
        for (var p = 0; p < parsed.length; p++) {
          if (activeCount() + added >= activeLimit()) { limitHit = true; break; }
          var clientRow = await cloud.findOrCreateClient(sb, session.user.id, clients, parsed[p]);
          if (!clients.find(function (c) { return c.id === clientRow.id; })) clients.push(clientRow);
          await cloud.insertInvoice(sb, session.user.id, clientRow, parsed[p]);
          added++;
        }
        await reloadCloud();
      } catch (e2) { fail(e2); }
    } else {
      parsed.forEach(function (d) {
        if (activeCount() >= activeLimit()) { limitHit = true; return; }
        d.id = uid();
        d.status = "open"; d.paidDate = null; d.paused = false;
        d.sent = {}; d.steps = null; d.clientId = null;
        d.createdAt = new Date().toISOString();
        invoices.push(d);
        added++;
      });
      persistLocal();
    }
    report.hidden = false;
    text.textContent = added + " invoice" + (added === 1 ? "" : "s") + " imported." +
      (skipped.length ? " Skipped row" + (skipped.length === 1 ? "" : "s") + " " + skipped.join(", ") + " (missing client, amount, or a readable due date)." : "") +
      (limitHit ? " Stopped at your plan's " + activeLimit() + " active-invoice limit; the remaining rows were not imported." : "");
    report.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  reader.readAsText(file);
});
document.getElementById("dismissImport").addEventListener("click", function () {
  document.getElementById("importReport").hidden = true;
});

/* ====================== Settings & main events ====================== */
var senderInput = document.getElementById("senderName");
senderInput.value = settings.senderName || "";
document.getElementById("saveSender").addEventListener("click", async function () {
  settings.senderName = senderInput.value.trim();
  if (mode === "cloud") {
    try {
      await cloud.updateSenderName(sb, session.user.id, settings.senderName);
      if (profile) profile.sender_name = settings.senderName;
      toast("Saved. Your emails will be signed with this name.");
    } catch (e) { fail(e); }
    return;
  }
  saveSettings(settings);
  toast("Saved. Your emails will be signed with this name.");
});

document.getElementById("mainArea").addEventListener("click", function (e) {
  var el = e.target.closest("[data-act]");
  if (!el) return;
  var act = el.getAttribute("data-act");
  var id = el.getAttribute("data-id");
  var step = parseInt(el.getAttribute("data-step") || "-1", 10);
  if (act === "toggle") {
    if (e.target.closest("button, select, input, a, label")) return;
    openDetailId = openDetailId === id ? null : id;
    renderMain();
  }
  else if (act === "send") sendStepLocal(id, step);
  else if (act === "copy") copyStep(id, step);
  else if (act === "mark") markSentLocal(id, step);
  else if (act === "unmark") unmarkSentLocal(id, step);
  else if (act === "skipstep") skipStep(el.getAttribute("data-step-id"));
  else if (act === "paid") markPaid(id);
  else if (act === "reopen") reopenInvoice(id);
  else if (act === "delete") deleteInvoice(id);
  else if (act === "edit") { var inv = findInv(id); if (inv) openForm(inv); }
});
document.getElementById("mainArea").addEventListener("change", function (e) {
  var el = e.target.closest("[data-act]");
  if (!el) return;
  var act = el.getAttribute("data-act");
  var id = el.getAttribute("data-id");
  if (act === "pause") setPaused(id, el.checked);
  else if (act === "tone") setTone(id, el.value);
  else if (act === "auto") setAuto(id, el.checked);
});

document.getElementById("refreshApp").addEventListener("click", function () {
  toast("Checking for updates…");
  var done = function () { window.location.reload(); };
  var jobs = [];
  if ("serviceWorker" in navigator) {
    jobs.push(navigator.serviceWorker.getRegistrations().then(function (regs) {
      return Promise.all(regs.map(function (r) { return r.unregister(); }));
    }).catch(function () {}));
  }
  if (window.caches) {
    jobs.push(caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) { return caches.delete(k); }));
    }).catch(function () {}));
  }
  Promise.all(jobs).then(done, done);
});

/* ============================== Auth ================================ */
var authMode = "signin";
document.getElementById("authToggle").addEventListener("click", function () {
  authMode = authMode === "signin" ? "signup" : "signin";
  document.getElementById("authTitle").textContent = authMode === "signin" ? "Sign in" : "Create your account";
  document.getElementById("authSubmit").textContent = authMode === "signin" ? "Sign in" : "Create account";
  document.getElementById("authToggle").textContent = authMode === "signin" ? "New here? Create an account" : "Already have an account? Sign in";
  document.getElementById("authPassword").setAttribute("autocomplete", authMode === "signin" ? "current-password" : "new-password");
  document.getElementById("authError").textContent = "";
});
document.getElementById("authSubmit").addEventListener("click", async function () {
  var email = document.getElementById("authEmail").value.trim();
  var password = document.getElementById("authPassword").value;
  var err = document.getElementById("authError");
  if (!email || !password) { err.textContent = "Enter your email and password."; return; }
  err.textContent = "";
  try {
    if (authMode === "signup") {
      var res = await cloud.signUp(sb, email, password);
      if (res && res.user && !res.session) {
        toast("Account created — check your inbox to confirm your email, then sign in.");
        authMode = "signin";
        document.getElementById("authTitle").textContent = "Sign in";
        document.getElementById("authSubmit").textContent = "Sign in";
        return;
      }
      toast("Account created — welcome to PoliteAsk.");
    } else {
      await cloud.signIn(sb, email, password);
      toast("Signed in.");
    }
    // onAuthStateChange switches the app into cloud mode.
  } catch (e) { err.textContent = e.message || String(e); }
});
document.getElementById("authGoogle").addEventListener("click", async function () {
  var err = document.getElementById("authError");
  try { await cloud.signInWithGoogle(sb); }
  catch (e) { err.textContent = e.message || String(e); }
});

/* ============================== Boot ================================ */
function handleReturnParams() {
  var params = new URLSearchParams(window.location.search);
  var gmail = params.get("gmail");
  if (gmail === "connected") toast("Gmail connected — automatic chasing is on.");
  else if (gmail === "error") toast("Gmail connection did not complete (" + (params.get("reason") || "unknown") + "). You can try again from Pro & automation.");
  if (gmail) {
    params.delete("gmail"); params.delete("reason");
    var qs = params.toString();
    window.history.replaceState(null, "", window.location.pathname + (qs ? "?" + qs : ""));
  }
}

renderAll();
handleReturnParams();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", function () {
    navigator.serviceWorker.register("../sw.js", { scope: "../" }).catch(function () {});
  });
}

(async function bootCloud() {
  if (!cloud.cloudConfigured()) return;
  sb = await cloud.getClient();
  if (!sb) return;
  cloud.onAuthChange(sb, function (newSession) {
    if (newSession && mode === "local") enterCloud(newSession);
    else if (!newSession && mode === "cloud") enterLocal();
  });
  var existing = await cloud.getSession(sb);
  if (existing) await enterCloud(existing);
  else renderAccount();
})();
