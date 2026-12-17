import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { migrate } from "../db/db.js";
import {
  poprawKlasyfikacje, sklasyfikujRozmowy, wejscieDoPowtorki,
  type NadawcaKlasyfikacji, type OdpowiedzModelu,
} from "./copilot-klasyfikacja.js";
import { BladLimituCopilota } from "../adapters/copilot.js";
import {
  czescSprawy, ocenCzesc, porazkiNauki, porownaj, przebiegKlasyfikatora, raportKlasyfikatora,
  sprawyKlasyfikatora, wynikDoPliku, ZADANIE_ZESTAWU_KLASYFIKATORA, type WynikKlasyfikatora,
} from "./klasyfikator-zestaw.js";

/* ── Zestaw testowy klasyfikatora ────────────────────────────────────────────
   Pilnujemy tego, na czym stoi zaufanie do liczby: powtórka widzi to samo
   wejście co biuro, sprawdzian nie przecieka do porażek, przebieg niczego
   w biurze nie zmienia, a werdykt cofa poprawkę przy regresie i przeuczeniu. */

const schema = fs.readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8");
const KTO = { id: 1, name: "A. Lewandowska" };

function stanowisko() {
  const d = new DatabaseSync(":memory:");
  d.exec(schema);
  migrate(d);
  d.prepare("INSERT INTO channel_account(channel,external_account_id) VALUES ('allegro','k')").run();
  d.prepare("INSERT INTO app_user(user_id,login,name,role) VALUES (1,'ala','A. Lewandowska','biuro')").run();
  return d;
}

function wiadomosc(d: DatabaseSync, rozmowaId: number, tresc: string, kierunek: string, at: string): number {
  return Number(d.prepare(`INSERT INTO message
    (conversation_id,channel_account_id,external_message_id,direction,body,sent_at)
    VALUES (?,1,?,?,?,?)`).run(rozmowaId, `m-${Math.random()}`, kierunek, tresc, at).lastInsertRowid);
}

function rozmowa(d: DatabaseSync, tresc: string): number {
  const id = Number(d.prepare(`INSERT INTO conversation
    (channel_account_id,external_conversation_id,subject) VALUES (1,?,'zielony_ogrod')`)
    .run(`w-${Math.random()}`).lastInsertRowid);
  wiadomosc(d, id, tresc, "incoming", "2026-09-03T08:00:00Z");
  return id;
}

const odpowiedz = (kategoria: string, model = "claude-opus-5"): OdpowiedzModelu => ({
  surowa: {
    kategoria, dodatkowe: [], akcja: "HUMAN_REVIEW", wymagaCzlowieka: false, prosiOCzlowieka: false,
    brakDanychZamowienia: false, brakDanychProduktu: false, pewnosc: "wysoka",
    powodInne: kategoria === "OTHER" ? "poza_slownikiem" : null, uzasadnienie: "krótko",
  },
  model, promptWersja: "k5", ms: 100, zuzycie: { wej: 900, wyj: 100, cacheZapis: 0, cacheOdczyt: 0 },
});
const stale = (kategoria: string): NadawcaKlasyfikacji => async () => odpowiedz(kategoria);

/** Rozmowa rozpoznana przez biuro i oznaczona przez agenta. */
async function oznaczona(d: DatabaseSync, tresc: string, model: string, czlowiek: string): Promise<number> {
  const id = rozmowa(d, tresc);
  await sklasyfikujRozmowy(d, [id], KTO, stale(model));
  poprawKlasyfikacje(d, id, czlowiek, null, KTO);
  return id;
}

test("powtórka składa to samo wejście co biuro, także gdy agent już odpowiedział", async () => {
  const d = stanowisko();
  const id = await oznaczona(d, "Gdzie jest moja paczka?", "OTHER", "ORDER_STATUS");
  wiadomosc(d, id, "Paczka wyszła wczoraj.", "outgoing", "2026-09-03T10:00:00Z");

  const [s] = sprawyKlasyfikatora(d, { ziarno: "t", limit: 10 });
  const w = wejscieDoPowtorki(d, s!.messageId);
  assert.equal(w!.skrot, s!.skrotBiura, "odpowiedź agenta z później nie wchodzi do wejścia");
  assert.ok(!String(w!.tresc).includes("wyszła wczoraj"));
});

test("część sprawy jest stała dla ziarna, a sprawdzian dostaje około jednej trzeciej", () => {
  const czesci = Array.from({ length: 3000 }, (_, i) => czescSprawy(i, "wertis"));
  const udzial = czesci.filter((c) => c === "sprawdzian").length / czesci.length;
  assert.ok(udzial > 0.3 && udzial < 0.37, `udział sprawdzianu ${udzial}`);
  assert.equal(czescSprawy(42, "wertis"), czescSprawy(42, "wertis"));
});

test("przebieg liczy trafność, pisze księgę jako eval i nie dotyka decyzji biura", async () => {
  const d = stanowisko();
  for (let i = 0; i < 6; i++) await oznaczona(d, `Pytanie ${i} o paczkę`, "OTHER", "ORDER_STATUS");
  const decyzjeIle = () => (d.prepare("SELECT COUNT(*) n FROM decyzja_klasyfikacji").get() as { n: number }).n;
  const zdarzeniaIle = () => (d.prepare("SELECT COUNT(*) n FROM events").get() as { n: number }).n;
  const przed = { decyzje: decyzjeIle(), zdarzenia: zdarzeniaIle() };

  const sprawy = sprawyKlasyfikatora(d, { ziarno: "t", limit: 100 });
  assert.equal(sprawy.length, 6);
  let n = 0;
  const p = await przebiegKlasyfikatora(d, sprawy, {
    nadaj: async () => odpowiedz(n++ % 2 ? "ORDER_STATUS" : "OTHER"), powtorzen: 2, rownolegle: 1,
  });
  assert.equal(decyzjeIle(), przed.decyzje, "zestaw nie zapisuje decyzji");
  assert.equal(zdarzeniaIle(), przed.zdarzenia, "zestaw nie pisze dziennika biura");

  const ksiega = d.prepare("SELECT zadanie, zrodlo FROM copilot_wywolanie WHERE zadanie=?")
    .all(ZADANIE_ZESTAWU_KLASYFIKATORA) as Array<{ zrodlo: string }>;
  assert.equal(ksiega.length, 12);
  assert.ok(ksiega.every((k) => k.zrodlo === "eval"), "pomiar biura pomija eval");

  const w = wynikDoPliku(p, { wariant: { model: "m", wysilek: "low", wersja: "k5" }, ziarno: "t",
    powtorzen: 2, at: new Date() });
  const oceny = [ocenCzesc(w, "nauka"), ocenCzesc(w, "sprawdzian")];
  assert.equal(oceny.reduce((s, o) => s + (o.trafnosc?.n ?? 0), 0), 12);
  assert.equal(oceny.reduce((s, o) => s + (o.trafnosc?.k ?? 0), 0), 6, "co druga odpowiedź trafia");
  assert.ok(!JSON.stringify(w).includes("Pytanie"), "plik wyniku nie niesie treści");
  assert.match(raportKlasyfikatora(w), /nauka/);
});

test("limit dostawcy zatrzymuje przebieg zamiast płacić za kolejne odmowy", async () => {
  const d = stanowisko();
  for (let i = 0; i < 3; i++) await oznaczona(d, `Pytanie ${i}`, "OTHER", "ORDER_STATUS");
  let wywolan = 0;
  const p = await przebiegKlasyfikatora(d, sprawyKlasyfikatora(d, { ziarno: "t", limit: 10 }), {
    nadaj: async () => { wywolan++; throw new BladLimituCopilota("limit", 60_000); },
    powtorzen: 3, rownolegle: 1,
  });
  assert.equal(wywolan, 1);
  assert.match(p.przerwano!, /limit/);
});

test("porażki niosą wyłącznie naukę, nigdy sprawdzian", async () => {
  const d = stanowisko();
  for (let i = 0; i < 12; i++) await oznaczona(d, `Sprawa numer ${i}`, "OTHER", "ORDER_STATUS");
  const sprawy = sprawyKlasyfikatora(d, { ziarno: "t", limit: 100 });
  assert.ok(sprawy.some((s) => s.czesc === "sprawdzian") && sprawy.some((s) => s.czesc === "nauka"));
  const p = await przebiegKlasyfikatora(d, sprawy, { nadaj: stale("OTHER"), powtorzen: 1 });
  const plik = porazkiNauki(p);
  for (const s of sprawy) {
    assert.equal(plik.includes(`Wiadomość ${s.messageId}:`), s.czesc === "nauka");
  }
});

/** Syntetyczny wynik: `trafne[i]` mówi, ile z trzech powtórek sprawy i trafia. */
function wynik(trafne: number[], ziarno = "t", usd = 1): WynikKlasyfikatora {
  return {
    wariant: { model: "m", wysilek: "low", wersja: "k5" }, ziarno, powtorzen: 3, at: "", usd,
    msMediana: null, przerwano: null,
    sprawy: trafne.map((t, i) => ({
      messageId: i, czesc: i % 2 ? "sprawdzian" : "nauka", czlowiek: "A", modelBiura: "B",
      wejscieInne: false, pominieta: null,
      odpowiedzi: [0, 1, 2].map((r) => (r < t ? "A" : "B")),
    })),
  };
}

test("werdykt: poprawa obu części zostaje, sama nauka to przeuczenie, spadek to regres", () => {
  const baza = wynik(Array.from({ length: 40 }, () => 1));
  assert.equal(porownaj(baza, wynik(Array.from({ length: 40 }, () => 3))).werdykt, "zostaw");
  assert.equal(porownaj(baza, wynik(Array.from({ length: 40 }, (_, i) => (i % 2 ? 1 : 3)))).werdykt,
    "przeuczenie");
  assert.equal(porownaj(baza, wynik(Array.from({ length: 40 }, (_, i) => (i % 2 ? 0 : 3)))).werdykt,
    "regres", "zysk w nauce nie kupuje straty w sprawdzianie");
  assert.equal(porownaj(baza, wynik(Array.from({ length: 40 }, (_, i) => (i % 4 < 2 ? 2 : 0)))).werdykt,
    "szum");
  assert.throws(() => porownaj(baza, wynik([1, 1], "inne")), /ziarna/);
});
