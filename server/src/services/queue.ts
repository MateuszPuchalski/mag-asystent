import { db, type Db } from "../db/db.js";
import { currentUserRef } from "../context.js";
import { logEvent } from "./events.js";
import type { MmItem, ZlecenieZw } from "../adapters/sfera.js";
import type { Pomiar } from "../adapters/wymiary.sgt.js";

export interface EnqueueBase {
  /** Worker nie weźmie zadania przed tą chwilą (ISO) — okno na cofnięcie. */
  nieWczesniej?: string;
  createdBy: string;
  /**
   * Konto autora. Puste = bierzemy z bieżącej sesji. Podaje się je wprost
   * tylko wtedy, gdy autor NIE jest właścicielem sesji — operacja odbuforowana
   * po zmianie zmiany (patrz `autorOperacji`).
   */
  createdByRef?: number | null;
  twId?: number | null;
  sourceDocId?: number | null;
  label: string;
  detail: string;
  /**
   * Czas zdarzenia, gdy różni się od chwili wstawienia wiersza. Puste =
   * `DEFAULT` ze schematu.
   *
   * Podaje się go wtedy, gdy zadanie opisuje czynność wykonaną wcześniej niż
   * sam zapis — zamknięcie koszyka zwrotów niesie czas domknięcia kosza, nie
   * czas, w którym doszedł ostatni numer korekty.
   */
  createdAt?: string;
}

function insert(
  type: string,
  payload: unknown,
  base: EnqueueBase,
  database: Db = db()
): number {
  /* `created_by_ref` obok `created_by`: nazwa to snapshot z chwili zapisu,
     konto to tożsamość. Worker działa POZA żądaniem — nie ma tam sesji ani
     `currentUserRef()` — więc bez tej kolumny zdarzenia „zapis wszedł/nie
     wszedł" umiałyby podać wyłącznie łańcuch znaków, a audyt wiąże po koncie. */
  // `next_attempt_at` zwykle zostaje NULL — zadanie jest do wzięcia od razu.
  // Termin ustawia `nieWczesniej` (okno na cofnięcie), a potem worker: backoff
  // przy retry i `waiting_for_doc`.
  /* Uchwyt bazy jest PARAMETREM, tak jak w `logEvent`. Usługi pracujące na
     przekazanym uchwycie — i wewnątrz `transaction(database, …)` — pisałyby
     przez singleton z INNEGO połączenia: z zewnątrz otwartej transakcji
     w produkcji, a w teście do prawdziwej bazy z konfiguracji. */
  const res = database
    .prepare(
      `INSERT INTO sfera_queue(type, payload, status, label, detail, tw_id, source_doc_id, created_by, created_by_ref, created_at, next_attempt_at)
       VALUES (?,?, 'pending', ?,?,?,?,?,?, COALESCE(?, strftime('%Y-%m-%dT%H:%M:%fZ','now')), ?)`
    )
    .run(
      type,
      JSON.stringify(payload),
      base.label,
      base.detail,
      base.twId ?? null,
      base.sourceDocId ?? null,
      base.createdBy,
      /* JAWNY `null` znaczy „bez konta" i musi przeżyć. `??` zamieniał go na
         konto z sesji, więc zadanie AUTOMATU wypuszczone przy okazji kliknięcia
         człowieka dostawało konto tego człowieka. Pominięcie pola nadal bierze
         sesję — dla dotychczasowych wywołań nic się nie zmienia. */
      base.createdByRef === undefined ? currentUserRef() : base.createdByRef,
      base.createdAt ?? null,
      base.nieWczesniej ?? null
    );
  return Number(res.lastInsertRowid);
}

/**
 * Dane audytowe zmiany lokalizacji. Parametr WYMAGANY — i to jest cały sens.
 *
 * Do sierpnia 2026 zdarzenie o zmianie lokalizacji emitowała wyłącznie trasa
 * karty towaru. Pozostałe ścieżki — rozkładanie linii dostawy i przesunięcie
 * stanu — kolejkują ten sam zapis i logują własne zdarzenia dziedzinowe, które
 * o zawartości pola nie mówią nic. Historia na karcie milczałaby więc
 * o zmianach, których nie zrobiono z niej samej.
 */
export interface AudytLokalizacji {
  /**
   * Zawartość pola PRZED zmianą. **Surowa, nie przepuszczona przez
   * `parseLocs`.**
   *
   * Wycofanie zmiany polega na wpisaniu z powrotem dokładnie tego, co tam
   * stało. Wartość znormalizowana byłaby rekonstrukcją, nie zapisem — i przy
   * pierwszej rozbieżności formatowania cofnęłaby coś innego, niż było.
   */
  locsPrzed: string;
  /** Z którego ekranu wyszła zmiana. Pierwsze pytanie przy analizie. */
  zrodlo: "karta" | "dostawa" | "przesuniecie" | "kosz" | "arkusz" | "liczenie";
  /** Intencja człowieka — tylko z karty towaru (`add` | `replace` | `remove`). */
  akcja?: string;
  /** Kod, który człowiek podał — tylko z karty towaru. */
  wartosc?: string;
  /** Nazwa osoby, która operację WYSŁAŁA, gdy różni się od autora. */
  wyslanePrzez?: string | null;
}

/**
 * Zadanie nadania kodu kreskowego wraz z wpisem do audytu.
 *
 * DRUGIE pole, które aplikacja zapisuje do bazy firmy, obok lokalizacji.
 * Rozszerzenie granicy zapisu jest świadome i kosztuje
 * nowe uprawnienie kolumnowe (`GRANT UPDATE ON dbo.tw__Towar
 * (tw_PodstKodKresk)`); bez niego zadanie ląduje w błędzie, a kod i tak działa
 * na kolektorze przez `ean_alias`.
 *
 * `eanPrzed` jest tu z tego samego powodu co `locsPrzed` niżej: wycofanie
 * zmiany polega na wpisaniu z powrotem dokładnie tego, co w polu stało.
 */
export function enqueueSetEan(
  twId: number,
  ean: string,
  base: EnqueueBase,
  audyt: { eanPrzed: string; zrodlo: "karta" | "dostawa"; wyslanePrzez?: string | null }
): number {
  const queueId = insert("set_ean", { twId, ean }, base);
  logEvent(
    "ean_set",
    base.createdBy,
    twId,
    {
      eanPrzed: audyt.eanPrzed,
      result: ean,
      zrodlo: audyt.zrodlo,
      queueId,
      ...(audyt.wyslanePrzez ? { wyslanePrzez: audyt.wyslanePrzez } : {}),
    },
    base.createdByRef ?? currentUserRef()
  );
  return queueId;
}

/**
 * Skąd przyszło zdjęcie. `import` to plik z folderu biura, przypinany po symbolu.
 * `allegro` to obraz z naszej oferty: audyt ma odróżnić go od pliku z dysku.
 */
export type ZrodloZdjecia = "aparat" | "galeria" | "panel" | "import" | "allegro";

export interface AudytZdjecia {
  bajtow: number;
  tloUsuniete: boolean;
  zrodlo: ZrodloZdjecia;
  /** Nazwa pliku z importu. Po niej biuro znajdzie plik, który trafił w złą kartotekę. */
  plik?: string | null;
}

/**
 * Zadanie dopisania zdjęcia do kartoteki wraz z wpisem do audytu.
 *
 * TRZECIA rzecz, którą aplikacja zapisuje do bazy firmy, i pierwsza dopisywana
 * WIERSZEM. Kosztuje nowe uprawnienie (`GRANT INSERT` na tabelę zdjęć); bez
 * niego zadanie ląduje w błędzie, a zdjęcie i tak widać na karcie — leży
 * w `zdjecie_wlasne`, tak jak kod kreskowy leży w `ean_alias`.
 *
 * Payload to SAM `twId`. Bajty zostają w bazie, bo kolumna `payload` jest
 * czytana przy każdym obrocie pętli workera — 300 kB w niej to 300 kB odczytu
 * co sekundę, przez cały czas życia zadania.
 *
 * `zamien` każe workerowi uczynić nowe zdjęcie głównym, a dotychczasowe
 * główne zostawić jako dodatkowe. Nic nie znika, więc pomyłkę da się cofnąć.
 */
export function enqueueSetZdjecie(
  twId: number,
  base: EnqueueBase,
  audyt: AudytZdjecia,
  opcje?: { zamien?: boolean }
): number {
  /* Pole trafia do ładunku tylko jako prawda. Zwykłe dodanie zostaje tym
     samym `{ twId }`, które worker zna od zawsze. */
  const zamien = opcje?.zamien === true;
  const queueId = insert("set_zdjecie", zamien ? { twId, zamien: true } : { twId }, base);
  logEvent(
    "zdjecie_dodane",
    base.createdBy,
    twId,
    {
      bajtow: audyt.bajtow,
      tloUsuniete: audyt.tloUsuniete,
      zrodlo: audyt.zrodlo,
      queueId,
      ...(audyt.plik ? { plik: audyt.plik } : {}),
      /* Ten sam typ zdarzenia co dodanie, bo zdjęcie weszło tak samo.
         Flaga mówi biuru, że stare główne zeszło do dodatkowych. */
      ...(zamien ? { zamiana: true } : {}),
    },
    base.createdByRef ?? currentUserRef()
  );
  return queueId;
}

/**
 * Zadanie zapisu wagi i wymiarów wraz z wpisem do audytu.
 *
 * `przed` niesie surową zawartość pól sprzed pomiaru, z tego samego powodu co
 * `locsPrzed`: wycofanie to wpisanie z powrotem dokładnie tego, co stało.
 */
export function enqueueSetWymiary(
  twId: number,
  pomiar: Pomiar,
  base: EnqueueBase,
  przed: { brutto: number | null; netto: number | null; dlugosc: string | null; szerokosc: string | null; wysokosc: string | null }
): number {
  const queueId = insert("set_wymiary", { twId, pomiar }, base);
  logEvent("wymiary_set", base.createdBy, twId, { przed, pomiar, queueId }, base.createdByRef ?? currentUserRef());
  return queueId;
}

/**
 * Zadanie zmiany lokalizacji (spec §5.2) wraz z wpisem do audytu.
 *
 * Zdarzenie powstaje TUTAJ, a nie w miejscach wywołania, i to jest decyzja
 * strukturalna: zapisu lokalizacji nie da się zakolejkować bez śladu. Czwarta
 * ścieżka, dopisana za pół roku, dostanie wpis bez pamiętania o tym.
 */
export function enqueueSetLocation(
  twId: number,
  newValue: string,
  base: EnqueueBase,
  audyt: AudytLokalizacji
): number {
  const queueId = insert("set_location", { twId, newValue }, base);
  /* Oba typy muszą przetrwać: `productHistory` po nich filtruje, a w bazie leżą
     już wiersze historyczne. Klucze `action`, `value` i `result` zostają
     w dotychczasowym kształcie — zmiana ich nazw unieważniłaby stare wpisy. */
  logEvent(
    audyt.akcja === "remove" ? "location_removed" : "location_set",
    base.createdBy,
    twId,
    {
      locsPrzed: audyt.locsPrzed,
      result: newValue,
      zrodlo: audyt.zrodlo,
      queueId,
      ...(audyt.akcja ? { action: audyt.akcja } : {}),
      ...(audyt.wartosc ? { value: audyt.wartosc } : {}),
      ...(audyt.wyslanePrzez ? { wyslanePrzez: audyt.wyslanePrzez } : {}),
    },
    base.createdByRef ?? currentUserRef()
  );
  return queueId;
}

/**
 * Zadanie MM (spec §5.3): przesunięcie stanu między dowolną parą magazynów.
 *
 * NIEZMIENNIK: MM czyniące towar SPRZEDAWALNYM jest jednopozycyjne i ma
 * ustawione `base.twId`. Guard kolejności workera Sfery
 * (sfera-worker/sql/pick_mm_*.sql) pilnuje „adres przed sprzedawalnością" po
 * KOLUMNIE `tw_id`; bez niej porównanie z NULL nie dopasowuje i zadanie
 * przechodzi obok bramki. Dotyczy to każdego MM na magazyn, z którego się
 * sprzedaje i kompletuje — przesunięcia z odkładania i powrotu z bufora
 * (`kosz_pozycja.mm_queue_id`).
 *
 * MM W DRUGĄ STRONĘ — na bufor — może być wielopozycyjne z `twId: null`.
 * Zabiera towar ze sprzedaży, więc nie ma czego pilnować; tą samą furtką
 * chodzi `korekta_zwrot`. Tak idzie MM koszyka zwrotów (MAG→ZWROTY): jeden
 * koszyk to jeden dokument i jedna kartka dla magazyniera, a rozbicie go na
 * zadania jednopozycyjne dałoby N dokumentów, N koszy po stronie kolektora
 * i N wpisów w rekoncyliacji.
 *
 * Nadawca wielopozycyjny NA magazyn sprzedażowy wymaga więc najpierw guardu
 * umiejącego czytać pozycje z payloadu.
 */
export function enqueueMM(
  magFrom: number,
  magTo: number,
  items: MmItem[],
  base: EnqueueBase,
  database?: Db
): number {
  return insert("mm", { magFrom, magTo, items }, base, database ?? db());
}

/**
 * Zadanie ZW do paragonu — wykonuje worker Sfery.
 *
 * Bez `twId` i bez `sourceDocId`, ŚWIADOMIE. ZW oddaje towar na magazyn
 * główny, więc przez guard „adres przed sprzedawalnością" przechodzi furtką
 * wielopozycyjną — tak jak `korekta_zwrot`. Kolejności pilnuje tu obieg
 * koszyka: MM z koszyka nie wychodzi, dopóki zwrot nie ma numeru korekty.
 * `sourceDocId` wskazałby paragon, a `czekaNaDokument` szuka bufora wyłącznie
 * w read-modelu dostaw — reguła udawałaby, że działa.
 */
export function enqueueZw(zlecenie: ZlecenieZw, base: EnqueueBase, database?: Db): number {
  return insert("zw", zlecenie, base, database ?? db());
}
