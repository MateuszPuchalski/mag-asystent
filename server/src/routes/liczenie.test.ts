import { before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import type { Rola } from "../services/users.js";

process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "wertis-liczenie-")), "t.db");
process.env.LOG_LEVEL = "silent";
process.env.SGT_MODE = "seeded";

/* ── Liczenie cykliczne: cała pętla przez HTTP ──────────────────────────────
   Hala dostaje listę bez stanów, liczy, serwer porównuje ze stanem
   skorygowanym o kolejkę, a biuro widzi różnice i je rozstrzyga. */

let app: FastifyInstance;
let db: typeof import("../db/db.js").db;
let createUser: typeof import("../services/users.js").createUser;
let MAG = 1, MGP = 2;

before(async () => {
  ({ db } = await import("../db/db.js"));
  ({ createUser } = await import("../services/users.js"));
  const { config } = await import("../config.js");
  MAG = config.magId.MAG; MGP = config.magId.MGP;
  app = await (await import("../index.js")).buildApp();
});

function towar(twId: number, symbol: string, lokalizacja: string, stan: number, rez = 0) {
  db().prepare("INSERT INTO sgt_towar(tw_id,symbol,nazwa,lokalizacja,ean) VALUES(?,?,?,?,?)").run(twId, symbol, `Towar ${symbol}`, lokalizacja, `590${twId}`);
  db().prepare("INSERT INTO sgt_stan(tw_id,mag_id,stan,stan_rez) VALUES(?,?,?,?)").run(twId, MAG, stan, rez);
}

beforeEach(() => {
  const d = db();
  for (const t of ["delivery_line", "delivery", "liczenie_czesc", "sellasist_pozycja", "sellasist_zamowienie", "sgt_faktura", "liczenie_cykliczne", "zadanie_terenowe", "sfera_queue", "events", "device_session", "app_user", "sgt_stan", "sgt_towar"]) {
    d.prepare(`DELETE FROM ${t}`).run();
  }
  towar(1, "SEK-01", "B02-01-01", 10);
  towar(2, "WAZ-15", "A01-01-01", 4, 2);
  towar(3, "NAW-5", "", 7);
  towar(4, "PUSTY", "A01-01-02", 0);
});

function login(role: Rola, name: string) {
  const u = createUser(name, role, `${role}${Math.random()}`, "tajnehaslo");
  const token = `t-${u.userId}`;
  const n = new Date().toISOString();
  db().prepare("INSERT INTO device_session(token,user_id,created_at,last_seen) VALUES(?,?,?,?)").run(token, u.userId, n, n);
  return { "x-session": token };
}

const policz = (h: Record<string, string>, payload: object) => app.inject({ method: "POST", url: "/api/liczenie", headers: h, payload });

test("lista idzie po adresie, bez towarów z zerowym stanem i bez stanów (liczenie na ślepo)", async () => {
  const m = login("magazynier", "Marek");
  const r = await app.inject({ method: "GET", url: "/api/liczenie/lista", headers: m });
  assert.equal(r.statusCode, 200, r.body);
  const p = r.json().pozycje as Array<Record<string, unknown>>;
  assert.deepEqual(p.map((x) => x.symbol), ["WAZ-15", "SEK-01", "NAW-5"], "kolejność chodzenia po hali, bez adresu na końcu");
  for (const x of p) {
    for (const k of Object.keys(x)) assert.doesNotMatch(k, /stan|oczek|rez/i, `lista nie zdradza stanu: ${k}`);
  }
});

test("zgodne liczenie zamyka sprawę, a towar spada na koniec cyklu", async () => {
  const m = login("magazynier", "Marek");
  const r = await policz(m, { twId: 2, ilosc: 4 });
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual({ zgodne: r.json().zgodne, przelicz: r.json().przelicz }, { zgodne: true, przelicz: false });
  assert.equal(Object.keys(r.json()).some((k) => /oczek|stan/i.test(k)), false, "odpowiedź też na ślepo");
  const l = await app.inject({ method: "GET", url: "/api/liczenie/lista?limit=2", headers: m });
  assert.deepEqual(l.json().pozycje.map((x: { symbol: string }) => x.symbol), ["SEK-01", "NAW-5"], "policzony dziś czeka na koniec cyklu");
  const e = db().prepare("SELECT type FROM events WHERE type='liczenie_cykliczne'").all();
  assert.equal(e.length, 1);
});

test("różnica prosi raz o powtórkę, a druga trafia do biura", async () => {
  const m = login("magazynier", "Marek"), b = login("biuro", "Anna");
  let r = await policz(m, { twId: 1, ilosc: 8 });
  assert.deepEqual({ zgodne: r.json().zgodne, przelicz: r.json().przelicz }, { zgodne: false, przelicz: true });
  r = await policz(m, { twId: 1, ilosc: 9 });
  assert.deepEqual({ zgodne: r.json().zgodne, przelicz: r.json().przelicz }, { zgodne: false, przelicz: false }, "trzeciego liczenia nie ma");
  r = await app.inject({ method: "GET", url: "/api/liczenie/roznice", headers: b });
  assert.equal(r.statusCode, 200, r.body);
  const [x] = r.json().roznice;
  assert.equal(r.json().roznice.length, 1, "różnicę niesie najnowsze liczenie, nie oba");
  assert.equal(x.symbol, "SEK-01");
  assert.equal(x.policzono, 9);
  assert.equal(x.oczekiwano, 10);
  assert.equal(x.roznica, -1);
  assert.equal(x.przez, "Marek");
  assert.equal(r.json().podsumowanie.wCyklu, 3);
  assert.equal(r.json().podsumowanie.policzone30d, 1);
});

test("postęp cyklu: pokrycie dwóch lat, termin od pierwszego liczenia i potrzebne tempo", async () => {
  const m = login("magazynier", "Marek"), b = login("biuro", "Anna");
  let p = (await app.inject({ method: "GET", url: "/api/liczenie/roznice", headers: b })).json().podsumowanie;
  assert.deepEqual({ pokryte: p.pokryte, nigdy: p.nigdy, cyklOd: p.cyklOd, termin: p.termin, potrzeba: p.potrzeba },
    { pokryte: 0, nigdy: 3, cyklOd: null, termin: null, potrzeba: 1 }, "przed pierwszym liczeniem cyklu jeszcze nie ma");
  await policz(m, { twId: 2, ilosc: 4 });
  /* Liczenie sprzed trzech lat już nie pokrywa towaru, ale wyznacza start
     pierwszego cyklu, więc termin minął i cała reszta jest na dziś. */
  db().prepare(`INSERT INTO liczenie_cykliczne(tw_id, mag_id, policzono, oczekiwano, stan_sgt, w_kolejce, at, przez)
    VALUES (1, ?, 10, 10, 10, 0, '2023-01-02T00:00:00.000Z', 'Ola')`).run(MAG);
  p = (await app.inject({ method: "GET", url: "/api/liczenie/roznice", headers: b })).json().podsumowanie;
  assert.equal(p.pokryte, 1);
  assert.equal(p.nigdy, 1, "SEK-01 liczono kiedyś, NAW-5 nigdy");
  assert.equal(p.cyklOd, "2023-01-02T00:00:00.000Z");
  assert.equal(p.termin, "2025-01-01T00:00:00.000Z");
  assert.equal(p.potrzeba, 2, "po terminie wszystko, co niepokryte, jest na dziś");
  assert.equal(p.tempo, Math.round((p.policzone30d / 30) * 10) / 10);
});

test("regał: lista bez stanów, towar z dwóch adresów porównany dopiero po obu", async () => {
  const m = login("magazynier", "Marek"), b = login("biuro", "Anna");
  towar(5, "DON-30", "A01-01-01 B02-01-01", 6);
  let r = await app.inject({ method: "GET", url: "/api/liczenie/regal/b02-01-01", headers: m });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().kod, "B02-01-01");
  const p = r.json().pozycje as Array<Record<string, unknown>>;
  assert.deepEqual(p.map((x) => x.symbol), ["DON-30", "SEK-01"]);
  assert.deepEqual(p[0].inneAdresy, ["A01-01-01"]);
  for (const x of p) for (const k of Object.keys(x)) assert.doesNotMatch(k, /stan|oczek|rez|^mag|^mgp/i, `regał nie zdradza stanu: ${k}`);

  r = await policz(m, { twId: 5, ilosc: 4, lokalizacja: "B02-01-01" });
  assert.deepEqual(r.json(), { id: null, twId: 5, zgodne: null, przelicz: false, czesciowe: true, pozostaleAdresy: ["A01-01-01"], adresUsuniety: null });
  assert.equal((await app.inject({ method: "GET", url: "/api/liczenie/roznice", headers: b })).json().podsumowanie.policzone30d, 0,
    "część z jednego regału to jeszcze nie liczenie");
  r = await policz(m, { twId: 5, ilosc: 2, lokalizacja: "a01-01-01" });
  assert.equal(r.json().czesciowe, false, r.body);
  assert.equal(r.json().zgodne, true, "4 + 2 = 6, tyle co w Subiekcie");
  r = await app.inject({ method: "GET", url: "/api/liczenie/regal/B02-01-01", headers: m });
  assert.equal(r.json().pozycje[0].policzonoTu, true);
  assert.equal(r.json().pozycje[1].policzonoTu, false);
});

test("regał policzony wczoraj wraca jako policzony, a sprzed pół roku znów do liczenia", async () => {
  const m = login("magazynier", "Marek");
  towar(5, "DON-30", "B02-01-01", 6);
  assert.equal((await policz(m, { twId: 1, ilosc: 10, lokalizacja: "B02-01-01" })).json().zgodne, true);
  assert.equal((await policz(m, { twId: 5, ilosc: 6, lokalizacja: "B02-01-01" })).json().zgodne, true);
  // po zmianie: okno części (12 h) minęło, liczenie zostaje świeże
  const wczoraj = new Date(Date.now() - 20 * 3_600_000).toISOString();
  db().prepare("UPDATE liczenie_czesc SET at = ?").run(wczoraj);
  db().prepare("UPDATE liczenie_cykliczne SET at = ?").run(wczoraj);
  let r = await app.inject({ method: "GET", url: "/api/liczenie/regal/B02-01-01", headers: m });
  let p = r.json().pozycje as Array<{ symbol: string; policzonoTu: boolean; policzonoAt: string | null }>;
  assert.deepEqual(p.map((x) => [x.symbol, x.policzonoTu, x.policzonoAt]).sort(),
    [["DON-30", true, wczoraj], ["SEK-01", true, wczoraj]], "policzony regał nie wraca następnego dnia jako do liczenia");

  const dawno = new Date(Date.now() - 200 * 86_400_000).toISOString();
  db().prepare("UPDATE liczenie_czesc SET at = ? WHERE tw_id = 5").run(dawno);
  db().prepare("UPDATE liczenie_cykliczne SET at = ? WHERE tw_id = 5").run(dawno);
  r = await app.inject({ method: "GET", url: "/api/liczenie/regal/B02-01-01", headers: m });
  p = r.json().pozycje;
  assert.deepEqual(p.find((x) => x.symbol === "DON-30"), { ...p.find((x) => x.symbol === "DON-30"), policzonoTu: false, policzonoAt: null },
    "po pół roku towar wraca do kolejki regału, jak przy okazji");
});

test("regał: powtórka liczy jeszcze raz jeden regał, a reszta zostaje w sumie", async () => {
  const m = login("magazynier", "Marek");
  towar(5, "DON-30", "A01-01-01 B02-01-01", 6);
  await policz(m, { twId: 5, ilosc: 3, lokalizacja: "B02-01-01" });
  let r = await policz(m, { twId: 5, ilosc: 2, lokalizacja: "A01-01-01" });
  assert.deepEqual({ zgodne: r.json().zgodne, przelicz: r.json().przelicz }, { zgodne: false, przelicz: true });
  r = await policz(m, { twId: 5, ilosc: 4, lokalizacja: "B02-01-01" });
  assert.equal(r.json().zgodne, true, "druga liczba z B02 zastępuje pierwszą");
  const otwarte = db().prepare("SELECT COUNT(*) AS n FROM liczenie_czesc WHERE liczenie_id IS NULL").get() as { n: number };
  assert.equal(otwarte.n, 0, "po wyniku części są zamknięte");
});

test("regał zamyka zlecenie przeliczenia od biura", async () => {
  const m = login("magazynier", "Marek"), b = login("biuro", "Anna"), ola = login("magazynier", "Ola");
  await policz(m, { twId: 1, ilosc: 8 });
  const id = (await policz(m, { twId: 1, ilosc: 8 })).json().id;
  const zadanieId = (await app.inject({ method: "POST", url: `/api/liczenie/${id}/przelicz`, headers: b })).json().zadanie.id;
  db().prepare("UPDATE liczenie_cykliczne SET at = '2026-01-01T00:00:00.000Z'").run();
  const r = await policz(ola, { twId: 1, ilosc: 10, lokalizacja: "B02-01-01" });
  assert.equal(r.json().zgodne, true, r.body);
  const z = db().prepare("SELECT status, przypisano_przez FROM zadanie_terenowe WHERE id=?").get(zadanieId) as Record<string, string>;
  assert.deepEqual({ ...z }, { status: "wykonane", przypisano_przez: "Ola" });
});

test("regał: towar spoza kartoteki tego adresu wchodzi do sumy", async () => {
  const m = login("magazynier", "Marek");
  /* Jedna sztuka SEK-01 leżała na obcym regale C09. */
  let r = await policz(m, { twId: 1, ilosc: 1, lokalizacja: "C09-01-01" });
  assert.deepEqual(r.json().pozostaleAdresy, ["B02-01-01"]);
  r = await policz(m, { twId: 1, ilosc: 9, lokalizacja: "B02-01-01" });
  assert.equal(r.json().zgodne, true, r.body);
});

test("przy okazji: pyta o towar dawno nieliczony albo zlecony, nie o świeżo liczony", async () => {
  const m = login("magazynier", "Marek");
  const pytaj = async (twId: number, lok = "B02-01-01") =>
    (await app.inject({ method: "GET", url: `/api/liczenie/przy-okazji?twId=${twId}&lokalizacja=${lok}`, headers: m })).json();
  assert.deepEqual(await pytaj(1), { policz: true, powod: "cykl" }, "nigdy nie liczony");
  assert.deepEqual(await pytaj(4), { policz: false, powod: null }, "zero w Subiekcie: poza cyklem");
  await policz(m, { twId: 1, ilosc: 10 });
  assert.deepEqual(await pytaj(1), { policz: false, powod: null }, "świeżo policzony");
  db().prepare("UPDATE liczenie_cykliczne SET at = '2025-01-01T00:00:00.000Z'").run();
  assert.equal((await pytaj(1)).policz, true, "pół roku minęło");
  await policz(m, { twId: 1, ilosc: 1, lokalizacja: "B02-01-01" });
  assert.equal((await pytaj(1)).policz, false, "ten adres policzono w tej zmianie");
});

test("bez Wi-Fi: wynik z bufora nie prosi o powtórkę, zbyt stary odpada, autor z chwili liczenia", async () => {
  const marek = login("magazynier", "Marek"), ola = login("magazynier", "Ola");
  const marekId = (db().prepare("SELECT user_id FROM app_user WHERE name='Marek'").get() as { user_id: number }).user_id;
  const staro = new Date(Date.now() - 45 * 60_000).toISOString();
  let r = await policz(ola, { twId: 1, ilosc: 8, liczonoAt: staro });
  assert.equal(r.statusCode, 400);
  assert.match(r.json().error, /bez sieci/);
  r = await app.inject({ method: "POST", url: "/api/liczenie", headers: { ...ola, "x-buffered-user": String(marekId) },
    payload: { twId: 1, ilosc: 8, liczonoAt: new Date(Date.now() - 5 * 60_000).toISOString() } });
  assert.deepEqual({ zgodne: r.json().zgodne, przelicz: r.json().przelicz }, { zgodne: false, przelicz: false }, r.body);
  const w = db().prepare("SELECT przez FROM liczenie_cykliczne").get() as { przez: string };
  assert.equal(w.przez, "Marek", "liczył Marek, choć wysłał kolektor Oli");
  void marek;
});

test("brak przy rezerwacji: biuro widzi rezerwację z chwili liczenia", async () => {
  const m = login("magazynier", "Marek"), b = login("biuro", "Anna");
  /* Magazyn liczy w ruchu. Dwie sztuki zebrane do zamówienia zeszły już
     z półki, a Subiekt wyda je dokumentem dopiero później. */
  await policz(m, { twId: 2, ilosc: 2 });
  await policz(m, { twId: 2, ilosc: 2 });
  const [x] = (await app.inject({ method: "GET", url: "/api/liczenie/roznice", headers: b })).json().roznice;
  assert.equal(x.roznica, -2);
  assert.equal(x.rezSgt, 2);
});

function zamowienie(id: number, ext: string, symbol: string, ilosc: number, opts: { brakuje?: number; zebrano?: string | null } = {}) {
  const teraz = new Date().toISOString();
  db().prepare(`INSERT INTO sellasist_zamowienie(id, external_id, utworzono_at, zebrano_at, pobrano_at) VALUES (?,?,?,?,?)`)
    .run(id, ext, teraz, opts.zebrano === undefined ? teraz : opts.zebrano, teraz);
  db().prepare("INSERT INTO sellasist_pozycja(koszyk_id, zamowienie_id, symbol, ilosc, brakuje) VALUES (?,?,?,?,?)")
    .run(id * 10, id, symbol, ilosc, opts.brakuje ?? 0);
}

test("towar zebrany do zamówienia bez dokumentu schodzi z oczekiwanego", async () => {
  const m = login("magazynier", "Marek"), b = login("biuro", "Anna");
  /* Liczymy w ruchu: 3 sztuki SEK-01 leżą w strefie wydań do dwóch
     zamówień bez faktury, trzecie zamówienie ma już paragon, a czwarte
     nikt jeszcze nie zebrał. Na półce zostało 7. */
  zamowienie(1, "aaaa-1111", "sek-01", 2);
  zamowienie(2, "bbbb-2222", "SEK-01", 2, { brakuje: 1 });
  zamowienie(3, "cccc-3333", "SEK-01", 5);
  zamowienie(4, "dddd-4444", "SEK-01", 4, { zebrano: null });
  db().prepare("INSERT INTO sgt_faktura(dok_id, typ, nr_pelny, zamowienie_z_uwag, data_wyst) VALUES (1,'PA','PA 1/2026','cccc-3333',?)")
    .run(new Date().toISOString().slice(0, 10));
  const r = await policz(m, { twId: 1, ilosc: 7 });
  assert.equal(r.json().zgodne, true, r.body);
  const w = db().prepare("SELECT stan_sgt, zebrane_niewydane, oczekiwano FROM liczenie_cykliczne").get() as Record<string, number>;
  assert.deepEqual({ ...w }, { stan_sgt: 10, zebrane_niewydane: 3, oczekiwano: 7 });
  /* Różnica w panelu niesie tę liczbę, żeby biuro widziało, skąd 7. */
  await policz(m, { twId: 1, ilosc: 6 });
  await policz(m, { twId: 1, ilosc: 6 });
  const [x] = (await app.inject({ method: "GET", url: "/api/liczenie/roznice", headers: b })).json().roznice;
  assert.equal(x.zebraneNiewydane, 3);
  assert.equal(x.roznica, -1);
});

test("zamówienie zebrane dawno albo bez numeru źródła nie zmienia oczekiwanego", async () => {
  const m = login("magazynier", "Marek");
  const dawno = new Date(Date.now() - 10 * 86_400_000).toISOString();
  zamowienie(5, "eeee-5555", "SEK-01", 2, { zebrano: dawno });
  db().prepare(`INSERT INTO sellasist_zamowienie(id, external_id, utworzono_at, zebrano_at, pobrano_at) VALUES (6, NULL, ?, ?, ?)`)
    .run(dawno, new Date().toISOString(), dawno);
  db().prepare("INSERT INTO sellasist_pozycja(koszyk_id, zamowienie_id, symbol, ilosc) VALUES (60, 6, 'SEK-01', 2)").run();
  const r = await policz(m, { twId: 1, ilosc: 10 });
  assert.equal(r.json().zgodne, true, r.body);
});

test("stan oczekiwany uwzględnia MM czekające w kolejce", async () => {
  const m = login("magazynier", "Marek");
  /* Worker jeszcze nie przesunął 3 sztuk z MGP na MAG, a hala już je
     odłożyła na półkę. Bez korekty o kolejkę to byłaby fałszywa nadwyżka. */
  db().prepare("INSERT INTO sfera_queue(type,payload,status,created_by) VALUES('mm',?,'pending','test')")
    .run(JSON.stringify({ magFrom: MGP, magTo: MAG, items: [{ twId: 1, qty: 3 }] }));
  const r = await policz(m, { twId: 1, ilosc: 13 });
  assert.equal(r.json().zgodne, true, r.body);
  const w = db().prepare("SELECT stan_sgt, w_kolejce, oczekiwano FROM liczenie_cykliczne").get() as Record<string, number>;
  assert.deepEqual({ ...w }, { stan_sgt: 10, w_kolejce: 3, oczekiwano: 13 });
});

test("złe ilości i nieznany towar odpadają", async () => {
  const m = login("magazynier", "Marek");
  for (const ilosc of [-1, "abc", null, 5_000_000]) {
    const r = await policz(m, { twId: 1, ilosc });
    assert.equal(r.statusCode, 400, `ilość ${String(ilosc)}`);
  }
  assert.equal((await policz(m, { twId: 999, ilosc: 1 })).statusCode, 400);
  assert.equal((db().prepare("SELECT COUNT(*) AS n FROM liczenie_cykliczne").get() as { n: number }).n, 0);
});

test("różnice i decyzje są dla biura", async () => {
  const m = login("magazynier", "Marek");
  assert.equal((await app.inject({ method: "GET", url: "/api/liczenie/roznice", headers: m })).statusCode, 403);
  assert.equal((await app.inject({ method: "POST", url: "/api/liczenie/1/rozlicz", headers: m, payload: { uwaga: "x" } })).statusCode, 403);
  assert.equal((await app.inject({ method: "POST", url: "/api/liczenie/1/przelicz", headers: m })).statusCode, 403);
});

test("biuro rozlicza różnicę uwagą i różnica znika", async () => {
  const m = login("magazynier", "Marek"), b = login("biuro", "Anna");
  await policz(m, { twId: 2, ilosc: 2 });
  const id = (await policz(m, { twId: 2, ilosc: 2 })).json().id;
  let r = await app.inject({ method: "POST", url: `/api/liczenie/${id}/rozlicz`, headers: b, payload: { uwaga: "  " } });
  assert.equal(r.statusCode, 400, "rozliczenie bez słowa nic nie mówi za miesiąc");
  r = await app.inject({ method: "POST", url: `/api/liczenie/${id}/rozlicz`, headers: b, payload: { uwaga: "Dwie sztuki zebrane do zamówienia." } });
  assert.equal(r.statusCode, 200, r.body);
  r = await app.inject({ method: "GET", url: "/api/liczenie/roznice", headers: b });
  assert.equal(r.json().roznice.length, 0);
  r = await app.inject({ method: "POST", url: `/api/liczenie/${id}/rozlicz`, headers: b, payload: { uwaga: "drugi raz" } });
  assert.equal(r.statusCode, 400);
});

test("przeliczenie zlecone przez biuro staje na początku listy i zamyka się liczeniem", async () => {
  const m = login("magazynier", "Marek"), b = login("biuro", "Anna"), ola = login("magazynier", "Ola");
  await policz(m, { twId: 3, ilosc: 5 });
  const id = (await policz(m, { twId: 3, ilosc: 5 })).json().id;
  let r = await app.inject({ method: "POST", url: `/api/liczenie/${id}/przelicz`, headers: b });
  assert.equal(r.statusCode, 200, r.body);
  const zadanieId = r.json().zadanie.id;
  assert.equal(r.json().zadanie.rodzaj, "weryfikacja");
  assert.doesNotMatch(r.json().zadanie.kontekst, /oczekiwano|policzono/, "kolektor liczy na ślepo, także przez kontekst zadania");
  r = await app.inject({ method: "POST", url: `/api/liczenie/${id}/przelicz`, headers: b });
  assert.equal(r.statusCode, 400, "drugie zlecenie tego samego nie powstaje");

  r = await app.inject({ method: "GET", url: "/api/liczenie/lista", headers: m });
  assert.notEqual(r.json().pozycje[0].zadanieId, zadanieId, "Marek znalazł różnicę, więc przelicza ktoś inny");
  assert.equal((await policz(m, { twId: 3, ilosc: 7, zadanieId })).statusCode, 400, "drugie liczenie robi inna osoba");
  r = await app.inject({ method: "GET", url: "/api/liczenie/lista", headers: ola });
  assert.equal(r.json().pozycje[0].symbol, "NAW-5");
  assert.equal(r.json().pozycje[0].zadanieId, zadanieId);

  /* Liczenia sprzed kwadransa uznalibyśmy za powtórkę, więc odsuwamy je
     w czasie, jakby były wczoraj. */
  db().prepare("UPDATE liczenie_cykliczne SET at = '2026-01-01T00:00:00.000Z'").run();
  r = await policz(ola, { twId: 3, ilosc: 6, zadanieId });
  assert.equal(r.json().przelicz, true, r.body);
  const jan = login("magazynier", "Jan");
  r = await app.inject({ method: "GET", url: "/api/liczenie/lista", headers: jan });
  assert.notEqual(r.json().pozycje[0].zadanieId, zadanieId, "przejęte przez Olę znika z listy Jana");
  assert.equal((await policz(jan, { twId: 3, ilosc: 7, zadanieId })).statusCode, 400, "cudzego przeliczenia nie zamyka się zza pleców");
  r = await policz(ola, { twId: 3, ilosc: 7, zadanieId });
  assert.equal(r.json().zgodne, true, r.body);
  const z = db().prepare("SELECT status, wynik FROM zadanie_terenowe WHERE id=?").get(zadanieId) as { status: string; wynik: string };
  assert.equal(z.status, "wykonane");
  assert.match(z.wynik, /Policzono 7/);
  r = await app.inject({ method: "GET", url: "/api/liczenie/roznice", headers: b });
  assert.equal(r.json().roznice.length, 0, "zgodne przeliczenie zamyka różnicę bez kliknięcia biura");
});

const cofnij = (h: Record<string, string>, payload: object) => app.inject({ method: "POST", url: "/api/liczenie/cofnij", headers: h, payload });

test("cofnięcie: swoja świeża liczba znika, ślad zostaje, a druga liczba liczy się od nowa", async () => {
  const m = login("magazynier", "Marek");
  /* Literówka: 40 zamiast 4. Pierwsza różnica prosiłaby o powtórkę, więc
     symulujemy drugą z rzędu, która idzie już do biura. */
  await policz(m, { twId: 2, ilosc: 40 });
  await policz(m, { twId: 2, ilosc: 40 });
  let r = await cofnij(m, { twId: 2 });
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual(r.json(), { cofnieto: "liczenie" });
  const n = db().prepare("SELECT COUNT(*) AS n FROM liczenie_cykliczne").get() as { n: number };
  assert.equal(n.n, 1, "cofa tylko najnowsze liczenie");
  const e = db().prepare("SELECT payload FROM events WHERE type='liczenie_cofniete'").all() as Array<{ payload: string }>;
  assert.equal(e.length, 1);
  assert.equal(JSON.parse(e[0].payload).policzono, 40, "dziennik pamięta cofniętą liczbę");
  r = await policz(m, { twId: 2, ilosc: 4 });
  assert.equal(r.json().zgodne, true, r.body);
});

test("cofnięcie: nie cudze, nie stare i nie po zamkniętym zleceniu biura", async () => {
  const m = login("magazynier", "Marek"), ola = login("magazynier", "Ola"), b = login("biuro", "Anna");
  await policz(m, { twId: 2, ilosc: 4 });
  let r = await cofnij(ola, { twId: 2 });
  assert.equal(r.statusCode, 400, r.body);
  assert.match(r.json().error, /Twojego liczenia/);
  db().prepare("UPDATE liczenie_cykliczne SET at = '2026-01-01T00:00:00.000Z'").run();
  r = await cofnij(m, { twId: 2 });
  assert.equal(r.statusCode, 400, "po dziesięciu minutach poprawkę robi biuro");

  await policz(m, { twId: 1, ilosc: 8 });
  const id = (await policz(m, { twId: 1, ilosc: 8 })).json().id;
  const zadanieId = (await app.inject({ method: "POST", url: `/api/liczenie/${id}/przelicz`, headers: b })).json().zadanie.id;
  r = await cofnij(m, { twId: 1 });
  assert.equal(r.statusCode, 400);
  assert.match(r.json().error, /zleciło już przeliczenie/);
  db().prepare("UPDATE liczenie_cykliczne SET at = '2026-01-01T00:00:00.000Z'").run();
  r = await policz(ola, { twId: 1, ilosc: 10, zadanieId });
  assert.equal(r.json().zgodne, true, r.body);
  r = await cofnij(ola, { twId: 1 });
  assert.match(r.json().error, /zamknęła zlecenie biura/);
});

test("cofnięcie przy regale: część znika, a po wyniku inne regały wracają do sumy", async () => {
  const m = login("magazynier", "Marek");
  towar(5, "DON-30", "A01-01-01 B02-01-01", 6);
  await policz(m, { twId: 5, ilosc: 9, lokalizacja: "B02-01-01" });
  let r = await cofnij(m, { twId: 5, lokalizacja: "b02-01-01" });
  assert.deepEqual(r.json(), { cofnieto: "czesc" }, r.body);
  assert.equal((db().prepare("SELECT COUNT(*) AS n FROM liczenie_czesc").get() as { n: number }).n, 0);

  await policz(m, { twId: 5, ilosc: 4, lokalizacja: "B02-01-01" });
  await policz(m, { twId: 5, ilosc: 2, lokalizacja: "A01-01-01" });
  r = await cofnij(m, { twId: 5, lokalizacja: "A01-01-01" });
  assert.deepEqual(r.json(), { cofnieto: "liczenie" }, r.body);
  const czesci = db().prepare("SELECT lokalizacja, liczenie_id FROM liczenie_czesc").all() as Array<{ lokalizacja: string; liczenie_id: number | null }>;
  assert.deepEqual(czesci.map((c) => ({ ...c })), [{ lokalizacja: "B02-01-01", liczenie_id: null }], "B02 znów otwarta, A01 do policzenia");
  r = await policz(m, { twId: 5, ilosc: 2, lokalizacja: "A01-01-01" });
  assert.equal(r.json().zgodne, true, r.body);
});

/* ── Zero na regale usuwa adres (decyzja właściciela) ─────────────────────── */
type Zad = { id: number; status: string; payload: string };
const zadaniaAdresu = (twId: number) => db().prepare(
  "SELECT id, status, payload FROM sfera_queue WHERE type = 'set_location' AND tw_id = ? ORDER BY id",
).all(twId) as unknown as Zad[];
const nowaWartosc = (z: Zad) => (JSON.parse(z.payload) as { newValue: string }).newValue;

test("zero na regale kolejkuje usunięcie tego adresu, reszta adresów zostaje", async () => {
  const m = login("magazynier", "Marek");
  towar(5, "DON-30", "A01-01-01 B02-01-01", 6);
  const r = await policz(m, { twId: 5, ilosc: 0, lokalizacja: "b02-01-01" });
  assert.equal(r.statusCode, 200, r.body);
  const z = zadaniaAdresu(5);
  assert.equal(z.length, 1);
  assert.equal(nowaWartosc(z[0]), "A01-01-01");
  assert.ok(db().prepare("SELECT 1 FROM events WHERE type = 'location_removed' AND tw_id = 5").get(), "ślad w dzienniku");
  const l = await app.inject({ method: "GET", url: "/api/liczenie/regal/B02-01-01", headers: m });
  assert.equal(l.json().pozycje.some((p: { twId: number }) => p.twId === 5), false, "regał już go nie pokazuje");
});

test("zero bez usunięcia: adres spoza kartoteki, liczba większa od zera, zmiana adresu w toku", async () => {
  const m = login("magazynier", "Marek");
  towar(5, "DON-30", "A01-01-01", 6);
  await policz(m, { twId: 5, ilosc: 0, lokalizacja: "C09-09-09" });
  await policz(m, { twId: 1, ilosc: 3, lokalizacja: "B02-01-01" });
  assert.equal(zadaniaAdresu(5).length + zadaniaAdresu(1).length, 0);
  db().prepare("INSERT INTO sfera_queue(type, tw_id, payload, status, created_by) VALUES('set_location', 2, ?, 'pending', 'Anna')")
    .run(JSON.stringify({ twId: 2, newValue: "A01-01-01 D01-01-01" }));
  await policz(m, { twId: 2, ilosc: 0, lokalizacja: "A01-01-01" });
  assert.equal(zadaniaAdresu(2).length, 1, "cudzy zapis adresu nie zostaje nadpisany");
});

test("COFNIJ i przeliczenie z liczbą odwołują usunięcie adresu", async () => {
  const m = login("magazynier", "Marek");
  towar(5, "DON-30", "A01-01-01 B02-01-01", 6);
  await policz(m, { twId: 5, ilosc: 0, lokalizacja: "B02-01-01" });
  let r = await cofnij(m, { twId: 5, lokalizacja: "B02-01-01" });
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual(zadaniaAdresu(5).map((z) => z.status), ["cancelled"], "czekające zadanie anulowane");

  await policz(m, { twId: 5, ilosc: 0, lokalizacja: "B02-01-01" });
  await policz(m, { twId: 5, ilosc: 0, lokalizacja: "B02-01-01" });
  assert.deepEqual(zadaniaAdresu(5).map((z) => z.status), ["cancelled", "pending"], "drugie zero nie kolejkuje drugi raz");
  await policz(m, { twId: 5, ilosc: 2, lokalizacja: "B02-01-01" });
  assert.deepEqual(zadaniaAdresu(5).map((z) => z.status), ["cancelled", "cancelled"], "przeliczenie z towarem odwołuje");
});

test("COFNIJ po wykonanym usunięciu dopisuje adres z powrotem", async () => {
  const m = login("magazynier", "Marek");
  towar(5, "DON-30", "A01-01-01 B02-01-01", 6);
  await policz(m, { twId: 5, ilosc: 0, lokalizacja: "B02-01-01" });
  const [z] = zadaniaAdresu(5);
  db().prepare("UPDATE sfera_queue SET status = 'done' WHERE id = ?").run(z.id);
  db().prepare("UPDATE sgt_towar SET lokalizacja = 'A01-01-01' WHERE tw_id = 5").run();
  const r = await cofnij(m, { twId: 5, lokalizacja: "B02-01-01" });
  assert.equal(r.statusCode, 200, r.body);
  const po = zadaniaAdresu(5);
  assert.equal(po.length, 2);
  assert.equal(nowaWartosc(po[1]), "A01-01-01 B02-01-01");
});

test("odpowiedź na zero mówi, który adres zdjęto", async () => {
  const m = login("magazynier", "Marek");
  towar(5, "DON-30", "A01-01-01 B02-01-01", 6);
  let r = await policz(m, { twId: 5, ilosc: 0, lokalizacja: "B02-01-01" });
  assert.equal(r.json().adresUsuniety, "B02-01-01", r.body);
  r = await policz(m, { twId: 1, ilosc: 3, lokalizacja: "B02-01-01" });
  assert.equal(r.json().adresUsuniety ?? null, null, "liczba większa od zera niczego nie zdejmuje");
});

test("powrót na regał: policzone zostają policzone, a prośba o przeliczenie czeka", async () => {
  const m = login("magazynier", "Marek");
  towar(5, "DON-30", "A01-01-01 B02-01-01", 6);
  await policz(m, { twId: 5, ilosc: 3, lokalizacja: "B02-01-01" });
  const r = await policz(m, { twId: 5, ilosc: 2, lokalizacja: "A01-01-01" });
  assert.equal(r.json().przelicz, true, r.body);
  await policz(m, { twId: 2, ilosc: 4, lokalizacja: "A01-01-01" });
  const l = await app.inject({ method: "GET", url: "/api/liczenie/regal/A01-01-01", headers: m });
  const poz = l.json().pozycje as Array<{ symbol: string; policzonoTu: boolean; przeliczTu: boolean }>;
  const po = Object.fromEntries(poz.map((p) => [p.symbol, { policzonoTu: p.policzonoTu, przeliczTu: p.przeliczTu }]));
  assert.deepEqual(po["DON-30"], { policzonoTu: false, przeliczTu: true }, "przeliczenie nie przepada po powrocie");
  assert.deepEqual(po["WAZ-15"], { policzonoTu: true, przeliczTu: false });
});

test("biuro widzi adresy zdjęte zerem i przywraca je; hala nie", async () => {
  const m = login("magazynier", "Marek"), b = login("biuro", "Anna");
  towar(5, "DON-30", "A01-01-01 B02-01-01", 6);
  await policz(m, { twId: 5, ilosc: 0, lokalizacja: "B02-01-01" });
  assert.equal((await app.inject({ method: "GET", url: "/api/liczenie/usuniete-adresy", headers: m })).statusCode, 403);
  let r = await app.inject({ method: "GET", url: "/api/liczenie/usuniete-adresy", headers: b });
  const a = r.json().adresy as Array<{ czescId: number; symbol: string; lokalizacja: string; status: string; przez: string }>;
  assert.deepEqual(a.map((x) => ({ symbol: x.symbol, lokalizacja: x.lokalizacja, status: x.status, przez: x.przez })),
    [{ symbol: "DON-30", lokalizacja: "B02-01-01", status: "pending", przez: "Marek" }]);
  const url = `/api/liczenie/usuniete-adresy/${a[0].czescId}/przywroc`;
  assert.equal((await app.inject({ method: "POST", url, headers: m })).statusCode, 403);
  r = await app.inject({ method: "POST", url, headers: b });
  assert.deepEqual(r.json(), { skutek: "anulowane" }, r.body);
  assert.deepEqual(zadaniaAdresu(5).map((z) => z.status), ["cancelled"]);
  assert.equal((await app.inject({ method: "GET", url: "/api/liczenie/usuniete-adresy", headers: b })).json().adresy.length, 0);
  assert.equal((await app.inject({ method: "POST", url, headers: b })).statusCode, 400, "drugi raz nie ma czego przywracać");
  assert.ok(db().prepare("SELECT 1 FROM events WHERE type = 'liczenie_adres_przywrocony'").get());
});

test("pokrycie regałów: nigdy liczone pierwsze, potem najdawniej liczone", async () => {
  const m = login("magazynier", "Marek"), b = login("biuro", "Anna");
  await policz(m, { twId: 1, ilosc: 3, lokalizacja: "B02-01-01" });
  assert.equal((await app.inject({ method: "GET", url: "/api/liczenie/regaly", headers: m })).statusCode, 403);
  const r = await app.inject({ method: "GET", url: "/api/liczenie/regaly", headers: b });
  const reg = r.json().regaly as Array<{ kod: string; ostatnio: string | null }>;
  const kody = reg.map((x) => x.kod);
  assert.ok(kody.includes("A01-01-01") && kody.includes("B02-01-01"), r.body);
  assert.equal(reg.at(-1)?.kod, "B02-01-01", "policzony regał na końcu");
  assert.equal(reg.find((x) => x.kod === "A01-01-01")?.ostatnio, null);
});

test("półka z mapy: towary kartoteki, ostatnia liczba tu i porównanie towaru, tylko dla biura", async () => {
  towar(5, "RP-5", "B02-01-01", 2);
  const m = login("magazynier", "Marek"), b = login("biuro", "Anna");
  await policz(m, { twId: 1, ilosc: 3, lokalizacja: "B02-01-01" });
  await policz(m, { twId: 1, ilosc: 3, lokalizacja: null });
  assert.equal((await app.inject({ method: "GET", url: "/api/liczenie/polka/B02-01-01", headers: m })).statusCode, 403);
  const r = await app.inject({ method: "GET", url: "/api/liczenie/polka/b02-01-01", headers: b });
  assert.equal(r.statusCode, 200, r.body);
  const { kod, towary } = r.json() as { kod: string; towary: Array<Record<string, any>> };
  assert.equal(kod, "B02-01-01");
  assert.deepEqual(towary.map((t) => t.symbol).sort(), ["RP-5", "SEK-01"]);
  const t1 = towary.find((t) => t.twId === 1)!;
  assert.equal(t1.stanSgt, 10);
  assert.equal(t1.tu.ilosc, 3);
  assert.equal(t1.tu.przez, "Marek");
  assert.equal(t1.porownanie.policzono, 3);
  const t2 = towary.find((t) => t.twId === 5)!;
  assert.equal(t2.tu, null);
  assert.equal(t2.porownanie, null);
});

/* ── Pierwszeństwo bez rezerwacji i dostawa nierozłożona ──────────────── */
function dostawa(twId: number, dok: number, odlozona: number, status = "todo") {
  const id = Number(db().prepare(
    `INSERT INTO delivery(sgt_dok_id, sgt_dok_numer, status, opened_at, source_mag_id) VALUES (?, ?, 'open', ?, 1)`,
  ).run(9000 + twId, `FZ ${twId}`, new Date().toISOString()).lastInsertRowid);
  db().prepare(`INSERT INTO delivery_line(delivery_id, tw_id, tw_symbol, tw_nazwa, ilosc_dok, ilosc_odlozona, status)
    VALUES (?, ?, 'X', 'X', ?, ?, ?)`).run(id, twId, dok, odlozona, status);
}

test("regał: najpierw towary bez rezerwacji i dostawy, dostawa oznaczona bez ilości", async () => {
  const m = login("magazynier", "Marek");
  towar(5, "AAA-REZ", "C01-01-01", 6, 2);
  towar(6, "BBB-DOST", "C01-01-01", 6);
  towar(7, "CCC-CZYSTY", "C01-01-01", 6);
  dostawa(6, 10, 4, "partial");
  const r = await app.inject({ method: "GET", url: "/api/liczenie/regal/C01-01-01", headers: m });
  const p = r.json().pozycje as Array<Record<string, unknown>>;
  assert.equal(p[0].symbol, "CCC-CZYSTY", r.body);
  assert.deepEqual(p.map((x) => x.wDostawie), [false, ...p.slice(1).map((x) => x.symbol === "BBB-DOST")]);
  for (const x of p) for (const k of Object.keys(x)) assert.doesNotMatch(k, /stan|oczek|rez|^mag|^mgp/i, `regał nie zdradza stanu: ${k}`);
});

test("przy okazji pomija towar z rezerwacją i z dostawą nierozłożoną", async () => {
  const m = login("magazynier", "Marek");
  const pyta = async (twId: number) => (await app.inject({ method: "GET", url: `/api/liczenie/przy-okazji?twId=${twId}`, headers: m })).json().policz;
  assert.equal(await pyta(1), true, "SEK-01 bez rezerwacji, nigdy liczony");
  assert.equal(await pyta(2), false, "WAZ-15 ma rezerwację");
  dostawa(1, 5, 0);
  assert.equal(await pyta(1), false, "część czeka w dostawie");
  db().prepare("UPDATE delivery_line SET ilosc_odlozona = 5, status = 'done'").run();
  assert.equal(await pyta(1), true, "rozłożona dostawa już nie przeszkadza");
});

/* ── Test adwersarialny: zero, które samo jest różnicą ─────────────────── */
test("zero z różnicą nie zdejmuje adresu, dopóki przeliczenie go nie potwierdzi", async () => {
  const m = login("magazynier", "Marek");
  // SEK-01 stoi tylko na B02-01-01, Subiekt widzi 10 sztuk
  let r = await policz(m, { twId: 1, ilosc: 0, lokalizacja: "B02-01-01" });
  assert.equal(r.json().przelicz, true, r.body);
  assert.equal(r.json().adresUsuniety ?? null, null, "prośba o przeliczenie, więc adresu jeszcze nie ruszamy");
  assert.deepEqual(zadaniaAdresu(1).filter((z) => z.status !== "cancelled"), []);
  const l = await app.inject({ method: "GET", url: "/api/liczenie/regal/B02-01-01", headers: m });
  const sek = (l.json().pozycje as Array<{ twId: number; przeliczTu: boolean }>).find((p) => p.twId === 1);
  assert.equal(sek?.przeliczTu, true, "towar zostaje na regale, żeby dało się go przeliczyć");
  r = await policz(m, { twId: 1, ilosc: 0, lokalizacja: "B02-01-01" });
  assert.equal(r.json().przelicz, false, r.body);
  assert.equal(r.json().adresUsuniety, "B02-01-01", "drugie zero potwierdza, więc adres schodzi");
});

test("przeliczenie z liczbą po wykonanym usunięciu przywraca adres, zanim import odświeży kartotekę", async () => {
  const m = login("magazynier", "Marek"), k = login("magazynier", "Kasia");
  towar(5, "DON-30", "A01-01-01 B02-01-01", 6);
  await policz(m, { twId: 5, ilosc: 0, lokalizacja: "B02-01-01" });
  const [z] = zadaniaAdresu(5);
  // Subiekt już zapisał, ale import kartoteki jeszcze nie przyszedł
  db().prepare("UPDATE sfera_queue SET status = 'done' WHERE id = ?").run(z.id);
  await policz(k, { twId: 5, ilosc: 2, lokalizacja: "B02-01-01" });
  const po = zadaniaAdresu(5);
  assert.equal(po.length, 2, "adres musi wrócić, choć sgt_towar jeszcze go pokazuje");
  assert.equal(nowaWartosc(po[1]), "A01-01-01 B02-01-01");
});

test("usunięcie w trakcie zapisu do Subiekta nie blokuje liczby", async () => {
  const m = login("magazynier", "Marek");
  towar(5, "DON-30", "A01-01-01 B02-01-01", 6);
  await policz(m, { twId: 5, ilosc: 0, lokalizacja: "B02-01-01" });
  const [z] = zadaniaAdresu(5);
  db().prepare("UPDATE sfera_queue SET status = 'processing' WHERE id = ?").run(z.id);
  const r = await policz(m, { twId: 5, ilosc: 2, lokalizacja: "B02-01-01" });
  assert.equal(r.statusCode, 200, r.body);
  const po = zadaniaAdresu(5);
  assert.equal(nowaWartosc(po.at(-1)!), "A01-01-01 B02-01-01", "dopisanie stoi w kolejce za usunięciem");
});

/* ── Towar znaleziony na regale dostaje ten adres (decyzja właściciela) ──── */
test("towar spoza regału: liczba dopisuje regał obok starych adresów, od razu", async () => {
  const m = login("magazynier", "Marek");
  towar(5, "DON-30", "A01-01-01", 6);
  const r = await policz(m, { twId: 5, ilosc: 2, lokalizacja: "c09-09-09" });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().adresDopisany, "C09-09-09", r.body);
  const z = zadaniaAdresu(5);
  assert.equal(z.length, 1);
  assert.equal(nowaWartosc(z[0]), "A01-01-01 C09-09-09", "stary adres zostaje, nowy na końcu");
  assert.ok(db().prepare("SELECT 1 FROM events WHERE type = 'location_set' AND tw_id = 5").get(), "ślad w dzienniku");
  const l = await app.inject({ method: "GET", url: "/api/liczenie/regal/C09-09-09", headers: m });
  assert.equal(l.json().pozycje.some((p: { twId: number }) => p.twId === 5), true, "regał już go pokazuje");
});

test("towar bez żadnego adresu dostaje regał jako jedyny adres", async () => {
  const m = login("magazynier", "Marek");
  const r = await policz(m, { twId: 3, ilosc: 7, lokalizacja: "C09-09-09" });
  assert.equal(r.json().adresDopisany, "C09-09-09", r.body);
  assert.equal(nowaWartosc(zadaniaAdresu(3)[0]), "C09-09-09");
});

test("dwa obce regały w jednej zmianie: drugi dopisuje się do pola z kolejki, nie gubi pierwszego", async () => {
  const m = login("magazynier", "Marek");
  towar(5, "DON-30", "A01-01-01", 6);
  await policz(m, { twId: 5, ilosc: 2, lokalizacja: "C09-09-09" });
  await policz(m, { twId: 5, ilosc: 1, lokalizacja: "D01-01-01" });
  const z = zadaniaAdresu(5);
  assert.deepEqual(z.map(nowaWartosc), ["A01-01-01 C09-09-09", "A01-01-01 C09-09-09 D01-01-01"]);
});

test("bez dopisania: zero, adres już w kartotece, przeliczenie tego regału, zły kształt kodu", async () => {
  const m = login("magazynier", "Marek");
  towar(5, "DON-30", "A01-01-01", 6);
  await policz(m, { twId: 5, ilosc: 0, lokalizacja: "C09-09-09" });
  await policz(m, { twId: 1, ilosc: 3, lokalizacja: "B02-01-01" });
  assert.equal(zadaniaAdresu(5).length + zadaniaAdresu(1).length, 0);
  await policz(m, { twId: 5, ilosc: 2, lokalizacja: "C09-09-09" });
  const r = await policz(m, { twId: 5, ilosc: 3, lokalizacja: "C09-09-09" });
  assert.equal(r.json().adresDopisany ?? null, null, "drugie liczenie tego regału nie ogłasza drugi raz");
  assert.equal(zadaniaAdresu(5).length, 1, "i nie kolejkuje drugi raz");
  const zly = await policz(m, { twId: 2, ilosc: 1, lokalizacja: "POLKA7" });
  assert.equal(zly.statusCode, 200, zly.body);
  assert.match(zly.json().adresNiedopisany, /kształtu adresu/);
  assert.equal(zadaniaAdresu(2).length, 0);
});

test("pełne pole adresów i zmiana w błędzie: liczba zapisana, regał niedopisany z powodem", async () => {
  const m = login("magazynier", "Marek");
  const pelne = Array.from({ length: 5 }, (_, i) => `A01-01-0${i + 1}`).join(" ");
  towar(5, "DON-30", pelne, 6);
  let r = await policz(m, { twId: 5, ilosc: 1, lokalizacja: "C09-09-09" });
  assert.equal(r.statusCode, 200, r.body);
  assert.match(r.json().adresNiedopisany, /pełne/);
  db().prepare("INSERT INTO sfera_queue(type, tw_id, payload, status, created_by) VALUES('set_location', 2, ?, 'error', 'Anna')")
    .run(JSON.stringify({ twId: 2, newValue: "A01-01-01 D01-01-01" }));
  r = await policz(m, { twId: 2, ilosc: 1, lokalizacja: "C09-09-09" });
  assert.match(r.json().adresNiedopisany, /błędzie/);
  assert.equal(zadaniaAdresu(2).length, 1, "cudze zadanie w błędzie zostaje samo");
});

test("COFNIJ i zero przy przeliczeniu odwołują dopisanie", async () => {
  const m = login("magazynier", "Marek");
  towar(5, "DON-30", "A01-01-01", 6);
  await policz(m, { twId: 5, ilosc: 2, lokalizacja: "C09-09-09" });
  const r = await cofnij(m, { twId: 5, lokalizacja: "C09-09-09" });
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual(zadaniaAdresu(5).map((z) => z.status), ["cancelled"]);

  await policz(m, { twId: 5, ilosc: 2, lokalizacja: "C09-09-09" });
  await policz(m, { twId: 5, ilosc: 0, lokalizacja: "C09-09-09" });
  assert.deepEqual(zadaniaAdresu(5).map((z) => z.status), ["cancelled", "cancelled"], "zero odwołuje, nie zdejmuje drugi raz");
  const slady = db().prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'liczenie_dopis_odwolany' AND tw_id = 5").get() as { n: number };
  assert.equal(Number(slady.n), 2, "każde odwołanie zostawia ślad w dzienniku");
});

test("COFNIJ po wykonanym dopisaniu zdejmuje regał z pola zapisanego przez dopisanie", async () => {
  const m = login("magazynier", "Marek");
  towar(5, "DON-30", "A01-01-01", 6);
  await policz(m, { twId: 5, ilosc: 2, lokalizacja: "C09-09-09" });
  db().prepare("UPDATE sfera_queue SET status = 'done' WHERE tw_id = 5").run();
  // import jeszcze nie przyszedł: kartoteka nie zna dopisanego regału
  const r = await cofnij(m, { twId: 5, lokalizacja: "C09-09-09" });
  assert.equal(r.statusCode, 200, r.body);
  const po = zadaniaAdresu(5);
  assert.equal(po.length, 2);
  assert.equal(nowaWartosc(po[1]), "A01-01-01");
  assert.ok(db().prepare("SELECT 1 FROM events WHERE type = 'location_removed' AND tw_id = 5").get());
});

test("dopisanie nie trafia do listy adresów zdjętych zerem w biurze", async () => {
  const m = login("magazynier", "Marek"), b = login("biuro", "Anna");
  towar(5, "DON-30", "A01-01-01", 6);
  await policz(m, { twId: 5, ilosc: 2, lokalizacja: "C09-09-09" });
  const r = await app.inject({ method: "GET", url: "/api/liczenie/usuniete-adresy", headers: b });
  assert.equal(r.json().adresy.length, 0, r.body);
});

/* ── Liczenie od skanu towaru, bez regału ─────────────────────────────────── */

test("towar bez regału: adresy do obejścia, regały tej zmiany i zlecenie, bez stanu", async () => {
  const m = login("magazynier", "Marek"), b = login("biuro", "Anna"), ola = login("magazynier", "Ola");
  towar(5, "DON-30", "A01-01-01 b02-01-01", 6);
  await policz(m, { twId: 5, ilosc: 4, lokalizacja: "B02-01-01" });
  let r = await app.inject({ method: "GET", url: "/api/liczenie/towar/5", headers: m });
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual(r.json(), {
    twId: 5, symbol: "DON-30", nazwa: "Towar DON-30", ean: "5905", unit: "szt.",
    adresy: ["A01-01-01", "B02-01-01"], wDostawie: false, zlecenie: false, liczoneRegaly: ["B02-01-01"],
  });
  for (const k of Object.keys(r.json())) assert.doesNotMatch(k, /stan|oczek|rez|^mag|^mgp/i, `towar nie zdradza stanu: ${k}`);

  await policz(m, { twId: 1, ilosc: 8 });
  const id = (await policz(m, { twId: 1, ilosc: 8 })).json().id;
  await app.inject({ method: "POST", url: `/api/liczenie/${id}/przelicz`, headers: b });
  assert.equal((await app.inject({ method: "GET", url: "/api/liczenie/towar/1", headers: ola })).json().zlecenie, true);
  assert.equal((await app.inject({ method: "GET", url: "/api/liczenie/towar/1", headers: m })).json().zlecenie, false,
    "Marek znalazł różnicę, więc przelicza ktoś inny");
  assert.equal((await app.inject({ method: "GET", url: "/api/liczenie/towar/999", headers: m })).statusCode, 400);
});

test("towar bez regału: liczba zastępuje części tej zmiany, a COFNIJ je przywraca", async () => {
  const m = login("magazynier", "Marek");
  towar(5, "DON-30", "A01-01-01 B02-01-01", 6);
  await policz(m, { twId: 5, ilosc: 4, lokalizacja: "B02-01-01" });
  let r = await policz(m, { twId: 5, ilosc: 6 });
  assert.equal(r.json().zgodne, true, "wszystkie sztuki ze wszystkich miejsc, porównane z całym stanem");
  assert.equal(r.json().czesciowe, false);
  assert.equal((db().prepare("SELECT COUNT(*) AS n FROM liczenie_czesc WHERE liczenie_id IS NULL").get() as { n: number }).n, 0,
    "część z B02 nie złoży się z późniejszą liczbą z A01");
  r = await policz(m, { twId: 5, ilosc: 2, lokalizacja: "A01-01-01" });
  assert.equal(r.json().czesciowe, true, "nowa część zaczyna nową sumę");
  assert.deepEqual(r.json().pozostaleAdresy, ["B02-01-01"]);

  db().prepare("DELETE FROM liczenie_czesc WHERE lokalizacja = 'A01-01-01'").run();
  r = await cofnij(m, { twId: 5 });
  assert.equal(r.json().cofnieto, "liczenie", r.body);
  assert.equal((db().prepare("SELECT COUNT(*) AS n FROM liczenie_czesc WHERE liczenie_id IS NULL AND lokalizacja = 'B02-01-01'").get() as { n: number }).n, 1,
    "po cofnięciu część z B02 znów czeka na resztę");
});

test("towar bez regału: zero nie zdejmuje adresów, a przeliczenie zostawia części otwarte", async () => {
  const m = login("magazynier", "Marek");
  towar(5, "DON-30", "A01-01-01 B02-01-01", 6);
  let r = await policz(m, { twId: 5, ilosc: 0 });
  assert.equal(r.json().przelicz, true, r.body);
  assert.equal(r.json().adresUsuniety, undefined);
  assert.equal(zadaniaAdresu(5).length, 0, "bez etykiety nie wiemy, które miejsce jest puste");
  await policz(m, { twId: 5, ilosc: 3, lokalizacja: "B02-01-01" });
  r = await policz(m, { twId: 5, ilosc: 5 });
  assert.equal(r.json().przelicz, false, "druga różnica idzie do biura");
  assert.equal((db().prepare("SELECT COUNT(*) AS n FROM liczenie_czesc WHERE liczenie_id IS NULL").get() as { n: number }).n, 0);
});

test("towar bez regału zamyka zlecenie biura bez numeru zadania", async () => {
  const m = login("magazynier", "Marek"), b = login("biuro", "Anna"), ola = login("magazynier", "Ola");
  await policz(m, { twId: 1, ilosc: 8 });
  const id = (await policz(m, { twId: 1, ilosc: 8 })).json().id;
  const zadanieId = (await app.inject({ method: "POST", url: `/api/liczenie/${id}/przelicz`, headers: b })).json().zadanie.id;
  db().prepare("UPDATE liczenie_cykliczne SET at = '2026-01-01T00:00:00.000Z'").run();
  const r = await policz(ola, { twId: 1, ilosc: 10 });
  assert.equal(r.json().zgodne, true, r.body);
  const z = db().prepare("SELECT status, przypisano_przez FROM zadanie_terenowe WHERE id=?").get(zadanieId) as Record<string, string>;
  assert.deepEqual({ ...z }, { status: "wykonane", przypisano_przez: "Ola" });
});

test("co już policzone: ta sama reguła co po skanie półki, bez stanów i bez śmieci w adresach", async () => {
  const m = login("magazynier", "Marek");
  towar(5, "DON-30", "A01-01-01 B02-01-01", 6);
  towar(6, "KOS-1", "B02-01-02", 3);
  towar(7, "SMIEC", "0", 3);
  towar(8, "STARY", "C03-01-01", 2);
  type Postep = { gotowe: number; wszystkich: number; regaly: Array<{ regal: string; gotowe: number; polki: Array<{ kod: string; policzone: number; towary: number; ostatnio: string | null }> }> };
  /* Skan półki i lista muszą mówić to samo, inaczej człowiek nie wie, której wierzyć. */
  const postep = async (): Promise<Postep> => {
    const r = await app.inject({ method: "GET", url: "/api/liczenie/postep", headers: m });
    assert.equal(r.statusCode, 200, r.body);
    assert.doesNotMatch(r.body, /stan|oczek|ilosc|rez/i, "liczenie zostaje ślepe");
    const w = r.json() as Postep;
    for (const p of w.regaly.flatMap((x) => x.polki)) {
      const l = (await app.inject({ method: "GET", url: `/api/liczenie/regal/${p.kod}`, headers: m })).json().pozycje as Array<{ policzonoTu: boolean }>;
      assert.deepEqual([p.policzone, p.towary], [l.filter((x) => x.policzonoTu).length, l.length], p.kod);
    }
    return w;
  };
  let w = await postep();
  assert.deepEqual([w.gotowe, w.wszystkich], [0, 5], "adres „0” nie jest półką");
  assert.deepEqual(w.regaly.map((x) => x.regal), ["A01", "B02", "C03"]);

  await policz(m, { twId: 6, ilosc: 3, lokalizacja: "B02-01-02" });
  await policz(m, { twId: 5, ilosc: 3, lokalizacja: "B02-01-01" });
  await policz(m, { twId: 8, ilosc: 2, lokalizacja: "C03-01-01" });
  const dawno = new Date(Date.now() - 200 * 86_400_000).toISOString();
  db().prepare("UPDATE liczenie_czesc SET at = ? WHERE tw_id = 8").run(dawno);
  db().prepare("UPDATE liczenie_cykliczne SET at = ? WHERE tw_id = 8").run(dawno);
  w = await postep();
  const b = w.regaly.find((x) => x.regal === "B02")!;
  assert.deepEqual([b.gotowe, b.polki.map((p) => [p.kod, p.policzone, p.towary])], [1, [["B02-01-01", 1, 2], ["B02-01-02", 1, 1]]]);
  assert.ok(b.polki[1].ostatnio);
  assert.equal(w.regaly.find((x) => x.regal === "C03")!.gotowe, 0, "sprzed pół roku znów do zrobienia");

  // różnica prosi o przeliczenie, więc towar na A01 nie jest gotowy
  assert.equal((await policz(m, { twId: 5, ilosc: 1, lokalizacja: "A01-01-01" })).json().przelicz, true);
  await policz(m, { twId: 2, ilosc: 4, lokalizacja: "A01-01-01" });
  w = await postep();
  assert.deepEqual(w.regaly.find((x) => x.regal === "A01")!.polki.map((p) => [p.policzone, p.towary]), [[1, 2], [0, 1]]);

  // zero zdejmuje adres, a towar znaleziony na obcej półce ją dopisuje, zanim odpowie Subiekt
  await policz(m, { twId: 1, ilosc: 10, lokalizacja: "D04-01-01" });
  await policz(m, { twId: 1, ilosc: 0, lokalizacja: "B02-01-01" });
  assert.ok((db().prepare("SELECT COUNT(*) AS n FROM sfera_queue WHERE type = 'set_location'").get() as { n: number }).n > 0);
  w = await postep();
  assert.ok(w.regaly.some((x) => x.regal === "D04"), "dopisana półka od razu na liście");
});
