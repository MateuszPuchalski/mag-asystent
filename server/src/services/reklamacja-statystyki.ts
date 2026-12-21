import { type Db, db as defaultDb } from "../db/db.js";
import { config } from "../config.js";
import { STATUSY_KONCOWE } from "./statusy-spraw.js";
import {
  WERDYKT_WYDANY, DZIEN_MS, kubelek, poTerminieDni, rozstrzygnieta, dniDoTerminu,
} from "./reklamacja-reguly.js";
import { type Wiersz, rdzenWiersza, tekst } from "./reklamacje.js";

/* ── Liczby nad kolejką reklamacji ───────────────────────────────────────────
   Sam odczyt: próg kolejki i trend, bez składania wierszy dla ekranu.      */

/** Ile spraw próg schował i czy któraś z nich to jeszcze praca. */
export interface ProgKolejki {
  /** Próg w ISO albo `null`, gdy go nie ma. Panel pisze z niego zdanie. */
  od: string | null;
  ukrytych: number;
  /**
   * Ile UKRYTYCH spraw ma jeszcze żywy obowiązek: nierozstrzygnięta i z terminem
   * decyzji w przyszłości.
   *
   * TO JEST CAŁY BEZPIECZNIK TEGO PROGU i dlatego liczy się osobno. Próg daty
   * jest narzędziem tępym: nie pyta, czy sprawa jest skończona, tylko kiedy
   * wpłynęła. Zwykle ta liczba będzie zerem, bo próg stoi kwartał wstecz —
   * ale dzień, w którym nie będzie, jest dokładnie tym dniem, dla którego ją
   * liczymy. Bez niej sprawa z żywym zegarem znikałaby po cichu, a to jest
   * gorsze niż kolejka pokazująca za dużo.
   */
  ukrytychZTerminem: number;
}

/**
 * Co próg schował — liczone w bazie, nie na liście.
 *
 * Liczenie na liście byłoby niemożliwe z definicji: lista to właśnie te
 * sprawy, które próg PRZEPUŚCIŁ. Stąd osobne zapytanie z warunkiem
 * zanegowanym.
 *
 */
export function progKolejki(
  database: Db = defaultDb(), teraz = Date.now(),
  od: string | null = config.allegro.reklamacjeOd,
): ProgKolejki {
  if (!od) return { od: null, ukrytych: 0, ukrytychZTerminem: 0 };
  /* Listy statusów wchodzą do SQL-a ZE STAŁYCH, nie przepisane ręką. Druga
     kopia tych samych wartości rozjechałaby się z pierwszą przy najbliższej
     zmianie. */
  const koncowe = STATUSY_KONCOWE.map(() => "?").join(",");
  const wydane = WERDYKT_WYDANY.map(() => "?").join(",");
  const w = database.prepare(`
    SELECT COUNT(*) AS ile,
           SUM(CASE WHEN r.decyzja_do IS NOT NULL AND r.decyzja_do >= ?
                     AND COALESCE(r.status_allegro,'') NOT IN (${koncowe})
                     AND COALESCE(r.werdykt_status,'') NOT IN (${wydane})
                    THEN 1 ELSE 0 END) AS z_terminem
      FROM reklamacja_klienta r
     WHERE r.typ = 'CLAIM' AND r.otwarto_at < ?`)
    .get(new Date(teraz).toISOString(), ...STATUSY_KONCOWE, ...WERDYKT_WYDANY, od) as Wiersz;
  return {
    od,
    ukrytych: Number(w?.ile ?? 0),
    ukrytychZTerminem: Number(w?.z_terminem ?? 0),
  };
}

/** Liczba na kaflu i ta sama liczba tydzień temu; `null` = nie da się odtworzyć. */
export interface TrendLicznika {
  teraz: number;
  tydzienTemu: number | null;
}

/**
 * Kafle nad kolejką reklamacji.
 *
 * `null` w trendzie znaczy „nie umiemy tego uczciwie odtworzyć" i panel
 * pokazuje wtedy zdanie zamiast strzałki. Zero znaczy zero. Trend zmyślony
 * z niepełnej historii jest gorszy od braku trendu, bo wygląda na pomiar.
 */
export interface StatystykiReklamacji {
  doDecyzji: TrendLicznika;
  doOdpowiedzi: TrendLicznika;
  poTerminie: TrendLicznika;
  sredniDniDoWerdyktu: { teraz: number | null; poprzednio: number | null; okresDni: number };
}

/** Okno średniego czasu do werdyktu; miesiąc wyrównuje tydzień z urlopem. */
const OKRES_WERDYKTU_DNI = 30;
/** Jak daleko wstecz patrzy trend kafli. */
const TREND_DNI = 7;

const czas = (v: unknown): number | null => {
  const t = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : null;
};

/**
 * Średnia z dni, zaokrąglona do jednej dziesiątej; pusta lista daje `null`.
 * Zero spraw to brak pomiaru, a nie średnia równa zeru.
 */
function sredniaDni(dni: number[]): number | null {
  if (dni.length === 0) return null;
  return Math.round((dni.reduce((a, b) => a + b, 0) / dni.length) * 10) / 10;
}

/**
 * Statystyki kafli — CZYSTY ODCZYT całej tabeli reklamacji, bez progu kolejki.
 *
 * BEZ PROGU, bo kafel odpowiada na pytanie o obowiązek, a nie o widok. Próg
 * daty chowa archiwum z listy, ale sprawa z żywym terminem sprzed progu dalej
 * jest do decyzji (patrz `ukrytychZTerminem`).
 *
 * TERAZ liczy się tym samym `kubelek`, co kolejka, ze stanu złożonego przez
 * `rdzenWiersza`. Dwie reguły „do decyzji" rozjechałyby kafel z licznikiem
 * kubełka przy pierwszej poprawce jednej z nich. „Po terminie" to podzbiór
 * DO DECYZJI z minionym terminem: ta sama grupa, którą panel rysuje
 * w kubełku. Sprawa bez terminu się nie liczy, bo „Allegro terminu nie
 * podało" nie znaczy „minął". Sprawa BEZ RUCHU też nie, bo zeszła z pracy.
 *
 * TYDZIEŃ TEMU to ten sam `kubelek` zapytany o chwilę T−7 dni, z czterema
 * założeniami, bo historii stanu nie zapisujemy:
 * 1. Moment rozstrzygnięcia znamy WYŁĄCZNIE przy naszym werdykcie
 *    (`werdykt_at`). Rozstrzygnięcie po stronie Allegro (Centrum Sprzedaży,
 *    wycofanie przez kupującego) nie zostawia daty. Gdy choć jedna taka sprawa
 *    mogła tydzień temu leżeć w liczonym kubełku, trend jest `null`. Liczba
 *    z takim założeniem byłaby zgadywaniem.
 * 2. Stan czatu bierzemy dzisiejszy. Rozstrzyga on tylko o BEZ RUCHU
 *    (czat zamknięty i termin minął ponad miesiąc wcześniej); sprawa, której
 *    czat zamknięto w ostatnim tygodniu, liczy się tydzień temu jako bez ruchu.
 * 3. `otwarto_at` to otwarcie ALBO ponowne otwarcie, więc sprawa wznowiona
 *    w ostatnim tygodniu tydzień temu nie istniała.
 * 4. Termin decyzji bierzemy dzisiejszy, bo poprzedniego nie zapisujemy.
 *    Termin przesunięty przez Allegro w ostatnim tygodniu przesuwa też trend.
 *
 * DO ODPOWIEDZI tydzień temu jest zawsze `null`. Ten kubełek zależy od statusu
 * ostatniej wiadomości u Allegro i od tego, czy sprawa była już rozstrzygnięta.
 * Statusu z przeszłości nie zapisujemy. Rozmów spraw rozstrzygniętych
 * synchronizacja nie dociąga, więc `reklamacja_wiadomosc` jest dla nich niepełna.
 *
 * ŚREDNI CZAS DO WERDYKTU liczy tylko NASZE werdykty, wydane tak, jak liczy je
 * `rozstrzygnieta` (`sent` i `send_uncertain`): to moment, w którym sprawa
 * zeszła z DO DECYZJI. Werdykt sprzed `otwarto_at` (sprawa wznowiona po nim)
 * wypada, bo ujemny czas nie mierzy niczego.
 */
export function statystykiReklamacji(
  database: Db = defaultDb(), teraz = Date.now(),
): StatystykiReklamacji {
  const wiersze = database.prepare(
    "SELECT r.* FROM reklamacja_klienta r WHERE r.typ = 'CLAIM'").all() as Wiersz[];
  const przedTygodniem = teraz - TREND_DNI * DZIEN_MS;
  const odOkresu = teraz - OKRES_WERDYKTU_DNI * DZIEN_MS;
  const odPoprzedniego = teraz - 2 * OKRES_WERDYKTU_DNI * DZIEN_MS;

  let doDecyzji = 0, doOdpowiedzi = 0, poTerminie = 0;
  let decyzjaTydzien = 0, poTerminieTydzien = 0;
  let decyzjaNiepewna = false, poTerminieNiepewna = false;
  const dniTeraz: number[] = [];
  const dniPoprzednio: number[] = [];

  for (const w of wiersze) {
    const rdzen = rdzenWiersza(w, teraz);
    const k = kubelek(rdzen, teraz);
    if (k === "decyzja") {
      doDecyzji += 1;
      if (poTerminieDni(rdzen.dniDoTerminu)) poTerminie += 1;
    } else if (k === "odpowiedz") {
      doOdpowiedzi += 1;
    }

    const otwarto = czas(w.otwarto_at);
    const nasz = WERDYKT_WYDANY.includes(rdzen.werdyktStatus ?? "");
    const werdyktAt = nasz ? czas(w.werdykt_at) : null;

    if (nasz && werdyktAt !== null && otwarto !== null && werdyktAt >= otwarto) {
      const dni = (werdyktAt - otwarto) / DZIEN_MS;
      if (werdyktAt > odOkresu && werdyktAt <= teraz) dniTeraz.push(dni);
      else if (werdyktAt > odPoprzedniego && werdyktAt <= odOkresu) dniPoprzednio.push(dni);
    }

    /* Tydzień temu sprawy jeszcze nie było (albo jej nie wznowiono). */
    if (otwarto === null || otwarto > przedTygodniem) continue;
    /* Kiedy zapadło rozstrzygnięcie: `Infinity` = jeszcze nie zapadło,
       `null` = zapadło, ale nie wiemy kiedy (założenie 1). */
    const rozstrzygnietoAt: number | null = !rozstrzygnieta(rdzen) ? Infinity
      : nasz ? werdyktAt
      : null;
    if (rozstrzygnietoAt !== null && rozstrzygnietoAt <= przedTygodniem) continue;
    /* Ten sam kubełek, zapytany o chwilę sprzed tygodnia jak o sprawę otwartą. */
    const dniWtedy = dniDoTerminu(tekst(w.decyzja_do), przedTygodniem);
    const wtedy = kubelek(
      { ...rdzen, statusAllegro: null, werdyktStatus: null, dniDoTerminu: dniWtedy },
      przedTygodniem);
    if (wtedy !== "decyzja") continue;
    const poWtedy = poTerminieDni(dniWtedy);
    if (rozstrzygnietoAt === null) {
      decyzjaNiepewna = true;
      if (poWtedy) poTerminieNiepewna = true;
      continue;
    }
    decyzjaTydzien += 1;
    if (poWtedy) poTerminieTydzien += 1;
  }

  return {
    doDecyzji: { teraz: doDecyzji, tydzienTemu: decyzjaNiepewna ? null : decyzjaTydzien },
    doOdpowiedzi: { teraz: doOdpowiedzi, tydzienTemu: null },
    poTerminie: { teraz: poTerminie, tydzienTemu: poTerminieNiepewna ? null : poTerminieTydzien },
    sredniDniDoWerdyktu: {
      teraz: sredniaDni(dniTeraz),
      poprzednio: sredniaDni(dniPoprzednio),
      okresDni: OKRES_WERDYKTU_DNI,
    },
  };
}
