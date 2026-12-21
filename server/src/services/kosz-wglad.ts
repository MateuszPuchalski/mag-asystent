import { type Db, db, nowIso } from "../db/db.js";
import { BladKosza } from "./kosz-wspolne.js";
import { tokeny, sqlZwinSymbol, naLike, naGlob } from "../tekst.js";
import { logEvent } from "./events.js";

/** Kosz, do którego trafił towar jednego zwrotu — lekki wiersz do wiązania. */
export interface KoszZwrotu { id: number; kod: string; status: string }

/**
 * Kosze, do których trafił towar TEGO zwrotu.
 *
 * Druga połowa wiązania, którego pierwsza stoi w `szczegolKosza` (`zwroty`).
 * Kosz wiedział, czyje zwroty wiezie; zwrot nie wiedział, w którym koszu
 * jedzie jego towar — karta pisała „w koszyku zwrotów" bez nazwy i bez drogi.
 * Wiązanie jednostronne to wiązanie, którego nie ma (`CLAUDE.md`), a pytanie
 * „gdzie jest towar z tego zwrotu" pada przy zwrocie, nie przy koszu.
 *
 * TO SAMO ZŁĄCZENIE co tamto, tylko czytane od drugiej strony — dwa różne
 * zapytania o jedno wiązanie rozjechałyby się przy pierwszej zmianie schematu.
 */
export function koszeZwrotu(zwrotId: number, database: Db = db()): KoszZwrotu[] {
  return (database.prepare(
    `SELECT DISTINCT k.id AS id, k.kod AS kod, k.status AS status
       FROM kosz_pozycja p
       JOIN zwrot_klienta_pozycja zp ON zp.id = p.zwrot_pozycja_id
       JOIN kosz k ON k.id = p.kosz_id
      WHERE zp.zwrot_id = ? ORDER BY k.id`).all(zwrotId) as Array<Record<string, unknown>>)
    .map((k) => ({ id: Number(k.id), kod: String(k.kod), status: String(k.status) }));
}

/* ── Wgląd biura: co zostało pominięte i gdzie jechał towar ──────────────────
   Dwa pytania, które biuro zadaje po fakcie, a na które karta kosza sama nie
   odpowiada: „czego zabrakło" i „w którym koszu to było". Pierwsze jest listą
   pracy, drugie wyszukiwaniem — oba czytają tę samą tabelę pozycji.          */

export interface PominietaPozycja {
  pozycjaId: number;
  koszId: number;
  kod: string;
  /** Numer przesunięcia MM; null = kosz złożony w aplikacji. */
  mmNumer: string | null;
  twId: number;
  symbol: string;
  nazwa: string;
  ilosc: number;
  powod: string;
  at: string | null;
  /** Ile dni sprawa czeka; liczone od pominięcia, a nie od powstania kosza. */
  dni: number;
}

/**
 * Pominięte pozycje ze WSZYSTKICH koszy — lista pracy biura.
 *
 * Pominięcie znaczy „tego towaru nie było", więc ktoś musi rozstrzygnąć: szukać
 * dalej, reklamować u przewoźnika czy poprawić dokument.
 *
 * Okno jest takie samo jak na liście koszy i z tego samego powodu: lista służy
 * PRACY, historię trzyma audyt. Kosz nierozłożony zostaje niezależnie od wieku,
 * bo jego sprawa wciąż jest otwarta.
 */
export function pominietePozycje(): PominietaPozycja[] {
  const wiersze = db()
    .prepare(
      `SELECT p.id AS pozycja_id, p.kosz_id, p.tw_id, p.symbol, p.nazwa, p.ilosc,
              p.powod, p.pominieto_at, k.kod, k.mm_numer, k.status AS kosz_status
       FROM kosz_pozycja p
       JOIN kosz k ON k.id = p.kosz_id
       WHERE p.status = 'skipped'
         AND p.zalatwione_at IS NULL
         -- granica ISO, nie datetime(): powód przy GRANICA_OKNA w raporty.ts
         AND (k.status <> 'rozlozony' OR k.rozlozono_at >= strftime('%Y-%m-%dT%H:%M:%fZ','now','-30 days'))
       ORDER BY COALESCE(p.pominieto_at, k.zamknieto_at, k.utworzono_at)`
    )
    .all() as Array<Record<string, unknown>>;

  const teraz = Date.now();
  return wiersze.map((w) => {
    const at = (w.pominieto_at as string) ?? null;
    return {
      pozycjaId: w.pozycja_id as number,
      koszId: w.kosz_id as number,
      kod: w.kod as string,
      mmNumer: (w.mm_numer as string) ?? null,
      twId: w.tw_id as number,
      symbol: w.symbol as string,
      nazwa: w.nazwa as string,
      ilosc: w.ilosc as number,
      powod: (w.powod as string) ?? "",
      at,
      /* Pominięcie bez znacznika — zero zamiast zgadywania,
         bo wymyślona liczba dni wyglądałaby dokładnie jak prawdziwa. */
      dni: at ? Math.floor((teraz - Date.parse(at)) / 86_400_000) : 0,
    };
  });
}

export interface ZnalezionaPozycja {
  koszId: number;
  kod: string;
  mmNumer: string | null;
  koszStatus: string;
  symbol: string;
  nazwa: string;
  ilosc: number;
  status: string;
  lokFaktyczna: string | null;
  powod: string | null;
  kiedy: string | null;
}

/**
 * „W którym koszu jechał ten towar?" — po symbolu, nazwie albo kodzie kreskowym.
 *
 * Pytanie pada, gdy towar zniknął między regałem a Subiektem albo gdy klient
 * dopomina się o zwrot.
 *
 * Szuka po SNAPSHOCIE z kosza (symbol i nazwa zapisane przy zamknięciu), bo to
 * on mówi, co naprawdę w koszu leżało — kartoteka mogła się od tego czasu
 * zmienić albo zostać zablokowana. EAN dochodzi z kartoteki, bo w koszu go nie
 * ma, a magazynier ma go pod ręką na opakowaniu.
 *
 * ── SŁOWA, NIE CAŁA FRAZA ────────────────────────────────────────────────────
 * Każde słowo musi trafić w KTÓREŚ pole — ta sama reguła co w szukaniu
 * spraw (`panel/src/sprawy/szukanie.ts`). Nazwa idzie przez `naGlob` (ogonki
 * i wielkość liter; `UPPER` w SQLite zna tylko ASCII), symbol przez
 * `sqlZwinSymbol` (myślnik i spacja nic nie znaczą). Oba narzędzia są
 * z `tekst.ts`, gdzie symetrię JS ↔ SQL pilnuje test.
 *
 * Pola to także KOD KOSZA, NUMER MM I NUMER ZWROTU. Tymi uchwytami biuro
 * rozmawia o koszu, a numer zwrotu odpowiada na „gdzie pojechał towar
 * z tej paczki". EAN zostaje dokładny i całą frazą — to kod, nie słowo.
 */
export function szukajWKoszach(fraza: string): ZnalezionaPozycja[] {
  const q = (fraza ?? "").trim();
  if (q.length < 2) throw new BladKosza(400, "Podaj co najmniej dwa znaki — symbol, nazwę albo kod kreskowy");
  const toks = tokeny(q);
  /* Sama interpunkcja nie ma słów, a koniunkcja po pustym zbiorze jest
     prawdziwa — bez tego strażnika „--" oddałoby sto pierwszych wierszy. */
  if (!toks.length) return [];

  const slowo = `(p.nazwa GLOB ?
      OR ${sqlZwinSymbol("p.symbol")} LIKE ? ESCAPE '\\'
      OR ${sqlZwinSymbol("k.kod")} LIKE ? ESCAPE '\\'
      OR ${sqlZwinSymbol("COALESCE(k.mm_numer, '')")} LIKE ? ESCAPE '\\'
      OR ${sqlZwinSymbol("COALESCE(z.reference_number, '')")} LIKE ? ESCAPE '\\')`;
  const wiersze = db()
    .prepare(
      `SELECT p.kosz_id, p.symbol, p.nazwa, p.ilosc, p.status, p.lok_faktyczna, p.powod,
              COALESCE(p.odlozono_at, p.pominieto_at) AS kiedy,
              k.kod, k.mm_numer, k.status AS kosz_status
       FROM kosz_pozycja p
       JOIN kosz k ON k.id = p.kosz_id
       LEFT JOIN sgt_towar t ON t.tw_id = p.tw_id
       LEFT JOIN zwrot_klienta_pozycja zp ON zp.id = p.zwrot_pozycja_id
       LEFT JOIN zwrot_klienta z ON z.id = zp.zwrot_id
       WHERE (${toks.map(() => slowo).join(" AND ")})
          OR (t.ean <> '' AND t.ean = ?)
       ORDER BY k.id DESC, p.id
       LIMIT 100`
    )
    .all(...toks.flatMap((t) => {
      const like = `%${naLike(t)}%`;
      return [naGlob(t), like, like, like, like];
    }), q) as Array<Record<string, unknown>>;

  return wiersze.map((w) => ({
    koszId: w.kosz_id as number,
    kod: w.kod as string,
    mmNumer: (w.mm_numer as string) ?? null,
    koszStatus: w.kosz_status as string,
    symbol: w.symbol as string,
    nazwa: w.nazwa as string,
    ilosc: w.ilosc as number,
    status: w.status as string,
    lokFaktyczna: (w.lok_faktyczna as string) ?? null,
    powod: (w.powod as string) ?? null,
    kiedy: (w.kiedy as string) ?? null,
  }));
}

/**
 * Zamknięcie sprawy pominiętej pozycji — decyzja BIURA, nie hali.
 *
 * Pominięcie zostaje pominięciem: hala zgłosiła, że towaru nie ma, i tego się
 * nie przepisuje. Zmienia się tylko to, czy sprawa wisi na liście pracy.
 * Bez tego przycisku lista rosłaby w nieskończoność, aż przestano by ją
 * czytać — a wtedy nowe zgłoszenie ginęłoby wśród załatwionych.
 *
 * Notatka jest DOBROWOLNA, odwrotnie niż powód pominięcia. Powód to jedyna
 * treść zgłoszenia i bez niego nie ma o czym rozmawiać; tutaj najczęstszym
 * zakończeniem jest „znalazło się", a wymuszanie zdania na każde kliknięcie
 * kosztowałoby więcej, niż warte jest to zdanie.
 */
export function zalatwPominiecie(
  pozycjaId: number,
  autor: string,
  notatka = ""
): { ok: true } {
  const d = db();
  const p = d.prepare("SELECT * FROM kosz_pozycja WHERE id = ?").get(pozycjaId) as
    | Record<string, unknown>
    | undefined;
  if (!p) throw new BladKosza(404, `Pozycja ${pozycjaId} nie istnieje`);
  if (p.status !== "skipped") {
    throw new BladKosza(400, "Załatwia się POMINIĘCIE — ta pozycja nie jest pominięta");
  }
  if (p.zalatwione_at) return { ok: true }; // drugie kliknięcie nic nie zmienia

  const tresc = String(notatka ?? "").trim().slice(0, 200);
  d.prepare(
    "UPDATE kosz_pozycja SET zalatwione_at=?, zalatwione_przez=?, zalatwione_notatka=? WHERE id=?"
  ).run(nowIso(), autor, tresc || null, pozycjaId);
  logEvent("kosz_pominiecie_zalatwione", autor, p.tw_id as number, {
    pozycjaId,
    koszId: p.kosz_id,
    symbol: p.symbol,
    powod: p.powod,
    notatka: tresc,
  });
  return { ok: true };
}
