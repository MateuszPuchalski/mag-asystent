import { db } from "../db/db.js";
import { ZRODLO, mag, TOLERANCJA, teraz } from "./liczenie-wspolne.js";
import { zadanie, utworzZadanie } from "./zadania-terenowe.js";
import { logEvent } from "./events.js";

/* ── Liczenie: różnice dla biura ─────────────────────────────────────────────
   Lista różnic, postęp cyklu i dwie decyzje: rozliczenie albo ponowne
   liczenie.                                                                   */

export interface RoznicaLiczenia {
  id: number;
  twId: number;
  symbol: string;
  nazwa: string;
  unit: string;
  lokalizacja: string;
  policzono: number;
  oczekiwano: number;
  stanSgt: number;
  /**
   * Rezerwacja w chwili liczenia. Brak nie większy niż ona to zwykle towar
   * zebrany do zamówienia, którego Subiekt jeszcze nie wydał dokumentem.
   */
  rezSgt: number;
  wKolejce: number;
  /** Zebrane w Sellasist bez dokumentu sprzedaży, już odjęte od oczekiwanego. */
  zebraneNiewydane: number;
  /** Policzono minus oczekiwano: ujemna to brak na półce. */
  roznica: number;
  /** Stan na MAG teraz, do porównania z oczekiwanym w chwili liczenia. */
  stanTeraz: number;
  at: string;
  przez: string;
  /** Ostatnie zlecenie przeliczenia tej różnicy, gdy biuro o nie poprosiło. */
  zadanieId: number | null;
  zadanieStatus: string | null;
}

export interface PodsumowanieLiczenia {
  /** Towary z niezerowym stanem na MAG, czyli cały cykl. */
  wCyklu: number;
  /** Ile z nich policzono w ostatnich 30 dniach. */
  policzone30d: number;
  /** Ile towarów policzonych w 30 dniach ma najnowsze liczenie zgodne. */
  zgodne30d: number;
  /** Towary z cyklu policzone w ostatnich dwóch latach, czyli pokryte. */
  pokryte: number;
  /** Towary z cyklu, których nie liczono nigdy. */
  nigdy: number;
  /** Pierwsze liczenie w historii, czyli start pierwszego cyklu; `null` przed nim. */
  cyklOd: string | null;
  /** Do kiedy pierwszy cykl musi objąć cały MAG; `null` przed pierwszym liczeniem. */
  termin: string | null;
  /** Ile różnych towarów liczono dziennie, średnio z 30 dni. */
  tempo: number;
  /** Ile towarów dziennie trzeba liczyć, żeby zdążyć przed terminem. */
  potrzeba: number;
}

export interface RozniceLiczenia {
  roznice: RoznicaLiczenia[];
  podsumowanie: PodsumowanieLiczenia;
}

/* Najnowsze liczenie każdego towaru. Starsze wiersze to historia: różnicę
   z wczoraj, którą dziś przeliczono na zgodną, zamknęła półka, nie biuro. */
const NAJNOWSZE = `SELECT l.* FROM liczenie_cykliczne l
  WHERE l.mag_id = ? AND l.id = (SELECT MAX(id) FROM liczenie_cykliczne x WHERE x.tw_id = l.tw_id AND x.mag_id = l.mag_id)`;

/** Różnice do rozstrzygnięcia przez biuro. Tylko odczyt. */
export function rozniceLiczenia(): RozniceLiczenia {
  const wiersze = db().prepare(
    `SELECT n.id, n.tw_id AS twId, t.symbol, t.nazwa, t.unit, n.lokalizacja, n.policzono, n.oczekiwano,
       n.stan_sgt AS stanSgt, n.rez_sgt AS rezSgt, n.w_kolejce AS wKolejce, n.zebrane_niewydane AS zebraneNiewydane, n.at, n.przez,
       COALESCE((SELECT s.stan FROM sgt_stan s WHERE s.tw_id = n.tw_id AND s.mag_id = n.mag_id), 0) AS stanTeraz,
       (SELECT z.id FROM zadanie_terenowe z WHERE z.zrodlo = ? AND z.zrodlo_ref = CAST(n.id AS TEXT)
          ORDER BY z.id DESC LIMIT 1) AS zadanieId
     FROM (${NAJNOWSZE}) n JOIN sgt_towar t ON t.tw_id = n.tw_id
     WHERE n.rozliczono_at IS NULL AND ABS(n.policzono - n.oczekiwano) >= ?
     ORDER BY ABS(n.policzono - n.oczekiwano) DESC, n.at`,
  ).all(ZRODLO, mag(), TOLERANCJA) as unknown as Array<Omit<RoznicaLiczenia, "roznica" | "zadanieStatus">>;
  const roznice: RoznicaLiczenia[] = wiersze.map((w) => {
    const zid = w.zadanieId == null ? null : Number(w.zadanieId);
    return { ...w, id: Number(w.id), twId: Number(w.twId), zadanieId: zid,
      zadanieStatus: zid == null ? null : zadanie(zid)?.status ?? null,
      roznica: Math.round((w.policzono - w.oczekiwano) * 1000) / 1000 };
  });
  const granica = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const p = db().prepare(
    `SELECT
       (SELECT COUNT(*) FROM sgt_stan WHERE mag_id = ? AND stan <> 0) AS wCyklu,
       (SELECT COUNT(DISTINCT l.tw_id) FROM liczenie_cykliczne l JOIN sgt_stan s ON s.tw_id = l.tw_id AND s.mag_id = l.mag_id
          WHERE l.mag_id = ? AND s.stan <> 0 AND l.at >= ?) AS policzone30d,
       (SELECT COUNT(*) FROM (${NAJNOWSZE}) n WHERE n.at >= ? AND ABS(n.policzono - n.oczekiwano) < ?) AS zgodne30d`,
  ).get(mag(), mag(), granica, mag(), granica, TOLERANCJA) as unknown as PodsumowanieLiczenia;
  return { roznice, podsumowanie: { wCyklu: Number(p.wCyklu), policzone30d: Number(p.policzone30d), zgodne30d: Number(p.zgodne30d),
    ...postepCyklu(Number(p.wCyklu), Number(p.policzone30d)) } };
}

/* ── POSTĘP CYKLU ───────────────────────────────────────────────────────────
   Ustawa o rachunkowości (art. 26 ust. 1 pkt 1) pozwala liczyć zapasy
   z ewidencją ilościową raz na dwa lata, zamiast spisu na koniec roku.
   Warunek: każdy towar policzony w tym oknie. Stąd okno 730 dni, a nie rok.

   POKRYCIE KROCZĄCE: towar jest pokryty, jeśli liczono go w ostatnich
   dwóch latach. Termin pierwszego cyklu liczymy od pierwszego liczenia,
   bo wcześniej żadnego cyklu nie było.

   TEMPO Z 30 DNI, w dniach kalendarzowych. Weekend zaniża średnią, ale
   termin też liczy się w dniach kalendarzowych, więc obie liczby są
   porównywalne.                                                         */
const CYKL_DNI = 730;

function postepCyklu(wCyklu: number, policzone30d: number) {
  const teraz = Date.now();
  const granica = new Date(teraz - CYKL_DNI * 86_400_000).toISOString();
  const r = db().prepare(
    `SELECT
       (SELECT COUNT(DISTINCT l.tw_id) FROM liczenie_cykliczne l JOIN sgt_stan s ON s.tw_id = l.tw_id AND s.mag_id = l.mag_id
          WHERE l.mag_id = ? AND s.stan <> 0 AND l.at >= ?) AS pokryte,
       (SELECT COUNT(*) FROM sgt_stan s WHERE s.mag_id = ? AND s.stan <> 0
          AND NOT EXISTS (SELECT 1 FROM liczenie_cykliczne l WHERE l.tw_id = s.tw_id AND l.mag_id = s.mag_id)) AS nigdy,
       (SELECT MIN(at) FROM liczenie_cykliczne WHERE mag_id = ?) AS cyklOd`,
  ).get(mag(), granica, mag(), mag()) as { pokryte: number; nigdy: number; cyklOd: string | null };
  const cyklOd = r.cyklOd ?? null;
  const termin = cyklOd ? new Date(Date.parse(cyklOd) + CYKL_DNI * 86_400_000).toISOString() : null;
  const zostalo = Math.max(0, wCyklu - Number(r.pokryte));
  /* Po terminie zostaje jeden dzień: wszystko, czego brakuje, jest na dziś. */
  const dni = termin ? Math.max(1, Math.ceil((Date.parse(termin) - teraz) / 86_400_000)) : CYKL_DNI;
  return {
    pokryte: Number(r.pokryte), nigdy: Number(r.nigdy), cyklOd, termin,
    tempo: Math.round((policzone30d / 30) * 10) / 10,
    potrzeba: Math.ceil(zostalo / dni),
  };
}

interface WierszLiczenia {
  tw_id: number; policzono: number; oczekiwano: number; at: string; rozliczono_at: string | null;
}

/** Wiersz, który dziś niesie różnicę towaru — inaczej rozliczać nie ma czego. */
function roznicaDoDecyzji(id: number): WierszLiczenia {
  const w = db().prepare(`SELECT n.* FROM (${NAJNOWSZE}) n WHERE n.id = ?`).get(mag(), id) as WierszLiczenia | undefined;
  if (!w) throw new Error("To liczenie nie jest najnowszym dla towaru albo nie istnieje");
  if (w.rozliczono_at) throw new Error("Różnica jest już rozliczona");
  if (Math.abs(w.policzono - w.oczekiwano) < TOLERANCJA) throw new Error("To liczenie zgadza się ze stanem");
  return w;
}

/**
 * Biuro zamyka różnicę uwagą. Uwaga obowiązkowa: „rozliczone" bez słowa
 * nie mówi za miesiąc, czy była korekta w Subiekcie, czy towar się znalazł.
 */
export function rozliczRoznice(id: number, uwaga: string, autor: { id: number; name: string }): void {
  const w = roznicaDoDecyzji(id);
  const tekst = (uwaga ?? "").trim();
  if (!tekst) throw new Error("Napisz, jak rozliczono różnicę");
  if (tekst.length > 500) throw new Error("Uwaga może mieć najwyżej 500 znaków");
  db().prepare("UPDATE liczenie_cykliczne SET rozliczono_at = ?, rozliczono_przez = ?, rozliczenie = ? WHERE id = ?")
    .run(teraz(), autor.name, tekst, id);
  logEvent("liczenie_rozliczone", autor.name, Number(w.tw_id), { liczenieId: id, uwaga: tekst });
}

/**
 * Biuro zleca przeliczenie zwykłym zadaniem `weryfikacja`. Zadanie niesie
 * własność, odesłanie z powodem i ślad w dzienniku, więc druga kolejka do
 * hali nie jest potrzebna. Kolektor stawia je na początku listy liczenia.
 */
export function zlecPrzeliczenie(id: number, autor: { id: number; name: string }) {
  const w = roznicaDoDecyzji(id);
  const otwarte = db().prepare(
    "SELECT id FROM zadanie_terenowe WHERE zrodlo = ? AND tw_id = ? AND status IN ('nowe','w_toku','odeslane')",
  ).get(ZRODLO, w.tw_id);
  if (otwarte) throw new Error("Przeliczenie tego towaru jest już zlecone");
  return utworzZadanie({
    rodzaj: "weryfikacja",
    tytul: "Przelicz towar",
    instrukcja: "Policz wszystkie sztuki na MAG we wszystkich lokalizacjach. Wynik wpisz w ekranie Liczenie.",
    /* Bez liczb: zadanie jedzie na kolektor, a ten liczy na ślepo. Liczby
       biuro ma w panelu przy różnicy. */
    kontekst: `Różnica z liczenia z ${w.at}.`,
    twId: Number(w.tw_id),
    zrodlo: ZRODLO,
    zrodloRef: String(id),
  }, autor);
}
