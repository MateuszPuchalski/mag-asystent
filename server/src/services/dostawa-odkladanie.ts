import { db, nowIso } from "../db/db.js";
import { validateDeliveryLocation, adresLinii } from "./dostawa-adresy.js";
import { subiekt } from "../context.js";
import { parseLocs } from "../locs.js";
import { config } from "../config.js";
import { enqueueSetLocation } from "./queue.js";
import { type CofniecieOdlozenia, stosOdlozen, statusZIlosci } from "./dostawa-linia.js";
import { logEvent } from "./events.js";
import { czekaNaOdpowiedz } from "./notatki.js";
import { nadmiary, zglosNadmiary } from "./dostawa-nadmiar.js";
import { cofnijWszystkieOdlozenia } from "./cofanie-dostawy.js";

/* ── Odkładanie na półkę ─────────────────────────────────────────────────────
   Zapisy, które zmieniają ilość odłożoną: odłożenie i korekta. Domknięcie
   dostawy stoi obok, bo wywołuje je każdy z tych zapisów.                      */

export interface PutawayLineOpts {
  /** Ile sztuk odłożono; brak = cała reszta z dokumentu. */
  qty?: number;
  /**
   * Co zrobić z dotychczasowymi lokalizacjami, gdy magazynier odłożył gdzie
   * indziej (§4.3): 'replace' = towar przeniesiony, 'add' = druga lokalizacja.
   * Domyślnie 'replace' — zgodność ze ścieżką bez rozjazdu.
   */
  locAction?: "add" | "replace";
  /** Kod WPISANY z ręki, nie zeskanowany — zasila raport etykiet do przedruku. */
  recznie?: boolean;
}

/**
 * Odłożenie linii: skan lokalizacji jest OBOWIĄZKOWY (D3) — to jedyny dowód,
 * że towar trafił tam, gdzie system myśli. Zapis lokalizacji idzie do kolejki
 * jako `set_location`; ŻADNEGO dokumentu MM (D1).
 */
export function putawayLine(
  lineId: number,
  location: string,
  user: string,
  opts: PutawayLineOpts = {}
): { ok: true; queueId?: number; mismatch: boolean; status: string } | { error: string; status?: number; kod?: string } {
  const line = db().prepare("SELECT * FROM delivery_line WHERE id = ?").get(lineId) as any;
  if (!line) return { error: "Brak pozycji" };
  const locAction = opts.locAction ?? "replace";

  const code = location.trim().toUpperCase();
  const locErr = validateDeliveryLocation(code);
  if (locErr) return { error: locErr };

  /* „Cała reszta" przy zerowej reszcie to NIE błąd ilości, tylko ślad po tym,
     że poprzednie odłożenie już weszło: odpowiedź na nie zgubiła się w dziurze
     Wi-Fi, a kolektor dalej pokazuje pozycję jako nietkniętą. Goły komunikat
     o ilości zostawiał magazyniera z pytaniem „co jest nie tak z ilością?"
     i z pokusą wpisania jej ręcznie, czyli odłożenia tej samej partii drugi
     raz jako nadmiaru. `kod` pozwala kolektorowi odświeżyć pozycję. */
  if (opts.qty === undefined && line.ilosc_odlozona >= line.ilosc_dok) {
    return {
      error: `Ta pozycja jest już odłożona w całości (${line.ilosc_odlozona} z ${line.ilosc_dok}) — odśwież listę`,
      status: 409,
      kod: "juz_odlozona",
    };
  }
  const putQty = opts.qty ?? Math.max(line.ilosc_dok - line.ilosc_odlozona, 0);
  if (!Number.isFinite(putQty) || putQty <= 0) return { error: "Ilość musi być większa od zera" };

  const doneQty = line.ilosc_odlozona + putQty;
  /* WYJĄTEK PRZEŻYWA ODŁOŻENIE. Uszkodzone sztuki też idą na półkę, więc
     reszta odkładana po zgłoszeniu nie może nadpisać `problem`. Na nim stoją
     trzy reguły: wyjątek czeka na ZAKOŃCZ, licznik wyjątków i ZAKOŃCZ, który
     inaczej wziąłby zgłoszony brak za nowy. Tę samą regułę stosuje
     `przeliczStatus` przy wycofaniu zgłoszenia. */
  const status = line.status === "problem" ? "problem" : doneQty >= line.ilosc_dok ? "done" : "partial";
  /* Rozjazd liczymy względem adresu, KTÓRY MAGAZYNIER MIAŁ NA EKRANIE, czyli
     żywego dla pozycji nietkniętej. Porównanie z zamrożonym snapshotem pytało
     ZAMIEŃ/DODAJ przy odłożeniu pod adresem AKTUALNYM i zaśmiecało raport
     przepełnionych gniazd fałszywym `location_mismatch`. */
  const oczekiwany = adresLinii(line);
  const mismatch = !!oczekiwany && oczekiwany !== code;

  // zapis lokalizacji do SGT — tylko gdy faktycznie się zmienia
  const t = subiekt.getProductById(line.tw_id);
  const current = parseLocs(t?.lokalizacja);
  let queueId: number | undefined;
  let zapisanePole: string | null = null;
  /* Warunek zapisu ZALEŻY OD AKCJI i to nie jest drobiazg.

     Przy `replace` pytanie brzmi „czy ten kod jest już pickingowy", bo tylko
     pierwszą pozycję ta akcja rusza. Przy `add` brzmi „czy towar w ogóle ten
     kod ma": towar stojący na `A01-01-01 B02-02-02` i odłożony na `B02-02-02`
     ma tam już swój adres, a wspólny warunek `current[0] !== code` przepuszczał
     go dalej i kolejkował zapis pola identycznego z obecnym. */
  const juzMa = locAction === "add" ? current.includes(code) : current[0] === code;
  if (!juzMa) {
    /* DODAJ dokłada adres na KONIEC, nie na przód. Pierwszy kod pola jest
       lokalizacją pickingową (`locs.ts`), a przycisk „LEŻY W OBU — DODAJ"
       nie obiecuje przeprowadzki. Tak samo dokłada `computeNewLocs` w trasie
       karty towaru. */
    const newLocs =
      locAction === "add"
        ? Array.from(new Set([...current, code]))
        : // 'replace' — towar przeniesiony: nowa lokalizacja zastępuje pickingową
          Array.from(new Set([code, ...current.slice(1)]));

    /* Pełne pole ODMAWIA, zamiast dać się uciąć w połowie kodu. Przy DODAJ
       ucięciu podlegałby kod właśnie zeskanowany, czyli adres, którego nikt
       nie znajdzie. Tę samą regułę stosują trasa karty towaru i import
       z arkusza. */
    const pole = newLocs.join(" ");
    if (pole.length > config.locFieldLimit) {
      return {
        error:
          `Pole adresów jest pełne (limit ${config.locFieldLimit} znaków). ` +
          "Użyj ZAMIEŃ albo zdejmij niepotrzebny adres na karcie towaru.",
      };
    }
    queueId = enqueueSetLocation(line.tw_id, pole, {
      createdBy: user,
      twId: line.tw_id,
      label: "Lokalizacja · " + (t?.symbol ?? line.tw_id),
      detail: `${code} (dostawa)`,
    }, { locsPrzed: t?.lokalizacja ?? "", zrodlo: "dostawa" });
    zapisanePole = pole;
  }

  // skan półki jest zarazem potwierdzeniem POLICZONEJ ilości: w tej firmie
  // rozkładanie JEST sprawdzaniem faktury i liczy się każdą pozycję. Rozbieżność
  // zgłasza się osobno („INNA ILOŚĆ" → wyjątek ilościowy), więc dojście tutaj
  // znaczy „policzyłem, zgadza się".
  /* Przepis na cofnięcie TEGO odłożenia — patrz `services/cofanie-dostawy.ts`.
     Odłożenie kosztuje jeden skan i tak ma zostać, więc pomyłka musi dać się
     odwrócić równie tanio. Stan sprzed zapisu zna tylko ta chwila: później
     ani ilość, ani pole adresów nie mówią już, co było przedtem.

     Przepisy tworzą STOS, jeden na odłożenie. Pozycja rozłożona na dwie półki
     (4 na A, 6 na B) cofa się od B do A, a nie tylko ostatnie odłożenie. */
  const cofniecie: CofniecieOdlozenia = {
    qty: putQty,
    lok: code,
    akcja: locAction,
    locsPrzed: t?.lokalizacja ?? "",
    queueId: queueId ?? null,
    pole: zapisanePole,
    baza: t?.lokalizacja ?? "",
    lokPrzed: line.lok_faktyczna ?? null,
    statusPrzed: line.status,
    doneAtPrzed: line.done_at ?? null,
    doneByPrzed: line.done_by ?? null,
  };
  db()
    .prepare(
      `UPDATE delivery_line
       SET ilosc_odlozona=?, lok_faktyczna=?, status=?, done_at=?, done_by=?, cofniecie=?
       WHERE id=?`
    )
    .run(doneQty, code, status, nowIso(), user, JSON.stringify([...stosOdlozen(line.cofniecie), cofniecie]), lineId);

  /* Kod wpisany z ręki = sygnał zniszczonej etykiety regału. Ten sam kształt
     zdarzenia co przy ręcznym skanie (`manual_entry` w routes/products.ts),
     więc raport etykiet do przedruku widzi tę drogę bez żadnych zmian. */
  if (opts.recznie) {
    logEvent("manual_entry", user, line.tw_id, { code, kind: "LOC", zrodlo: "dostawa" });
  }
  logEvent("putaway_line_done", user, line.tw_id, {
    lineId,
    // ile linia miała odłożone PRZED tym zapisem — patrz `confirmItem`
    qtyPrzed: line.ilosc_odlozona ?? 0,
    qtyPo: doneQty,
    qty: putQty,
    location: code,
    expected: oczekiwany,
    status,
  });
  if (mismatch) {
    // częstotliwość per lokalizacja = raport o przepełnionych gniazdach
    logEvent("location_mismatch", user, line.tw_id, {
      lineId,
      expected: oczekiwany,
      actual: code,
    });
  }

  closeIfComplete(line.delivery_id, user);
  return { ok: true, queueId, mismatch, status };
}

/**
 * Dostawa zamyka się sama, gdy każda pozycja jest odłożona. Pozycja z wyjątkiem
 * nie blokuje ZAKOŃCZ (liczy się jako rozstrzygnięta, D8), ale nie zamyka
 * dostawy sama — patrz komentarz w środku funkcji.
 */
export function closeIfComplete(
  deliveryId: number,
  user: string,
  /** `true` wyłącznie z ZAKOŃCZ DOSTAWĘ — człowiek widział wtedy podgląd. */
  opts: { jawnie?: boolean } = {}
): void {
  /* Notatka biura bez odpowiedzi trzyma dostawę OTWARTĄ, choćby wszystkie
     pozycje były rozstrzygnięte. Bramka stoi tutaj, a nie tylko przy
     przycisku: samo domknięcie po ostatniej pozycji jest najczęstszą ścieżką
     w całej aplikacji, więc regułę pilnowaną wyłącznie przy przycisku
     obchodziłoby się przez zwykłe odłożenie towaru — czyli nie pilnowałoby jej
     nic. Dostawa czeka; ekran rozkładania pokazuje pytanie i pole odpowiedzi. */
  const dok = db()
    .prepare("SELECT sgt_dok_id AS dokId FROM delivery WHERE id = ?")
    .get(deliveryId) as { dokId: number } | undefined;
  if (dok && czekaNaOdpowiedz(dok.dokId)) return;

  const left = (
    db()
      .prepare(
        "SELECT COUNT(*) AS n FROM delivery_line WHERE delivery_id=? AND status NOT IN ('done','skipped','problem')"
      )
      .get(deliveryId) as { n: number }
  ).n;
  if (left > 0) return;
  /* NADMIAR CZEKA NA CZŁOWIEKA. Zgłoszenie nadmiaru dostawcy nie ma prawa
     powstać z przycisku, którego skutku nikt nie widział. Podwójne odłożenie
     tej samej pozycji przez dwie osoby (cena braku blokad w `resolveScan`)
     stawałoby się reklamacją przed poprawką. Zamyka ją ZAKOŃCZ z podglądem. */
  if (!opts.jawnie && nadmiary(deliveryId).length > 0) return;
  /* WYJĄTEK TEŻ CZEKA NA ZAKOŃCZ. Wyjątek czeka na decyzję (D8) — np.
     „dosłali brakujące 4 sztuki" — a zamknięta dostawa nie miałaby już gdzie
     ich przyjąć. Koszt dla zgłaszającego to jedno tapnięcie ZAKOŃCZ. */
  if (!opts.jawnie) {
    const zWyjatkiem = (
      db()
        .prepare("SELECT COUNT(*) AS n FROM delivery_line WHERE delivery_id=? AND status='problem'")
        .get(deliveryId) as { n: number }
    ).n;
    if (zWyjatkiem > 0) return;
  }
  const zamkniete = db()
    .prepare("UPDATE delivery SET status='done', closed_at=? WHERE id=? AND status='open'")
    .run(nowIso(), deliveryId);
  /* `changes === 0` znaczy „ktoś zamknął ją przed nami" — a ta funkcja bywa
     wołana kilka razy pod rząd (odłożenie, `raiseProblem`, przycisk). Bez tej
     bramki nadmiary zgłaszałyby się po kilka razy na tę samą dostawę. */
  if (zamkniete.changes === 0) return;
  zglosNadmiary(deliveryId, user);
  logEvent("delivery_done", user, null, { deliveryId });
}

/* ── Korekta ilości odłożonej ────────────────────────────────────────────────
   Rozkładający pomyli się w liczeniu i chce poprawić, ZANIM zamknie fakturę.
   Skan półki wyłącznie DODAJE sztuki, a zgłoszenie wyjątku zamieniłoby
   pomyłkę w liczeniu w reklamację.

   Korekta NIE RUSZA SUBIEKTA i to jest jej cała lekkość: adres został zapisany
   przy odkładaniu i zostaje zapisany. `ilosc_odlozona` jest wyłącznie licznikiem
   postępu po stronie WERTIS, więc poprawka jest lokalna — kolejka Sfery nawet
   o niej nie wie.

   `lok_faktyczna` ZOSTAJE nawet przy korekcie do zera. Adres naprawdę
   pojechał do Subiekta i skasowanie go tutaj byłoby zacieraniem tego, co się
   wydarzyło. Zero znaczy „nic z tego nie leży na półce", a nie „nigdy nie było
   tu skanu".                                                                  */

/**
 * Ustaw ilość odłożoną na pozycji.
 *
 * Wartość BEZWZGLĘDNA, nie różnica: człowiek przy palecie wie, ile naprawdę
 * odłożył, a nie o ile się pomylił. Status przelicza się z liczby, więc
 * korekta w dół otwiera pozycję z powrotem do dokończenia, a w górę potrafi ją
 * domknąć — razem z całą dostawą, jeśli była ostatnia.
 *
 * Pozycja ze ZGŁOSZONYM WYJĄTKIEM nie przechodzi. Wyjątek jest twierdzeniem
 * wobec dostawcy i żyje własnym trybem (lista nierozwiązanych, protokół);
 * ciche przestawienie pod nim liczby zmieniałoby dokument, którego ta funkcja
 * nie widzi. Drogą jest rozwiązanie wyjątku, nie obejście go.
 */
export function korygujIlosc(
  lineId: number,
  qty: number,
  user: string
):
  | {
      ok: true;
      status: string;
      /**
       * Co z adresem: `przywrocony` — korekta do zera cofnęła go do stanu
       * sprzed dostawy; `zostaje` — zapisany adres stoi, bo nie wiadomo,
       * do czego wrócić; brak pola — korekta adresu nie dotyczy.
       */
      adres?: "przywrocony" | "zostaje";
      lok?: string | null;
    }
  | { error: string } {
  if (!Number.isFinite(qty) || qty < 0) return { error: "Ilość nie może być ujemna" };

  const l = db()
    .prepare(
      `SELECT l.id, l.delivery_id, l.tw_id, l.ilosc_dok, l.ilosc_odlozona, l.status,
              d.status AS stanDostawy, d.sgt_dok_id AS dokId
       FROM delivery_line l JOIN delivery d ON d.id = l.delivery_id
       WHERE l.id = ?`
    )
    .get(lineId) as
    | {
        id: number;
        delivery_id: number;
        tw_id: number;
        ilosc_dok: number;
        ilosc_odlozona: number | null;
        status: string;
        stanDostawy: string;
        dokId: number;
      }
    | undefined;
  if (!l) return { error: "Brak pozycji" };

  // „przed zakończeniem faktury" jest częścią zgłoszenia, nie ostrożnością:
  // po zamknięciu dostawa bywa już policzona w protokole rozbieżności
  if (l.stanDostawy !== "open") return { error: "Dostawa jest już zamknięta" };
  if (l.status === "problem") {
    /* Rozwiązanie przez biuro NIE zdejmuje z pozycji stanu `problem`, więc
       odsyłamy do wycofania własnego zgłoszenia (`cofanie-dostawy.ts`). */
    return { error: "Pozycja ma zgłoszony wyjątek — jeśli to pomyłka, wycofaj zgłoszenie przy pozycji" };
  }
  /* Bez górnej granicy: skoro `+` wolno przekroczyć fakturę, korekta MUSI
     umieć to samo. Inaczej wyjściem z omyłkowego nadmiaru byłaby reklamacja
     wystawiona za własną pomyłkę w liczeniu. */

  const przed = l.ilosc_odlozona ?? 0;

  /* KOREKTA DO ZERA COFA TEŻ ADRES, gdy wiadomo jak. Adres z odłożenia już
     pojechał do Subiekta, przy ZAMIEŃ razem z utratą starego pickingowego.
     Gdy przepisy cofnięcia pokrywają całą odłożoną ilość, korekta do zera
     jest tym samym co cofnięcie wszystkich odłożeń po kolei. */
  if (qty === 0 && przed > 0) {
    const cofniete = cofnijWszystkieOdlozenia(lineId, user);
    if (cofniete === "cofniete") {
      logEvent("putaway_qty_fixed", user, l.tw_id, {
        lineId,
        qtyPrzed: przed,
        qtyPo: 0,
        qtyDok: l.ilosc_dok,
        status: "todo",
        adres: "przywrocony",
      });
      return { ok: true, status: "todo", adres: "przywrocony" };
    }
    if (typeof cofniete === "object") return cofniete;
  }
  const status = statusZIlosci(qty, l.ilosc_dok);
  /* Korekta KASUJE przepis na cofnięcie ostatniego odłożenia. Po niej liczba
     na pozycji nie wynika już z tamtego skanu, więc odjęcie jego ilości
     dałoby wynik, którego nikt nie wpisał. Adres zostaje poprawialny przez
     ZMIEŃ PÓŁKĘ do tej chwili, a potem przez kartę towaru. */
  db()
    .prepare("UPDATE delivery_line SET ilosc_odlozona=?, status=?, cofniecie=NULL WHERE id=?")
    .run(qty, status, lineId);

  logEvent("putaway_qty_fixed", user, l.tw_id, {
    lineId,
    qtyPrzed: przed,
    qtyPo: qty,
    qtyDok: l.ilosc_dok,
    status,
  });

  // korekta w GÓRĘ potrafi być ostatnią brakującą sztuką całej dostawy
  closeIfComplete(l.delivery_id, user);
  if (qty === 0 && przed > 0) {
    const lok = (
      db().prepare("SELECT lok_faktyczna AS lok FROM delivery_line WHERE id=?").get(lineId) as {
        lok: string | null;
      }
    ).lok;
    // człowiek ma usłyszeć, że półka została w kartotece, i gdzie ją poprawić
    return { ok: true, status, adres: "zostaje", lok };
  }
  return { ok: true, status };
}
