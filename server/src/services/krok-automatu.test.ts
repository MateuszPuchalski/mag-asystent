import { before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "wertis-krok-automatu-")), "t.db");
process.env.SGT_MODE = "seeded";

/* ── Następny krok automatu (tryb cienia) ────────────────────────────────────
   Pilnujemy umowy:
   - kolejność reguł, pierwsza pasująca wygrywa, z przypadkami granicznymi;
   - termin Allegro bije paczkę dopiero w ostatnich dwóch dniach;
   - zwrot przy wymianie nie zasłania dosyłki;
   - zakończenie tylko przy pustych kolejkach i fakcie PO ruchu człowieka;
   - profil liczy krok bez zapisu;
   - ruch człowieka zamraża propozycję w dzienniku, a pomiar ją czyta;
   - w zdaniach nie ma loginu ani tematu rozmowy. */

import type { FaktyKroku } from "./krok-automatu.js";
import type { DosylkaSprawy } from "./dosylka-opis.js";

let db: typeof import("../db/db.js").db;
let K: typeof import("./krok-automatu.js");
let P: typeof import("./prowadzenie-klienta.js");
let Pr: typeof import("./profil-klienta.js");

const TERAZ = new Date("2026-12-21T10:00:00Z"); // 11:00 w magazynie
const iso = (godzin: number, od = TERAZ) => new Date(od.getTime() + godzin * 3_600_000).toISOString();

before(async () => {
  ({ db } = await import("../db/db.js"));
  K = await import("./krok-automatu.js");
  P = await import("./prowadzenie-klienta.js");
  Pr = await import("./profil-klienta.js");
});

/* ── Czysta reguła ──────────────────────────────────────────────────────── */

const pusto = (z: Partial<FaktyKroku> = {}): FaktyKroku =>
  ({ login: "kl", rozmowy: [], reklamacje: [], zwroty: [], sprawa: null, ...z });
type Rekl = FaktyKroku["reklamacje"][number];
const rekl = (z: Partial<Rekl> = {}): Rekl => ({
  id: 7, numer: "12/2026", decyzjaDo: iso(24 * 10), otwarta: true, klientCzeka: false,
  ostatniaAt: iso(-24), paczka: null, ...z,
});
type Zwr = FaktyKroku["zwroty"][number];
const zwr = (z: Partial<Zwr> = {}): Zwr => ({
  id: 3, numer: "ZW-1", orderId: "o-1", kubelek: "decyzja", terminAt: null, utworzono: iso(-24 * 2),
  nadany: false, dotarl: false, kwotaUstalona: false, rozliczonyAt: null, ...z,
});
const dos = (z: Partial<DosylkaSprawy> = {}): DosylkaSprawy => ({
  zamowienie: "o-1", zwrotId: null, waybill: "W1", przewoznik: "INPOST", przewoznikZamowienia: "INPOST",
  zrodlo: "allegro", status: "IN_TRANSIT", dostarczonoAt: null, sprawdzonoAt: iso(-1), zalozonoAt: iso(-48),
  bezNumeru: false, opis: "Dosyłka w drodze", ton: null, ...z,
});
const wToku = (z: Partial<NonNullable<FaktyKroku["sprawa"]>> = {}): FaktyKroku["sprawa"] =>
  ({ stan: "w_toku", krokDo: iso(48), zmienionoAt: iso(-24 * 3), dosylki: [], ...z });

test("pusty klient: brak, bez terminu i bez odnośnika", () => {
  const k = K.krokZFaktow(pusto(), TERAZ);
  assert.deepEqual([k.rodzaj, k.termin, k.link], ["brak", null, null]);
});

test("1. odpowiedź wygrywa z werdyktem; najdłużej czekający pierwszy", () => {
  const k = K.krokZFaktow(pusto({
    rozmowy: [{ id: 5, czekaNaNas: true, otwarta: true, at: iso(-2) }],
    reklamacje: [rekl({ klientCzeka: true, ostatniaAt: iso(-30), decyzjaDo: iso(1) })],
  }), TERAZ);
  assert.equal(k.rodzaj, "odpowiedz");
  assert.equal(k.link, "/obsluga/reklamacje/7", "reklamacja czeka dłużej niż rozmowa");
  assert.equal(k.termin, TERAZ.toISOString());
  assert.match(k.opis, /czeka jeszcze 1/);
});

test("1. rozmowa, która nie czeka na nas, nie woła o odpowiedź", () => {
  const k = K.krokZFaktow(pusto({ rozmowy: [{ id: 5, czekaNaNas: false, otwarta: true, at: iso(-2) }] }), TERAZ);
  assert.equal(k.rodzaj, "brak");
});

test("2. werdykt: najbliższy termin decyzji, z terminem Allegro", () => {
  const k = K.krokZFaktow(pusto({
    reklamacje: [rekl({ id: 1, decyzjaDo: iso(24 * 9) }), rekl({ id: 2, numer: "13/2026", decyzjaDo: iso(24 * 2) })],
  }), TERAZ);
  assert.deepEqual([k.rodzaj, k.link, k.termin], ["werdykt", "/obsluga/reklamacje/2", iso(24 * 2)]);
  assert.match(k.powod, /^Reklamacja 13\/2026: termin decyzji 23\.12/);
});

test("2/3. paczka w drodze odsuwa werdykt, ale nie w ostatnich dwóch dniach terminu", () => {
  const paczka = { dokad: "do_nas" as const, uzgodnionoAt: iso(-24 * 2), maNumer: false, dostarczonoAt: null };
  const daleko = K.krokZFaktow(pusto({ reklamacje: [rekl({ paczka, decyzjaDo: iso(24 * 10) })] }), TERAZ);
  assert.equal(daleko.rodzaj, "paczka_klienta");
  assert.equal(daleko.termin, iso(24 * 3), "uzgodnienie plus pięć dni");
  const blisko = K.krokZFaktow(pusto({ reklamacje: [rekl({ paczka, decyzjaDo: iso(24 * 2 + 12) })] }), TERAZ);
  assert.equal(blisko.rodzaj, "werdykt", "dwa pełne dni do terminu to już werdykt");
  const trzy = K.krokZFaktow(pusto({ reklamacje: [rekl({ paczka, decyzjaDo: iso(24 * 3 + 1) })] }), TERAZ);
  assert.equal(trzy.rodzaj, "paczka_klienta");
});

test("3. paczka z numerem w drodze nie ma terminu", () => {
  const k = K.krokZFaktow(pusto({ reklamacje: [rekl({
    paczka: { dokad: "serwis", uzgodnionoAt: iso(-48), maNumer: true, dostarczonoAt: null } })] }), TERAZ);
  assert.deepEqual([k.rodzaj, k.termin], ["paczka_klienta", null]);
  assert.match(k.opis, /do serwisu/);
});

test("2. paczka doręczona do nas prowadzi do werdyktu z faktem w powodzie", () => {
  const k = K.krokZFaktow(pusto({ reklamacje: [rekl({
    paczka: { dokad: "do_nas", uzgodnionoAt: iso(-24 * 6), maNumer: true, dostarczonoAt: iso(-24) } })] }), TERAZ);
  assert.equal(k.rodzaj, "werdykt");
  assert.match(k.powod, /towar doszedł do nas 20\.12/);
});

test("4. serwis: termin to wcześniejszy z ekspertyzy i decyzji", () => {
  const paczka = { dokad: "producent" as const, uzgodnionoAt: iso(-24 * 10), maNumer: true, dostarczonoAt: iso(-24 * 3) };
  const k = K.krokZFaktow(pusto({ reklamacje: [rekl({ paczka, decyzjaDo: iso(24 * 30) })] }), TERAZ);
  assert.deepEqual([k.rodzaj, k.termin], ["serwis", iso(24 * 11)]);
  assert.match(k.opis, /producenta/);
  const krotko = K.krokZFaktow(pusto({ reklamacje: [rekl({ paczka, decyzjaDo: iso(24 * 5) })] }), TERAZ);
  assert.equal(krotko.termin, iso(24 * 5));
});

test("rozstrzygnięta reklamacja bez czekającego klienta nie daje pracy", () => {
  const k = K.krokZFaktow(pusto({ reklamacje: [rekl({ otwarta: false })] }), TERAZ);
  assert.equal(k.rodzaj, "brak");
});

test("5. zwrot: nienadany ma ustawowy termin odesłania, w drodze — żaden", () => {
  const nienadany = K.krokZFaktow(pusto({ zwroty: [zwr()] }), TERAZ);
  assert.deepEqual([nienadany.rodzaj, nienadany.termin, nienadany.link], ["zwrot", iso(24 * 12), "/obsluga/zwroty/3"]);
  const wDrodze = K.krokZFaktow(pusto({ zwroty: [zwr({ nadany: true })] }), TERAZ);
  assert.equal(wDrodze.termin, null);
  const dotarl = K.krokZFaktow(pusto({ zwroty: [zwr({ nadany: true, dotarl: true, terminAt: iso(24 * 6) })] }), TERAZ);
  assert.equal(dotarl.termin, iso(24 * 6));
  assert.match(dotarl.opis, /Przyjmij albo odrzuć/);
  for (const [kubelek, wzor] of [["ocena", /Oceń/], ["korekta", /korektę/], ["zwrot", /Ustal kwotę/]] as const) {
    assert.match(K.krokZFaktow(pusto({ zwroty: [zwr({ kubelek })] }), TERAZ).opis, wzor);
  }
  assert.equal(K.krokZFaktow(pusto({ zwroty: [zwr({ kubelek: "odrzucony" })] }), TERAZ).rodzaj, "brak");
});

test("5/6. zwrot przy wymianie nie zasłania dosyłki", () => {
  const k = K.krokZFaktow(pusto({ zwroty: [zwr({ kubelek: "korekta" })], sprawa: wToku({ dosylki: [dos()] }) }), TERAZ);
  assert.deepEqual([k.rodzaj, k.termin, k.link], ["dosylka", iso(48), "/obsluga/klient/kl"]);
});

test("6. pilna dosyłka woła dziś; przewoźnik spoza Allegro nie czeka na nic", () => {
  const pilna = K.krokZFaktow(pusto({ sprawa: wToku({ dosylki: [dos({ waybill: null, bezNumeru: true, ton: "uwaga" })] }) }), TERAZ);
  assert.deepEqual([pilna.rodzaj, pilna.termin], ["dosylka", TERAZ.toISOString()]);
  const inny = K.krokZFaktow(pusto({ sprawa: wToku({ dosylki: [dos({ przewoznik: "OTHER" })] }) }), TERAZ);
  assert.equal(inny.rodzaj, "brak");
});

test("7. zakończenie: dosyłka doręczona po ruchu człowieka", () => {
  const doreczona = dos({ dostarczonoAt: iso(-5), sprawdzonoAt: iso(-5), status: "DELIVERED" });
  const k = K.krokZFaktow(pusto({ sprawa: wToku({ dosylki: [doreczona] }) }), TERAZ);
  assert.equal(k.rodzaj, "zakoncz");
  assert.match(k.powod, /Dosyłka doręczona 21\.12/);
  const widziana = K.krokZFaktow(pusto({ sprawa: wToku({ dosylki: [doreczona], zmienionoAt: iso(-1) }) }), TERAZ);
  assert.equal(widziana.rodzaj, "brak", "człowiek ruszył sprawę po doręczeniu");
});

test("7. zakończenie: pieniądze wróciły albo odpowiedź bez dopisania, tylko przy pustych kolejkach", () => {
  const oddany = zwr({ kubelek: "zamkniety", rozliczonyAt: iso(-10) });
  assert.equal(K.krokZFaktow(pusto({ zwroty: [oddany], sprawa: wToku() }), TERAZ).rodzaj, "zakoncz");
  assert.equal(K.krokZFaktow(pusto({ zwroty: [oddany] }), TERAZ).rodzaj, "brak", "bez sprawy nie ma czego kończyć");
  const odp = { id: 5, czekaNaNas: false, otwarta: false, at: iso(-24) };
  assert.equal(K.krokZFaktow(pusto({ rozmowy: [odp], sprawa: wToku() }), TERAZ).rodzaj, "zakoncz");
  const otwarta = { id: 6, czekaNaNas: false, otwarta: true, at: iso(-2) };
  assert.equal(K.krokZFaktow(pusto({ rozmowy: [odp, otwarta], sprawa: wToku() }), TERAZ).rodzaj, "brak",
    "rozmowa czekająca na klienta to jeszcze nie koniec");
  assert.equal(K.krokZFaktow(pusto({ rozmowy: [odp], sprawa: wToku({ stan: "zakonczona" }) }), TERAZ).rodzaj, "brak");
});

test("zdania nie niosą loginu", () => {
  const k = K.krokZFaktow(pusto({ login: "Kowalski_77", sprawa: wToku({ dosylki: [dos()] }) }), TERAZ);
  assert.doesNotMatch(`${k.opis} ${k.powod}`, /Kowalski/);
});

/* ── Baza: odczyt, zamrożenie, pomiar ───────────────────────────────────── */

let konto = 0;
let ala = { id: 0, name: "A. Lewandowska" };

beforeEach(() => {
  const d = db();
  for (const t of ["klient_dosylka", "klient_prowadzenie", "reklamacja_paczka", "reklamacja_wiadomosc",
    "reklamacja_klienta", "zwrot_klienta", "zamowienie_klienta_pozycja", "zamowienie_klienta", "message",
    "conversation_event", "conversation", "allegro_inbox_thread", "channel_account", "events", "app_user"]) {
    d.prepare(`DELETE FROM ${t}`).run();
  }
  konto = Number(d.prepare("INSERT INTO channel_account(channel,external_account_id) VALUES ('allegro','s')")
    .run().lastInsertRowid);
  ala = { id: Number(d.prepare("INSERT INTO app_user(login,name,role) VALUES ('ala','A. Lewandowska','biuro')")
    .run().lastInsertRowid), name: ala.name };
});

function zamowienie(id: string, login: string): void {
  db().prepare(`INSERT INTO zamowienie_klienta(channel_account_id,external_id,status,kupujacy_login,kupiono_at,
      suma_grosze,waluta,synced_at) VALUES (?,?,'READY_FOR_PROCESSING',?,?,5000,'PLN','x')`)
    .run(konto, id, login, iso(-24 * 10));
}

function reklamacja(login: string, decyzjaDo: string): number {
  return Number(db().prepare(`INSERT INTO reklamacja_klienta(channel_account_id,external_id,reference_number,typ,
      kupujacy_login,temat,status_allegro,decyzja_do,otwarto_at,synced_at)
      VALUES (?,?,'12/2026','CLAIM',?,'Pękła obudowa','CLAIM_SUBMITTED',?,?,'x')`)
    .run(konto, `r-${Math.random()}`, login, decyzjaDo, iso(-24)).lastInsertRowid);
}

const zmiany = () => (db().prepare("SELECT total_changes() AS n").get() as { n: number }).n;

test("profil niesie krok automatu i niczego nie zapisuje", () => {
  zamowienie("o-1", "Chips20");
  const r = reklamacja("Chips20", iso(24 * 2));
  const przed = zmiany();
  const p = Pr.profilKlienta("chips20", TERAZ, db())!;
  assert.equal(zmiany(), przed, "zero zapisu przy patrzeniu");
  assert.deepEqual([p.krokAutomatu?.rodzaj, p.krokAutomatu?.link], ["werdykt", `/obsluga/reklamacje/${r}`]);
  assert.doesNotMatch(JSON.stringify(p.krokAutomatu), /Chips20|obudowa/i, "bez loginu i tematu");
});

test("krok automatu w „Moje” przy wierszu sprawy klienta", () => {
  zamowienie("o-1", "kl");
  reklamacja("kl", iso(24 * 2));
  P.ustawKrok("kl", { krok: "czekamy", krokDo: iso(72), wersja: 0, odcisk: "" }, ala, TERAZ, db());
  const przed = zmiany();
  const wiersz = P.mojaLista(db(), ala.id, TERAZ).find((w) => w.kolejka === "klient")!;
  assert.equal(zmiany(), przed);
  assert.equal(wiersz.krokAutomatu?.rodzaj, "werdykt");
});

test("ruch człowieka zamraża propozycję w dzienniku, a pomiar ją liczy", () => {
  zamowienie("o-1", "kl");
  reklamacja("kl", iso(24 * 2));
  const s = P.ustawKrok("kl", { krok: "werdykt", krokDo: iso(24 * 2), wersja: 0, odcisk: "" }, ala, TERAZ, db());
  P.zakonczSprawe("kl", { wersja: s.wersja, odcisk: s.odcisk }, ala, TERAZ, db());
  const wpisy = (db().prepare(`SELECT type, payload FROM events WHERE type LIKE 'klient_sprawa%' ORDER BY id`)
    .all() as Array<{ type: string; payload: string }>).map((e) => [e.type, JSON.parse(e.payload)]);
  assert.deepEqual(wpisy, [
    ["klient_sprawa_krok", { sprawa: s.id, znakow: 7, termin: iso(24 * 2), nowa: true,
      automat: { rodzaj: "werdykt", termin: iso(24 * 2), wersja: K.KROK_WERSJA } }],
    ["klient_sprawa_zakonczona", { sprawa: s.id,
      automat: { rodzaj: "werdykt", termin: iso(24 * 2), wersja: K.KROK_WERSJA } }],
  ]);
  assert.deepEqual(K.zgodnoscKrokow(db(), "2000-01-01"), [
    { rodzaj: "werdykt", ruchow: 2, zakonczylCzlowiek: 1, terminZgodny: 1 },
  ]);
});

test("pomiar: inna wersja i wpis bez propozycji odpadają; termin porównuje dobę lokalną", () => {
  const wpis = (type: string, payload: unknown) =>
    db().prepare("INSERT INTO events(type,user_id,payload) VALUES (?,?,?)").run(type, "x", JSON.stringify(payload));
  wpis("klient_sprawa_krok", { sprawa: 1, termin: "2026-12-22T23:30:00Z",
    automat: { rodzaj: "zwrot", termin: "2026-12-23T07:00:00Z", wersja: K.KROK_WERSJA } });
  wpis("klient_sprawa_krok", { sprawa: 1, termin: "2026-12-22T10:00:00Z",
    automat: { rodzaj: "zwrot", termin: "2026-12-23T10:00:00Z", wersja: K.KROK_WERSJA } });
  wpis("klient_sprawa_zakonczona", { sprawa: 1, automat: { rodzaj: "zakoncz", termin: null, wersja: K.KROK_WERSJA } });
  wpis("klient_sprawa_krok", { sprawa: 1, termin: "x", automat: { rodzaj: "zwrot", termin: "x", wersja: "k0" } });
  wpis("klient_sprawa_krok", { sprawa: 1, termin: "x" });
  assert.deepEqual(K.zgodnoscKrokow(db(), "2000-01-01"), [
    { rodzaj: "zwrot", ruchow: 2, zakonczylCzlowiek: 0, terminZgodny: 1 },
    { rodzaj: "zakoncz", ruchow: 1, zakonczylCzlowiek: 1, terminZgodny: 0 },
  ]);
});
