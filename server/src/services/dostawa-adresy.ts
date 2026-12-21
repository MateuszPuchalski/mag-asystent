import { validateLocationCode } from "./locations.js";
import { matchesLocPattern } from "../scan.js";
import { config } from "../config.js";
import { subiekt } from "../context.js";
import { db } from "../db/db.js";
import { pickingLoc, parseLocs } from "../locs.js";

/* ── Adres pozycji dostawy ───────────────────────────────────────────────────
   Dokąd towar ma iść i czy zeskanowany kod wolno zapisać. Czyta stąd
   kolektor, podgląd biura i odkładanie, żeby wszystkie widziały ten sam adres. */

/**
 * Walidacja kodu lokalizacji w trybie A — twarda (§9, §16). Poza bazowymi
 * regułami (pusty / spacja / EAN) kod MUSI pasować do jednego ze wzorców:
 * regał `A01-02-03` albo miejsce paletowe `PAL-042`. Literówka w kartotece
 * („paletq29", „lA03-04-01") nigdy nie dopasuje się do skanu — ma być błędem
 * przy odkładaniu, a nie cichym zapisem fikcyjnego adresu.
 *
 * Wzorzec jest ten sam co w `validateLocationCode` (plan §3, jedno źródło);
 * różni się WYMUSZENIE: tu bezwarunkowe, tam sterowane `LOC_STRICT`, bo skan
 * lokalizacji jest w trybie A jedynym dowodem odłożenia (D3).
 */
export function validateDeliveryLocation(code: string): string | null {
  const base = validateLocationCode(code);
  if (base) return base;
  if (matchesLocPattern(code)) return null;
  return `Kod „${code}" nie jest poprawnym adresem (regał A01-02-03 albo paleta PAL-042)`;
}

/**
 * Kolejność alejkowa: sort po adresie docelowym, pozycje BEZ adresu na końcu.
 *
 * Faza 1 — alfabetycznie po kodzie, bo układ A→J odpowiada układowi alejek;
 * zamiana na prawdziwą trasę to zmiana tego jednego komparatora (§5).
 *
 * Wydzielone, żeby podgląd biura pokazywał pozycje w TEJ SAMEJ kolejności, co
 * kolektor. Dwa niezależne sortowania rozjechałyby się przy pierwszej zmianie
 * jednego z nich, a objawem byłoby „biuro czyta co innego, niż ja mam na
 * ekranie" — zgłoszenie nie do odtworzenia.
 */
export function porownajAlejkowo(
  a: { locExpected: string | null; sym: string },
  b: { locExpected: string | null; sym: string }
): number {
  if (!a.locExpected && !b.locExpected) return a.sym.localeCompare(b.sym);
  if (!a.locExpected) return 1;
  if (!b.locExpected) return -1;
  return a.locExpected.localeCompare(b.locExpected) || a.sym.localeCompare(b.sym);
}

/* ── Adres oczekiwany: co jest snapshotem, a co nie ──────────────────────────
   Snapshot ma sens dla danych DOKUMENTU (co i ile przyjechało) — tam chroni
   pracę przed korektą faktury w trakcie. Adres nie jest daną dokumentu, tylko
   kartoteki: zamrożony pokazywałby stary adres po odłożeniu tego towaru
   w innej dostawie, a rozjazd (§4.3) podnosiłby fałszywy alarm ZAMIEŃ/DODAJ.
   Dlatego:

     - pozycja, której NIKT jeszcze nie ruszył, bierze adres ŻYWY, łącznie
       z zapisem czekającym jeszcze w kolejce,
     - pozycja tknięta zachowuje swój snapshot, bo to zapis tego, czego
       spodziewaliśmy się w chwili wykonywania pracy.

   Cena jest jawna: gdy ktoś zmieni adres w trakcie czyjejś pracy, wiersz może
   przeskoczyć w kolejności. Alternatywą jest wysłanie go do złego regału.    */

/** Statusy zadania kolejki, które jeszcze NIE dotarły do Subiekta. */
const LOC_W_TOKU = ["pending", "processing", "waiting_for_doc", "error"];

/**
 * Jak długo po wykonaniu zadania ufamy jeszcze KOLEJCE, a nie kartotece.
 *
 * Zadanie `done` zapisało się do Subiekta, ale read-model `sgt_towar` dowiaduje
 * się o tym dopiero przy kolejnym imporcie. W tym oknie kartoteka mówi starą
 * prawdę i to ona jest źródłem przyczyny nr 2. Okno musi być dłuższe niż cykl
 * importu (stąd dwukrotność) i skończone, żeby zadanie sprzed tygodnia nie
 * nadpisywało w nieskończoność adresu zmienionego potem ręcznie w Subiekcie.
 */
const oknoPoZapisieMs = () => 2 * config.mssql.syncMs;

interface ZadanieAdresu {
  tw_id: number;
  payload: string;
}

/**
 * Pole `tw_Lokalizacja` dla kompletu towarów — kartoteka skorygowana o kolejkę.
 *
 * Ta sama zasada, którą stosuje już karta towaru i zawartość regału: pokazujemy
 * to, co BĘDZIE w Subiekcie, bo zapis jest tylko opóźniony, nie niepewny.
 * Zadanie w błędzie też się liczy — towar fizycznie leży tam, gdzie ktoś go
 * położył, niezależnie od tego, czy zapis przeszedł.
 *
 * Zwraca CAŁE pole, nie sam adres pickingowy: zadanie z kolejki nadpisuje je
 * w całości, więc korekta liczy się raz i tak samo dla obu czytelników —
 * `adresyOczekiwane` (pierwszy kod) i `adresyWszystkie` (wszystkie).
 */
function poleAdresow(twIds: number[]): Map<number, string> {
  const out = new Map<number, string>();
  if (twIds.length === 0) return out;

  for (const [twId, pole] of subiekt.lokalizacjeDlaTowarow(twIds)) {
    out.set(twId, pole ?? "");
  }
  for (const twId of twIds) if (!out.has(twId)) out.set(twId, "");

  const dziury = twIds.map(() => "?").join(",");
  const luki = LOC_W_TOKU.map(() => "?").join(",");
  const swiezo = new Date(Date.now() - oknoPoZapisieMs()).toISOString();
  /* Ostatnie zadanie wygrywa — wcześniejsze i tak zostanie przez nie nadpisane.
     `ORDER BY id` plus nadpisywanie w pętli daje ten sam wynik co „ostatnie per
     towar", bez okna analitycznego. */
  const zadania = db()
    .prepare(
      `SELECT tw_id, payload FROM sfera_queue
       WHERE type='set_location' AND tw_id IN (${dziury})
         AND (status IN (${luki}) OR (status='done' AND processed_at >= ?))
       ORDER BY id`
    )
    .all(...twIds, ...LOC_W_TOKU, swiezo) as unknown as ZadanieAdresu[];

  for (const z of zadania) {
    try {
      const cel = (JSON.parse(z.payload) as { newValue?: string }).newValue ?? "";
      if (pickingLoc(cel)) out.set(z.tw_id, cel);
    } catch {
      // zadanie z popsutym payloadem nie ma prawa zepsuć adresu całej listy
    }
  }
  return out;
}

/** Adres pickingowy (pierwszy kod) dla kompletu towarów. */
export function adresyOczekiwane(twIds: number[]): Map<number, string | null> {
  const out = new Map<number, string | null>();
  for (const [twId, pole] of poleAdresow(twIds)) out.set(twId, pickingLoc(pole));
  return out;
}

/**
 * WSZYSTKIE adresy, na których towar leży — pickingowy jako pierwszy.
 *
 * Kartoteka trzyma ich kilka rozdzielonych spacjami (`locs.ts`). Sztuka ze
 * zwrotu wraca pojedynczo i najtaniej dołożyć ją tam, gdzie ten towar już
 * leży — niekoniecznie na półkę pickingową, która bywa pełna.
 */
export function adresyWszystkie(twIds: number[]): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const [twId, pole] of poleAdresow(twIds)) out.set(twId, parseLocs(pole));
  return out;
}

/**
 * Czy tej pozycji nikt jeszcze nie ruszył — tylko taka bierze adres żywy.
 *
 * `partial` NIE jest nietknięta: część partii już gdzieś leży i reszta ma
 * dojechać tam samo, więc adres z chwili pierwszego odłożenia jest tu
 * właściwą odpowiedzią, a nie przeszkodą.
 */
export const pozycjaNietknieta = (r: { status: string; ilosc_odlozona: number }): boolean =>
  r.status === "todo" && (r.ilosc_odlozona ?? 0) === 0;

/**
 * Adres oczekiwany JEDNEJ linii — żywy dla nietkniętej, snapshot dla reszty.
 *
 * Jedno miejsce dla wszystkich czytelników (lista, skan towaru, wykrywanie
 * rozjazdu, podgląd biura). Cztery własne warianty tej reguły rozjechałyby się
 * przy pierwszej poprawce, a objawem byłby inny adres na liście niż w panelu.
 */
export function adresLinii(r: {
  tw_id: number;
  status: string;
  ilosc_odlozona: number;
  lok_oczekiwana: string | null;
}): string | null {
  if (!pozycjaNietknieta(r)) return r.lok_oczekiwana;
  return adresyOczekiwane([r.tw_id]).get(r.tw_id) ?? null;
}
