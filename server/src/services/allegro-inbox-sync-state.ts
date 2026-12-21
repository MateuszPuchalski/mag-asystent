import { config } from "../config.js";
import { BladLimituAllegro, kodHttp } from "../adapters/allegro.js";
import type { Db } from "../db/db.js";

/** Statusy synchronizacji z §7 projektu panelu. Niezależne od statusu rozmowy. */
export type StatusSynchronizacji =
  | "current" | "delayed" | "rate_limited" | "authentication_error" | "failed";

/**
 * Przebieg każdej rodziny końcówek: skrzynki, zwrotów i reklamacji. Wiersze są
 * osobne, bo osobny jest limit Allegro i rytm. Status liczy się raz, żeby
 * „rate_limited" znaczyło to samo na każdym ekranie.
 */
export interface StanPrzebiegu {
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  lastErrorCode: number | null;
  errorCount: number;
  nextAttemptAt: string | null;
}

export interface AllegroInboxSyncState extends StanPrzebiegu {
  cursorAt: string | null;
  cursorId: string | null;
  lastErrorText: string | null;
  errorThreadCount: number;
  /**
   * Data najstarszego wątku przebiegu, który zszedł DO DNA listy — do granicy
   * czasu albo do końca historii. `null` znaczy „jeszcze nigdy".
   *
   * Jedyny czytelnik to sufit stron w `allegro-inbox-sync.ts`: dopóki dna nie
   * ma, sufit nie obowiązuje. Data, a nie flaga, bo przy diagnozie liczy się
   * nie tylko CZY zeszliśmy, ale DOKĄD.
   */
  dnoAt: string | null;
}

const PUSTY: AllegroInboxSyncState = {
  cursorAt: null, cursorId: null, lastSuccessAt: null, lastAttemptAt: null,
  lastErrorCode: null, lastErrorText: null, errorCount: 0, errorThreadCount: 0, nextAttemptAt: null,
  dnoAt: null,
};

/** Kolumny wspólne wszystkim tabelom `allegro_*_sync_state`. */
export function przebiegZWiersza(row: Record<string, unknown>): StanPrzebiegu {
  return {
    lastSuccessAt: (row.last_success_at as string) ?? null,
    lastAttemptAt: (row.last_attempt_at as string) ?? null,
    lastErrorCode: row.last_error_code == null ? null : Number(row.last_error_code),
    errorCount: Number(row.error_count ?? 0),
    nextAttemptAt: (row.next_attempt_at as string) ?? null,
  };
}

export function stanSynchronizacji(db: Db): AllegroInboxSyncState {
  const row = db.prepare(`SELECT cursor_at, cursor_id, last_success_at, last_attempt_at,
    last_error_code, last_error_text, error_count, error_thread_count, next_attempt_at,
    dno_at FROM allegro_inbox_sync_state WHERE id=1`).get() as Record<string, unknown> | undefined;
  if (!row) return PUSTY;
  return {
    ...przebiegZWiersza(row),
    cursorAt: (row.cursor_at as string) ?? null,
    cursorId: (row.cursor_id as string) ?? null,
    lastErrorText: row.last_error_text == null ? null : String(row.last_error_text),
    errorThreadCount: Number(row.error_thread_count ?? 0),
    dnoAt: (row.dno_at as string) ?? null,
  };
}

/**
 * Czy Problemy z zakupem mogą dochodzić do skrzynki. `null` — beta Centrum
 * Wiadomości działa albo jeszcze jej nie próbowano.
 *
 * Bez bety skrzynka czyta `public.v1` i wygląda zdrowo: synchronizacja
 * świeża, błędów zero. A Problemów z zakupem po prostu nie ma. Brak danych
 * to nie zero (`panel/CLAUDE.md`), więc ten stan idzie do panelu osobno.
 */
export interface StanProblemowZakupu {
  przyczyna: "wylaczona" | "wstrzymana";
  /** Do kiedy beta czeka (ISO), tylko przy `wstrzymana`. */
  doKiedy: string | null;
  /** Zdanie odmowy Allegro, tylko przy `wstrzymana`. */
  szczegol: string | null;
}

export function stanProblemowZakupu(
  db: Db, wlaczona = config.allegro.watkiBeta, teraz = Date.now(),
): StanProblemowZakupu | null {
  if (!wlaczona) return { przyczyna: "wylaczona", doKiedy: null, szczegol: null };
  const row = db.prepare(`SELECT beta_wstrzymana_do AS doKiedy, beta_powod AS szczegol
    FROM allegro_inbox_sync_state WHERE id=1`).get() as { doKiedy: string | null; szczegol: string | null } | undefined;
  /* Wstrzymanie po terminie już nie obowiązuje: następny przebieg pyta betę
     znowu. Wiersza nie czyścimy przy odczycie — zero zapisu przy patrzeniu. */
  if (!row?.doKiedy || Date.parse(row.doKiedy) <= teraz) return null;
  return { przyczyna: "wstrzymana", doKiedy: row.doKiedy, szczegol: row.szczegol ?? null };
}

/**
 * Ile nieudanych przebiegów Z RZĘDU uzasadnia trwały alarm.
 *
 * §21: „Panel pokazuje trwały alarm, gdy synchronizacja nie powiodła się przez
 * więcej niż dwa planowane interwały". Dwa to jeszcze potknięcie, trzy to stan.
 */
export const PROG_ALARMU = 3;

/**
 * Status z §7 wyliczony ze stanu, nie zapamiętany osobno.
 *
 * Osobna kolumna statusu rozjechałaby się z liczbami, z których wynika —
 * a wtedy ekran mówiłby „w porządku" nad danymi sprzed trzech godzin.
 */
export function statusSynchronizacji(
  s: StanPrzebiegu, teraz = Date.now(), interwalMs = config.allegro.inboxSyncMs,
): StatusSynchronizacji {
  if (s.errorCount > 0) {
    /* Kod porażki rozstrzyga przed jej liczbą: 401 znaczy „zawołaj admina",
       a 429 „poczekaj". Zlanie ich w `failed` kazałoby zgadywać, co robić. */
    if (s.lastErrorCode === 401 || s.lastErrorCode === 403) return "authentication_error";
    if (s.lastErrorCode === 429) return "rate_limited";
    return s.errorCount >= PROG_ALARMU ? "failed" : "delayed";
  }
  /* Brak jakiejkolwiek próby to NIE jest awaria: instalacja bez sparowanego
     konta Allegro byłaby wtedy czerwona od pierwszego uruchomienia. */
  if (!s.lastAttemptAt) return "current";
  if (!s.lastSuccessAt) return "delayed";
  return teraz - Date.parse(s.lastSuccessAt) > 2 * interwalMs ? "delayed" : "current";
}

/** Część bloku `health` wspólna trzem kolejkom; panel czyta ją jednym kształtem. */
export function healthPrzebiegu(s: StanPrzebiegu, teraz: number, interwalMs: number) {
  return {
    status: statusSynchronizacji(s, teraz, interwalMs),
    /* Alarm jest osobny od statusu: `rate_limited` po jednej odmowie nie jest
       jeszcze powodem, żeby przykryć kolejkę banerem na cały ekran. */
    alarm: s.errorCount >= PROG_ALARMU,
    ostatniaProba: s.lastAttemptAt,
    ostatniaUdanaSynchronizacja: s.lastSuccessAt,
    kodOstatniegoBledu: s.lastErrorCode,
    liczbaBledow: s.errorCount,
    opoznienieMs: s.lastSuccessAt ? Math.max(0, teraz - Date.parse(s.lastSuccessAt)) : null,
    nastepnaProba: s.nextAttemptAt,
    interwalMs,
  };
}

/** Blok dla `/api/health` i dla panelu — kształt z §21. */
export function stanSynchronizacjiHealth(
  db: Db, teraz = Date.now(), interwalMs = config.allegro.inboxSyncMs,
) {
  const s = stanSynchronizacji(db);
  return {
    ...healthPrzebiegu(s, teraz, interwalMs),
    /* Zdanie o powodzie. Kod HTTP odpowiada tylko na część porażek —
       brak parowania, timeout i odmowa wersji zasobu kodu nie mają. */
    tekstOstatniegoBledu: s.lastErrorText,
    watkiZBledem: s.errorThreadCount,
  };
}

/**
 * Co zapisać po nieudanym przebiegu.
 *
 * Kod decyduje o statusie z §7: 401 i 403 to `authentication_error` („zawołaj
 * admina"), 429 to `rate_limited` („poczekaj"). Bez niego panel umiałby
 * powiedzieć wyłącznie „nie udało się". Odmowa z limitu odsuwa następną próbę
 * o tyle, o ile prosi Allegro, a bez tej liczby o dwa takty.
 */
export function porazkaPrzebiegu(error: unknown, teraz: Date, interwalMs: number) {
  const limit = error instanceof BladLimituAllegro;
  const czekaj = limit ? Math.max(interwalMs, error.poIluMs ?? interwalMs * 2) : interwalMs;
  return {
    at: teraz.toISOString(),
    kod: limit ? 429 : kodHttp(error),
    next: new Date(teraz.getTime() + czekaj).toISOString(),
  };
}

/** Porażka przebiegu zwrotów albo reklamacji. Skrzynka zapisuje też zdanie, więc ma własny zapis. */
export function zapiszPorazkePrzebiegu(
  db: Db, tabela: "allegro_zwroty_sync_state" | "allegro_reklamacje_sync_state",
  p: ReturnType<typeof porazkaPrzebiegu>,
): void {
  db.prepare(`INSERT INTO ${tabela}
    (id,error_count,last_attempt_at,last_error_code,next_attempt_at)
    VALUES(1,1,?,?,?) ON CONFLICT(id) DO UPDATE SET error_count=error_count+1,
    last_attempt_at=excluded.last_attempt_at,last_error_code=excluded.last_error_code,
    next_attempt_at=excluded.next_attempt_at`).run(p.at, p.kod, p.next);
}
