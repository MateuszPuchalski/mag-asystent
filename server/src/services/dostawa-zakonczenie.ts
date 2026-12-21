import { type Nadmiar, nadmiary } from "./dostawa-nadmiar.js";
import type { WierszDoZamkniecia } from "./dostawa-linia.js";
import { db, transaction } from "../db/db.js";
import { bezOdpowiedzi } from "./notatki.js";
import { raiseProblem } from "./problems.js";
import { logEvent } from "./events.js";
import { closeIfComplete } from "./dostawa-odkladanie.js";

/* ── Zakończenie dostawy ────────────────────────────────────────────────────
   Bez momentu zamknięcia niedokończona praca wisiałaby otwarta, a różnica
   między dokumentem a półką ginęłaby bez śladu. ZAKOŃCZ robi DWIE rzeczy,
   świadomie różne:

     - pozycja Z CZĘŚCIOWYM ODŁOŻENIEM (0 < odłożone < dokument) staje się
       wyjątkiem „zła ilość". Towar policzono i było go mniej — to jest fakt
       o DOSTAWIE i należy do protokołu rozbieżności;
     - pozycja NIETKNIĘTA (zero odłożone) idzie wyborem człowieka (`nietkniete`),
       bo brak pracy to nie zawsze brak towaru.

   Jedna reguła na obie sytuacje znaczyłaby albo reklamacje bez pokrycia,
   albo ciche gubienie braków.                                                */

/** Co powstało przy zamknięciu — kolektor pokazuje to człowiekowi PRZED zapisem. */
export interface PodsumowanieZakonczenia {
  /** Pozycje z niepełnym odłożeniem → wyjątki „zła ilość". */
  braki: Array<{ lineId: number; sym: string; nazwa: string; qtyDoc: number; qtyDone: number; unit: string }>;
  /**
   * Pozycje, których nikt nie tknął. Co się z nimi stanie, wybiera człowiek:
   * `brak` — zgłoszenie „brak w przesyłce" na całą ilość, `pomin` — `skipped`
   * bez zgłoszenia (towar jest, rozłoży się go poza tą dostawą).
   */
  nietkniete: Array<{ lineId: number; sym: string; nazwa: string; qtyDoc: number; unit: string }>;
  /** Pozycje odłożone PONAD dokument — zakończenie zgłosi je biuru i dostawcy. */
  nadmiary: Nadmiar[];
}

/** Co zrobić z pozycjami nietkniętymi przy ZAKOŃCZ — wybór jest obowiązkowy. */
export type LosNietknietych = "brak" | "pomin";

/**
 * Otwarte pozycje dostawy — te, które zamknięcie ma czym rozstrzygnąć.
 *
 * `LEFT JOIN`, nie zwykły: pozycja dostawy przeżywa zniknięcie kartoteki
 * z read-modelu (import biegnie osobno), a podsumowanie zamknięcia nie ma
 * prawa zgubić przez to wiersza. Bez jednostki zostaje pusty łańcuch.
 */
function otwarteLinie(deliveryId: number): WierszDoZamkniecia[] {
  return db()
    .prepare(
      `SELECT l.id, l.tw_symbol, l.tw_nazwa, l.ilosc_dok, l.ilosc_odlozona, t.unit
       FROM delivery_line l
       LEFT JOIN sgt_towar t ON t.tw_id = l.tw_id
       WHERE l.delivery_id = ? AND l.status NOT IN ('done','skipped','problem')
       ORDER BY l.id`
    )
    .all(deliveryId) as unknown as WierszDoZamkniecia[];
}

/**
 * Co się stanie po zakończeniu. CZYTA, niczego nie zapisuje.
 *
 * Osobna funkcja, bo kolektor pokazuje to PRZED zapisem — a zgłoszenie do
 * dostawcy nie ma prawa powstać z przycisku, którego skutku nikt nie widział.
 */
export function podgladZakonczenia(deliveryId: number): PodsumowanieZakonczenia {
  const braki: PodsumowanieZakonczenia["braki"] = [];
  const nietkniete: PodsumowanieZakonczenia["nietkniete"] = [];
  for (const l of otwarteLinie(deliveryId)) {
    const done = l.ilosc_odlozona ?? 0;
    if (done > 0 && done < l.ilosc_dok) {
      braki.push({
        lineId: l.id,
        sym: l.tw_symbol,
        nazwa: l.tw_nazwa,
        qtyDoc: l.ilosc_dok,
        qtyDone: done,
        unit: l.unit ?? "",
      });
    } else if (done <= 0) {
      nietkniete.push({
        lineId: l.id,
        sym: l.tw_symbol,
        nazwa: l.tw_nazwa,
        qtyDoc: l.ilosc_dok,
        unit: l.unit ?? "",
      });
    }
  }
  return { braki, nietkniete, nadmiary: nadmiary(deliveryId) };
}

/**
 * Zakończ dostawę: braki ilościowe → wyjątki, nietknięte → pominięte.
 *
 * Zwraca to samo podsumowanie co podgląd, więc kolektor pokazuje po zapisie
 * dokładnie to, co obiecał przed nim.
 */
export function zakonczDostawe(
  deliveryId: number,
  user: string,
  opts: { nietkniete?: LosNietknietych | null } = {}
): PodsumowanieZakonczenia | { error: string; kod?: string } {
  const d = db()
    .prepare("SELECT status, sgt_dok_id AS dokId FROM delivery WHERE id = ?")
    .get(deliveryId) as { status: string; dokId: number } | undefined;
  if (!d) return { error: "Nie znaleziono dostawy" };
  /* `kod` jest tu po to, żeby kolektor rozpoznał TĘ odmowę bez czytania
     polskiego zdania — treść komunikatu wolno poprawić, znaczenie nie.
     Odmowa jest zwyczajna, nie wyjątkowa: dostawa domyka się SAMA po ostatniej
     pozycji (`closeIfComplete`), więc przycisk zakończenia regularnie trafia
     na dokument już zamknięty. Ekran ma wtedy wrócić na listę, a nie zawisnąć
     z błędem — stan docelowy jest przecież osiągnięty. */
  if (d.status !== "open") {
    return { error: "Ta dostawa jest już zamknięta", kod: "juz_zamknieta" };
  }

  /* Odmowa NAZYWA powód i cytuje pytanie. „Nie można zamknąć" bez treści
     notatki kazałoby szukać jej gdzie indziej — a szuka się jej wtedy,
     gdy człowiek stoi przy palecie i chce skończyć. */
  const czekaja = bezOdpowiedzi(d.dokId);
  if (czekaja.length > 0) {
    return {
      error:
        `Najpierw odpowiedz na notatkę biura: „${czekaja[0].tresc}"` +
        (czekaja.length > 1 ? ` (i ${czekaja.length - 1} kolejne)` : ""),
    };
  }

  const podsumowanie = podgladZakonczenia(deliveryId);

  /* WYBÓR DLA NIETKNIĘTYCH JEST OBOWIĄZKOWY. Ciche `skipped` zgłaszałoby
     tym mniej, im większy brak: 1 z 10 dawało reklamację, 0 z 10 nic, a 10
     zafakturowanych sztuk wisiało w sprzedaży. Serwer odmawia bez wyboru,
     bo stary kolektor wysłałby ZAKOŃCZ bez niego. */
  const los = opts.nietkniete;
  if (podsumowanie.nietkniete.length > 0 && los !== "brak" && los !== "pomin") {
    return {
      error:
        `Wybierz, co z nietkniętymi pozycjami (${podsumowanie.nietkniete.length}): ` +
        "BRAK — zgłoś dostawcy, albo POMIŃ — towar jest, rozłożysz go później.",
      kod: "wybor_nietknietych",
    };
  }

  /* Wyjątki idą przez `raiseProblem`, a nie przez własny INSERT: to on zna
     snapshot ilości z dokumentu, ustawia linii status `problem` i pisze do
     `events`. Drugi zapis obok byłby drugą definicją tego, czym jest wyjątek. */
  for (const b of podsumowanie.braki) {
    raiseProblem(
      {
        deliveryId,
        lineId: b.lineId,
        typ: "qty_mismatch",
        qty: b.qtyDone,
        opis: `Zakończenie dostawy: odłożono ${b.qtyDone} z ${b.qtyDoc}`,
        zrodlo: "zakonczenie",
      },
      user
    );
  }

  if (los === "brak") {
    /* Cała ilość jako „brak w przesyłce" — ta sama droga co ręczne
       zgłoszenie, więc powstaje też MM braku (`przesunBrakNaSerwis`) i towar
       schodzi ze sprzedaży. `zrodlo` pozwala OTWÓRZ PONOWNIE je wycofać. */
    for (const n of podsumowanie.nietkniete) {
      raiseProblem(
        {
          deliveryId,
          lineId: n.lineId,
          typ: "missing_item",
          qty: n.qtyDoc,
          opis: `Zakończenie dostawy: nie przyszło nic z ${n.qtyDoc}`,
          zrodlo: "zakonczenie",
        },
        user
      );
    }
  } else {
    const pomin = db().prepare("UPDATE delivery_line SET status='skipped' WHERE id=?");
    transaction(db(), () => {
      for (const n of podsumowanie.nietkniete) pomin.run(n.lineId);
    })();
  }

  logEvent("delivery_finished", user, null, {
    deliveryId,
    braki: podsumowanie.braki.length,
    nietkniete: podsumowanie.nietkniete.length,
    nadmiary: podsumowanie.nadmiary.length,
    ...(podsumowanie.nietkniete.length > 0 ? { losNietknietych: los } : {}),
  });
  /* Domknięcie liczy się TU, po wszystkich zmianach statusów — `raiseProblem`
     woła je po drodze, ale wtedy pozycje nietknięte są jeszcze otwarte.
     `jawnie`, bo człowiek widział podgląd — z nadmiarami włącznie. */
  closeIfComplete(deliveryId, user, { jawnie: true });
  return podsumowanie;
}
