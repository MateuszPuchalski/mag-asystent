import type { Db } from "../db/db.js";
import { rozstrzygnieta } from "./reklamacja-reguly.js";
import type { SzczegolReklamacji } from "./reklamacja-szczegol.js";
import { klientGrozi } from "./werdykt-automatu.js";
import { PROG_BEZ_NUMERU_DNI, type Dokad } from "./reklamacja-paczka-opis.js";

/* ── Przypomnienia automatu w trybie cienia ──────────────────────────────────
   Decyzja właściciela: obsługa idzie w stronę „agent pierwszy, człowiek do
   wyjątków". Automat ma kiedyś sam przypominać klientowi o zdjęciach
   i o nadaniu paczki, a biuru o terminie i o serwisie. Najpierw w cieniu:
   liczy, co by napisał, i nie wysyła nic.

   Wzorzec z `werdykt-automatu.ts`. Czysta funkcja szczegółu, bez zapisu przy
   odczycie. Rodzaje przypomnień „do klienta" zamraża w dzienniku dopiero
   ludzka odpowiedź w sprawie (`reklamacja_wysylka_proba`), a pomiar czyta je
   stamtąd. Treść do dziennika nie idzie, bo `events` nie ma retencji.

   REGUŁY, NIE MODEL. Każdy warunek to fakt z bazy: kto napisał ostatni, ile
   dób minęło, czy jest zdjęcie, numer paczki i termin. Treść jest stałym
   zdaniem bez danych osobowych, więc nic nie trzeba sprawdzać po modelu. */

export type RodzajPrzypomnienia = "dowody" | "nadanie" | "termin" | "serwis";

export interface PrzypomnienieAutomatu {
  rodzaj: RodzajPrzypomnienia;
  /** "klient" = automat napisałby do kupującego; "biuro" = sygnał dla nas, bez wiadomości. */
  do: "klient" | "biuro";
  /** Gotowa treść po polsku do klienta (≤ 600 znaków, bez danych osobowych); przy "biuro" null. */
  tresc: string | null;
  /** Jedno zdanie dla biura: dlaczego teraz. */
  powod: string;
}

/** Rodzaje, które trafiłyby do kupującego. Tylko je zamraża dziennik. */
export const RODZAJE_DO_KLIENTA = ["dowody", "nadanie"] as const;

/** Sufit treści: wiadomość przypominająca ma się zmieścić na ekranie telefonu. */
export const LIMIT_TRESCI = 600;

/**
 * Tyle pełnych dób od naszej wiadomości, zanim automat przypomni. Dwie doby
 * dają klientowi weekendowy dzień na odpowiedź i nie przypominają dzień po dniu.
 */
export const ODSTEP_OD_NASZEJ_DOB = 2;

/** Po tylu dniach bez numeru przypominamy o nadaniu; ten sam próg co sygnał kolejki. */
export const PROG_NADANIA_DNI = PROG_BEZ_NUMERU_DNI;

/**
 * Do tylu dni przed terminem decyzji biuro dostaje sygnał. Dwa dni zostawiają
 * czas na dopytanie klienta, zanim Allegro rozstrzygnie za nas.
 */
export const PROG_TERMINU_DNI = 2;

/**
 * Po tylu dniach od doręczenia do serwisu albo producenta pytamy o wynik.
 * ZAŁOŻENIE: zwykła ekspertyza trwa do dwóch tygodni. Sprawdzi to pomiar.
 */
export const PROG_SERWISU_DNI = 14;

const DZIEN_MS = 86_400_000;

const NASZA_ROLA = "SELLER";

const DOKAD_CEL: Record<Dokad, string> = {
  do_nas: "do nas",
  serwis: "do serwisu",
  producent: "do producenta",
};

const dni = (n: number): string => (n === 1 ? "1 dzień" : `${n} dni`);

const wSprawie = (numer: string | null): string =>
  numer ? `w reklamacji nr ${numer}` : "w Państwa reklamacji";

/** Czas wiadomości jako liczba; brak albo śmieć daje `null`, nie zero. */
const czas = (at: string | null): number | null => {
  if (!at) return null;
  const t = Date.parse(at);
  return Number.isFinite(t) ? t : null;
};

export type FaktyPrzypomnien = Pick<SzczegolReklamacji, "reklamacja" | "czat" | "zalaczniki" | "paczka">;

/**
 * Co przypomniałby automat. Czysta funkcja szczegółu i chwili, więc test
 * sprawdza regułę bez bazy. Pusta lista znaczy „nic do przypomnienia".
 */
export function przypomnieniaZFaktow(s: FaktyPrzypomnien, teraz: number): PrzypomnienieAutomatu[] {
  const r = s.reklamacja;
  const wynik: PrzypomnienieAutomatu[] = [];
  const otwarta = !rozstrzygnieta(r);
  /* Groźba sądu albo urzędu to rozmowa człowieka. Sygnały dla biura zostają,
     bo niczego nie piszą do klienta. */
  const doKlienta = otwarta && r.czatAktywny && !klientGrozi(s);

  /* Ostatnia wiadomość osi i ostatnia nasza. Czat przychodzi posortowany
     po czasie, a wiadomość bez czasu stoi na końcu, więc liczymy z czasem. */
  const zCzasem = s.czat.filter((m) => czas(m.utworzonoAt) !== null);
  const ostatnia = zCzasem.at(-1) ?? null;
  const ostatniaNasza = [...zCzasem].reverse().find((m) => m.autorRola === NASZA_ROLA) ?? null;
  const dobOdNaszej = ostatniaNasza
    ? Math.floor((teraz - (czas(ostatniaNasza.utworzonoAt) as number)) / DZIEN_MS)
    : null;

  /* DOWODY: prosimy o zdjęcia dopiero, gdy klient nie odpisał na naszą
     wiadomość. Jeśli ostatni pisał klient albo doradca, kolej na nas. */
  const obraz = s.zalaczniki.some((z) => z.podglad)
    || s.czat.some((m) => m.autorRola === "BUYER" && m.zalaczniki.some((z) => z.podglad));
  if (doKlienta && !obraz && ostatnia?.autorRola === NASZA_ROLA
    && dobOdNaszej !== null && dobOdNaszej >= ODSTEP_OD_NASZEJ_DOB) {
    wynik.push({
      rodzaj: "dowody", do: "klient",
      tresc: `Dzień dobry, ${wSprawie(r.numer)} nadal czekamy na zdjęcia. `
        + "Prosimy o zdjęcia usterki oraz etykiety i opakowania paczki. "
        + "Wystarczy dołączyć je w odpowiedzi na tę wiadomość. "
        + "Bez nich nie możemy rozpatrzyć zgłoszenia. Pozdrawiamy",
      powod: `Kupujący nie przysłał zdjęć, a od naszej wiadomości minęło ${dni(dobOdNaszej)}.`,
    });
  }

  /* NADANIE: paczka uzgodniona, a numeru brak. Bez naszej wiadomości na osi
     nie ma od czego liczyć odstępu, więc warunek odstępu jest spełniony. */
  const p = s.paczka;
  if (doKlienta && p && p.waybill === null && p.dostarczonoAt === null
    && p.dniBezNumeru !== null && p.dniBezNumeru >= PROG_NADANIA_DNI
    && (dobOdNaszej === null || dobOdNaszej >= ODSTEP_OD_NASZEJ_DOB)) {
    wynik.push({
      rodzaj: "nadanie", do: "klient",
      tresc: `Dzień dobry, ${wSprawie(r.numer)} uzgodniliśmy odesłanie towaru ${DOKAD_CEL[p.dokad]}. `
        + "Nie widzimy jeszcze numeru przesyłki. "
        + "Prosimy o nadanie paczki i podanie numeru nadania w odpowiedzi na tę wiadomość. Pozdrawiamy",
      powod: `Paczka ${DOKAD_CEL[p.dokad]} czeka na numer od ${dni(p.dniBezNumeru)}.`,
    });
  }

  /* TERMIN: sygnał dla biura. Po terminie liczba jest ujemna i woła już
     sygnał kolejki, więc tu tylko ostatnie dni przed nim. */
  const d = r.dniDoTerminu;
  if (otwarta && d !== null && d >= 0 && d <= PROG_TERMINU_DNI) {
    wynik.push({
      rodzaj: "termin", do: "biuro", tresc: null,
      powod: d === 0 ? "Termin decyzji mija dziś, a werdyktu brak."
        : `Do terminu decyzji ${d === 1 ? "został" : "zostały"} ${dni(d)}, a werdyktu brak.`,
    });
  }

  /* SERWIS: towar leży u serwisu albo producenta, a wyniku nie znamy. Pytamy
     my, nie klient, więc to sygnał dla biura. */
  const doreczono = p ? czas(p.dostarczonoAt) : null;
  if (otwarta && p && p.dokad !== "do_nas" && doreczono !== null) {
    const dniOdDoreczenia = Math.floor((teraz - doreczono) / DZIEN_MS);
    if (dniOdDoreczenia >= PROG_SERWISU_DNI) {
      wynik.push({
        rodzaj: "serwis", do: "biuro", tresc: null,
        powod: `Paczka doszła ${DOKAD_CEL[p.dokad]} ${dni(dniOdDoreczenia)} temu, a werdyktu brak: zapytaj o wynik.`,
      });
    }
  }
  return wynik;
}

/* ── Pomiar ──────────────────────────────────────────────────────────────────
   Z dziennika, nie z kopii: każda odpowiedź człowieka niesie rodzaje
   przypomnień stojących w chwili wysyłki. Liczba mówi, jak często biuro
   samo pisało, gdy automat miał gotowe przypomnienie. */

export interface ZgodnoscPrzypomnienia {
  rodzaj: (typeof RODZAJE_DO_KLIENTA)[number];
  /** Ile odpowiedzi człowieka padło, gdy automat miał to przypomnienie. */
  stalo: number;
}

export function zgodnoscPrzypomnien(database: Db, odIso: string): ZgodnoscPrzypomnienia[] {
  const wiersze = database.prepare(`SELECT payload FROM events
     WHERE type = 'reklamacja_wysylka_proba' AND created_at >= ? ORDER BY id`)
    .all(odIso) as Array<{ payload: string | null }>;
  const licznik = new Map<string, number>(RODZAJE_DO_KLIENTA.map((r) => [r, 0]));
  for (const w of wiersze) {
    let rodzaje: unknown;
    try { rodzaje = (JSON.parse(w.payload ?? "{}") as { automat?: { rodzaje?: unknown } }).automat?.rodzaje; }
    catch { continue; }
    if (!Array.isArray(rodzaje)) continue;
    for (const r of new Set(rodzaje)) {
      if (typeof r === "string" && licznik.has(r)) licznik.set(r, (licznik.get(r) ?? 0) + 1);
    }
  }
  return RODZAJE_DO_KLIENTA.map((rodzaj) => ({ rodzaj, stalo: licznik.get(rodzaj) ?? 0 }));
}
