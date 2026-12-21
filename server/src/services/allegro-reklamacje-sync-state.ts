import { config } from "../config.js";
import type { Db } from "../db/db.js";
import { healthPrzebiegu, przebiegZWiersza, type StanPrzebiegu } from "./allegro-inbox-sync-state.js";

/* ── Stan synchronizatora reklamacji ─────────────────────────────────────────
   Osobny wiersz od zwrotów i od skrzynki, bo to osobna rodzina końcówek:
   własny limit Allegro i własny rytm. Wspólny zostaje SŁOWNIK statusów
   i próg alarmu — agent ma czytać „rate_limited" tak samo na każdym ekranie,
   a trzy definicje tego samego słowa rozjechałyby się przy pierwszej
   poprawce jednej z nich.

   RÓŻNICA WOBEC ZWROTÓW, wymuszona przez API:

   NIE MA KURSORA. `getListOfIssuesUsingGET` nie przyjmuje ani `from`, ani
      granicy dat — wyłącznie `offset`, `limit`, `status` i `checkoutForm.id`.
      Każdy przebieg czyta listę od początku, więc nie ma czego zapamiętać.
   Kolumna `dyskusji` zostaje w schemacie, bo stare bazy ją mają, ale nikt jej
   już nie zapisuje ani nie czyta: dyskusje nie są pobierane.             */

export interface AllegroReklamacjeSyncState extends StanPrzebiegu {
  /**
   * Ile spraw Allegro miało jeszcze do oddania po ostatnim przebiegu.
   *
   * `null` znaczy „nie wiem" — albo przebiegu jeszcze nie było, albo Allegro
   * nie podało `count`. Zero znaczy „lista skończyła się sama". Różnica jest
   * ważna: liczba to jedyny ślad po sprawach, które bezpiecznik stron zostawił
   * po tamtej stronie.
   */
  pozostalo: number | null;
}

const PUSTY: AllegroReklamacjeSyncState = {
  lastSuccessAt: null, lastAttemptAt: null, lastErrorCode: null,
  errorCount: 0, nextAttemptAt: null, pozostalo: null,
};

export function stanReklamacji(db: Db): AllegroReklamacjeSyncState {
  const row = db.prepare(`SELECT last_success_at, last_attempt_at, last_error_code,
    error_count, next_attempt_at, pozostalo
    FROM allegro_reklamacje_sync_state WHERE id=1`).get() as Record<string, unknown> | undefined;
  if (!row) return PUSTY;
  return {
    ...przebiegZWiersza(row),
    pozostalo: row.pozostalo == null ? null : Number(row.pozostalo),
  };
}

/** Blok dla panelu — kształt lustrzany do zwrotów i do skrzynki. */
export function stanReklamacjiHealth(
  db: Db,
  teraz = Date.now(),
  interwalMs = config.allegro.reklamacjeSyncMs,
) {
  const s = stanReklamacji(db);
  return {
    ...healthPrzebiegu(s, teraz, interwalMs),
    pozostaloDoPobrania: s.pozostalo,
  };
}
