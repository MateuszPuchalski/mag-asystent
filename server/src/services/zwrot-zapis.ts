import type { Db } from "../db/db.js";

/* ── Zapisy biura: wspólna bramka ────────────────────────────────────────────
   Zapisy, po których `kubelekZwrotu` przesuwa zwrot: `werdykt`, ocena pozycji,
   `kwota_grosze` i `korekta_numer`.

   KONTROLA WSPÓŁBIEŻNOŚCI jak przy rozmowie: kolumna `wersja` pilnuje, żeby
   dwóch agentów nie zamknęło jednego zwrotu dwiema różnymi kwotami.       */

export class ZwrotConflict extends Error {
  constructor(message: string, public readonly szczegoly: Record<string, unknown>) {
    super(message);
  }
}

type StanZwrotu = { id: number; wersja: number; werdykt: string | null; zamkniety_at: string | null };

/** Wczytanie ze sprawdzeniem wersji. Zwraca stan sprzed zmiany. */
export function podKlucz(database: Db, zwrotId: number, wersja: number): StanZwrotu {
  const z = database.prepare(
    "SELECT id, wersja, werdykt, zamkniety_at FROM zwrot_klienta WHERE id=?")
    .get(zwrotId) as StanZwrotu | undefined;
  if (!z) throw new Error("Nie znaleziono zwrotu");
  if (Number(z.wersja) !== wersja) {
    throw new ZwrotConflict(
      "Zwrot zmienił się w międzyczasie — odśwież i sprawdź, co zrobił inny agent.",
      { wersja: Number(z.wersja), przyslana: wersja });
  }
  if (z.zamkniety_at) throw new Error("Zwrot jest zamknięty");
  return z;
}

/** Podbicie wersji po zapisie, żeby drugi agent dostał odmowę zamiast nadpisania. */
export const podnies = (database: Db, zwrotId: number) =>
  database.prepare("UPDATE zwrot_klienta SET wersja=wersja+1 WHERE id=?").run(zwrotId);

/** Wpis na osi zwrotu. Biuro czyta oś, dziennik `events` nie ma ekranu. */
export function zdarzenie(
  database: Db, zwrotId: number, rodzaj: string, tresc: string,
  dane: Record<string, unknown>, kto: { id: number; name: string }, kiedy: string,
): void {
  database.prepare(`INSERT INTO zwrot_zdarzenie
    (zwrot_id,rodzaj,tresc,dane_json,kiedy_at,kto,kto_user_id) VALUES (?,?,?,?,?,?,?)`)
    .run(zwrotId, rodzaj, tresc, JSON.stringify(dane), kiedy, kto.name, kto.id);
}
