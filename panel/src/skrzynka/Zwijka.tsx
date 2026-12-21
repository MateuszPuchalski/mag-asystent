import React from "react";
import { ChevronDown, ChevronRight, type LucideIcon } from "lucide-react";

/**
 * ZWIJANY BLOK — jedna implementacja dla całej karty Copilota.
 *
 * Zgłoszenie właściciela: „panel jest zbyt zatłoczony, użyj technik, aby
 * zwiększyć obszar roboczy". Na jego zrzucie pod szkicem stały trzy bloki,
 * każdy otwarty, każdy zjadający wysokość niezależnie od tego, czy agent
 * właśnie go potrzebuje.
 *
 * Dekalog ergonomii, punkt 2, obowiązuje panel tak samo jak kolektor:
 * „reszta zostaje wizualnie drugorzędna albo ukryta; szczegóły chowa
 * `Collapsible`, a nie kolejny ekran". Ten plik jest panelowym odpowiednikiem
 * tamtego `Collapsible.kt`.
 *
 * DLACZEGO WSPÓLNY, a nie trzy razy `useState` w trzech plikach: trzy kopie
 * rozjechałyby się przy pierwszej poprawce, a różnica między nimi jest
 * wyłącznie w treści nagłówka. Tak samo jak przy `wTransakcji` — jedna reguła,
 * wielu wołających.
 *
 * STAN LICZY SIĘ RAZ, przy pierwszym renderze. Przeliczanie go przy każdym
 * odświeżeniu zamykałoby blok agentowi pod ręką; rodzic steruje resetem przez
 * `key`, tak jak robi to karta szkicu czasem powstania szkicu.
 *
 * `pamietajJako` przedłuża ten stan poza jedno wejście na ekran.
 * Zwinięcie bloku jest NAWYKIEM STANOWISKA, a nie decyzją na jedną sprawę:
 * agent, który zwija Copilota, robi to dlatego, że pracuje bez niego, a nie
 * dlatego, że akurat ta reklamacja go nie potrzebuje. Bez pamięci musiałby
 * klikać przy każdej — dekalog ergonomii, punkt 3: optymalizuj dla użycia
 * dziesięciotysięcznego, nie pierwszego.
 *
 * Wzorzec wzięty z `sprawy/Moje.tsx`, razem z jego granicą: pamiętamy
 * WYGLĄD, nigdy filtru, który ukrywa pracę. Zwinięty Copilot nie chowa ani
 * jednej sprawy z kolejki, więc ta granica jest po bezpiecznej stronie.
 */
/* Prywatne okno rzuca przy odczycie I przy zapisie — wtedy wybór zostaje na
   jedno wejście na ekran. Ten sam wzorzec co sito w `sprawy/Moje.tsx`. */
export function zapamietane(klucz: string | undefined): boolean | null {
  if (!klucz) return null;
  try {
    const v = localStorage.getItem(klucz);
    return v === "1" ? true : v === "0" ? false : null;
  } catch { return null; }
}

export function zapamietaj(klucz: string | undefined, otwarte: boolean): void {
  if (!klucz) return;
  try { localStorage.setItem(klucz, otwarte ? "1" : "0"); } catch { /* prywatne okno */ }
}

export function Zwijka(p: {
  tytul: string;
  /** Ikona nagłówka; bez niej blok ma sam tytuł. */
  Ikona?: LucideIcon;
  /** Zdanie obok tytułu — mówi, CO jest w środku, gdy blok jest zamknięty. */
  podpis?: string;
  /** Plakietka wołająca o uwagę, np. „1 do sprawdzenia”. */
  plakietka?: React.ReactNode;
  domyslnieOtwarte?: boolean;
  /** Klucz w `localStorage`; bez niego wybór żyje jedno wejście na ekran. */
  pamietajJako?: string;
  /**
   * Sygnał z innego miejsca ekranu: każda NOWA wartość otwiera blok,
   * przewija do niego i stawia fokus na nagłówku.
   *
   * Głowica reklamacji wskazuje tak inną otwartą sprawę tego zakupu.
   * Wartość zastana przy montażu niczego nie robi, bo przejście do innej
   * sprawy nie może kraść fokusu z pola, w którym agent pisze.
   */
  otworz?: number;
  /**
   * Cichy kształt: sam odnośnik ze strzałką, bez ramki i bez „rozwiń”.
   * Opakowanie znika z układu (`contents`), więc rodzic `flex flex-wrap`
   * stawia nagłówki kilku cichych bloków w JEDNYM rzędzie, a otwarte treści
   * schodzą pod ten rząd na pełną szerokość.
   */
  cicha?: boolean;
  children: React.ReactNode;
}) {
  const [otwarte, setOtwarte] = React.useState(
    () => zapamietane(p.pamietajJako) ?? p.domyslnieOtwarte ?? false);
  const { Ikona } = p;
  const naglowek = React.useRef<HTMLButtonElement | null>(null);
  const sygnal = React.useRef(p.otworz);
  React.useEffect(() => {
    if (p.otworz === undefined || p.otworz === sygnal.current) return;
    sygnal.current = p.otworz;
    setOtwarte(true);
    naglowek.current?.scrollIntoView?.({ block: "nearest" });
    naglowek.current?.focus();
  }, [p.otworz]);

  const przelacz = () => {
    const nowe = !otwarte;
    setOtwarte(nowe);
    zapamietaj(p.pamietajJako, nowe);
  };

  if (p.cicha) {
    return <div className="contents">
      <button ref={naglowek} type="button" aria-expanded={otwarte} onClick={przelacz}
        className="inline-flex min-h-8 items-center gap-1 rounded text-left text-xs text-slate-700 hover:text-slate-900">
        {otwarte ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
        <span className="font-semibold">{p.tytul}</span>
        {p.podpis && <span className="text-slate-600">· {p.podpis}</span>}
        {p.plakietka}
      </button>
      <div className="order-last basis-full rounded border border-slate-200 bg-white" hidden={!otwarte}>{p.children}</div>
    </div>;
  }

  return <div className="mt-2 rounded border border-slate-200 bg-white">
    <button
      ref={naglowek}
      type="button"
      className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-xs text-slate-700"
      aria-expanded={otwarte}
      onClick={przelacz}
    >
      {Ikona && <Ikona size={14} aria-hidden="true" />}
      <span className="font-semibold">{p.tytul}</span>
      {p.podpis && <span className="min-w-0 truncate text-slate-500">{p.podpis}</span>}
      {p.plakietka}
      <span className="ml-auto shrink-0 text-slate-500">{otwarte ? "zwiń" : "rozwiń"}</span>
    </button>
    <div className="border-t border-slate-100" hidden={!otwarte}>{p.children}</div>
  </div>;
}
