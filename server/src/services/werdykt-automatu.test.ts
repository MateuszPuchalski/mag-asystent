import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { migrate } from "../db/db.js";
import { wydajWerdykt } from "./reklamacja-werdykt.js";
import { szczegolReklamacji } from "./reklamacja-szczegol.js";
import {
  NISKA_KWOTA_GROSZE, REGULY_WERSJA, SUFIT_GROSZE, ZNANA_WADA_UZNANYCH,
  propozycjaZFaktow, pomylkaPotwierdzona, wersjaRegul, zgodnoscAutomatu,
} from "./werdykt-automatu.js";

/* Ten plik pilnuje trzech rzeczy: automat w cieniu nigdy nie odmawia, każde
   kryterium uznania stoi na fakcie z bazy, a pomiar liczy werdykt człowieka
   wobec propozycji zamrożonej w chwili decyzji. */

type Fakty = Parameters<typeof propozycjaZFaktow>[0];

const fakty = (n: {
  oczekiwanie?: string | null; kwota?: number | null; oczekiwanaKwota?: number | null;
  powodTyp?: string | null; temat?: string | null; opis?: string | null;
  zdjecie?: boolean; uznanych?: number; odrzuconych?: number; czat?: string[];
} = {}): Fakty => ({
  reklamacja: {
    oczekiwanie: n.oczekiwanie === undefined ? "REFUND" : n.oczekiwanie,
    oczekiwanaKwotaGrosze: n.oczekiwanaKwota ?? null,
    kwotaGrosze: n.kwota === undefined ? 120_00 : n.kwota,
    powodTyp: n.powodTyp ?? "DEFECT_FOUND_DURING_USE",
    temat: n.temat ?? null, opis: n.opis ?? null, powodOpis: null,
  } as Fakty["reklamacja"],
  czat: (n.czat ?? []).map((tresc) => ({ autorRola: "BUYER", tresc, zalaczniki: [] })) as unknown as Fakty["czat"],
  zalaczniki: (n.zdjecie ? [{ podglad: true }] : []) as unknown as Fakty["zalaczniki"],
  historia: {
    towar: n.uznanych === undefined ? null
      : { ile: n.uznanych + (n.odrzuconych ?? 0), uznanych: n.uznanych, odrzuconych: n.odrzuconych ?? 0 },
    klient: null,
  },
});

test("bez kryterium sprawa idzie do człowieka, nigdy do odmowy", () => {
  const p = propozycjaZFaktow(fakty(), false);
  assert.equal(p.werdykt, null);
  assert.equal(p.kryterium, null);
  assert.equal(p.wersja, REGULY_WERSJA);
});

test("nasza pomyłka potwierdzona w bazie daje uznanie wg oczekiwania klienta", () => {
  assert.deepEqual(propozycjaZFaktow(fakty({ oczekiwanie: "EXCHANGE" }), true),
    { werdykt: "ACCEPTED_EXCHANGE", kryterium: "pomylka", kwotaGrosze: null,
      powod: "Uznanie: nasza pomyłka w wysyłce.", wersja: REGULY_WERSJA });
});

test("szkoda w transporcie wymaga zdjęcia", () => {
  const bez = propozycjaZFaktow(fakty({ powodTyp: "TRANSPORT" }), false);
  assert.equal(bez.kryterium, null);
  const ze = propozycjaZFaktow(fakty({ temat: "PRODUCT_AND_PARCEL_DAMAGED_IN_TRANSIT", zdjecie: true }), false);
  assert.equal(ze.kryterium, "transport");
  assert.equal(ze.werdykt, "ACCEPTED_REFUND");
});

test("niska kwota: do progu uznanie, grosz wyżej już nie", () => {
  assert.equal(propozycjaZFaktow(fakty({ kwota: NISKA_KWOTA_GROSZE }), false).kryterium, "niska_kwota");
  assert.equal(propozycjaZFaktow(fakty({ kwota: NISKA_KWOTA_GROSZE + 1 }), false).kryterium, null);
});

test("znana wada: dość uznań i więcej uznań niż odmów", () => {
  assert.equal(propozycjaZFaktow(fakty({ uznanych: ZNANA_WADA_UZNANYCH }), false).kryterium, "znana_wada");
  assert.equal(propozycjaZFaktow(fakty({ uznanych: ZNANA_WADA_UZNANYCH - 1 }), false).kryterium, null);
  assert.equal(propozycjaZFaktow(fakty({ uznanych: ZNANA_WADA_UZNANYCH, odrzuconych: ZNANA_WADA_UZNANYCH }), false)
    .kryterium, null);
});

test("hamulce przed kryterium: sufit kwoty, brak kwoty, brak oczekiwania, groźba", () => {
  const przypadki: Array<[Fakty, RegExp]> = [
    [fakty({ kwota: SUFIT_GROSZE + 1 }), /progu/],
    [fakty({ kwota: null }), /kwoty/],
    [fakty({ oczekiwanie: null }), /oczekuje/],
    [fakty({ oczekiwanie: "PARTIAL_REFUND" }), /bez kwoty/],
    [fakty({ czat: ["Jak nie oddacie, idę do sądu"] }), /sądzie/],
    [fakty({ opis: "Zgłoszę to do UOKiK" }), /sądzie/],
  ];
  for (const [f, powod] of przypadki) {
    const p = propozycjaZFaktow(f, true);
    assert.equal(p.werdykt, null, `miało iść do człowieka: ${powod}`);
    assert.match(p.powod, powod);
  }
});

test("słowo z „sąd” w środku innego nie jest groźbą", () => {
  assert.equal(propozycjaZFaktow(fakty({ czat: ["Posadzka się porysowała"] }), true).kryterium, "pomylka");
});

test("częściowy zwrot niesie kwotę klienta", () => {
  const p = propozycjaZFaktow(fakty({ oczekiwanie: "PARTIAL_REFUND", oczekiwanaKwota: 30_00, kwota: 30_00 }), false);
  assert.equal(p.werdykt, "ACCEPTED_PARTIAL_REFUND");
  assert.equal(p.kwotaGrosze, 30_00);
});

/* ── Baza: pomyłka, szczegół i pomiar ──────────────────────────────────── */

const schema = fs.readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8");

function baza() {
  const d = new DatabaseSync(":memory:");
  d.exec(schema);
  migrate(d);
  d.prepare("INSERT INTO app_user(user_id,login,name,role) VALUES (1,'ala','A. Lewandowska','biuro')").run();
  const konto = Number(d.prepare(
    "INSERT INTO channel_account(channel,external_account_id) VALUES ('allegro','seller-a')").run().lastInsertRowid);
  return { d, konto };
}

function sprawa(d: DatabaseSync, konto: number, ext: string, kwota: number | null = 40_00) {
  return Number(d.prepare(`INSERT INTO reklamacja_klienta(channel_account_id,external_id,
      reference_number,order_id,offer_id,status_allegro,oczekiwanie,oczekiwana_kwota_grosze,ilosc,
      czat_aktywny,wiadomosci_ile,decyzja_do,otwarto_at,synced_at)
    VALUES (?,?,'1/2026','zam-1','of-1','CLAIM_SUBMITTED','REFUND',?,1,1,0,
      '2026-12-30T10:00:00Z','2026-12-20T10:00:00Z','2026-12-20T10:00:00Z')`)
    .run(konto, ext, kwota).lastInsertRowid);
}

test("pomyłka bez „co dostał” nie jest potwierdzeniem", () => {
  const { d, konto } = baza();
  assert.equal(pomylkaPotwierdzona(d, "zam-1"), false);
  d.prepare(`INSERT INTO pomylka_wysylki(zgloszono,login,konto,zamowienie,zrodlo,utworzono_at,zmieniono_at)
    VALUES ('2026-12-20','kupujacy',?,'zam-1','recznie','2026-12-20T10:00:00Z','2026-12-20T10:00:00Z')`).run(konto);
  assert.equal(pomylkaPotwierdzona(d, "zam-1"), false);
  d.prepare("UPDATE pomylka_wysylki SET co_dostal='inna kosiarka'").run();
  assert.equal(pomylkaPotwierdzona(d, "zam-1"), true);
  assert.equal(pomylkaPotwierdzona(d, null), false);
});

test("szczegół sprawy niesie propozycję i niczego nie zapisuje", () => {
  const { d, konto } = baza();
  const id = sprawa(d, konto, "i-1");
  const przed = (d.prepare("SELECT count(*) n FROM events").get() as { n: number }).n;
  const s = szczegolReklamacji(d, id);
  assert.equal(s.automat.kryterium, "niska_kwota");
  assert.equal(s.automat.werdykt, "ACCEPTED_REFUND");
  assert.equal((d.prepare("SELECT count(*) n FROM events").get() as { n: number }).n, przed);
});

test("pomiar: werdykt człowieka wobec propozycji z chwili decyzji, osobno dla kryterium", async () => {
  const { d, konto } = baza();
  const wyslij = async () => {};
  const zgodna = sprawa(d, konto, "i-1");
  const odrzucona = sprawa(d, konto, "i-2");
  const doCzlowieka = sprawa(d, konto, "i-3", 900_00);
  const kto = { id: 1, name: "A. Lewandowska" };
  await wydajWerdykt(d, zgodna, { werdykt: "ACCEPTED_REFUND", wiadomosc: "Zwracamy." }, kto, wyslij);
  await wydajWerdykt(d, odrzucona, { werdykt: "REJECTED_OTHER", wiadomosc: "Nie." }, kto, wyslij);
  await wydajWerdykt(d, doCzlowieka, { werdykt: "ACCEPTED_EXCHANGE", wiadomosc: "Wymieniamy." }, kto, wyslij);

  assert.deepEqual(zgodnoscAutomatu(d, "2026-01-01T00:00:00Z"), [
    { kryterium: "niska_kwota", spraw: 2, zgodnych: 1, uznanychInaczej: 0, odrzuconych: 1 },
    { kryterium: null, spraw: 1, zgodnych: 0, uznanychInaczej: 1, odrzuconych: 0 },
  ]);
  assert.deepEqual(zgodnoscAutomatu(d, "2999-01-01T00:00:00Z"), []);
});

test("progi ustawia właściciel, a inny próg to inna wersja reguł", () => {
  /* Pomiar nie może mieszać propozycji sprzed zmiany progu i po niej. */
  const progi = { sufitGrosze: 200_00, niskaKwotaGrosze: 80_00, znanaWadaUznanych: 2 };
  const p = propozycjaZFaktow(fakty({ kwota: 80_00 }), false, progi);
  assert.equal(p.kryterium, "niska_kwota");
  assert.equal(p.wersja, "r1:8000/20000/2");
  assert.match(propozycjaZFaktow(fakty({ kwota: 200_01 }), false, progi).powod, /progu/);
  assert.equal(propozycjaZFaktow(fakty({ uznanych: 2 }), false, progi).kryterium, "znana_wada");
  assert.equal(wersjaRegul({ sufitGrosze: SUFIT_GROSZE, niskaKwotaGrosze: NISKA_KWOTA_GROSZE,
    znanaWadaUznanych: ZNANA_WADA_UZNANYCH }), REGULY_WERSJA);
});
