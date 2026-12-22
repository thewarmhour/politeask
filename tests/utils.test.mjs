/* Pure helpers: CSV parsing, dates, money (ported v0 behaviours). */
import assert from "node:assert";
import { parseCSV, parseCsvDate, fmtMoney, toISODate, addDays, parseDate, totalsByCurrency, esc } from "../js/utils.js";

let checks = 0;
function eq(a, b, msg) { assert.strictEqual(a, b, msg); checks++; }
function deepEq(a, b, msg) { assert.deepStrictEqual(a, b, msg); checks++; }

deepEq(parseCSV('a,b\n"x, y","he said ""hi"""\n'), [["a", "b"], ["x, y", 'he said "hi"']], "quoted CSV fields");
deepEq(parseCSV("\uFEFFa,b\r\n1,2\r\n"), [["a", "b"], ["1", "2"]], "BOM + CRLF");
deepEq(parseCSV(""), [], "empty CSV");

eq(parseCsvDate("2026-1-5"), "2026-01-05");
eq(parseCsvDate("1/5/2026"), "2026-01-05");
eq(parseCsvDate("not a date"), null);

eq(fmtMoney(1200, "USD"), "$1,200.00");
eq(fmtMoney(49.5, "EUR"), "€49.50");
eq(toISODate(addDays(parseDate("2026-12-31"), 1)), "2027-01-01", "year rollover");

deepEq(totalsByCurrency([{ amount: 10, currency: "usd" }, { amount: 5, currency: "USD" }, { amount: 3, currency: "EUR" }]), { USD: 15, EUR: 3 });
eq(esc('<a href="x">&\''), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;", "HTML escaping");

console.log("utils.test.mjs: " + checks + " checks passed");
