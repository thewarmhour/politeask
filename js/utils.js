/* PoliteAsk — shared pure helpers (browser + Deno + Node tests).
   No DOM, no globals. This file is copied verbatim into
   supabase/functions/_shared/ by scripts/sync-shared.mjs — keep it
   dependency-free and environment-agnostic. */

export function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

export function uid() {
  return "inv_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/* Dates are handled as local-calendar dates in the browser and as UTC
   calendar dates in the scheduler; both sides only ever compare whole
   days, and due dates are stored as yyyy-mm-dd strings everywhere. */
export function parseDate(iso) {
  var p = String(iso).split("-");
  return new Date(+p[0], +p[1] - 1, +p[2]);
}

export function toISODate(d) {
  var m = ("0" + (d.getMonth() + 1)).slice(-2);
  var day = ("0" + d.getDate()).slice(-2);
  return d.getFullYear() + "-" + m + "-" + day;
}

export function todayStart() {
  var d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

export function todayISO() {
  return toISODate(new Date());
}

export function addDays(date, n) {
  var d = new Date(date.getTime());
  d.setDate(d.getDate() + n);
  return d;
}

export function fmtDate(iso) {
  return parseDate(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}

export function fmtShort(date) {
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function fmtMoney(amount, currency) {
  var code = (currency || "USD").toUpperCase();
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: code }).format(amount);
  } catch (e) {
    return code + " " + Number(amount).toFixed(2);
  }
}

export function daysOverdue(inv, today) {
  var t = today || todayStart();
  return Math.floor((t - parseDate(inv.dueDate)) / 86400000);
}

export function totalsByCurrency(list) {
  var map = {};
  list.forEach(function (inv) {
    var c = (inv.currency || "USD").toUpperCase();
    map[c] = (map[c] || 0) + Number(inv.amount || 0);
  });
  return map;
}

/* ---------------- CSV (same parser as v0) ---------------- */
export function parseCSV(text) {
  var rows = [], row = [], field = "", inQuotes = false;
  text = String(text || "").replace(/^\uFEFF/, "");
  for (var i = 0; i < text.length; i++) {
    var c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') { inQuotes = true; }
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (c === "\r") { /* skip */ }
    else field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter(function (r) { return r.some(function (c) { return String(c).trim() !== ""; }); });
}

export function parseCsvDate(s) {
  s = String(s || "").trim();
  var m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return m[1] + "-" + ("0" + m[2]).slice(-2) + "-" + ("0" + m[3]).slice(-2);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return m[3] + "-" + ("0" + m[1]).slice(-2) + "-" + ("0" + m[2]).slice(-2);
  var d = new Date(s);
  if (!isNaN(d)) return d.toISOString().slice(0, 10);
  return null;
}
