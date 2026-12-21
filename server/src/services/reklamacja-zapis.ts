import { type Db, transaction } from "../db/db.js";
import { type WierszReklamacji, zWiersza, type Wiersz } from "./reklamacje.js";
import { logEvent } from "./events.js";

/* ── Zapisy biura w reklamacji ───────────────────────────────────────────────
   Prowadzący i notatka, zawsze za bramką wersji. Werdykt i odpowiedź mają
   własne pliki, bo wychodzą do Allegro.                                    */


/** Awaria pracy z reklamacją; `kod` niesie status HTTP dla trasy. */
export class BladReklamacji extends Error {
  constructor(message: string, readonly kod = 400) {
    super(message);
    this.name = "BladReklamacji";
  }
}

/**
 * Konflikt 409 — panel dostaje ładunek i pokazuje, co się zmieniło.
 *
 * Zdanie jest PARAMETREM, bo powodów jest kilka i każdy każe co
 * innego zrobić: cudza zmiana rekordu (odśwież), dopisek klienta albo doradcy
 * (przeczytaj i zdecyduj), zamknięta rozmowa (nie da się już nic wysłać).
 * Jedno zdanie na wszystkie trzy kazałoby agentowi zgadywać, na co patrzy.
 */
export class ReklamacjaConflict extends Error {
  constructor(
    readonly szczegoly: Record<string, unknown>,
    message = "Reklamacja zmieniła się, odkąd ją otworzyłeś — odśwież i spróbuj jeszcze raz",
  ) {
    super(message);
    this.name = "ReklamacjaConflict";
  }
}

/**
 * Wiersz do mutacji plus kontrola wersji.
 *
 * Warunek na `typ` stoi przy ZAPISIE, nie tylko przy odczycie, i to jest
 * sedno: bez niego trasa reklamacji przyjęłaby werdykt na wierszu dawnej
 * dyskusji, której Allegro werdyktu nie przyjmie („Not a valid operation for
 * disputes").
 */
export function doZapisu(
  database: Db, id: number, wersja: number | undefined,
) {
  const w = database.prepare(
    "SELECT id, wersja, prowadzi, prowadzi_user_id FROM reklamacja_klienta WHERE id=? AND typ='CLAIM'",
  ).get(id) as
    { id: number; wersja: number; prowadzi: string | null; prowadzi_user_id: number | null }
    | undefined;
  if (!w) throw new BladReklamacji(`Reklamacja ${id} nie istnieje`, 404);
  if (wersja !== undefined && Number(w.wersja) !== Number(wersja)) {
    throw new ReklamacjaConflict({ wersja: Number(w.wersja), prowadzi: w.prowadzi });
  }
  return w;
}

/**
 * Kto prowadzi reklamację — ZNACZNIK, nie zamek.
 *
 * Reklamacja przed werdyktem nie ma ŻADNEGO zapisu, przy którym nazwisko
 * pojawiłoby się samo: nie ma szkicu jak rozmowa ani oceny towaru jak zwrot.
 * Dlatego jest jawny przycisk, a nie stempel przy okazji. Doktryna
 * `stempelProwadzi` z pytań — znacznik dla reszty biura, żeby dwie osoby nie
 * wzięły tej samej sprawy przy dwóch biurkach.
 *
 * Ponowne kliknięcie ZDEJMUJE znacznik. Bez tego jedyną drogą wyjścia
 * z pomyłkowego przejęcia byłby cudzy werdykt.
 *
 * ZDEJMOWANIE ROZSTRZYGA TOŻSAMOŚĆ, NIE IMIĘ: dwie osoby o tym samym imieniu
 * nie mogą zdejmować sobie znacznika nawzajem. Wiersz zastany bez `prowadzi_user_id` (migracja nie
 * umiała dopasować imienia) traktujemy jako CUDZY: zabranie sprawy jest
 * odwracalne jednym kliknięciem, ciche zdjęcie cudzego znacznika nie.
 */
export function stempelProwadzi(
  database: Db, id: number, autor: { id: number; name: string }, wersja?: number,
): WierszReklamacji {
  return transaction(database, () => {
    const w = doZapisu(database, id, wersja);
    const zdejmuje = w.prowadzi_user_id !== null && Number(w.prowadzi_user_id) === autor.id;
    database.prepare(`UPDATE reklamacja_klienta
      SET prowadzi=?, prowadzi_user_id=?, prowadzi_at=?, wersja=wersja+1
      WHERE id=? AND typ='CLAIM'`).run(
      zdejmuje ? null : autor.name, zdejmuje ? null : autor.id,
      zdejmuje ? null : new Date().toISOString(), id);
    logEvent("reklamacja_prowadzi", autor.name, null, { id, zdjete: zdejmuje },
      autor.id, database);
    return zWiersza(
      database.prepare("SELECT * FROM reklamacja_klienta WHERE id=? AND typ='CLAIM'")
        .get(id) as Wiersz,
      Date.now());
  })();
}

/**
 * Notatka biura — nasze ustalenia, których Allegro nie zna.
 *
 * Do dziennika idzie DŁUGOŚĆ, nigdy treść: notatka bywa zdaniem o kliencie,
 * a `events` nie ma retencji i nie jest kasowane (§9 architektury).
 */
export function zapiszNotatke(
  database: Db, id: number, notatka: string | null,
  autor: { id: number; name: string }, wersja?: number,
): WierszReklamacji {
  return transaction(database, () => {
    doZapisu(database, id, wersja);
    pisanieNotatki(database, id, notatka, autor);
    return zWiersza(
      database.prepare("SELECT * FROM reklamacja_klienta WHERE id=? AND typ='CLAIM'")
        .get(id) as Wiersz,
      Date.now());
  })();
}

/**
 * Zapis notatki.
 *
 * POPRZEDNIA TREŚĆ ZOSTAJE NA WIERSZU, żeby zmianę dało się cofnąć. Notatka
 * jest polem swobodnym, które nadpisuje ten, kto pisze ostatni.
 */
function pisanieNotatki(
  database: Db, id: number, notatka: string | null,
  autor: { id: number; name: string },
): void {
  const wartosc = (notatka ?? "").trim() || null;
  const w = database.prepare(
    "SELECT notatka FROM reklamacja_klienta WHERE id=? AND typ='CLAIM'")
    .get(id) as { notatka: string | null } | undefined;
  database.prepare(`UPDATE reklamacja_klienta
    SET notatka=?, notatka_poprzednia=?, notatka_at=?, notatka_przez=?, notatka_user_id=?,
        wersja=wersja+1
    WHERE id=? AND typ='CLAIM'`)
    .run(wartosc, w?.notatka ?? null, new Date().toISOString(), autor.name, autor.id, id);
  /* Do dziennika idzie DŁUGOŚĆ, nigdy treść — ani bieżąca, ani poprzednia.
     `events` nie ma retencji (§9 architektury), a notatka bywa zdaniem
     o kliencie. */
  logEvent("reklamacja_notatka", autor.name, null, { id, znakow: wartosc?.length ?? 0 },
    autor.id, database);
}

/**
 * Cofnięcie ZMIANY notatki — jeden szczebel, przez zamianę.
 *
 * Bieżąca treść ląduje w `notatka_poprzednia`, więc drugie kliknięcie wraca
 * tam, gdzie było. Tabela historii dla pola, którego nikt nie audytuje, byłaby
 * drugim miejscem na te same dane osobowe.
 *
 * `false` znaczy „nie ma do czego wracać" i NIE jest błędem.
 */
function cofnijNotatkeSprawy(
  database: Db, id: number, autor: { id: number; name: string },
): boolean {
  const w = database.prepare(
    "SELECT notatka, notatka_poprzednia FROM reklamacja_klienta WHERE id=? AND typ='CLAIM'")
    .get(id) as { notatka: string | null; notatka_poprzednia: string | null } | undefined;
  if (!w || w.notatka_poprzednia === null) return false;
  database.prepare(`UPDATE reklamacja_klienta
    SET notatka=?, notatka_poprzednia=?, notatka_at=?, notatka_przez=?, notatka_user_id=?,
        wersja=wersja+1
    WHERE id=? AND typ='CLAIM'`)
    .run(w.notatka_poprzednia, w.notatka, new Date().toISOString(), autor.name, autor.id, id);
  logEvent("reklamacja_notatka_cofnieta", autor.name, null,
    { id, znakow: w.notatka_poprzednia.length }, autor.id, database);
  return true;
}

/** Cofnięcie zmiany notatki przy REKLAMACJI. */
export function cofnijNotatke(
  database: Db, id: number, autor: { id: number; name: string }, wersja?: number,
): WierszReklamacji {
  return transaction(database, () => {
    doZapisu(database, id, wersja);
    if (!cofnijNotatkeSprawy(database, id, autor)) {
      throw new BladReklamacji("Ta notatka nie ma poprzedniej wersji", 409);
    }
    return zWiersza(
      database.prepare("SELECT * FROM reklamacja_klienta WHERE id=? AND typ='CLAIM'")
        .get(id) as Wiersz,
      Date.now());
  })();
}
