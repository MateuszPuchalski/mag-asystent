import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { migrate } from "../db/db.js";
import { BladReklamacji, ReklamacjaConflict } from "./reklamacja-zapis.js";
import { listaReklamacji } from "./reklamacje.js";
import { szczegolReklamacji } from "./reklamacja-szczegol.js";
import {
  numeryZTekstu, sledzPaczki, uzgodnijPaczke, wpiszNumerPaczki, wykryjNumery,
} from "./reklamacja-paczka.js";

/* Ten plik pilnuje paczki, którą klient odsyła w reklamacji: że numer nadania
   rozpoznaje się z wiadomości bez telefonu i numerów sprawy; że zapis
   człowieka sprawdza wersję sprawy; że dziennik nie niesie numeru przesyłki;
   że ticker pyta tylko o to, co ma sens; i że sygnały liczą się przy odczycie.
   Allegro jest zawsze atrapą. */

const schema = fs.readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8");
const KTO = { id: 1, name: "A. Lewandowska" };
const DZIEN = 86_400_000;

function sprawa() {
  const d = new DatabaseSync(":memory:");
  d.exec(schema);
  migrate(d);
  d.prepare("INSERT INTO app_user(user_id,login,name,role) VALUES (1,'ala','A. Lewandowska','biuro')").run();
  const konto = Number(d.prepare(
    "INSERT INTO channel_account(channel,external_account_id) VALUES ('allegro','seller-a')").run().lastInsertRowid);
  const id = Number(d.prepare(`INSERT INTO reklamacja_klienta(channel_account_id,external_id,reference_number,
      order_id,status_allegro,czat_aktywny,decyzja_do,otwarto_at,synced_at)
    VALUES (?,'a1b2c3d4-0000-1111-2222-123456789012','123/2026','ord-1','CLAIM_SUBMITTED',1,
      '2126-09-20T10:00:00Z','2026-09-06T10:00:00Z','2026-09-07T10:00:00Z')`).run(konto).lastInsertRowid);
  return { d, id };
}

const wiadomosc = (d: DatabaseSync, id: number, ext: string, rola: string, tresc: string, at: string) =>
  d.prepare(`INSERT INTO reklamacja_wiadomosc(reklamacja_id,external_id,autor_rola,tresc,utworzono_at)
    VALUES (?,?,?,?,?)`).run(id, ext, rola, tresc, at);

const paczka = (d: DatabaseSync, id: number) =>
  ({ ...(d.prepare("SELECT * FROM reklamacja_paczka WHERE reklamacja_id = ?").get(id) as Record<string, unknown>) });

const wersja = (d: DatabaseSync, id: number) =>
  Number((d.prepare("SELECT wersja FROM reklamacja_klienta WHERE id = ?").get(id) as { wersja: number }).wersja);

const zdarzenia = (d: DatabaseSync, prefiks: string) => (d.prepare(
  "SELECT type, user_id, payload FROM events WHERE type LIKE ? ORDER BY id").all(`${prefiks}%`) as
  Array<{ type: string; user_id: string; payload: string | null }>)
  .map((z): Record<string, unknown> => ({ type: z.type, user: z.user_id, ...(JSON.parse(z.payload ?? "{}") as Record<string, unknown>) }));

/* ── Rozpoznanie numeru ─────────────────────────────────────────────────── */

test("numer nadania: InPost, Poczta, DPD i nieznany wzór bez przewoźnika", () => {
  assert.deepEqual(numeryZTekstu("Nadałem paczkę, numer 620123456789012345678901."),
    [{ waybill: "620123456789012345678901", przewoznik: "INPOST" }]);
  assert.deepEqual(numeryZTekstu("nr 6201 2345 6789 0123 4567 8901 — paczkomat"),
    [{ waybill: "620123456789012345678901", przewoznik: "INPOST" }], "grupy cyfr skleja się dla InPostu");
  assert.deepEqual(numeryZTekstu("Poczta: 00659007734100123456"),
    [{ waybill: "00659007734100123456", przewoznik: "POCZTA_POLSKA" }]);
  assert.deepEqual(numeryZTekstu("wysłane rr123456789pl priorytet"),
    [{ waybill: "RR123456789PL", przewoznik: "POCZTA_POLSKA" }]);
  assert.deepEqual(numeryZTekstu("DPD 1234567890123U jutro"),
    [{ waybill: "1234567890123U", przewoznik: "DPD" }]);
  assert.deepEqual(numeryZTekstu("GLS 12345678901"), [{ waybill: "12345678901", przewoznik: null }]);
});

test("numer nadania: telefon, konto i numery tej sprawy nie są numerem", () => {
  assert.deepEqual(numeryZTekstu("Proszę dzwonić 600123456 albo 600 123 456"), []);
  assert.deepEqual(numeryZTekstu("tel. +48600123456 lub 48600123456"), []);
  assert.deepEqual(numeryZTekstu("konto PL61 1090 1014 0000 0712 1981 2874 oraz 61109010140000071219812874"), []);
  assert.deepEqual(numeryZTekstu("reklamacja a1b2c3d4-0000-1111-2222-123456789012", ["a1b2c3d4-0000-1111-2222-123456789012"]), []);
  /* Kilka numerów — kolejność wystąpienia, bez powtórzeń. */
  assert.deepEqual(numeryZTekstu("najpierw 1234567890, potem RR123456789PL i znów 1234567890").map((n) => n.waybill),
    ["1234567890", "RR123456789PL"]);
});

/* ── Zapis człowieka ────────────────────────────────────────────────────── */

test("uzgodnienie: wersja sprawy pilnuje, zmiana adresata zostawia numer, ten sam adresat to nic", () => {
  const { d, id } = sprawa();
  assert.throws(() => uzgodnijPaczke(d, id, { dokad: "na_ksiezyc", wersja: 1 }, KTO), BladReklamacji);
  assert.throws(() => uzgodnijPaczke(d, id, { dokad: "serwis", wersja: undefined }, KTO), /wersji/);
  assert.throws(() => uzgodnijPaczke(d, id, { dokad: "serwis", wersja: 7 }, KTO), ReklamacjaConflict);

  const s = uzgodnijPaczke(d, id, { dokad: "serwis", wersja: 1 }, KTO);
  assert.equal(s.paczka?.dokad, "serwis");
  assert.equal(s.paczka?.uzgodnil, "A. Lewandowska");
  assert.equal(s.paczka?.dniBezNumeru, 0);
  assert.equal(s.reklamacja.wersja, 2);

  uzgodnijPaczke(d, id, { dokad: "serwis", wersja: 2 }, KTO);
  assert.equal(wersja(d, id), 2, "ten sam adresat nie podbija wersji");

  wpiszNumerPaczki(d, id, { waybill: "620123456789012345678901", przewoznik: "INPOST", wersja: 2 }, KTO);
  const po = uzgodnijPaczke(d, id, { dokad: "producent", wersja: 3 }, KTO);
  assert.equal(po.paczka?.dokad, "producent");
  assert.equal(po.paczka?.waybill, "620123456789012345678901", "zmiana adresata nie kasuje numeru");
  assert.deepEqual(zdarzenia(d, "reklamacja_paczka_uzgodniona").map((z) => z.dokad), ["serwis", "producent"]);
});

test("numer ręką: wymaga uzgodnienia, zeruje stan przy zmianie i nie idzie do dziennika", () => {
  const { d, id } = sprawa();
  assert.throws(() => wpiszNumerPaczki(d, id, { waybill: "123", przewoznik: "DPD", wersja: 1 }, KTO), /Najpierw uzgodnij/);
  uzgodnijPaczke(d, id, { dokad: "do_nas", wersja: 1 }, KTO);
  assert.throws(() => wpiszNumerPaczki(d, id, { waybill: "123", przewoznik: "", wersja: 2 }, KTO), /przewoźnika/);
  assert.throws(() => wpiszNumerPaczki(d, id, { waybill: "123", przewoznik: "DPD", wersja: 1 }, KTO), ReklamacjaConflict);

  wpiszNumerPaczki(d, id, { waybill: "1234567890123U", przewoznik: "DPD", wersja: 2 }, KTO);
  d.prepare("UPDATE reklamacja_paczka SET status='DELIVERED', dostarczono_at='2026-09-10T10:00:00Z', sprawdzono_at='x'").run();
  wpiszNumerPaczki(d, id, { waybill: "1234567890123U", przewoznik: "DPD", wersja: 3 }, KTO);
  assert.equal(paczka(d, id).status, "DELIVERED", "ten sam numer to nic");
  assert.equal(wersja(d, id), 3);

  const s = wpiszNumerPaczki(d, id, { waybill: "RR123456789PL", przewoznik: "POCZTA_POLSKA", wersja: 3 }, KTO);
  assert.equal(s.paczka?.zrodlo, "recznie");
  assert.equal(s.paczka?.status, null);
  assert.equal(s.paczka?.dostarczonoAt, null);
  assert.equal(s.paczka?.sprawdzonoAt, null);
  assert.equal(s.paczka?.dniBezNumeru, null);
  const dziennik = JSON.stringify(d.prepare("SELECT payload FROM events").all());
  assert.ok(!dziennik.includes("RR123456789PL") && !dziennik.includes("1234567890123U"), "numer przesyłki nie trafia do dziennika");
});

/* ── Automat ────────────────────────────────────────────────────────────── */

test("wykrycie: najnowsza wiadomość kupującego po uzgodnieniu, bez numerów sprawy i bez sprzedawcy", () => {
  const { d, id } = sprawa();
  uzgodnijPaczke(d, id, { dokad: "do_nas", wersja: 1 }, KTO);
  d.prepare("UPDATE reklamacja_paczka SET uzgodniono_at='2026-09-08T10:00:00.000Z'").run();
  wiadomosc(d, id, "w-1", "BUYER", "Stary numer 620000000000000000000001", "2026-09-07T10:00:00Z");
  wiadomosc(d, id, "w-2", "SELLER", "Prosimy o numer, np. 620000000000000000000002", "2026-09-08T11:00:00Z");
  wiadomosc(d, id, "w-3", "BUYER", "Dzwońcie 600123456, reklamacja 123/2026", "2026-09-09T09:00:00Z");
  assert.equal(wykryjNumery(d, new Date("2026-09-09T12:00:00Z")), 0);

  wiadomosc(d, id, "w-4", "BUYER", "Wysłałem: 620000000000000000000004 tel 600123456", "2026-09-09T10:00:00Z");
  wiadomosc(d, id, "w-5", "BUYER", "Dziękuję", "2026-09-09T11:00:00Z");
  assert.equal(wykryjNumery(d, new Date("2026-09-09T12:00:00Z")), 1);
  const p = paczka(d, id);
  assert.equal(p.waybill, "620000000000000000000004");
  assert.equal(p.przewoznik, "INPOST");
  assert.equal(p.zrodlo, "wiadomosc");
  assert.equal(p.numer_at, "2026-09-09T12:00:00.000Z");
  assert.equal(wersja(d, id), 2, "automat nie podbija wersji sprawy");
  assert.deepEqual(zdarzenia(d, "reklamacja_paczka_wykryta"),
    [{ type: "reklamacja_paczka_wykryta", user: "automat", id, przewoznik: "INPOST" }]);

  /* Numer już jest — kolejna wiadomość go nie nadpisuje. */
  wiadomosc(d, id, "w-6", "BUYER", "inny 620000000000000000000006", "2026-09-09T13:00:00Z");
  assert.equal(wykryjNumery(d, new Date("2026-09-09T14:00:00Z")), 0);
  assert.equal(paczka(d, id).waybill, "620000000000000000000004");
});

test("śledzenie: doręczenie raz, OTHER i stare numery nie są pytane, bez przewoźnika też nie", async () => {
  const { d, id } = sprawa();
  uzgodnijPaczke(d, id, { dokad: "do_nas", wersja: 1 }, KTO);
  const teraz = new Date("2026-09-20T12:00:00Z");
  const pytania: string[] = [];
  const odpowiedz = { waybills: [{ waybill: "620000000000000000000004", trackingDetails: { statuses: [
    { code: "IN_TRANSIT", occurredAt: "2026-09-18T08:00:00Z" },
    { code: "DELIVERED", occurredAt: "2026-09-19T10:00:00Z" },
  ] } }] };
  const query = async (url: string) => { pytania.push(url); return odpowiedz; };

  /* Numer bez przewoźnika — tracking nie ma kogo pytać. */
  d.prepare(`UPDATE reklamacja_paczka SET waybill='620000000000000000000004', przewoznik=NULL,
    numer_at='2026-09-18T00:00:00Z'`).run();
  assert.deepEqual(await sledzPaczki(d, { query, apiUrl: "https://api", teraz: () => teraz }), { wykryte: 0, doreczone: 0 });
  d.prepare("UPDATE reklamacja_paczka SET przewoznik='OTHER'").run();
  await sledzPaczki(d, { query, apiUrl: "https://api", teraz: () => teraz });
  d.prepare("UPDATE reklamacja_paczka SET przewoznik='INPOST', numer_at='2026-08-01T00:00:00Z'").run();
  await sledzPaczki(d, { query, apiUrl: "https://api", teraz: () => teraz });
  assert.equal(pytania.length, 0, "bez przewoźnika, OTHER i po trzydziestu dniach nie pytamy");

  d.prepare("UPDATE reklamacja_paczka SET numer_at='2026-09-18T00:00:00Z'").run();
  assert.deepEqual(await sledzPaczki(d, { query, apiUrl: "https://api", teraz: () => teraz }), { wykryte: 0, doreczone: 1 });
  assert.equal(pytania.length, 1);
  assert.match(pytania[0]!, /carriers\/INPOST\/tracking/);
  const p = paczka(d, id);
  assert.equal(p.status, "DELIVERED");
  assert.equal(p.dostarczono_at, "2026-09-19T10:00:00Z");
  assert.equal(p.sprawdzono_at, teraz.toISOString());

  /* Doręczona nie jest pytana drugi raz. */
  await sledzPaczki(d, { query, apiUrl: "https://api", teraz: () => teraz });
  assert.equal(pytania.length, 1);
  assert.deepEqual(zdarzenia(d, "reklamacja_paczka_doreczona").map((z) => z.user), ["automat"]);
});

/* ── Odczyt ─────────────────────────────────────────────────────────────── */

test("sygnały paczki liczą się przy odczycie, bez zapisu", () => {
  const { d, id } = sprawa();
  const sygnalyPaczki = (teraz: number) => listaReklamacji(d, teraz, null)[0]!.sygnaly
    .filter((s) => s.startsWith("paczka_"));
  assert.deepEqual(sygnalyPaczki(Date.now()), [], "bez uzgodnienia paczka milczy");

  uzgodnijPaczke(d, id, { dokad: "do_nas", wersja: 1 }, KTO);
  const at = Date.parse(paczka(d, id).uzgodniono_at as string);
  const zdarzen = () => (d.prepare("SELECT count(*) n FROM events").get() as { n: number }).n;
  const przed = zdarzen();
  assert.deepEqual(sygnalyPaczki(at + 5 * DZIEN), [], "pięć dni to jeszcze nie „ponad pięć”");
  assert.deepEqual(sygnalyPaczki(at + 5 * DZIEN + 1), ["paczka_bez_numeru"]);
  assert.equal(szczegolReklamacji(d, id, at + 6.5 * DZIEN).paczka?.dniBezNumeru, 6);
  assert.equal(zdarzen(), przed, "odczyt nie zapisuje");

  d.prepare("UPDATE reklamacja_paczka SET waybill='12345678901', przewoznik=NULL").run();
  assert.deepEqual(sygnalyPaczki(at + 7 * DZIEN), ["paczka_bez_przewoznika"]);
  assert.equal(szczegolReklamacji(d, id, at + 7 * DZIEN).paczka?.dniBezNumeru, null);

  d.prepare("UPDATE reklamacja_paczka SET przewoznik='DPD', dostarczono_at='2026-09-10T10:00:00Z'").run();
  assert.deepEqual(sygnalyPaczki(at + 7 * DZIEN), ["paczka_doreczona"]);
  d.prepare("UPDATE reklamacja_klienta SET status_allegro='CLAIM_ACCEPTED'").run();
  assert.deepEqual(sygnalyPaczki(at + 7 * DZIEN), [], "po werdykcie doręczenie nie woła");
});
