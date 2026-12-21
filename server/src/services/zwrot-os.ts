import { type Db, transaction } from "../db/db.js";
import { ZwrotConflict, zdarzenie } from "./zwrot-zapis.js";
import { logEvent } from "./events.js";

/* ── Notatka biura i oś zwrotu ───────────────────────────────────────────────
   Dwie strony jednej sprawy: co biuro ZAPISAŁO od siebie i co się ze zwrotem
   DZIAŁO.                                                                   */

export interface WpisOsiZwrotu {
  id: number;
  rodzaj: string;
  tresc: string | null;
  kiedy: string;
  kto: string | null;
  dane: Record<string, unknown> | null;
}

/**
 * Oś zwrotu — rosnąco po czasie, czyli w kolejności pracy.
 *
 * Najnowsze na górze byłoby kolejnością SZUKANIA, a tu czyta się drogę sprawy
 * od początku: przyjęcie, ocena, kwota, korekta, pieniądze. Tę samą kolejność
 * ma oś rozmowy w skrzynce i to jest ten sam nawyk.
 *
 * `dane_json` wychodzi rozpakowane, bo panel odróżnia po nim numer korekty
 * znaleziony przez automat od przepisanego ręką. Zepsuty JSON oddajemy jako
 * `null` zamiast wywracać całą oś — jeden wiersz nie ma prawa zabrać reszty.
 */
export function osZwrotu(database: Db, zwrotId: number): WpisOsiZwrotu[] {
  const wiersze = database.prepare(
    `SELECT id, rodzaj, tresc, dane_json, kiedy_at, kto
       FROM zwrot_zdarzenie WHERE zwrot_id=? ORDER BY kiedy_at, id`)
    .all(zwrotId) as Array<Record<string, unknown>>;
  return wiersze.map((w) => {
    let dane: Record<string, unknown> | null = null;
    try {
      dane = w.dane_json ? JSON.parse(String(w.dane_json)) as Record<string, unknown> : null;
    } catch { dane = null; }
    return {
      id: Number(w.id),
      rodzaj: String(w.rodzaj),
      tresc: (w.tresc as string) ?? null,
      kiedy: String(w.kiedy_at),
      kto: (w.kto as string) ?? null,
      dane,
    };
  });
}

/** Stan notatki po zapisie — panel odświeża z tego nagłówek zwrotu. */
export interface StanNotatki {
  notatka: string | null;
  notatkaAt: string | null;
  notatkaPrzez: string | null;
  maPoprzednia: boolean;
  wersja: number;
}

function wierszNotatki(database: Db, zwrotId: number) {
  const w = database.prepare(
    `SELECT wersja, notatka, notatka_poprzednia, notatka_at, notatka_przez
       FROM zwrot_klienta WHERE id=?`).get(zwrotId) as Record<string, unknown> | undefined;
  if (!w) throw new Error("Nie znaleziono zwrotu");
  return w;
}

const stanNotatki = (w: Record<string, unknown>): StanNotatki => ({
  notatka: (w.notatka as string) ?? null,
  notatkaAt: (w.notatka_at as string) ?? null,
  notatkaPrzez: (w.notatka_przez as string) ?? null,
  maPoprzednia: ((w.notatka_poprzednia as string) ?? null) !== null,
  wersja: Number(w.wersja),
});

/**
 * Sprawdzenie wersji BEZ bramki na zwrocie zamkniętym.
 *
 * `podKlucz` odmawia przy `zamkniety_at` i ma rację przy decyzjach: one
 * zmieniają to, co obiecaliśmy klientowi. Notatka niczego nie obiecuje —
 * zapisuje ustalenie biura — a najczęściej dopisuje się ją PO zamknięciu,
 * gdy sprawa wraca pytaniem. Ta sama decyzja co przy zapisie przelewu.
 */
function wersjaSieZgadza(w: Record<string, unknown>, wersja: number | undefined): void {
  if (wersja === undefined) return;
  if (Number(w.wersja) !== wersja) {
    throw new ZwrotConflict(
      "Zwrot zmienił się w międzyczasie — odśwież i sprawdź, co zrobił inny agent.",
      { wersja: Number(w.wersja), przyslana: wersja });
  }
}

/* ZWROT NIE MA ZNACZNIKA „BIORĘ TO", a reklamacja ma. Reklamację prowadzi
   konkretna osoba w rozmowie z klientem; zwrot przechodzi przez biuro jako
   kolejka decyzji. Kolumny `prowadzi*` zostają w tabeli nieczytane, bo
   przebudowa tabeli niesie więcej ryzyka, niż kupuje. */

/**
 * Zapis notatki. Poprzednia treść zostaje na wierszu — stąd cofnięcie.
 *
 * DO DZIENNIKA IDZIE DŁUGOŚĆ, NIGDY TREŚĆ, i tak samo na oś: notatka bywa
 * zdaniem o kliencie, a `events` nie ma retencji (§9 architektury). Oś niesie
 * sam fakt zapisu, bo treść i tak stoi w nagłówku zwrotu.
 */
export function zapiszNotatkeZwrotu(
  database: Db, zwrotId: number, notatka: string | null,
  kto: { id: number; name: string }, wersja?: number, teraz = new Date(),
): StanNotatki {
  return transaction(database, () => {
    const w = wierszNotatki(database, zwrotId);
    wersjaSieZgadza(w, wersja);
    const wartosc = (notatka ?? "").trim() || null;
    const at = teraz.toISOString();
    database.prepare(`UPDATE zwrot_klienta
      SET notatka=?, notatka_poprzednia=?, notatka_at=?, notatka_przez=?, notatka_user_id=?,
          wersja=wersja+1
      WHERE id=?`).run(wartosc, (w.notatka as string) ?? null, at, kto.name, kto.id, zwrotId);
    zdarzenie(database, zwrotId, wartosc === null ? "notatka_zdjeta" : "notatka",
      wartosc === null ? "Notatka skasowana" : "Notatka biura zmieniona",
      { znakow: wartosc?.length ?? 0 }, kto, at);
    logEvent(wartosc === null ? "zwrot_notatka_zdjeta" : "zwrot_notatka", kto.name, null,
      { zwrotId, znakow: wartosc?.length ?? 0 }, kto.id, database);
    return stanNotatki(wierszNotatki(database, zwrotId));
  })();
}

/**
 * Cofnięcie ZMIANY notatki — jeden szczebel, przez zamianę.
 *
 * Bieżąca treść ląduje w `notatka_poprzednia`, więc drugie kliknięcie wraca
 * tam, gdzie było. Wiersz sprzed tego wydania nie zna swojej poprzedniej
 * treści i dostaje odmowę ze zdaniem, a nie ciche nic.
 */
export function cofnijNotatkeZwrotu(
  database: Db, zwrotId: number, kto: { id: number; name: string },
  wersja?: number, teraz = new Date(),
): StanNotatki {
  return transaction(database, () => {
    const w = wierszNotatki(database, zwrotId);
    wersjaSieZgadza(w, wersja);
    const poprzednia = (w.notatka_poprzednia as string) ?? null;
    if (poprzednia === null) throw new Error("Nie ma do czego wracać — to pierwsza notatka");
    const at = teraz.toISOString();
    database.prepare(`UPDATE zwrot_klienta
      SET notatka=?, notatka_poprzednia=?, notatka_at=?, notatka_przez=?, notatka_user_id=?,
          wersja=wersja+1
      WHERE id=?`).run(poprzednia, (w.notatka as string) ?? null, at, kto.name, kto.id, zwrotId);
    zdarzenie(database, zwrotId, "notatka_cofnieta", "Cofnięto zmianę notatki",
      { znakow: poprzednia.length }, kto, at);
    logEvent("zwrot_notatka_cofnieta", kto.name, null,
      { zwrotId, znakow: poprzednia.length }, kto.id, database);
    return stanNotatki(wierszNotatki(database, zwrotId));
  })();
}
