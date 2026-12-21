import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { migrate } from "../db/db.js";
import { szczegolReklamacji } from "./reklamacja-szczegol.js";
import { odpowiedzWSprawie } from "./reklamacje-wysylka.js";
import {
  LIMIT_TRESCI, ODSTEP_OD_NASZEJ_DOB, PROG_NADANIA_DNI, PROG_SERWISU_DNI, PROG_TERMINU_DNI,
  przypomnieniaZFaktow, zgodnoscPrzypomnien, type FaktyPrzypomnien,
} from "./przypomnienia-automatu.js";

/* Ten plik pilnuje trzech rzeczy: każde przypomnienie stoi na fakcie z bazy
   z progiem sprawdzonym na granicy, w cieniu nic nie idzie do klienta, a
   odpowiedź człowieka zamraża w dzienniku same rodzaje, bez treści. */

const DZIEN = 86_400_000;
const TERAZ = Date.parse("2026-12-21T12:00:00Z");
const przed = (dni: number, ms = 0) => new Date(TERAZ - dni * DZIEN - ms).toISOString();

type Wiad = { rola: string; dni: number; ms?: number; tresc?: string; obraz?: boolean };

const fakty = (n: {
  czat?: Wiad[]; obrazSprawy?: boolean; czatAktywny?: boolean; statusAllegro?: string;
  werdyktStatus?: string | null; dniDoTerminu?: number | null; opis?: string | null; numer?: string | null;
  paczka?: { dokad?: string; waybill?: string | null; dostarczonoDni?: number | null; dniBezNumeru?: number | null } | null;
} = {}): FaktyPrzypomnien => ({
  reklamacja: {
    numer: n.numer === undefined ? "123/2026" : n.numer,
    statusAllegro: n.statusAllegro ?? "CLAIM_SUBMITTED",
    werdyktStatus: n.werdyktStatus ?? null,
    czatAktywny: n.czatAktywny ?? true,
    dniDoTerminu: n.dniDoTerminu === undefined ? 10 : n.dniDoTerminu,
    temat: null, opis: n.opis ?? null, powodOpis: null,
  } as FaktyPrzypomnien["reklamacja"],
  czat: (n.czat ?? [
    { rola: "BUYER", dni: 5 }, { rola: "SELLER", dni: ODSTEP_OD_NASZEJ_DOB },
  ]).map((m) => ({
    autorRola: m.rola, tresc: m.tresc ?? "treść", utworzonoAt: przed(m.dni, m.ms),
    zalaczniki: m.obraz ? [{ podglad: true }] : [],
  })) as unknown as FaktyPrzypomnien["czat"],
  zalaczniki: (n.obrazSprawy ? [{ podglad: true }] : []) as unknown as FaktyPrzypomnien["zalaczniki"],
  paczka: n.paczka === undefined || n.paczka === null ? null : {
    dokad: (n.paczka.dokad ?? "do_nas"), uzgodnionoAt: przed(10), uzgodnil: "automat",
    waybill: n.paczka.waybill ?? null, przewoznik: null, zrodlo: null, status: null,
    dostarczonoAt: n.paczka.dostarczonoDni == null ? null : przed(n.paczka.dostarczonoDni),
    sprawdzonoAt: null,
    dniBezNumeru: n.paczka.dniBezNumeru === undefined ? PROG_NADANIA_DNI : n.paczka.dniBezNumeru,
  } as FaktyPrzypomnien["paczka"],
});

const rodzaje = (f: FaktyPrzypomnien) => przypomnieniaZFaktow(f, TERAZ).map((p) => p.rodzaj);

/* ── Dowody ─────────────────────────────────────────────────────────────── */

test("dowody: dwie pełne doby od naszej wiadomości tak, sekundę mniej nie", () => {
  const p = przypomnieniaZFaktow(fakty(), TERAZ);
  assert.deepEqual(p.map((x) => [x.rodzaj, x.do]), [["dowody", "klient"]]);
  assert.match(p[0].tresc ?? "", /123\/2026/);
  assert.match(p[0].tresc ?? "", /zdjęcia usterki oraz etykiety/);
  assert.ok((p[0].tresc ?? "").length <= LIMIT_TRESCI);
  assert.match(p[0].powod, /2 dni/);
  const zaWczesnie = fakty({ czat: [{ rola: "BUYER", dni: 5 }, { rola: "SELLER", dni: ODSTEP_OD_NASZEJ_DOB, ms: -1000 }] });
  assert.deepEqual(rodzaje(zaWczesnie), []);
});

test("dowody: bez numeru sprawy treść nie wstawia pustego miejsca", () => {
  const p = przypomnieniaZFaktow(fakty({ numer: null }), TERAZ);
  assert.match(p[0].tresc ?? "", /w Państwa reklamacji/);
  assert.doesNotMatch(p[0].tresc ?? "", /null/);
});

test("dowody: każdy obraz od klienta, ostatni pisał klient albo doradca — nie przypominamy", () => {
  assert.deepEqual(rodzaje(fakty({ obrazSprawy: true })), []);
  assert.deepEqual(rodzaje(fakty({ czat: [{ rola: "BUYER", dni: 5, obraz: true }, { rola: "SELLER", dni: 3 }] })), []);
  assert.deepEqual(rodzaje(fakty({ czat: [{ rola: "SELLER", dni: 5 }, { rola: "BUYER", dni: 3 }] })), []);
  assert.deepEqual(rodzaje(fakty({ czat: [{ rola: "SELLER", dni: 5 }, { rola: "ADMIN", dni: 3 }] })), []);
  /* Obraz w NASZEJ wiadomości to nie dowód od klienta. */
  assert.deepEqual(rodzaje(fakty({ czat: [{ rola: "SELLER", dni: 3, obraz: true }] })), ["dowody"]);
});

test("dowody: rozstrzygnięta sprawa, zamknięty czat i groźba sądu blokują wiadomość", () => {
  assert.deepEqual(rodzaje(fakty({ statusAllegro: "CLAIM_ACCEPTED" })), []);
  assert.deepEqual(rodzaje(fakty({ statusAllegro: "CLAIM_REJECTED" })), []);
  assert.deepEqual(rodzaje(fakty({ werdyktStatus: "sent" })), []);
  assert.deepEqual(rodzaje(fakty({ czatAktywny: false })), []);
  assert.deepEqual(rodzaje(fakty({ opis: "Zgłoszę to do UOKiK" })), []);
  assert.deepEqual(rodzaje(fakty({ czat: [{ rola: "BUYER", dni: 5, tresc: "Idę do sądu" }, { rola: "SELLER", dni: 3 }] })), []);
});

/* ── Nadanie ────────────────────────────────────────────────────────────── */

const bezDowodow = { czat: [{ rola: "BUYER", dni: 6, obraz: true }, { rola: "SELLER", dni: ODSTEP_OD_NASZEJ_DOB }] };

test("nadanie: próg dni bez numeru na granicy, treść według celu", () => {
  for (const [dokad, cel] of [["do_nas", "do nas"], ["serwis", "do serwisu"], ["producent", "do producenta"]]) {
    const p = przypomnieniaZFaktow(fakty({ ...bezDowodow, paczka: { dokad } }), TERAZ);
    assert.deepEqual(p.map((x) => [x.rodzaj, x.do]), [["nadanie", "klient"]]);
    assert.match(p[0].tresc ?? "", new RegExp(`odesłanie towaru ${cel}\\.`));
    assert.match(p[0].tresc ?? "", /numeru nadania/);
    assert.ok((p[0].tresc ?? "").length <= LIMIT_TRESCI);
  }
  assert.deepEqual(rodzaje(fakty({ ...bezDowodow, paczka: { dniBezNumeru: PROG_NADANIA_DNI - 1 } })), []);
});

test("nadanie: numer jest, paczka doszła albo nasza wiadomość świeża — nie przypominamy", () => {
  assert.deepEqual(rodzaje(fakty({ ...bezDowodow, paczka: { waybill: "AD123", dniBezNumeru: null } })), []);
  assert.deepEqual(rodzaje(fakty({ ...bezDowodow, paczka: { dostarczonoDni: 1, dniBezNumeru: null } })), []);
  const swieza = { czat: [{ rola: "BUYER", dni: 6, obraz: true }, { rola: "SELLER", dni: 1 }] };
  assert.deepEqual(rodzaje(fakty({ ...swieza, paczka: {} })), []);
  /* Bez naszej wiadomości na osi nie ma od czego liczyć odstępu. */
  assert.deepEqual(rodzaje(fakty({ czat: [{ rola: "BUYER", dni: 6, obraz: true }], paczka: {} })), ["nadanie"]);
  assert.deepEqual(rodzaje(fakty({ ...bezDowodow, czatAktywny: false, paczka: {} })), []);
});

/* ── Sygnały dla biura ──────────────────────────────────────────────────── */

test("termin: od zera do progu tak, po terminie i dalej nie; tresc zawsze null", () => {
  const cisza = { czat: [{ rola: "BUYER", dni: 1 }] };
  for (const d of [0, 1, PROG_TERMINU_DNI]) {
    const p = przypomnieniaZFaktow(fakty({ ...cisza, dniDoTerminu: d }), TERAZ);
    assert.deepEqual(p.map((x) => [x.rodzaj, x.do, x.tresc]), [["termin", "biuro", null]], `dni=${d}`);
  }
  for (const d of [-1, PROG_TERMINU_DNI + 1, null]) {
    assert.deepEqual(rodzaje(fakty({ ...cisza, dniDoTerminu: d })), [], `dni=${d}`);
  }
  assert.deepEqual(rodzaje(fakty({ ...cisza, dniDoTerminu: 1, werdyktStatus: "send_uncertain" })), []);
  /* Groźba i zamknięty czat nie gaszą sygnału dla biura. */
  assert.deepEqual(rodzaje(fakty({ ...cisza, dniDoTerminu: 1, czatAktywny: false, opis: "pozew" })), ["termin"]);
});

test("serwis: doręczona do serwisu albo producenta od progu dni, nigdy do nas", () => {
  const cisza = { czat: [{ rola: "BUYER", dni: 1 }] };
  const paczka = (dokad: string, dni: number) => ({ dokad, dostarczonoDni: dni, waybill: "AD1", dniBezNumeru: null });
  const p = przypomnieniaZFaktow(fakty({ ...cisza, paczka: paczka("serwis", PROG_SERWISU_DNI) }), TERAZ);
  assert.deepEqual(p.map((x) => [x.rodzaj, x.do, x.tresc]), [["serwis", "biuro", null]]);
  assert.match(p[0].powod, /do serwisu 14 dni temu/);
  assert.deepEqual(rodzaje(fakty({ ...cisza, paczka: paczka("producent", PROG_SERWISU_DNI) })), ["serwis"]);
  assert.deepEqual(rodzaje(fakty({ ...cisza, paczka: paczka("serwis", PROG_SERWISU_DNI - 1) })), []);
  assert.deepEqual(rodzaje(fakty({ ...cisza, paczka: paczka("do_nas", 30) })), []);
  assert.deepEqual(rodzaje(fakty({ ...cisza, paczka: paczka("serwis", 30), statusAllegro: "CLAIM_ACCEPTED" })), []);
});

/* ── Baza: szczegół, zamrożenie i pomiar ────────────────────────────────── */

const schema = fs.readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8");
const AUTOR = { id: 1, name: "A. Lewandowska" };

/** Sprawa z pytaniem klienta i naszą odpowiedzią sprzed trzech dób, bez zdjęć. */
function stanowisko() {
  const d = new DatabaseSync(":memory:");
  d.exec(schema);
  migrate(d);
  d.prepare("INSERT INTO app_user(user_id,login,name,role) VALUES (1,'ala','A. Lewandowska','biuro')").run();
  const konto = Number(d.prepare(
    "INSERT INTO channel_account(channel,external_account_id) VALUES ('allegro','seller-a')").run().lastInsertRowid);
  const teraz = Date.now();
  const iso = (dni: number) => new Date(teraz - dni * DZIEN).toISOString();
  const id = Number(d.prepare(`INSERT INTO reklamacja_klienta(channel_account_id,external_id,
    reference_number,status_allegro,czat_aktywny,wiadomosci_ile,decyzja_do,otwarto_at,synced_at)
    VALUES (?,'i-1','123/2026','CLAIM_SUBMITTED',1,2,?,?,?)`)
    .run(konto, iso(-10), iso(6), iso(0)).lastInsertRowid);
  const wiad = (ext: string, rola: string, dni: number) => Number(d.prepare(
    `INSERT INTO reklamacja_wiadomosc(reklamacja_id,external_id,autor_rola,tresc,utworzono_at)
     VALUES (?,?,?,'Treść',?)`).run(id, ext, rola, iso(dni)).lastInsertRowid);
  const pytanie = wiad("w-1", "BUYER", 5);
  wiad("w-2", "SELLER", 3);
  return { d, id, pytanie, iso };
}

const odpowiedz = (d: DatabaseSync, id: number, pytanie: number, tresc = "Czekamy na zdjęcia.") =>
  odpowiedzWSprawie({
    reklamacjaId: id, autor: AUTOR, tresc, expectedWersja: 1, expectedLastMessageId: pytanie,
    database: d, wyslij: async () => ({ id: `m-${Math.random()}` }),
  });

const proby = (d: DatabaseSync) => (d.prepare(
  "SELECT payload FROM events WHERE type='reklamacja_wysylka_proba' ORDER BY id").all() as
  Array<{ payload: string }>).map((e) => JSON.parse(e.payload) as Record<string, unknown>);

test("szczegół niesie przypomnienia i niczego nie zapisuje", () => {
  const { d, id } = stanowisko();
  const zdarzen = () => (d.prepare("SELECT count(*) n FROM events").get() as { n: number }).n;
  const przedOdczytem = zdarzen();
  const s = szczegolReklamacji(d, id);
  assert.deepEqual(s.przypomnienia.map((p) => p.rodzaj), ["dowody"]);
  assert.equal(zdarzen(), przedOdczytem);
});

test("odpowiedź człowieka zamraża rodzaje przypomnień do klienta, bez treści", async () => {
  const { d, id, pytanie, iso } = stanowisko();
  d.prepare(`INSERT INTO reklamacja_paczka(reklamacja_id,dokad,uzgodniono_at,uzgodnil)
    VALUES (?,'serwis',?,'automat')`).run(id, iso(PROG_NADANIA_DNI + 1));
  /* Termin za dzień: sygnał dla biura stoi, ale do dziennika nie idzie. */
  d.prepare("UPDATE reklamacja_klienta SET decyzja_do=? WHERE id=?").run(iso(-1.5), id);
  await odpowiedz(d, id, pytanie);
  const [p] = proby(d);
  assert.deepEqual(p.automat, { rodzaje: ["dowody", "nadanie"] });
  const surowe = JSON.stringify(p);
  assert.doesNotMatch(surowe, /zdjęcia usterki|numeru nadania/, "treść przypomnienia nie trafia do `events`");
  assert.doesNotMatch(surowe, /termin/);
});

test("pusta lista też jest pomiarem, a błąd szczegółu nie blokuje wysyłki", async () => {
  const { d, id, pytanie } = stanowisko();
  d.prepare("INSERT INTO reklamacja_zalacznik(reklamacja_id,nazwa,url) VALUES (?,'usterka.jpg','https://x/1')").run(id);
  await odpowiedz(d, id, pytanie);
  assert.deepEqual(proby(d)[0].automat, { rodzaje: [] });

  /* Bez tabeli paczek szczegół pada. Wysyłka ma przejść bez pola. */
  d.exec("ALTER TABLE reklamacja_paczka RENAME TO reklamacja_paczka_x");
  const w = await odpowiedz(d, id, pytanie, "Druga odpowiedź.");
  assert.equal(w.status, "sent");
  assert.equal("automat" in proby(d)[1], false);
});

test("pomiar liczy odpowiedzi przy każdym rodzaju z okna, zawsze oba rodzaje", async () => {
  const { d, id, pytanie, iso } = stanowisko();
  await odpowiedz(d, id, pytanie, "Pierwsza.");
  d.prepare(`INSERT INTO reklamacja_paczka(reklamacja_id,dokad,uzgodniono_at,uzgodnil)
    VALUES (?,'do_nas',?,'automat')`).run(id, iso(PROG_NADANIA_DNI));
  /* Nasza odpowiedź sprzed chwili przesuwa odstęp: druga nie ma już nic. */
  await odpowiedz(d, id, pytanie, "Druga.");
  d.prepare("UPDATE reklamacja_wiadomosc SET utworzono_at=? WHERE autor_rola='SELLER'").run(iso(3));
  await odpowiedz(d, id, pytanie, "Trzecia.");

  assert.deepEqual(zgodnoscPrzypomnien(d, "2000-01-01T00:00:00Z"), [
    { rodzaj: "dowody", stalo: 2 },
    { rodzaj: "nadanie", stalo: 1 },
  ]);
  assert.deepEqual(zgodnoscPrzypomnien(d, "2999-01-01T00:00:00Z"), [
    { rodzaj: "dowody", stalo: 0 },
    { rodzaj: "nadanie", stalo: 0 },
  ]);
});
