import { type Db, db as defaultDb, transaction } from "../db/db.js";
import { iloscLiczona } from "./ilosc-zwrotu.js";
import { zdarzenie } from "./zwrot-zapis.js";
import { logEvent } from "./events.js";

/* ── Lista robocza outletu ──────────────────────────────────────────────────
   Znacznik, którego nikt nie czyta, jest ślepym zaułkiem. Tu ma czytelnika:
   człowieka, który niesie używkę na regał i wystawia jej MM w Subiekcie.

   Lista mówi, CO czeka. Odkliknięcie mówi, że już nie czeka. Nic poza tym —
   żadnego dokumentu z naszej strony, bo magazyn outletowy obsługuje ręka. */

export interface PozycjaNaOutlet {
  pozycjaId: number;
  /**
   * Kartoteka składnika kompletu odłożonego na outlet; `null` to cała pozycja.
   *
   * Po nim odklikanie wie, który wiersz zdjąć: z jednej pozycji na regał
   * bywa niesiona sama część zestawu, a reszta jedzie MM-em na stan.
   */
  skladnikTwId: number | null;
  zwrotId: number;
  /** Numer zwrotu — po nim człowiek wraca do sprawy, gdy coś się nie zgadza. */
  numer: string;
  nazwa: string;
  /** Kartoteka, jeśli znana; bez niej zostaje sama nazwa z Allegro. */
  twId: number | null;
  symbol: string | null;
  ilosc: number;
  /**
   * Ile wartości ta sztuka straciła, w groszach.
   *
   * Nie ozdoba: to jest liczba, którą oddaliśmy klientowi MNIEJ, więc mówi
   * wprost, o ile przedmiot potaniał. Kto wycenia regał, ma ją pod ręką
   * zamiast szacować z pamięci.
   */
  potracenieGrosze: number | null;
  ocenionoAt: string | null;
}

/**
 * Pozycje ocenione „na outlet", których nikt jeszcze nie przeniósł.
 *
 * Kolejność od najstarszej: regał outletowy nie ma priorytetów, a przedmiot
 * leżący przy biurku od tygodnia jest jedyną rzeczą, o którą tu chodzi.
 */
export function pozycjeNaOutlet(database: Db = defaultDb()): PozycjaNaOutlet[] {
  const cale: PozycjaNaOutlet[] = (database.prepare(
    `SELECT p.id, p.zwrot_id, p.nazwa, p.tw_id, p.tw_symbol, p.ilosc, p.ilosc_zwrocona,
            p.potracenie_grosze, p.ocena_at,
            COALESCE(z.reference_number, z.external_id) AS numer
       FROM zwrot_klienta_pozycja p
       JOIN zwrot_klienta z ON z.id = p.zwrot_id
      WHERE p.ocena='outlet' AND p.outlet_at IS NULL
      ORDER BY p.ocena_at, p.id`).all() as Array<Record<string, unknown>>)
    .map((w) => ({
      pozycjaId: Number(w.id), skladnikTwId: null,
      zwrotId: Number(w.zwrot_id), numer: String(w.numer),
      nazwa: String(w.nazwa),
      twId: w.tw_id === null ? null : Number(w.tw_id),
      symbol: (w.tw_symbol as string) ?? null,
      /* TO, CO WRÓCIŁO, nie deklaracja klienta — ta sama reguła co przy
         koszyku (`iloscLiczona`). Na regał trafia tyle sztuk, ile leży
         w pudle. */
      ilosc: iloscLiczona(w as { ilosc: number; ilosc_zwrocona: number | null }),
      potracenieGrosze: w.potracenie_grosze === null ? null : Number(w.potracenie_grosze),
      ocenionoAt: (w.ocena_at as string) ?? null,
    }));

  /* SKŁADNIKI KOMPLETU czekają na tej samej liście, bo niesie je ta sama ręka
     do tego samego regału. Potrącenia nie mają: klient dostał za komplet
     całość, więc żadna liczba nie mówi, o ile ta część potaniała. */
  const skladniki: PozycjaNaOutlet[] = (database.prepare(
    `SELECT o.pozycja_id, o.tw_id, o.symbol, o.nazwa, o.ilosc, o.oznaczono_at,
            p.zwrot_id, COALESCE(z.reference_number, z.external_id) AS numer
       FROM zwrot_skladnik_outlet o
       JOIN zwrot_klienta_pozycja p ON p.id = o.pozycja_id
       JOIN zwrot_klienta z ON z.id = p.zwrot_id
      WHERE o.outlet_at IS NULL
      ORDER BY o.oznaczono_at, o.id`).all() as Array<Record<string, unknown>>)
    .map((w) => ({
      pozycjaId: Number(w.pozycja_id), skladnikTwId: Number(w.tw_id),
      zwrotId: Number(w.zwrot_id), numer: String(w.numer),
      nazwa: String(w.nazwa ?? ""),
      twId: Number(w.tw_id),
      symbol: (w.symbol as string) ?? null,
      ilosc: Number(w.ilosc),
      potracenieGrosze: null,
      ocenionoAt: String(w.oznaczono_at),
    }));

  /* Od najstarszej decyzji, bez względu na to, czy dotyczy całej pozycji,
     czy części — przy regale liczy się tylko, co leży najdłużej. */
  return [...cale, ...skladniki].sort((a, b) =>
    (a.ocenionoAt ?? "").localeCompare(b.ocenionoAt ?? "")
    || a.pozycjaId - b.pozycjaId
    || (a.skladnikTwId ?? 0) - (b.skladnikTwId ?? 0));
}

/**
 * Odklikanie: ta pozycja stoi już na regale outletowym.
 *
 * BEZ WERSJI ZWROTU, świadomie. To nie jest zmiana decyzji o zwrocie ani
 * o pieniądzach, tylko meldunek o wykonanej pracy fizycznej — a dwie osoby
 * meldujące to samo pudło nie mają o co się spierać. Powtórzenie jest ciche
 * i zostawia pierwszy podpis: liczy się, że towar tam JEST.
 */
export function przeniesionoNaOutlet(
  database: Db, pozycjaId: number, kto: { id: number; name: string }, teraz = new Date(),
  twId: number | null = null,
): { pozycjaId: number; outletAt: string } {
  if (twId != null) return przeniesionoSkladnik(database, pozycjaId, twId, kto, teraz);
  const p = database.prepare(
    "SELECT id, zwrot_id, nazwa, ocena, outlet_at FROM zwrot_klienta_pozycja WHERE id=?")
    .get(pozycjaId) as
    { id: number; zwrot_id: number; nazwa: string; ocena: string | null;
      outlet_at: string | null } | undefined;
  if (!p) throw new Error("Nie znaleziono pozycji zwrotu");
  if (p.ocena !== "outlet") {
    throw new Error(`„${p.nazwa}" nie jest oceniona na outlet — nie ma czego przenosić.`);
  }
  if (p.outlet_at) return { pozycjaId, outletAt: p.outlet_at };

  const at = teraz.toISOString();
  return transaction(database, () => {
    database.prepare(
      "UPDATE zwrot_klienta_pozycja SET outlet_at=?, outlet_przez=? WHERE id=?")
      .run(at, kto.name, pozycjaId);
    zdarzenie(database, Number(p.zwrot_id), "outlet",
      `${p.nazwa} — przeniesiono na regał outletowy`, { pozycjaId }, kto, at);
    logEvent("zwrot_outlet_przeniesiony", kto.name, null,
      { zwrotId: Number(p.zwrot_id), pozycjaId }, kto.id, database);
    return { pozycjaId, outletAt: at };
  })();
}

/**
 * Odklikanie jednego składnika kompletu — ta sama reguła co dla pozycji.
 *
 * Bez wersji zwrotu i po cichu przy powtórzeniu, bo to meldunek o pracy
 * fizycznej, a nie decyzja. Pierwszy podpis zostaje.
 */
function przeniesionoSkladnik(
  database: Db, pozycjaId: number, twId: number, kto: { id: number; name: string },
  teraz: Date,
): { pozycjaId: number; outletAt: string } {
  const w = database.prepare(
    `SELECT o.symbol, o.outlet_at, p.zwrot_id, p.nazwa
       FROM zwrot_skladnik_outlet o
       JOIN zwrot_klienta_pozycja p ON p.id = o.pozycja_id
      WHERE o.pozycja_id=? AND o.tw_id=?`).get(pozycjaId, twId) as
    { symbol: string | null; outlet_at: string | null; zwrot_id: number; nazwa: string }
    | undefined;
  if (!w) throw new Error("Ten składnik nie jest odłożony na outlet — nie ma czego przenosić.");
  if (w.outlet_at) return { pozycjaId, outletAt: w.outlet_at };

  const at = teraz.toISOString();
  return transaction(database, () => {
    database.prepare(`UPDATE zwrot_skladnik_outlet SET outlet_at=?, outlet_przez=?
      WHERE pozycja_id=? AND tw_id=?`).run(at, kto.name, pozycjaId, twId);
    zdarzenie(database, Number(w.zwrot_id), "outlet",
      `${w.symbol ?? twId} z „${w.nazwa}” — przeniesiono na regał outletowy`,
      { pozycjaId, twId }, kto, at);
    logEvent("zwrot_outlet_przeniesiony", kto.name, twId,
      { zwrotId: Number(w.zwrot_id), pozycjaId, twId }, kto.id, database);
    return { pozycjaId, outletAt: at };
  })();
}
