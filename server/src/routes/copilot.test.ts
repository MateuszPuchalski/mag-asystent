import { before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import type { Rola } from "../services/users.js";

process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "wertis-copilot-tras-")), "t.db");
process.env.LOG_LEVEL = "silent";
process.env.SGT_MODE = "seeded";
/* Copilot zostaje WYŁĄCZONY na cały ten plik i to jest celowe: dzięki temu
   żaden test nie ma jak wyjść do Anthropic, a bramka „wyłączony" jest
   sprawdzana na tej samej ścieżce, którą pójdzie produkcja. Ścieżkę szczęśliwą
   pokrywają testy serwisu, ze wstrzykniętym nadawcą. */
delete process.env.COPILOT_MODE;

/* ── Trasy Copilota (etap F) — trzy umowy ───────────────────────────────────
   1. Bramka roli na KAŻDEJ trasie, także na odczycie; 401 przed 403.
   2. Otwarcie ekranu niczego nie zapisuje, a tras zapisu jest SZEŚĆ.
   3. Wyłączony Copilot odmawia zdaniem, nie wywrotką — i nie wychodzi do sieci.
*/

let app: FastifyInstance;
let db: typeof import("../db/db.js").db;
let createUser: typeof import("../services/users.js").createUser;
let rozmowa = 0;

before(async () => {
  ({ db } = await import("../db/db.js"));
  ({ createUser } = await import("../services/users.js"));
  app = await (await import("../index.js")).buildApp();
});

beforeEach(() => {
  const d = db();
  for (const t of ["uwaga_agenta", "decyzja_klasyfikacji", "szkic_copilota", "copilot_wywolanie", "message", "conversation",
    "events", "device_session", "app_user"]) {
    d.prepare(`DELETE FROM ${t}`).run();
  }
  d.prepare("INSERT OR IGNORE INTO channel_account(id,channel,external_account_id) VALUES (1,'allegro','k')").run();
  rozmowa = Number(d.prepare(`INSERT INTO conversation
    (channel_account_id,external_conversation_id,subject) VALUES (1,'w-1','zielony_ogrod')`)
    .run().lastInsertRowid);
  d.prepare(`INSERT INTO message
    (conversation_id,channel_account_id,external_message_id,direction,body,sent_at)
    VALUES (?,1,'m-1','incoming','Czy nóż pasuje do NAC LS 46-450?','2026-09-03T08:00:00Z')`)
    .run(rozmowa);
});

function login(role: Rola, name: string) {
  const u = createUser(name, role, `${role}${Math.random()}`, "tajnehaslo");
  const token = `t-${u.userId}`;
  const n = new Date().toISOString();
  db().prepare("INSERT INTO device_session(token,user_id,created_at,last_seen) VALUES(?,?,?,?)")
    .run(token, u.userId, n, n);
  return { naglowki: { "x-session": token } };
}

const liczba = (tabela: string) => (db().prepare(`SELECT count(*) n FROM ${tabela}`).get() as { n: number }).n;

const TRASY = () => [
  { method: "GET" as const, url: "/api/obsluga/copilot" },
  { method: "GET" as const, url: "/api/obsluga/copilot/pomiar" },
  { method: "POST" as const, url: "/api/obsluga/copilot/klasyfikacja",
    payload: { rozmowyId: [rozmowa] } },
  { method: "POST" as const, url: `/api/obsluga/copilot/klasyfikacja/${rozmowa}/korekta`,
    payload: { kategoria: "OTHER" } },
  { method: "POST" as const, url: "/api/obsluga/copilot/szkic", payload: { rozmowaId: rozmowa } },
  { method: "POST" as const, url: `/api/obsluga/copilot/szkic/${rozmowa}/ocena`,
    payload: { ocena: "wstawiony" } },
  { method: "POST" as const, url: `/api/obsluga/copilot/szkic/${rozmowa}/uwaga`,
    payload: { tagi: ["okazja"] } },
];

test("bez sesji żadna trasa Copilota nie odpowiada danymi", async () => {
  for (const t of TRASY()) {
    const r = await app.inject({ method: t.method, url: t.url, payload: t.payload });
    assert.equal(r.statusCode, 401, `${t.method} ${t.url} przepuścił brak sesji`);
  }
});

test("hala nie widzi Copilota — bramka stoi też na odczycie", async () => {
  const m = login("magazynier", "Marek");
  for (const t of TRASY()) {
    const r = await app.inject({ method: t.method, url: t.url, headers: m.naglowki, payload: t.payload });
    assert.equal(r.statusCode, 403, `${t.method} ${t.url} wpuścił halę`);
    assert.match(r.json<{ error: string }>().error, /biuro/);
  }
});

/* ── Umowa: SZEŚĆ tras zapisu ─────────────────────────────────────────────
   Licznik jest umową, jak przy zwrotach. Każdy nowy zapis podnosi liczbę
   i dostaje zdanie uzasadnienia.

   PIERWSZA to partia klasyfikacji — pierwsze miejsce, z którego treść rozmowy
   wychodzi poza firmę, i dlatego pierwsze, przed którym stoi warstwa maskowania.

   DRUGA to etykieta człowieka — potwierdzenie albo poprawka kategorii (do
   22 września 2026 werdykt „trafna/nietrafna", na tym samym miejscu umowy).
   Wygląda na drobiazg, a jest warunkiem pomiaru: bez niej da się policzyć,
   ILE Copilot kosztuje, ale nie da się policzyć, CZY jest dobry. Poprawka
   mówi dodatkowo, JAK powinno być, więc liczy się z niej także czułość.

   TRZECIA to szkic odpowiedzi z faktów (0.231.0) — drugie miejsce, z którego
   treść wychodzi, tym razem cały wątek za tym samym maskowaniem. Osobna trasa,
   bo to inne ZADANIE księgi i inna odpowiedź; trasa partii przyjmuje listę
   rozmów do etykiety, nie rozmowę do napisania.

   CZWARTA to werdykt agenta o szkicu: wstawił, zastąpił, odrzucił. Ten sam
   argument co przy drugiej — bez niej „szkic z AI" byłby kosztem bez miary.

   PIĄTA (0.332.0) to dopytanie: trasa produkuje tekst DLA AGENTA i celowo
   nie ma sit szkicu, więc wspólna trasa z trzecią musiałaby wybrać jedno
   zachowanie dla dwóch różnych rzeczy.

   SZÓSTA to uwaga dla agenta: CO w szkicu było nie tak (pominięta okazja do
   sprzedaży, fakty, ton) z jednym zdaniem. Czwarta mówi, czy szkic się
   nadał; ta mówi dlaczego i wraca do kolejnych szkiców jako lekcja.

   Szkic nie zapisuje niczego poza sobą: ani danych maszyny, ani par części.
   Dlatego nie ma tras na ich los. */
test("Copilot ma SZEŚĆ tras zapisu", async () => {
  const zrodlo = fs.readFileSync(new URL("./copilot.ts", import.meta.url), "utf8");
  const posty = zrodlo.match(/app\.post[<(]/g) ?? [];
  assert.equal(posty.length, 6, `tras POST jest ${posty.length}, a umowa mówi o sześciu`);
  for (const slowo of ["klasyfikacja", "korekta", "ocena", "szkic", "pytanie", "uwaga"]) {
    assert.equal(zrodlo.includes(slowo), true, `brak trasy ${slowo}`);
  }
  for (const nie of ["/:id/dane", "/pasowanie", "pasowania/:nr"]) {
    assert.equal(zrodlo.includes(nie), false, `trasa ${nie} wróciła`);
  }
});

test("patrzenie na Copilota niczego nie mutuje", async () => {
  const b = login("biuro", "Ala");
  const stan = () => [liczba("decyzja_klasyfikacji"), liczba("szkic_copilota"),
    liczba("copilot_wywolanie"), liczba("events")];
  const przed = stan();
  for (const t of TRASY().filter((t) => t.method === "GET")) {
    await app.inject({ method: t.method, url: t.url, headers: b.naglowki });
    await app.inject({ method: t.method, url: t.url, headers: b.naglowki });
  }
  assert.deepEqual(stan(), przed,
    "otwarcie ekranu Copilota coś zapisało",
  );
});

/* ── Wyłączony Copilot ──────────────────────────────────────────────────── */

test("wyłączony Copilot mówi, co włączyć, i nie wychodzi do sieci", async () => {
  const b = login("biuro", "Ala");
  const r = await app.inject({
    method: "POST", url: "/api/obsluga/copilot/klasyfikacja",
    headers: b.naglowki, payload: { rozmowyId: [rozmowa] },
  });
  assert.equal(r.statusCode, 400, "wyłączony Copilot ma odmówić zdaniem, nie wywrotką 500");
  assert.match(r.json<{ error: string }>().error, /COPILOT_MODE|wertis\.env/);
  assert.equal(liczba("copilot_wywolanie"), 0, "odmowa nie ma prawa nic kosztować");
});

test("stan mówi wprost, dlaczego przycisku nie ma", async () => {
  const b = login("biuro", "Ala");
  const r = await app.inject({ method: "GET", url: "/api/obsluga/copilot", headers: b.naglowki });
  const s = r.json<{ wlaczony: boolean; powod: string | null; maxPartia: number;
    autoKlasyfikacja: boolean; autoSzkic: boolean }>();
  assert.equal(s.wlaczony, false);
  /* Automat wyłączony domyślnie — i ekran ma o tym wiedzieć, bo od tego
     zależy, czy „Rozpoznaj" jest drogą główną, czy tylko ponowieniem. */
  assert.equal(s.autoKlasyfikacja, false);
  assert.equal(s.autoSzkic, false);
  assert.match(String(s.powod), /wertis\.env/);
  /* Limit idzie na ekran z konfiguracji, żeby przycisk nie powtarzał liczby
     wpisanej w panelu — inaczej rozjechałby się z hamulcem po stronie serwera. */
  assert.ok(s.maxPartia > 0);
});

/* Kolejność bramek jest DECYZJĄ: wyłączony Copilot odmawia, ZANIM zajrzy do
   listy rozmów. Człowiek ma najpierw usłyszeć o problemie fundamentalnym,
   a nie o pustym polu w żądaniu, które i tak nie miałoby czego zrobić. */
test("wyłączony Copilot odmawia przed sprawdzeniem listy, a nie po", async () => {
  const b = login("biuro", "Ala");
  const r = await app.inject({
    method: "POST", url: "/api/obsluga/copilot/klasyfikacja",
    headers: b.naglowki, payload: { rozmowyId: [] },
  });
  assert.equal(r.statusCode, 400);
  assert.match(r.json<{ error: string }>().error, /wertis\.env/,
    "przy wyłączonym Copilocie odmowa ma nazwać wyłączenie, nie pustą listę");
  /* Sam strażnik pustej listy stoi w trasie i pilnuje go czytanie źródła —
     ścieżki z włączonym Copilotem ten plik świadomie nie uruchamia, żeby
     żaden test nie miał jak wyjść do Anthropic. */
  const zrodlo = fs.readFileSync(new URL("./copilot.ts", import.meta.url), "utf8");
  assert.match(zrodlo, /Nie podano rozmów/);
});

test("wyłączony Copilot nie układa szkicu i nie wychodzi do sieci", async () => {
  const b = login("biuro", "Ala");
  const r = await app.inject({
    method: "POST", url: "/api/obsluga/copilot/szkic", headers: b.naglowki, payload: { rozmowaId: rozmowa },
  });
  assert.equal(r.statusCode, 400);
  assert.match(r.json<{ error: string }>().error, /COPILOT_MODE|wertis\.env/);
  assert.equal(liczba("copilot_wywolanie"), 0, "odmowa nie ma prawa nic kosztować");
  assert.equal(liczba("szkic_copilota"), 0);
});

/* Dopytanie ze zdjęciami agenta ma WŁASNY limit ciała. Globalne 6 MiB
   odrzuciłoby kodem 413 już jedno zdjęcie z telefonu, zanim serwis zdążyłby
   powiedzieć zdaniem, czemu. Tutaj ciało przechodzi i dochodzi do bramki
   „wyłączony", a ta sama treść na trasie szkicu dalej odpada na 6 MiB. */
test("dopytanie przyjmuje ciało ponad globalne 6 MiB, reszta tras nie", async () => {
  const b = login("biuro", "Ala");
  const ciezkie = { rozmowaId: rozmowa, pytanie: "Co na kartce?",
    zdjecia: [{ nazwa: "kartka.jpg", dane: "A".repeat(7 * 1024 * 1024) }] };
  const pytanie = await app.inject({
    method: "POST", url: "/api/obsluga/copilot/pytanie", headers: b.naglowki, payload: ciezkie,
  });
  assert.equal(pytanie.statusCode, 400, "ciało doszło do trasy, a ta odmówiła zdaniem");
  assert.match(pytanie.json<{ error: string }>().error, /wertis\.env/);

  const szkic = await app.inject({
    method: "POST", url: "/api/obsluga/copilot/szkic", headers: b.naglowki, payload: ciezkie,
  });
  assert.equal(szkic.statusCode, 413, "globalny limit dalej stoi na pozostałych trasach");
  assert.equal(liczba("copilot_wywolanie"), 0);
});

test("ocena szkicu bez szkicu odmawia zdaniem", async () => {
  const b = login("biuro", "Ala");
  const r = await app.inject({
    method: "POST", url: `/api/obsluga/copilot/szkic/${rozmowa}/ocena`,
    headers: b.naglowki, payload: { ocena: "wstawiony" },
  });
  assert.equal(r.statusCode, 400);
  assert.match(r.json<{ error: string }>().error, /nie ma jeszcze szkicu/);
});

/* Strażnik adresów panelu: każdy adres wołany z `panel/src/api/copilot.ts`
   ma trasę. Strażnik skrzynki czyta tylko `rozmowy.ts`. */
test("każdy adres wołany z panel/src/api/copilot.ts ma trasę na serwerze", async () => {
  const b = login("biuro", "Ala");
  const zrodlo = fs.readFileSync(new URL("../../../panel/src/api/copilot.ts", import.meta.url), "utf8");
  /* Adresy stałe stoją w cudzysłowie, szablonowe w odwrotnych apostrofach —
     strażnik czyta oba, inaczej widziałby tylko połowę pliku. */
  const re = /api(?:<[^>]*>)?\(\s*(["`])([^"`]+)\1(?:\s*,\s*\{[^}]*?method:\s*"(GET|POST|PUT|DELETE)")?/gs;
  const wywolania: Array<{ url: string; method: "GET" | "POST" | "PUT" | "DELETE" }> = [];
  for (const m of zrodlo.matchAll(re)) {
    wywolania.push({ url: m[2]!.replace(/\$\{[^}]+\}/g, String(rozmowa)), method: (m[3] as "GET") ?? "GET" });
  }
  assert.ok(wywolania.length >= 4, `strażnik widzi tylko ${wywolania.length} adresów — regex się rozjechał`);
  for (const w of wywolania) {
    const r = await app.inject({ method: w.method, url: w.url, headers: b.naglowki,
      payload: w.method === "GET" ? undefined : {} });
    assert.doesNotMatch(r.body, /Route .* not found/, `${w.method} ${w.url} nie ma trasy`);
  }
});

test("poprawka bez rozpoznanej kategorii odmawia zdaniem", async () => {
  const b = login("biuro", "Ala");
  const r = await app.inject({
    method: "POST", url: `/api/obsluga/copilot/klasyfikacja/${rozmowa}/korekta`,
    headers: b.naglowki, payload: { kategoria: "OTHER" },
  });
  assert.equal(r.statusCode, 400);
  assert.match(r.json<{ error: string }>().error, /nie ma jeszcze rozpoznanej/);
});

test("poprawka spoza słownika nazywa dozwolone kategorie", async () => {
  const b = login("biuro", "Ala");
  const r = await app.inject({
    method: "POST", url: `/api/obsluga/copilot/klasyfikacja/${rozmowa}/korekta`,
    headers: b.naglowki, payload: { kategoria: "dobor" },
  });
  assert.equal(r.statusCode, 400);
  assert.match(r.json<{ error: string }>().error, /PRODUCT_COMPATIBILITY/);
});

test("uwaga dla agenta zapisuje znaczniki i komentarz, a pusta odpada", async () => {
  const b = login("biuro", "Ala");
  const url = `/api/obsluga/copilot/szkic/${rozmowa}/uwaga`;
  const pusta = await app.inject({ method: "POST", url, headers: b.naglowki, payload: { tagi: [] } });
  assert.equal(pusta.statusCode, 400);
  const zly = await app.inject({ method: "POST", url, headers: b.naglowki, payload: { tagi: ["cena"] } });
  assert.equal(zly.statusCode, 400);
  const r = await app.inject({ method: "POST", url, headers: b.naglowki,
    payload: { tagi: ["ton", "okazja"], komentarz: "  mógł dodać   pasek na zapas " } });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.json<{ uwaga: { tagi: string[]; komentarz: string } }>().uwaga.tagi, ["okazja", "ton"]);
  const w = db().prepare("SELECT komentarz FROM uwaga_agenta").all() as Array<{ komentarz: string }>;
  assert.deepEqual(w.map((x) => x.komentarz), ["mógł dodać pasek na zapas"]);
});
