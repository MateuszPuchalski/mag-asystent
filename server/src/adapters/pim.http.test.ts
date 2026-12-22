import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";

process.env.PIM_URL = "http://pim.test:8000";
process.env.PIM_USER_ID = "5";
process.env.PIM_PIN = "tajny-pin";

const P = await import("./pim.http.js");
const { config } = await import("../config.js");

/* ── Klient PIM-a ───────────────────────────────────────────────────────────
   Trzy rzeczy, które psują się po cichu: zapis tam, gdzie ma być odczyt,
   padnięty PIM udający „nie znamy towaru” i PIN w komunikacie błędu.       */

const fetchBylo = globalThis.fetch;
let zadania: Array<{ metoda: string; sciezka: string; auth: string | null }> = [];
function podstaw(odp: (sciezka: string, auth: string | null) => Response | Promise<Response>) {
  globalThis.fetch = (async (url: URL | string, init: RequestInit = {}) => {
    const u = new URL(String(url));
    const auth = new Headers(init.headers).get("authorization");
    zadania.push({ metoda: init.method ?? "GET", sciezka: u.pathname + u.search, auth });
    return odp(u.pathname + u.search, auth);
  }) as typeof fetch;
}
const j = (tresc: unknown, status = 200) => new Response(JSON.stringify(tresc), { status });

beforeEach(() => { zadania = []; P.zresetujPim(); });
afterEach(() => { globalThis.fetch = fetchBylo; });

test("karta idzie po symbolu, loguje się raz i poza logowaniem tylko czyta", async () => {
  podstaw((s) => s === "/api/login" ? j({ token: "t1" })
    : s.startsWith("/api/v1/products?") ? j({ items: [{ id: 7, sku: "NZ 1/2" }] }) : j({ id: 7, sku: "NZ 1/2" }));
  await Promise.all([P.pimHttp.karta("NZ 1/2"), P.pimHttp.karta("NZ 1/2")]);
  assert.equal(zadania.filter((z) => z.sciezka === "/api/login").length, 1);
  assert.ok(zadania.some((z) => z.sciezka === "/api/v1/products?limit=1&sku=NZ%201%2F2"));
  for (const z of zadania.filter((x) => x.sciezka !== "/api/login")) {
    assert.equal(z.metoda, "GET");
    assert.equal(z.auth, "Bearer t1");
    assert.ok(z.sciezka.startsWith("/api/v1/"), z.sciezka);
  }
});

test("wygasły token loguje ponownie, dokładnie raz", async () => {
  let n = 0;
  podstaw((s, auth) => s === "/api/login" ? j({ token: `t${++n}` }) : auth === "Bearer t1" ? j({}, 401) : j([]));
  assert.deepEqual(await P.pimHttp.pasowania(1), []);
  assert.equal(n, 2);
});

test("nieznany towar to null, a padnięty PIM to wyjątek i zdanie dla health", async () => {
  podstaw((s) => s === "/api/login" ? j({ token: "t" }) : j({ items: [] }));
  assert.equal(await P.pimHttp.karta("BRAK"), null);
  assert.equal(P.brakDostepuDoPim, null);
  podstaw(() => { throw new TypeError("fetch failed"); });
  await assert.rejects(P.pimHttp.karta("X"), /Nie da się czytać bazy PIM/);
  assert.match(P.brakDostepuDoPim ?? "", /brak połączenia/);
});

test("po trzech błędach serwer przestaje pytać", async () => {
  podstaw(() => j({}, 500));
  for (let i = 0; i < 5; i++) await assert.rejects(P.pimHttp.karta("X"));
  assert.equal(zadania.length, 3);
});

test("odrzucony PIN nie trafia do komunikatu", async () => {
  podstaw(() => j({ detail: "Nieprawidłowy PIN" }, 401));
  await assert.rejects(P.pimHttp.karta("X"), (e: Error) => {
    assert.match(e.message, /PIM_PIN/);
    assert.ok(!e.message.includes("tajny-pin"));
    return true;
  });
});

test("niepełny komplet ustawień wyłącza PIM", () => {
  assert.equal(P.pimWlaczony(), true);
  const pin = config.pim.pin;
  config.pim.pin = "";
  assert.equal(P.pimWlaczony(), false);
  config.pim.pin = pin;
});
