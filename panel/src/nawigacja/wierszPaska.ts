/** Klasy przycisku w dolnym bloku paska — wspólne dla szukania, zgłoszenia i „Więcej”.
 *  Rozwinięty pasek rysuje wiersz z podpisem; zwinięty, ręcznie albo szerokością
 *  okna, same ikony. Nazwa zostaje w `aria-label`, więc czytnik nic nie traci. */
export const wierszPaska = (zwiniety: boolean) =>
  `flex h-10 shrink-0 items-center rounded-lg text-sm ${zwiniety
    ? "mx-auto w-10 justify-center"
    : "w-full gap-2.5 px-2.5 max-[1279px]:mx-auto max-[1279px]:w-10 max-[1279px]:justify-center max-[1279px]:gap-0 max-[1279px]:px-0"}`;
/** Podpis wiersza: widoczny tylko w rozwiniętym pasku. */
export const podpisPaska = (zwiniety: boolean) => zwiniety ? "sr-only" : "max-[1279px]:sr-only";
/** To, czego zwinięty pasek nie mieści wcale i czego czytnik nie potrzebuje. */
export const ukrytePaska = (zwiniety: boolean) => zwiniety ? "hidden" : "max-[1279px]:hidden";

/** Zaznaczona pozycja paska: zakładka i „Więcej”, gdy bieżący ekran leży w menu.
 *  Jasny wiersz i belka w barwie marki zamiast pełnego pomarańczowego bloku.
 *  Pełny blok był najgłośniejszą rzeczą na każdym ekranie i zagłuszał przycisk
 *  główny, który ma tę samą barwę i to on ma prowadzić rękę.
 *  Belka jest cieniem do środka, więc nie przesuwa ikony ani napisu. */
export const ZAKLADKA_AKTYWNA =
  "bg-white/10 font-semibold text-white shadow-[inset_3px_0_0_#FF9100] [&>svg:first-child]:text-wertis-amber";
/** Spoczynek wiersza w dolnym bloku: bez własnego tła, jak zakładki nad nim. */
export const WIERSZ_SPOKOJNY = "font-medium text-slate-300 hover:bg-white/5 hover:text-white";
