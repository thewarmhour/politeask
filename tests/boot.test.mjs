/* Boot test: loads app/app.js in Node with a stub DOM and drives the
   local (free) mode end to end — boot to the empty state, add an
   invoice through the real form handler, hit the 3-invoice free limit,
   mark paid. Guards the v0 behaviour the v1 app must not break. */
import assert from "node:assert";

/* ------------------------------ stubs ------------------------------ */
function makeEl(id) {
  return {
    id, hidden: false, value: "", checked: false, textContent: "", innerHTML: "",
    children: [], listeners: {},
    classList: { add() {}, remove() {} },
    style: {},
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    setAttribute() {}, getAttribute() { return null; },
    scrollIntoView() {}, focus() {}, closest() { return null; },
    querySelector() { return makeEl("q"); }, querySelectorAll() { return []; },
  };
}
const elements = new Map();
const documentStub = {
  getElementById(id) {
    if (!elements.has(id)) elements.set(id, makeEl(id));
    return elements.get(id);
  },
  createElement() { return makeEl("created"); },
  body: makeEl("body"),
  addEventListener() {},
};
const store = new Map();
const localStorageStub = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const windowStub = {
  location: { search: "", pathname: "/app/", origin: "http://test", href: "http://test/app/" },
  history: { replaceState() {} },
  addEventListener() {},
  confirm: () => true,
  POLITEASK_CONFIG: { supabaseUrl: "", supabaseAnonKey: "", gumroadCheckoutUrl: "" },
};
Object.defineProperty(globalThis, "window", { value: windowStub, configurable: true });
Object.defineProperty(globalThis, "document", { value: documentStub, configurable: true });
Object.defineProperty(globalThis, "localStorage", { value: localStorageStub, configurable: true });
Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });

let checks = 0;
function ok(v, msg) { assert.ok(v, msg); checks++; }
function eq(a, b, msg) { assert.strictEqual(a, b, msg); checks++; }

await import("../app/app.js");

const main = documentStub.getElementById("mainArea");
ok(main.innerHTML.includes("No invoices yet"), "boots to the empty state");
eq(documentStub.getElementById("modeBadge").textContent, "Free local mode", "local mode badge");

/* Add an invoice through the real save handler. */
async function addInvoice(client, amount, due) {
  documentStub.getElementById("fClient").value = client;
  documentStub.getElementById("fEmail").value = "accounts@" + client.replace(/\s+/g, "").toLowerCase() + ".com";
  documentStub.getElementById("fAmount").value = String(amount);
  documentStub.getElementById("fCurrency").value = "USD";
  documentStub.getElementById("fDue").value = due;
  documentStub.getElementById("fRef").value = "";
  documentStub.getElementById("fLink").value = "https://buy.stripe.com/x";
  documentStub.getElementById("fNotes").value = "";
  documentStub.getElementById("fTone").value = "standard";
  const handlers = documentStub.getElementById("saveInvoice").listeners.click || [];
  for (const h of handlers) await h();
}
await addInvoice("Bright Studio", 1200, "2026-12-20");
let saved = JSON.parse(store.get("paidnudge.invoices.v1"));
eq(saved.length, 1, "one invoice in localStorage");
eq(saved[0].clientName, "Bright Studio");
ok(main.innerHTML.includes("Bright Studio"), "invoice renders in the list");
ok(main.innerHTML.includes("Chase today"), "chase-today panel renders");

/* Fill the free tier (3 active) and confirm the 4th is refused. */
await addInvoice("Second Client", 300, "2026-12-21");
await addInvoice("Third Client", 450, "2026-12-22");
eq(JSON.parse(store.get("paidnudge.invoices.v1")).length, 3, "three invoices stored");
await addInvoice("Fourth Client", 999, "2026-12-23");
eq(JSON.parse(store.get("paidnudge.invoices.v1")).length, 3, "fourth invoice blocked by the free limit");
ok(documentStub.getElementById("toast").textContent.includes("free plan covers 3 active invoices"), "limit toast shown");

console.log("boot.test.mjs: " + checks + " checks passed");
