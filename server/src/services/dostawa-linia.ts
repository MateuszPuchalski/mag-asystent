/* ── Pozycja dostawy: status i stos odłożeń ──────────────────────────────────
   Wspólny grunt plików `dostawa-*.ts`. Nie importuje żadnego z nich, więc
   każdy może z niego czytać bez cyklu.                                        */

/**
 * Status pozycji wynikający z samej liczby odłożonych sztuk.
 *
 * Jedno źródło dla korekty, cofnięcia i wycofania zgłoszenia. Trzy własne
 * warunki rozjechałyby się przy pierwszej zmianie, a objawem byłaby pozycja
 * „odłożona" z zerem sztuk po jednej z tych dróg.
 */
export function statusZIlosci(odlozone: number, naDokumencie: number): "done" | "partial" | "todo" {
  return odlozone >= naDokumencie ? "done" : odlozone > 0 ? "partial" : "todo";
}

/**
 * Stos przepisów z kolumny `delivery_line.cofniecie`, najstarszy pierwszy.
 * Pusta tablica = nie ma czego cofać (NULL, po korekcie albo po cofnięciu).
 */
export function stosOdlozen(kolumna: string | null | undefined): CofniecieOdlozenia[] {
  if (!kolumna) return [];
  try {
    const v = JSON.parse(kolumna) as CofniecieOdlozenia | CofniecieOdlozenia[];
    return Array.isArray(v) ? v : [v];
  } catch {
    return [];
  }
}

/** Jeden element stosu `delivery_line.cofniecie` — przepis na cofnięcie jednego odłożenia. */
export interface CofniecieOdlozenia {
  /** Ile sztuk dołożyło to odłożenie. */
  qty: number;
  /** Na jaką półkę. */
  lok: string;
  /** ZAMIEŃ albo DODAJ — ta sama akcja obowiązuje przy zmianie półki. */
  akcja: "add" | "replace";
  /** Pole adresów kartoteki PRZED odłożeniem; cofnięcie wraca do niego. */
  locsPrzed: string;
  /**
   * Zadanie `set_location`, które dziś niesie adres tej pozycji; `null` =
   * żadne. Zmiana półki podmienia je na nowe, więc to nie zawsze jest
   * zadanie z samego odłożenia.
   */
  queueId: number | null;
  /** Co to zadanie zapisze w Subiekcie. */
  pole: string | null;
  /**
   * Co zostaje w Subiekcie, gdy to zadanie się anuluje. Po odłożeniu to
   * `locsPrzed`, ale po zmianie półki na zadaniu JUŻ WYKONANYM jest nim
   * tamten, błędny zapis — i cofnięcie musi wtedy napisać adres od nowa.
   */
  baza: string;
  lokPrzed: string | null;
  statusPrzed: string;
  doneAtPrzed: string | null;
  doneByPrzed: string | null;
}

/**
 * Statusy linii, które nie wracają już do rutyny alejkowej.
 *
 * Eksportowane, bo postęp liczą trzy miejsca — `getDelivery`, `closeIfComplete`
 * i podgląd biura. Trzy własne listy rozjechałyby się przy pierwszym nowym
 * statusie, a objawem byłaby dostawa „zamknięta" z niezerowym licznikiem.
 */
export const TERMINAL_LINE: ReadonlySet<string> = new Set(["done", "skipped", "problem"]);

export interface WierszDoZamkniecia {
  id: number;
  tw_symbol: string;
  tw_nazwa: string;
  ilosc_dok: number;
  ilosc_odlozona: number | null;
  unit: string | null;
}
