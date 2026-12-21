import { KATEGORIE } from "./klasyfikacja-slownik.js";

/* ── Kto odpowiada: człowiek, cień czy sam agent ────────────────────────────
   Decyzja właściciela (makieta „Ustawienia agenta"): każda kategoria i każdy
   automat ma jeden z trzech trybów.

     ty    — agent tylko podsuwa szkic; automat nie zapisuje propozycji,
     cien  — automat zapisuje, co BY zrobił, a człowiek zatwierdza,
     sam   — automat robi to sam, a człowiek sprawdza próbkę.

   JEDEN KLUCZ W `wertis.env`: `AGENT_TRYBY`, lista `nazwa=tryb` po przecinku.
   Brak wpisu znaczy `cien`, bo tak pracuje dziś każdy przepływ. Tryb mieszka
   w pliku z tego samego powodu co `PRZEPLYW_NA_ZYWO`: zmiana tego, kto
   odpowiada klientowi, przechodzi przez próbę startu i zostawia ślad.

   „SAM" KATEGORII DAJE `PRZEPLYW_NA_ZYWO`, NIE TEN KLUCZ. Wysyłka na żywo ma
   tam swoją bramkę z listą kategorii przejrzanych w kodzie. Drugie źródło tej
   samej decyzji rozjechałoby się przy pierwszej zmianie. Dlatego kategoria
   przyjmuje tu tylko `ty` i `cien`.

   NAZWY ZNA REJESTR NIŻEJ. Automat dopisuje się tu nazwą i listą trybów,
   które jego kod obsługuje. Nieznana nazwa albo tryb zatrzymuje start serwera
   (`bledyKonfiguracji`): literówka nie może cicho znaczyć „cień".            */

export type TrybAgenta = "ty" | "cien" | "sam";

const TRYBY_KATEGORII: readonly TrybAgenta[] = ["ty", "cien"];

/** Każda nazwa, którą wolno wpisać do `AGENT_TRYBY`, z dozwolonymi trybami. */
export const DOZWOLONE_TRYBY: Readonly<Record<string, readonly TrybAgenta[]>> =
  Object.fromEntries(KATEGORIE.map((k) => [k, TRYBY_KATEGORII]));

/** Surowy wpis z pliku jako mapa. Czy kształt jest dobry, ocenia `bledyTrybow`. */
export function czytajTryby(surowe: string): Record<string, string> {
  const wynik: Record<string, string> = {};
  for (const czesc of surowe.split(",")) {
    const [nazwa, tryb] = czesc.split("=").map((x) => x.trim());
    if (nazwa) wynik[nazwa] = (tryb ?? "").toLowerCase();
  }
  return wynik;
}

/** Zdania dla `bledyKonfiguracji`: każda nieznana nazwa i każdy zły tryb. */
export function bledyTrybow(tryby: Record<string, string>): string[] {
  return Object.entries(tryby).flatMap(([nazwa, tryb]) => {
    const dozwolone = DOZWOLONE_TRYBY[nazwa];
    if (!dozwolone) return [`AGENT_TRYBY: „${nazwa}” — nie ma takiej kategorii ani automatu.`];
    if (!dozwolone.includes(tryb as TrybAgenta)) {
      return [`AGENT_TRYBY: ${nazwa}=${tryb} — dozwolone: ${dozwolone.join(", ")}.`];
    }
    return [];
  });
}

/** Tryb nazwy. Brak wpisu albo wpis nieważny daje `cien`, czyli stan bez zmian. */
export function trybAgenta(tryby: Record<string, string>, nazwa: string): TrybAgenta {
  const t = tryby[nazwa];
  return t && DOZWOLONE_TRYBY[nazwa]?.includes(t as TrybAgenta) ? t as TrybAgenta : "cien";
}
