import type { DatabaseSync } from "node:sqlite";
import { glosAllegroPoZamknieciu, ROLE_ALLEGRO } from "./glos-allegro.js";
import { CEL_KLASYFIKACJI, AKTYWNA_DECYZJA } from "./copilot-klasyfikacja.js";
import { transaction } from "../db/db.js";
import { ConversationConflict, imieAutora } from "./rozmowa-wspolne.js";
import { publishConversationEvent } from "./conversation-realtime.js";
import { logEvent } from "./events.js";

/* ── Statusy rozmowy §7 ──────────────────────────────────────────────────────
   Lista pochodzi wprost z §7 i jest ZAMKNIĘTA. Status spoza niej znaczyłby,
   że ktoś dołożył pojęcie, którego dokument nie zna.                        */

export const STATUSY_ROZMOWY = ["new", "open", "waiting_for_customer", "waiting_for_us",
  "waiting_for_internal", "snoozed", "resolved", "closed", "spam"] as const;
export type StatusRozmowy = (typeof STATUSY_ROZMOWY)[number];

/**
 * Stany, które WYNIKAJĄ Z ROZMOWY i których agent nie nadaje.
 *
 * Kto ma następny ruch, WIDAĆ po ostatniej wiadomości. Ręczne ustawianie
 * tego byłoby przepisywaniem faktu, który już stoi w wątku — czyli pracą,
 * której jedynym możliwym wynikiem jest pomyłka. Stan wyliczany nie
 * potrzebuje nikogo, kto go pilnuje.
 *
 * `waiting_for_internal` NIE JEST na tej liście, choć też jest automatyczny:
 * jego stawia zlecenie pomiaru, a zdejmuje wynik z hali. To nie wynika
 * z wiadomości, tylko ze zdarzenia po naszej stronie — i dlatego zapisuje się
 * w kolumnie, a nie liczy przy odczycie.
 */
const WYLICZANE_Z_WIADOMOSCI: ReadonlySet<string> = new Set([
  "new", "open", "waiting_for_customer", "waiting_for_us",
]);

/* ── ZAKOŃCZENIE ROZMOWY ─────────────────────────────────────────────────────
   DWA PYTANIA, NIE JEDNO. „Kto ma ruch" liczy się z wiadomości i nikt go
   nie nadaje. „Czy sprawa jest skończona" to JEDEN werdykt — Zakończona —
   i tylko on jest w rękach agenta. Bez niego rozmowa po naszej odpowiedzi
   stałaby otwarta w kolejce na zawsze.

   Werdykt zapada na dwa sposoby. Ręką agenta: kolumna `resolved`. Sam,
   przy odczycie, bez tickera i bez zapisu — w trzech przypadkach, każdy
   decyzją właściciela: klient podziękował, po naszej odpowiedzi minęły dwa
   dni ciszy, Allegro zamknęło wątek. Każde zakończenie niesie źródło, bo
   „zakończona" bez „dlaczego" to werdykt nie do sprawdzenia.

   PYTANIE BEZ ODPOWIEDZI NIGDY NIE KOŃCZY SIĘ SAMO. Gdy ostatnia prawdziwa
   wiadomość jest klienta i nie jest podziękowaniem, rozmowa czeka na nas —
   także w wątku, który Allegro zamknęło. Pomyłka w drugą stronę kosztuje
   klienta bez odpowiedzi, a tego nikt by nie zauważył.

   Zapisane `closed` czyta się jak `resolved`: jeden werdykt, a prowadzący
   zostaje. */

export type ZrodloZakonczenia = "agent" | "podziekowanie" | "cisza" | "allegro";

/** Po tylu milisekundach ciszy od NASZEJ odpowiedzi rozmowa kończy się sama. */
export const CISZA_ZAKONCZENIA_MS = 2 * 86_400_000;

export interface WejscieStatusu {
  zapisany: StatusRozmowy;
  /** Kierunek ostatniej PRAWDZIWEJ wiadomości (bez autoodpowiedzi); `null` — wątek pusty. */
  ostatniKierunek: string | null;
  podziekowal: boolean;
  /** Chwila ostatniej prawdziwej wiadomości — od niej liczy się cisza. */
  ostatniRuchAt: string | null;
  /** Allegro oddało wątek jako `CLOSED` (`ThreadVBeta1.status`). */
  watekZamkniety: boolean;
  /** Agent otworzył rozmowę ręcznie; do następnej prawdziwej wiadomości nic nie kończy jej samo. */
  otwartaRecznieAt: string | null;
  teraz: number;
}

/**
 * Status rozmowy i źródło zakończenia — JEDNA reguła dla otwartej rozmowy
 * i dla wiersza kolejki. Czysta funkcja: gdyby każde z tych miejsc liczyło
 * po swojemu, kolejka mówiłaby co innego niż rozmowa.
 */
export function wyliczStatus(w: WejscieStatusu): {
  status: StatusRozmowy; zakonczenie: ZrodloZakonczenia | null;
} {
  if (w.zapisany === "resolved" || w.zapisany === "closed") {
    return { status: "resolved", zakonczenie: "agent" };
  }
  if (!WYLICZANE_Z_WIADOMOSCI.has(w.zapisany) || w.ostatniKierunek == null) {
    return { status: w.zapisany, zakonczenie: null };
  }
  const wstrzymane = w.otwartaRecznieAt !== null
    && (w.ostatniRuchAt === null || w.otwartaRecznieAt >= w.ostatniRuchAt);
  if (w.ostatniKierunek === "incoming") {
    return w.podziekowal && !wstrzymane
      ? { status: "resolved", zakonczenie: "podziekowanie" }
      : { status: "waiting_for_us", zakonczenie: null };
  }
  if (wstrzymane) return { status: "waiting_for_customer", zakonczenie: null };
  if (w.watekZamkniety) return { status: "resolved", zakonczenie: "allegro" };
  if (w.ostatniRuchAt && w.teraz - Date.parse(w.ostatniRuchAt) >= CISZA_ZAKONCZENIA_MS) {
    return { status: "resolved", zakonczenie: "cisza" };
  }
  return { status: "waiting_for_customer", zakonczenie: null };
}

/** Pola aktywnej decyzji klasyfikatora, z których wynika podziękowanie. */
export interface DecyzjaDoStatusu {
  kategoria: string; akcja: string; status: string;
  pewnosc: string | null; wymagaCzlowieka: boolean;
  /** Decyzja dotyczy starszej wiadomości klienta niż ostatnia. */
  nieaktualna: boolean;
}

/**
 * Czy ostatnia wiadomość klienta to podziękowanie, na które nie odpisujemy
 * (decyzja właściciela).
 *
 * ── DLACZEGO ──────────────────────────────────────────────────────────────
 * Rozmowa zakończona „dziękuję" nie ma stać w „Czeka na nas" z zegarem.
 * Klasyfikator rozpoznaje podziękowanie: instrukcja każe dać mu `OTHER`
 * z `NO_ACTION`, a takt szkiców już je pomija.
 *
 * ── TYLKO DECYZJA MODELU, BEZ SPRAWDZANIA TEKSTU ─────────────────────────
 * Właściciel odrzucił dodatkowy filtr po treści (znak zapytania, długość).
 * Cały ciężar niesie więc decyzja i każdy warunek niżej ją zawęża. Pomyłka
 * kosztuje nierówno: podziękowanie w kolejce to rzut oka, pytanie schowane
 * jako podziękowanie to klient bez odpowiedzi. Stąd wysoka pewność i
 * kategoria `OTHER` — poprawka człowieka na inną kategorię zdejmuje regułę,
 * choć kopiuje akcję modelu.
 *
 * Nasza wcześniejsza odpowiedź jest warunkiem, bo podziękowanie bez niej nie
 * jest podziękowaniem ZA nic. Nowa wiadomość klienta unieważnia decyzję
 * (`nieaktualna`), więc rozmowa wraca na listę sama.
 */
export function klientPodziekowal(d: DecyzjaDoStatusu | null, naszaOdpowiedz: boolean): boolean {
  return naszaOdpowiedz && d !== null && !d.nieaktualna && d.status === "SUCCESS"
    && d.kategoria === "OTHER" && d.akcja === "NO_ACTION"
    && d.pewnosc === "wysoka" && !d.wymagaCzlowieka;
}

/**
 * Stany, z których PRZYCHODZĄCA wiadomość budzi rozmowę.
 *
 * Klient dopisuje pytanie do sprawy, którą biuro uznało za załatwioną; bez
 * tego przejścia rozmowa zostaje na liście „rozwiązane" i nikt do niej nie
 * zagląda. Status, który nie wraca sam, jest gorszy od jego braku.
 *
 * `closed` też budzi: ponowne zamknięcie to jedno kliknięcie, a przepadłe
 * pytanie klienta to sprawa, o której nikt się nie dowie.
 *
 * `spam` zostaje POZA tym zbiorem i jest jedynym takim werdyktem —
 * to po niego sięga się, gdy ktoś zasypuje skrzynkę. Gdyby wracał, biuro
 * nie miałoby czym uciszyć natręta.
 */
const BUDZONE: ReadonlySet<string> = new Set([
  "new", "open", "waiting_for_customer", "waiting_for_us", "waiting_for_internal",
  "snoozed", "resolved", "closed",
]);

/**
 * Stany, z których obudzenie ODDAJE ROZMOWĘ DO PULI.
 *
 * Decyzja właściciela: „Zamknięta" wraca do „Nieprzypisanych", nie do biurka
 * tego, kto ją zamknął. „Rozwiązana" znaczy „załatwiłem, wraca do mnie",
 * „Zamknięta" — „skończyłem z tym, bierze kto wolny".
 *
 * Zbiór, a nie porównanie w miejscu użycia, bo o zwolnieniu decyduje ta sama
 * lista, którą tu widać — kolejny werdykt oddający rozmowę dopisuje się
 * wyłącznie tutaj.
 */
const ZWALNIA_PROWADZACEGO: ReadonlySet<string> = new Set(["closed"]);

/**
 * Status WYLICZANY, nie tylko odczytany.
 *
 * Odłożenie kończy się samo po terminie i liczymy to przy odczycie, zamiast
 * budzić rozmowy tickerem. Stan wyliczalny nie potrzebuje procesu, który go
 * pilnuje — a ticker, który raz nie wstanie, zostawiłby rozmowy odłożone
 * na zawsze.
 */
/**
 * Stan Z KOLUMNY, po wygaśnięciu odłożenia — bez pytania rozmowy o ruch.
 *
 * To jest wartość, o której mówi AUDYT. Zmiana statusu opisuje, co stało się
 * z kolumną; wpisanie tam stanu wyliczanego dałoby w dzienniku przejścia,
 * których nikt nie zrobił — po zdjęciu werdyktu „Rozwiązana" oś zapisałaby
 * „czeka na klienta → otwarta", choć dla czytelnika nic się nie zmieniło.
 */
export function statusZapisany(
  database: DatabaseSync, conversationId: number, teraz = Date.now(),
): StatusRozmowy {
  const r = database.prepare("SELECT status, snoozed_until FROM conversation WHERE id=?")
    .get(conversationId) as { status: string; snoozed_until: string | null } | undefined;
  if (!r) throw new Error("Nie znaleziono rozmowy");
  /* Odłożenie wygasa samo — liczone przy odczycie. */
  return (r.status === "snoozed" && r.snoozed_until && Date.parse(r.snoozed_until) <= teraz
    ? "open" : r.status) as StatusRozmowy;
}

export function statusRozmowy(
  database: DatabaseSync, conversationId: number, teraz = Date.now(),
): StatusRozmowy {
  /* Kierunek OSTATNIEJ PRAWDZIWEJ wiadomości. Po `sent_at`, a `id` tylko
     rozstrzyga remis w tej samej sekundzie — tak stoi oś rozmowy.

     AUTOODPOWIEDŹ NIE LICZY SIĘ JAKO NASZ RUCH. „Dziękujemy za
     kontakt" wychodzi samo, w sekundę po pytaniu, i nie odpowiada na nic —
     liczone jako nasza wiadomość zdejmowałoby rozmowę z listy tych, które
     czekają na odpowiedź. */
  return statusIZakonczenie(database, conversationId, teraz).status;
}

/** Status razem ze źródłem zakończenia — dla otwartej rozmowy i jej tras. */
export function statusIZakonczenie(
  database: DatabaseSync, conversationId: number, teraz = Date.now(),
): { status: StatusRozmowy; zakonczenie: ZrodloZakonczenia | null } {
  const zapisany = statusZapisany(database, conversationId, teraz);
  /* Głos Allegro po zamknięciu wątku nie jest ruchem — `glos-allegro.ts`. */
  const ost = database.prepare(
    `SELECT direction, sent_at, autor_rola FROM message WHERE conversation_id=? AND auto_odpowiedz=0
        AND NOT ${glosAllegroPoZamknieciu("message")}
      ORDER BY sent_at DESC, id DESC LIMIT 1`,
  ).get(conversationId) as { direction: string; sent_at: string; autor_rola: string | null } | undefined;
  const watek = database.prepare(`SELECT c.otwarta_recznie_at AS otwarta,
      (SELECT t.watek_status FROM allegro_inbox_thread t WHERE t.id = c.external_conversation_id) AS s
      FROM conversation c WHERE c.id=?`)
    .get(conversationId) as { s: string | null; otwarta: string | null } | undefined;
  return wyliczStatus({
    zapisany, ostatniKierunek: ost?.direction ?? null,
    /* Podziękowanie kończy rozmowę tylko wtedy, gdy to KLIENT pisał ostatni.
       Rozpoznanie celuje w kupującego, więc po jego „dziękuję” prośba
       doradcy o stanowisko zostałaby zamknięta razem z rozmową. */
    podziekowal: ost?.direction === "incoming" && !ROLE_ALLEGRO.has(ost.autor_rola ?? "")
      && podziekowanieWRozmowie(database, conversationId),
    ostatniRuchAt: ost?.sent_at ?? null,
    watekZamkniety: watek?.s === "CLOSED",
    otwartaRecznieAt: watek?.otwarta ?? null,
    teraz,
  });
}

/**
 * Wiadomość-podziękowanie klienta, na której rozmowa stoi, albo `null`.
 *
 * To jest DOKŁADNIE wejście `podziekowal` z `wyliczStatus`: ostatnia prawdziwa
 * wiadomość (ta sama kolejność co w `statusIZakonczenie`) jest klienta,
 * a klasyfikator uznał ją za podziękowanie. BEZ bramek stanu rozmowy —
 * werdyktu zapisanego i `otwarta_recznie_at`. Sprawa klienta
 * pyta o WIADOMOŚĆ, nie o rozmowę: „Otwórz ponownie” albo „Zakończona” to
 * nasz ruch i nie ma prawa zmienić, czy klient napisał coś nowego.
 */
export function podziekowanieKlienta(database: DatabaseSync, conversationId: number): number | null {
  const ost = database.prepare(
    `SELECT id, direction, autor_rola FROM message WHERE conversation_id=? AND auto_odpowiedz=0
        AND NOT ${glosAllegroPoZamknieciu("message")}
      ORDER BY sent_at DESC, id DESC LIMIT 1`,
  ).get(conversationId) as { id: number; direction: string; autor_rola: string | null } | undefined;
  /* Ta sama bramka co `podziekowal` w `statusIZakonczenie`: słowa Allegro
     nie są podziękowaniem klienta. */
  if (ost?.direction !== "incoming" || ROLE_ALLEGRO.has(ost.autor_rola ?? "")) return null;
  return podziekowanieWRozmowie(database, conversationId) ? Number(ost.id) : null;
}

/**
 * `klientPodziekowal` dla JEDNEJ rozmowy. Ta sama aktywna decyzja i ten sam
 * cel, co w liście skrzynki (`AKTYWNA_DECYZJA`, `CEL_KLASYFIKACJI`), żeby
 * otwarta rozmowa i wiersz kolejki nie mówiły dwóch różnych rzeczy.
 */
function podziekowanieWRozmowie(database: DatabaseSync, conversationId: number): boolean {
  const w = database.prepare(`SELECT k.kategoria, k.akcja, k.status, k.pewnosc,
      k.wymaga_czlowieka AS wymaga,
      (k.message_id IS NOT NULL AND k.message_id <> ${CEL_KLASYFIKACJI}) AS nieaktualna,
      EXISTS(SELECT 1 FROM message n WHERE n.conversation_id=c.id
               AND n.direction='outgoing' AND n.auto_odpowiedz=0) AS nasza
    FROM conversation c
    JOIN decyzja_klasyfikacji k ON k.id = ${AKTYWNA_DECYZJA}
   WHERE c.id=?`).get(conversationId) as Record<string, unknown> | undefined;
  if (!w) return false;
  return klientPodziekowal({
    kategoria: String(w.kategoria), akcja: String(w.akcja), status: String(w.status),
    pewnosc: w.pewnosc == null ? null : String(w.pewnosc),
    wymagaCzlowieka: Boolean(Number(w.wymaga)), nieaktualna: Boolean(Number(w.nieaktualna)),
  }, Boolean(Number(w.nasza)));
}

/**
 * Zmiana statusu ZDARZENIEM po naszej stronie — jedynym jest zlecenie
 * pomiaru, które stawia `waiting_for_internal`. Trasy ręcznej nie ma.
 * Gałąź odłożenia zostaje, bo zapisane odłożenia wygasają przy odczycie.
 */
export function ustawStatus(
  database: DatabaseSync, conversationId: number, status: StatusRozmowy,
  userId: number, doKiedy: string | null, teraz = new Date(),
): { status: StatusRozmowy; snoozedUntil: string | null } {
  if (!STATUSY_ROZMOWY.includes(status)) {
    throw new Error(`Nieznany status rozmowy: ${status}. Lista stoi w §7 projektu panelu.`);
  }
  if (status === "snoozed") {
    if (!doKiedy || !Number.isFinite(Date.parse(doKiedy))) {
      throw new Error("Odłożenie wymaga terminu — §7 nie zna rozmowy odłożonej na zawsze.");
    }
  }
  return transaction(database, () =>
    zmienStatus(database, conversationId, status, userId, doKiedy, teraz))();
}

/**
 * Werdykt „Zakończona" z ręki agenta.
 *
 * STRAŻ PYTANIA BEZ ODPOWIEDZI. Gdy ruch jest po naszej stronie — ostatnie
 * słowo klienta i to nie podziękowanie — zakończenie wymaga jawnej zgody
 * (`mimoPytania`). To jedyna pomyłka tego przycisku, która kosztuje
 * klienta, i dlatego pilnuje jej serwer, a nie tylko ekran.
 *
 * Prowadzący ZOSTAJE (decyzja właściciela): gdy klient napisze znowu,
 * rozmowa budzi się u tego, kto zna jej historię.
 */
export function zakonczRozmowe(
  database: DatabaseSync, conversationId: number, userId: number,
  mimoPytania = false, teraz = new Date(),
): { status: StatusRozmowy } {
  const wynik = transaction(database, () => {
    const teraz_ = statusIZakonczenie(database, conversationId, teraz.getTime());
    if (teraz_.status === "resolved" && teraz_.zakonczenie === "agent") return { status: teraz_.status };
    if (teraz_.status === "waiting_for_us" && !mimoPytania) {
      throw new ConversationConflict("Klient czeka na odpowiedź — zakończyć bez odpowiedzi?",
        { pytanieBezOdpowiedzi: true });
    }
    zmienStatus(database, conversationId, "resolved", userId, null, teraz);
    database.prepare("UPDATE conversation SET otwarta_recznie_at=NULL WHERE id=?").run(conversationId);
    return { status: "resolved" as StatusRozmowy };
  })();
  publishConversationEvent("assignment.changed", conversationId, { status: wynik.status });
  return wynik;
}

/**
 * „Otwórz ponownie" — cofa werdykt agenta ALBO zakończenie wyliczone.
 *
 * Wyliczonego nie da się cofnąć zapisem statusu: `open` i tak policzyłby
 * się z powrotem na „zakończona". Dlatego znacznik `otwarta_recznie_at`
 * wstrzymuje reguły do następnej prawdziwej wiadomości.
 */
export function otworzRozmowe(
  database: DatabaseSync, conversationId: number, userId: number, teraz = new Date(),
  /* Otwarcie z paska „Cofnij" tuż po zakończeniu. Osobny wpis
     w dzienniku, bo to pomyłka złapana w porę, a nie decyzja po dniach. */
  zCofniecia = false,
): { status: StatusRozmowy } {
  const wynik = transaction(database, () => {
    const przed = statusZapisany(database, conversationId, teraz.getTime());
    if (przed === "spam") throw new Error("Spam otwiera się w menu rozmowy, nie tym przyciskiem");
    if (przed === "resolved" || przed === "closed") {
      zmienStatus(database, conversationId, "open", userId, null, teraz);
    } else {
      /* Zakończenie wyliczone: kolumna się nie zmienia, więc ślad na osi
         piszemy sami — inaczej otwarcie nie zostawiłoby po sobie nic. */
      zapiszZmianeStatusu(database, conversationId, "resolved", "open", imieAutora(database, userId), userId);
    }
    database.prepare("UPDATE conversation SET otwarta_recznie_at=? WHERE id=?")
      .run(teraz.toISOString(), conversationId);
    if (zCofniecia) {
      logEvent("rozmowa_zakonczenie_cofniete", imieAutora(database, userId), null,
        { conversationId }, userId, database);
    }
    return { status: statusIZakonczenie(database, conversationId, teraz.getTime()).status };
  })();
  publishConversationEvent("assignment.changed", conversationId, { status: wynik.status });
  return wynik;
}

/** Najdłuższe odłożenie. Dalej to już nie „wrócę do tego", tylko zapomnienie. */
export const NAJDLUZSZE_ODLOZENIE_MS = 30 * 86_400_000;

/**
 * „Odłóż do terminu".
 *
 * Rozmowa, w której ruchu teraz nie ma (dostawca milczy, klient przyśle
 * zdjęcie jutro), stałaby w kubełku roboczym na samej górze, bo kolejność
 * niesie czas oczekiwania. Obejścia byłyby gorsze: pusta wiadomość do
 * klienta albo zakończenie z pytaniem bez odpowiedzi.
 *
 * ZAWSZE Z TERMINEM. Odłożenie bez daty jest cmentarzem. Wygasa samo przy
 * odczycie (`statusZapisany`), a nowa wiadomość klienta budzi rozmowę
 * wcześniej (`obudzPrzychodzaca`) — prowadzący zostaje, bo odłożenie to nie
 * oddanie sprawy.
 *
 * `doKiedy === null` zdejmuje odłożenie. To droga „Cofnij" i „Wróć teraz":
 * jeden przycisk w jedną stronę, drugi w drugą, bez osobnej trasy.
 */
export function odlozRozmowe(
  database: DatabaseSync, conversationId: number, userId: number,
  doKiedy: string | null, teraz = new Date(),
): { status: StatusRozmowy; snoozedUntil: string | null } {
  const wynik = transaction(database, () => {
    const przed = statusZapisany(database, conversationId, teraz.getTime());
    if (doKiedy === null) {
      if (przed === "snoozed") {
        zmienStatus(database, conversationId, "open", userId, null, teraz);
        logEvent("rozmowa_odlozona", imieAutora(database, userId), null,
          { conversationId, doKiedy: null }, userId, database);
      }
      return { status: statusIZakonczenie(database, conversationId, teraz.getTime()).status, snoozedUntil: null };
    }
    const t = Date.parse(doKiedy);
    if (!Number.isFinite(t)) throw new Error("Termin odłożenia nie jest datą");
    if (t <= teraz.getTime()) throw new Error("Termin odłożenia musi być w przyszłości");
    if (t - teraz.getTime() > NAJDLUZSZE_ODLOZENIE_MS) {
      throw new Error("Najdłużej na 30 dni — dalej to już nie odłożenie, tylko zapomnienie");
    }
    /* Zakończonej nie ma czego odkładać: nie stoi w żadnym kubełku roboczym.
       Spam tym bardziej — odłożony obudziłby się z powrotem w pracy. */
    const teraz_ = statusIZakonczenie(database, conversationId, teraz.getTime()).status;
    if (teraz_ === "resolved" || teraz_ === "closed" || teraz_ === "spam") {
      throw new ConversationConflict("Rozmowa jest zakończona — nie ma czego odkładać", { status: teraz_ });
    }
    const iso = new Date(t).toISOString();
    const zmiana = zmienStatus(database, conversationId, "snoozed", userId, iso, teraz);
    /* Własny wpis obok `rozmowa_status`: przełożenie terminu nie zmienia
       statusu (`snoozed` → `snoozed`), więc tamten by milczał. */
    logEvent("rozmowa_odlozona", imieAutora(database, userId), null,
      { conversationId, doKiedy: iso }, userId, database);
    return zmiana;
  })();
  publishConversationEvent("assignment.changed", conversationId, { status: wynik.status });
  return wynik;
}

/**
 * Rdzeń zmiany statusu BEZ własnej transakcji.
 *
 * Dwaj wołający — synchronizator i wysyłka — pracują JUŻ WEWNĄTRZ transakcji,
 * a `BEGIN` w `BEGIN` SQLite odrzuca. Własna transakcja wywracałaby każdy
 * wątek synchronizacji jako „zepsuty".
 *
 * Kto woła spoza transakcji, bierze `ustawStatus`; kto z wewnątrz — to.
 */
export function zmienStatus(
  database: DatabaseSync, conversationId: number, status: StatusRozmowy,
  userId: number, doKiedy: string | null, teraz = new Date(),
): { status: StatusRozmowy; snoozedUntil: string | null } {
  const przed = statusZapisany(database, conversationId, teraz.getTime());
  database.prepare("UPDATE conversation SET status=?, snoozed_until=? WHERE id=?")
    .run(status, status === "snoozed" ? doKiedy : null, conversationId);
  zapiszZmianeStatusu(database, conversationId, przed, status, imieAutora(database, userId), userId);
  return { status, snoozedUntil: status === "snoozed" ? doKiedy : null };
}

/**
 * Przychodząca wiadomość budzi rozmowę.
 *
 * Wołane przez synchronizator przy KAŻDEJ nowej wiadomości klienta. Gdy status
 * i tak jest budzący i już równy `open`, nie zapisujemy nic — inaczej oś
 * zapełniłaby się zmianami z niczego na nic.
 */
export function obudzPrzychodzaca(
  database: DatabaseSync, conversationId: number, teraz = new Date(),
): void {
  const przed = statusZapisany(database, conversationId, teraz.getTime());
  if (!BUDZONE.has(przed) || przed === "open") return;
  /* BEZ własnej transakcji — woła to synchronizator, który stoi już w swojej
     (patrz `zmienStatus`). */
  database.prepare("UPDATE conversation SET status='open', snoozed_until=NULL WHERE id=?")
    .run(conversationId);
  /* Autorem jest KLIENT, nie agent: to jego wiadomość zmieniła stan sprawy.
     Podpisanie tego agentem kłamałoby w audycie o tym, kto co zrobił. */
  zapiszZmianeStatusu(database, conversationId, przed, "open", "klient", undefined);
  if (ZWALNIA_PROWADZACEGO.has(przed)) zwolnijProwadzacego(database, conversationId);
}

/**
 * Rozmowa wraca do puli: pole prowadzącego pustoszeje, historia zostaje.
 *
 * `version` rośnie, bo przypisanie NAPRAWDĘ się zmieniło. Panel trzyma ten
 * numer przy przejęciu (`WHERE assigned_user_id IS NULL AND version=?`)
 * i przy wysyłce; zostawienie go bez ruchu znaczyłoby, że ekran sprzed
 * zwolnienia dalej uchodzi za świeży.
 *
 * Wiersz historii się ZAMYKA, a nie znika — tak samo jak przy wymuszonym
 * przekazaniu. Audyt ma pokazać, że sprawę ktoś prowadził i kiedy przestał,
 * inaczej rozmowa wyglądałaby na nigdy nieprzypisaną.
 */
function zwolnijProwadzacego(database: DatabaseSync, conversationId: number): void {
  const kto = database.prepare("SELECT assigned_user_id FROM conversation WHERE id=?")
    .get(conversationId) as { assigned_user_id: number | null } | undefined;
  /* Rozmowa zamknięta bez prowadzącego nie ma czego oddawać. Wyjście TUTAJ,
     a nie po `UPDATE`, oszczędza fałszywy wpis w audycie i podbicie `version`
     bez zmiany — a ten podbity numer unieważniłby cudzy ekran z niczego. */
  if (!kto?.assigned_user_id) return;
  database.prepare(`UPDATE conversation
    SET assigned_user_id=NULL, version=version+1,
        updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE id=?`).run(conversationId);
  database.prepare(`UPDATE conversation_assignment
    SET unassigned_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE conversation_id=? AND unassigned_at IS NULL`).run(conversationId);
  /* Autor „klient" z tego samego powodu, co przy zmianie statusu: to jego
     wiadomość otworzyła sprawę na nowo. `userId` zostaje pusty, bo żaden
     pracownik tego nie kliknął. */
  logEvent("rozmowa_zwolniona", "klient", null,
    { conversationId, poprzedniProwadzacy: kto.assigned_user_id, powod: "obudzona z zamkniętej" },
    undefined, database);
  /* Kolejka w panelu przelicza kubełki z listy, którą trzyma w cache. Bez tego
     zdarzenia rozmowa wpadłaby do „Nieprzypisanych" dopiero przy następnym
     odświeżeniu ręką. */
  publishConversationEvent("assignment.changed", conversationId, { zwolniona: true });
}

export function zapiszZmianeStatusu(
  database: DatabaseSync, conversationId: number, przed: string, po: string,
  autor: string, userId: number | undefined,
): void {
  if (przed === po) return;
  /* §10.3 wymienia zmianę statusu wśród rzeczy, które ma nieść oś rozmowy. */
  database.prepare(`INSERT INTO conversation_event(conversation_id, event_type, payload)
    VALUES (?, 'status_changed', ?)`).run(conversationId, JSON.stringify({ przed, po, autor }));
  logEvent("rozmowa_status", autor, null, { conversationId, przed, po }, userId, database);
}
