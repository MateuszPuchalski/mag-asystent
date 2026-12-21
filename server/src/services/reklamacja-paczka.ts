import { zapytajAllegro } from "../adapters/allegro.http.js";
import { config } from "../config.js";
import { db as defaultDb, transaction, type Db } from "../db/db.js";
import { logEvent } from "./events.js";
import { odpytajTracking } from "./allegro-tracking.js";
import { OKNO_SLEDZENIA_MS } from "./dosylka-opis.js";
import { BladReklamacji, doZapisu } from "./reklamacja-zapis.js";
import { szczegolReklamacji, type SzczegolReklamacji } from "./reklamacja-szczegol.js";
import { jestDokad, PRZEWOZNIK_INNY, type Dokad } from "./reklamacja-paczka-opis.js";

/* ── Paczka, którą klient odsyła w reklamacji ────────────────────────────────
   Właściciel: „Musimy śledzić przesyłki, czy klient wysłał tą w ogóle
   przesyłkę". Gdy uzgodnimy, że towar wraca do nas, do serwisu albo do
   producenta, sprawa pamięta uzgodnienie, numer nadania i jego los.

   NUMER WYKRYWA AUTOMAT Z WIADOMOŚCI KLIENTA, wpisany jest drogą zapasową.
   Klient podaje numer w czacie reklamacji, a człowiek nie ma go przepisywać.
   Rozpoznanie woli nie zgadnąć przewoźnika niż zgadnąć źle: nieznany wzór
   zostaje bez przewoźnika i kolejka prosi człowieka o wybór.

   DO DZIENNIKA IDZIE NUMER SPRAWY. Nigdy numer przesyłki ani treść
   wiadomości: `events` nie ma retencji, a numer prowadzi do adresu nadawcy.

   AUTOMAT NIE PODNOSI WERSJI SPRAWY. Ekran otwarty w chwili wykrycia nie ma
   czego przegrać, a podbita wersja dałaby 409 komuś, kto właśnie pisze
   odpowiedź. Zapis człowieka sprawdza i podnosi wersję jak notatka. */

type Autor = { id: number; name: string };
type Wiersz = Record<string, unknown>;

/** Najdłuższy numer przesyłki — ta sama granica co przy dosyłce (opis pola `waybill` w specyfikacji). */
export const LIMIT_NUMERU = 64;

const tekst = (v: unknown): string | null => {
  const s = v == null ? "" : String(v).trim();
  return s === "" ? null : s;
};

function wymagajWersji(wersja: unknown): number {
  const n = Number(wersja);
  if (wersja == null || !Number.isInteger(n)) {
    throw new BladReklamacji("Zapis paczki wymaga wersji sprawy z ekranu");
  }
  return n;
}

/**
 * Uzgodnienie paczki w otwartej transakcji wołającego. Zmiana adresata
 * nadpisuje tylko adresata, autora i chwilę — numer i jego los zostają, bo
 * paczka już nadana nie zmienia się od tego, że nazwaliśmy ją inaczej.
 * `nadpisz: false` nie rusza istniejącego wiersza (krok o towarze).
 * Oddaje `true`, gdy wiersz powstał albo zmienił adresata.
 */
export function zapiszUzgodnienie(
  database: Db, reklamacjaId: number, dokad: Dokad, uzgodnil: string, at: string, nadpisz: boolean,
): boolean {
  const r = database.prepare(`INSERT INTO reklamacja_paczka(reklamacja_id, dokad, uzgodniono_at, uzgodnil)
      VALUES (?,?,?,?)
    ON CONFLICT(reklamacja_id) DO ${nadpisz
      ? `UPDATE SET dokad = excluded.dokad, uzgodniono_at = excluded.uzgodniono_at,
          uzgodnil = excluded.uzgodnil, wersja = wersja + 1 WHERE dokad <> excluded.dokad`
      : "NOTHING"}`).run(reklamacjaId, dokad, at, uzgodnil);
  return Number(r.changes) === 1;
}

/**
 * Człowiek uzgadnia z klientem, dokąd odsyła towar. Ten sam adresat drugi raz
 * to nic: bez wersji i bez wpisu, bo podwójne kliknięcie nie jest ruchem.
 */
export function uzgodnijPaczke(
  database: Db, reklamacjaId: number, p: { dokad: unknown; wersja: unknown }, kto: Autor,
): SzczegolReklamacji {
  if (!jestDokad(p.dokad)) throw new BladReklamacji("Paczka idzie „do_nas”, do „serwis” albo do „producent”");
  const dokad = p.dokad;
  const wersja = wymagajWersji(p.wersja);
  transaction(database, () => {
    doZapisu(database, reklamacjaId, wersja);
    if (!zapiszUzgodnienie(database, reklamacjaId, dokad, kto.name, new Date().toISOString(), true)) return;
    database.prepare("UPDATE reklamacja_klienta SET wersja = wersja + 1 WHERE id = ? AND typ = 'CLAIM'")
      .run(reklamacjaId);
    logEvent("reklamacja_paczka_uzgodniona", kto.name, null, { id: reklamacjaId, dokad, zrodlo: "recznie" },
      kto.id, database);
  })();
  return szczegolReklamacji(database, reklamacjaId);
}

/**
 * Numer wpisany ręką — droga zapasowa, gdy klient podał go telefonem albo
 * automat nie rozpoznał przewoźnika. Nowy numer albo przewoźnik zeruje stan
 * śledzenia, bo stan innej paczki nie mówi nic o tej. Nowy numer dostaje
 * własne okno śledzenia (`numer_at`). Ten sam numer i przewoźnik to nic.
 */
export function wpiszNumerPaczki(
  database: Db, reklamacjaId: number, p: { waybill: unknown; przewoznik: unknown; wersja: unknown }, kto: Autor,
): SzczegolReklamacji {
  const waybill = tekst(p.waybill) ?? "";
  const przewoznik = tekst(p.przewoznik) ?? "";
  if (waybill.length < 1 || waybill.length > LIMIT_NUMERU) {
    throw new BladReklamacji(`Numer przesyłki ma od 1 do ${LIMIT_NUMERU} znaków`);
  }
  if (przewoznik.length < 1 || przewoznik.length > LIMIT_NUMERU) throw new BladReklamacji("Wybierz przewoźnika");
  const wersja = wymagajWersji(p.wersja);
  transaction(database, () => {
    doZapisu(database, reklamacjaId, wersja);
    const stary = database.prepare("SELECT waybill, przewoznik FROM reklamacja_paczka WHERE reklamacja_id = ?")
      .get(reklamacjaId) as Wiersz | undefined;
    if (!stary) throw new BladReklamacji("Najpierw uzgodnij, dokąd klient odsyła towar");
    if (stary.waybill === waybill && stary.przewoznik === przewoznik) return;
    const nowyNumer = stary.waybill !== waybill;
    const at = new Date().toISOString();
    database.prepare(`UPDATE reklamacja_paczka SET waybill = ?, przewoznik = ?, zrodlo = 'recznie',
        numer_at = CASE WHEN ? THEN ? ELSE COALESCE(numer_at, ?) END,
        status = NULL, dostarczono_at = NULL, sprawdzono_at = NULL, wersja = wersja + 1
      WHERE reklamacja_id = ?`).run(waybill, przewoznik, nowyNumer ? 1 : 0, at, at, reklamacjaId);
    database.prepare("UPDATE reklamacja_klienta SET wersja = wersja + 1 WHERE id = ? AND typ = 'CLAIM'")
      .run(reklamacjaId);
    /* Przewoźnik nie jest daną osobową i mówi, czy ręka poprawiała rozpoznanie. */
    logEvent("reklamacja_paczka_numer", kto.name, null, { id: reklamacjaId, przewoznik, nowyNumer },
      kto.id, database);
  })();
  return szczegolReklamacji(database, reklamacjaId);
}

/* ── Rozpoznanie numeru nadania w tekście ────────────────────────────────── */

export interface NumerZTekstu { waybill: string; przewoznik: string | null }

/**
 * Numery nadania w treści wiadomości, w kolejności wystąpienia.
 *
 * Wzory, które znamy:
 * - InPost: 24 cyfry;
 * - Poczta Polska: 20 cyfr od „00” albo wzór międzynarodowy `XX123456789PL`;
 * - DPD: 13 cyfr i litera „U”.
 * Inny ciąg 10–14 cyfr to numer bez przewoźnika — wybierze człowiek.
 *
 * Czego NIE łapiemy: telefonu (9 cyfr, także z prefiksem 48), konta
 * bankowego (26 cyfr) i numerów tej sprawy z `pomin`. Numer zamówienia
 * Allegro to UUID, więc jego cyfrowy kawałek łapałby się jako „inny”.
 * Cyfry rozdzielone spacją sklejamy tylko dla InPostu
 * i Poczty, bo sklejony telefon z prefiksem wyglądałby jak numer 11-cyfrowy.
 */
export function numeryZTekstu(tresc: string, pomin: readonly string[] = []): NumerZTekstu[] {
  const wynik: Array<NumerZTekstu & { przy: number }> = [];
  const widziane = new Set<string>();
  /* Bez odstępów i myślników: UUID zamówienia sklejony z grup daje ciąg cyfr. */
  const pominiete = pomin.map((p) => p.toUpperCase().replace(/[ -]/g, "")).filter((p) => p !== "");
  const dodaj = (waybill: string, przewoznik: string | null, przy: number) => {
    if (widziane.has(waybill) || pominiete.some((p) => p.includes(waybill))) return;
    widziane.add(waybill);
    wynik.push({ waybill, przewoznik, przy });
  };
  let reszta = tresc ?? "";
  const wytnij = (m: RegExpExecArray) => {
    reszta = reszta.slice(0, m.index) + " ".repeat(m[0].length) + reszta.slice(m.index + m[0].length);
  };

  /* Konto bankowe najpierw do wycięcia: NRB w grupach bez dwóch pierwszych
     cyfr ma dokładnie 24 cyfry i udawałoby numer InPostu. */
  for (const m of [...reszta.matchAll(/(?<![A-Za-z0-9])(?:[A-Za-z]{2})?\d{2}(?:[ -]?\d{4}){6}(?![A-Za-z0-9])/g)]) {
    wytnij(m as RegExpExecArray);
  }
  for (const m of [...reszta.matchAll(/(?<![A-Za-z0-9])([A-Za-z]{2}\d{9}PL)(?![A-Za-z0-9])/gi)]) {
    dodaj(m[1]!.toUpperCase(), "POCZTA_POLSKA", m.index!);
    wytnij(m as RegExpExecArray);
  }
  for (const m of [...reszta.matchAll(/(?<![A-Za-z0-9])(\d{13}U)(?![A-Za-z0-9])/gi)]) {
    dodaj(m[1]!.toUpperCase(), "DPD", m.index!);
    wytnij(m as RegExpExecArray);
  }
  /* Ciągi cyfr z pojedynczymi spacjami: sklejone, gdy dają InPost albo Pocztę.
     Myślnik nie skleja, bo grupy z myślnikami to zwykle UUID albo data. */
  for (const m of [...reszta.matchAll(/(?<![A-Za-z0-9-])\d+(?: \d+)+(?![A-Za-z0-9-])/g)]) {
    const cyfry = m[0].replace(/ /g, "");
    const przewoznik = cyfry.length === 24 ? "INPOST"
      : cyfry.length === 20 && cyfry.startsWith("00") ? "POCZTA_POLSKA" : null;
    if (!przewoznik) continue;
    dodaj(cyfry, przewoznik, m.index!);
    wytnij(m as RegExpExecArray);
  }
  for (const m of [...reszta.matchAll(/(?<![A-Za-z0-9+])\d+(?![A-Za-z0-9])/g)]) {
    const c = m[0];
    if (c.length === 24) dodaj(c, "INPOST", m.index!);
    else if (c.length === 20 && c.startsWith("00")) dodaj(c, "POCZTA_POLSKA", m.index!);
    else if (c.length >= 10 && c.length <= 14 && !/^(?:48|0048)\d{9}$/.test(c)) dodaj(c, null, m.index!);
  }
  /* Wzory szukane kolejno, więc kolejność wystąpienia trzeba przywrócić. */
  return wynik
    .sort((a, b) => a.przy - b.przy)
    .map(({ waybill, przewoznik }) => ({ waybill, przewoznik }));
}

/**
 * Który numer z wiadomości bierzemy: pierwszy z rozpoznanym przewoźnikiem,
 * a bez niego pierwszy w ogóle. Klient często dopisuje obok numer telefonu
 * albo zamówienia ze sklepu, a te nie pasują do żadnego przewoźnika.
 */
const wybierz = (numery: NumerZTekstu[]): NumerZTekstu | null =>
  numery.find((n) => n.przewoznik !== null) ?? numery[0] ?? null;

/**
 * Numer nadania z wiadomości kupującego dla paczek bez numeru. Czyta tylko
 * wiadomości od chwili uzgodnienia, bo wcześniejsze liczby dotyczą czegoś
 * innego. Bierze najnowszą wiadomość z numerem. Bez żądań do Allegro.
 */
export function wykryjNumery(database: Db, teraz: Date): number {
  const paczki = database.prepare(`SELECT p.reklamacja_id, p.uzgodniono_at, r.reference_number, r.order_id,
      r.external_id FROM reklamacja_paczka p
      JOIN reklamacja_klienta r ON r.id = p.reklamacja_id AND r.typ = 'CLAIM'
     WHERE p.waybill IS NULL AND p.dostarczono_at IS NULL`).all() as Wiersz[];
  let wykryte = 0;
  for (const p of paczki) {
    const id = Number(p.reklamacja_id);
    const pomin = [p.reference_number, p.order_id, p.external_id].map(tekst).filter((x): x is string => x !== null);
    const wiadomosci = database.prepare(`SELECT tresc FROM reklamacja_wiadomosc
        WHERE reklamacja_id = ? AND autor_rola = 'BUYER'
          AND julianday(utworzono_at) >= julianday(?)
        ORDER BY julianday(utworzono_at) DESC, id DESC`).all(id, String(p.uzgodniono_at)) as Wiersz[];
    let numer: NumerZTekstu | null = null;
    for (const w of wiadomosci) {
      numer = wybierz(numeryZTekstu(String(w.tresc ?? ""), pomin));
      if (numer) break;
    }
    if (!numer) continue;
    const at = teraz.toISOString();
    const n = numer;
    const zapisano = transaction(database, () => {
      /* COMPARE-AND-SET po pustym numerze: numer wpisany ręką w międzyczasie wygrywa. */
      const r = database.prepare(`UPDATE reklamacja_paczka SET waybill = ?, przewoznik = ?, zrodlo = 'wiadomosc',
          numer_at = ?, wersja = wersja + 1 WHERE reklamacja_id = ? AND waybill IS NULL`)
        .run(n.waybill, n.przewoznik, at, id);
      if (Number(r.changes) !== 1) return false;
      logEvent("reklamacja_paczka_wykryta", "automat", null, { id, przewoznik: n.przewoznik }, undefined, database);
      return true;
    })();
    if (zapisano) wykryte++;
  }
  return wykryte;
}

/* ── Ticker ─────────────────────────────────────────────────────────────── */

export interface PaczkiDeps {
  query?: (url: string) => Promise<unknown | null>;
  apiUrl?: string;
  teraz?: () => Date;
}

/** 429 idzie wyżej do `uruchomTakt`; partia, która padła, idzie jeszcze raz numer po numerze. */
const TRACKING_PACZEK = { limitWyzej: true, pojedynczoPoBledzie: true } as const;

/**
 * Takt paczek klienta: najpierw wykrycie numerów z wiadomości, potem
 * śledzenie. Woła go `main()` przez `uruchomTakt`, nigdy `buildApp()`.
 *
 * Pyta tylko o paczki z numerem i przewoźnikiem, którego Allegro śledzi,
 * jeszcze niedoręczone i w oknie trzydziestu dni od numeru. Dłużej paczka
 * nie jedzie, a pytanie w nieskończoność to koszt. Partie i degradacja jak
 * przy dosyłce, bo jeden źle przepisany numer nie może zatrzymać reszty.
 */
export async function sledzPaczki(
  database: Db = defaultDb(), deps: PaczkiDeps = {},
): Promise<{ wykryte: number; doreczone: number }> {
  const query = deps.query ?? zapytajAllegro;
  const apiUrl = deps.apiUrl ?? config.allegro.apiUrl;
  const teraz = (deps.teraz ?? (() => new Date()))();
  const wynik = { wykryte: wykryjNumery(database, teraz), doreczone: 0 };

  const wiersze = database.prepare(`SELECT reklamacja_id, waybill, przewoznik, status FROM reklamacja_paczka
     WHERE waybill IS NOT NULL AND przewoznik IS NOT NULL AND przewoznik <> ?
       AND dostarczono_at IS NULL AND julianday(numer_at) >= julianday(?)`)
    .all(PRZEWOZNIK_INNY, new Date(teraz.getTime() - OKNO_SLEDZENIA_MS).toISOString()) as Wiersz[];
  if (wiersze.length === 0) return wynik;

  const stany = await odpytajTracking(query, apiUrl,
    wiersze.map((w) => ({ carrierId: String(w.przewoznik), waybill: String(w.waybill) })), TRACKING_PACZEK);
  for (const w of wiersze) {
    const stan = stany.get(String(w.waybill));
    if (!stan) continue;
    const id = Number(w.reklamacja_id);
    const doszla = transaction(database, () => {
      /* COMPARE-AND-SET po numerze i przewoźniku: ręczna zmiana w czasie
         żądania znaczy, że ten wynik dotyczy innej paczki. */
      const r = database.prepare(`UPDATE reklamacja_paczka SET status = COALESCE(?, status),
          dostarczono_at = COALESCE(dostarczono_at, ?), sprawdzono_at = ?
        WHERE reklamacja_id = ? AND waybill = ? AND przewoznik = ?`)
        .run(stan.status, stan.dostarczonoAt, teraz.toISOString(), id, String(w.waybill), String(w.przewoznik));
      if (Number(r.changes) !== 1) return false;
      /* Wpis przy PRZEJŚCIU; samo `sprawdzono_at` to księgowość pytania. */
      if (stan.dostarczonoAt) {
        logEvent("reklamacja_paczka_doreczona", "automat", null, { id }, undefined, database);
        return true;
      }
      if (stan.status !== null && stan.status !== (w.status ?? null)) {
        logEvent("reklamacja_paczka_stan", "automat", null, { id, status: stan.status }, undefined, database);
      }
      return false;
    })();
    if (doszla) wynik.doreczone++;
  }
  return wynik;
}
