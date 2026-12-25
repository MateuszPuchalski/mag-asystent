import { db } from "../db/db.js";
import { wpisyOsi, type WpisOsi } from "./rozmowa-os.js";
import { klientPodziekowal, wyliczStatus, type ZrodloZakonczenia } from "./rozmowa-status.js";
import type { StatusRozmowy } from "./rozmowa-status.js";
import { zamowienieRozmowy, type Zamowienie } from "./zamowienia.js";
import {
  kandydaciZamowien, numerZamowieniaRozmowy, type KandydatZamowienia,
} from "./zamowienia-kandydaci.js";
import { propozycjaWiazania, type PropozycjaWiazania } from "./wiazanie-automatu.js";
import { listaZwrotow, type WierszZwrotu } from "./zwroty.js";
import {
  idZamowienia, przesylkaZamowienia, type StanPrzesylkiZamowienia,
} from "./przesylka-zamowienia.js";
import { drogaZakupu, sprawyZakupu, type PrzystanekDrogi, type SprawaZakupu }
  from "./droga-klienta.js";
import { linkOferty, linkZamowienia } from "./allegro-linki.js";
import type { Dopasowanie } from "./dopasowanie-sku.js";
import {
  kartotekaOfertyRozmowy, ofertaWskazana, wybierzOferteRozmowy, type OfertaWskazana,
} from "./oferta-rozmowy.js";
import { stanZdjeciaOferty, type StanZdjeciaOferty } from "./zdjecia-ofert.js";
import { zgodnoscOferty, type ZgodnoscOferty } from "./zgodnosc-oferty.js";
import { szkicCopilota, type SzkicCopilota } from "./copilot-szkic.js";
import { AKTYWNA_DECYZJA, CEL_KLASYFIKACJI } from "./copilot-klasyfikacja.js";
import { propozycjeRozmowy, type PropozycjaPrzeplywu } from "./przeplyw-kategorii.js";
import type {
  Akcja, Kategoria, Pewnosc, StatusDecyzji, Zrodlo,
} from "./klasyfikacja-slownik.js";
import { ROLE_ALLEGRO, glosAllegroPoZamknieciu } from "./glos-allegro.js";
import { stanProblemowZakupu, type StanProblemowZakupu } from "./allegro-inbox-sync-state.js";

/* Skrzynka CZYTA model kanoniczny (`conversation`/`message`), zasilany przez
   `allegro-inbox-sync`. Nie odpytuje Allegro sama: rytm i limity API pilnuje
   jedno miejsce, a ekran otwiera się także wtedy, gdy Allegro nie odpowiada —
   pokazuje wtedy ostatni znany stan i moment ostatniej udanej synchronizacji.
   Trasy przejmowania rozmowy i szkicu przyjmują liczbowe `conversation.id`. */

export interface RozmowaSkrzynki {
  id: number; klient: string; ostatniaWiadomosc: string; ostatniaWiadomoscAt: string;
  /* Czy podgląd to słowa klienta. Fałsz tylko wtedy, gdy rozmowa nie ma ani
     jednej wiadomości przychodzącej — wtedy panel podpisuje podgląd „Biuro". */
  ostatniaOdKlienta: boolean;
  nieprzeczytana: boolean; wlascicielId: number | null; wlasciciel: string | null; wersja: number;
  /** Status WYLICZONY (§7) — odłożenie po terminie wraca tu już jako `open`. */
  status: StatusRozmowy;
  /** Ręczna flaga „pilne" (§10.2). */
  priorytet: "normalny" | "pilny";
  /**
   * Ręczny znacznik „to sprawa reklamacyjna".
   *
   * NASZ, nie Allegro: sprawy posprzedażowej sprzedawca nie może założyć
   * (`/sale/issues` ma wyłącznie GET). Mówi, że rozmowę prowadzimy jak
   * reklamację, i nic poza tym — zegara ustawowego rozmowa nie dostaje.
   */
  reklamacyjna: boolean;
  /**
   * Problem z zakupem Allegro — wątek `POST_PURCHASE_ISSUE` z Centrum
   * Wiadomości. `null` przy zwykłym wątku. To JEST sprawa w Allegro, inaczej
   * niż `reklamacyjna`: założył ją kupujący, a Allegro może do niej dołączyć.
   * `powod` to surowy `subType` (słownik po polsku stoi w panelu) albo `null`.
   * `zamkniety` — Allegro oddało wątek jako `CLOSED` i nie przyjmie odpowiedzi.
   */
  problemZakupu: { powod: string | null; zamkniety: boolean } | null;
  /**
   * Ile czeka pytanie klienta, w milisekundach. `null`, gdy klient nie napisał
   * nic — wątek zaczęty przez nas nie ma na co czekać, a zegar liczony od
   * NASZEJ wiadomości kłamałby o cudzej cierpliwości.
   */
  czekaOdMs: number | null;
  /**
   * Wiadomości klienta od NASZEJ ostatniej odpowiedzi.
   *
   * To NIE jest „nieprzeczytane przez agenta" i ekran tak tego nie podpisuje.
   * Tamtego policzyć się nie da: `conversation.unread` to flaga 0/1 z Allegro
   * (`thread.read`), a `message` nie ma znacznika odczytu. Ta liczba mówi, ile
   * klient dopisał, odkąd ostatnio odpisaliśmy — i to jest pytanie, które ma
   * agent, patrząc na kolejkę.
   */
  nowychOdOdpowiedzi: number;
  /** Czy przy rozmowie stoi niezamknięte zadanie terenowe (§10.2). */
  zadanieWToku: boolean;
  odlozoneDo: string | null;
  /* Odłożenie, którego termin minął. Liczy to SERWER, bo reguła „minął termin"
     ma jedno źródło; panel dwa razy tej samej reguły nie wyprowadza. Wiersz taki wraca jako `open` i wygląda jak każdy
     inny otwarty — a to właśnie ten, o którym ktoś zapomniał. */
  poTerminie: boolean;
  /* Ostatnia wiadomość klienta to podziękowanie po naszej odpowiedzi.
     Rozmowa jest wtedy ZAKOŃCZONA, a znacznik mówi dlaczego — inaczej wiersz z wiadomością klienta na
     podglądzie wyglądałby jak pytanie, które ktoś przeoczył. Liczy SERWER,
     regułą `klientPodziekowal`, tą samą co przy jednej rozmowie. */
  podziekowal: boolean;
  /** Skąd zakończenie, gdy `status` to `resolved`; inaczej `null` (patrz `wyliczStatus`). */
  zakonczenie: ZrodloZakonczenia | null;
  /* Rozpoznanie Copilota (§14, etap F). `null` znaczy „nierozpoznana" i liczy
     się PRZY ODCZYCIE — brak wiersza w `decyzja_klasyfikacji` niczego nie
     wstawia, więc otwarcie kolejki dalej nic nie mutuje.

     `nieaktualna` liczy SERWER, tak samo jak `poTerminie`: reguła „klient
     dopisał po rozpoznaniu" ma jedno źródło, a panel drugi raz jej nie
     wyprowadza. Wyszarzona plakietka mówi
     agentowi, że etykieta dotyczy starszej wiadomości — milczenie o tym
     byłoby gorsze niż brak etykiety. */
  kopilot: {
    kategoria: Kategoria;
    dodatkowe: Kategoria[];
    akcja: Akcja;
    /** Akcja modelu, gdy polityka zamieniła ją na przegląd. `null` = bez zmian. */
    akcjaModelu: Akcja | null;
    wymagaCzlowieka: boolean;
    brakDanychZamowienia: boolean;
    brakDanychProduktu: boolean;
    /** Pewność ZGŁOSZONA przez model; `null` przy decyzji bez modelu. */
    pewnosc: Pewnosc | null;
    zrodlo: Zrodlo;
    status: StatusDecyzji;
    kody: string[];
    uzasadnienie: string | null;
    nieaktualna: boolean;
    /** Kategoria, którą człowiek JAWNIE potwierdził albo wskazał. */
    kategoriaCzlowieka: Kategoria | null;
    /** Kategoria modelu — zostaje obok poprawki, żeby było widać, co poprawiono. */
    kategoriaModelu: Kategoria | null;
  } | null;
}
export interface StanSkrzynki {
  ostatniaSynchronizacja: string | null; bledy: number;
  /** Czy Problemy z zakupem mogą dochodzić — `stanProblemowZakupu`. */
  problemyZakupu: StanProblemowZakupu | null;
}

/* Zamówienie przy rozmowie. `pobrane` jest `null`, dopóki ticker
   `uzupelnijZamowienia` go nie dociągnie — numer i odnośnik są od razu. */
export interface ZamowienieRozmowy {
  externalId: string; link: string | null; pobrane: Zamowienie | null;
  /** Co wiemy o paczce — `null`, dopóki zamówienia nie ma w bazie (nie ma czego pytać). */
  przesylka: StanPrzesylkiZamowienia | null;
}

/* Oferta, pod którą padło pytanie. `pobrana` jest `null`, dopóki
   ticker nie dociągnie snapshotu — numer i odnośnik są od razu, jak przy
   zamówieniu. Cena jest ze snapshotu, więc opisuje CHWILĘ pytania (§15.2),
   a nie dzisiejszy cennik. */
export interface OfertaRozmowy {
  externalId: string; link: string | null;
  /**
   * Skąd numer oferty: wskazanie agenta bije numer z wiadomości,
   * a gdy nie ma żadnego z nich — JEDYNA pozycja zamówienia, bo zamówienie
   * nazywa towar dokładniej niż oferta.
   */
  zrodlo: "wiadomosc" | "reczne" | "zamowienie";
  /**
   * Lista „Pasuje do" z oferty. `null`, gdy treści oferty jeszcze nie
   * pobrano albo lista jest pusta — dociąga ją układanie szkicu, nie
   * otwarcie rozmowy.
   */
  zgodnosc: ZgodnoscOferty | null;
  pobrana: {
    nazwa: string; sku: string | null; cenaGrosze: number | null;
    waluta: string | null; status: string | null; syncedAt: string;
    /* Co wiadomo o zdjęciu listingowym. Adres NIE jedzie do panelu i to jest cała różnica: gdyby jechał, front
       miałby w ręku `https://a.allegroimg.com/…` i prędzej czy później ktoś
       wstawiłby go w `src`, czyli wyprowadził przeglądarkę biura poza własną
       sieć. Jedzie sam STAN — a stany są trzy, bo „czekam na Allegro" i „tej
       oferty Allegro nie ma z czym pokazać" to dwa różne zdania na ekranie. */
    zdjecie: StanZdjeciaOferty;
  } | null;
  /* Kartoteka Subiekta wywiedziona z SKU oferty. Jedno trafienie po
     sygnaturze jest POWIĄZANIEM (decyzja właściciela), a zdanie źródła mówi,
     że stoi za nim sygnatura, nie człowiek. Ciężkich danych towaru tu NIE MA:
     stan, półki i zamienniki panel bierze z `GET /api/products/:twId`, bo `osRozmowy` odświeża się
     przy każdym zdarzeniu szyny, a karta towaru ciągnie kolejkę MM. */
  kartoteka: Dopasowanie;
}

/* PODGLĄD W KOLEJCE TO OSTATNIA WIADOMOŚĆ KLIENTA. Autoodpowiedź konta
   Allegro („Dziękujemy za kontakt…") wjeżdża synchronizacją jako zwykłe
   `outgoing` i nie może zasłonić pytania. W `message` nie
   ma flagi automatu — autoresponder i odpowiedź agenta wyglądają identycznie
   — więc jedynym pewnym filtrem jest kierunek. Rozmowa bez ani jednej
   wiadomości przychodzącej (wątek, który zaczęliśmy my) schodzi na ostatnią
   dowolną, a `ostatniKierunek` mówi panelowi, żeby podpisał ją „Biuro".

   Data idzie Z TEJ SAMEJ wiadomości, nie z `conversation.updated_at`: tamto
   jest datą WĄTKU z Allegro i po autoodpowiedzi mówi o godzinie naszego
   zdania, nie pytania. `COALESCE` zostaje dla wątku świeżo założonego, bez
   wiadomości — Allegro takie oddaje. Kolejność LISTY dalej niesie
   `updated_at`, czyli tę samą, którą właściciel widzi w panelu sprzedawcy. */
const LISTA = `
  SELECT c.id, c.unread,
         -- KLIENT TO LOGIN, NIE TEMAT: temat bywa nazwą części.
         -- Złączenie po identyfikatorze wątku, jak w klient-historia.ts.
         COALESCE(w.interlocutor_login, c.subject, 'Klient') AS klient,
         c.assigned_user_id AS wlascicielId, u.name AS wlasciciel, c.version AS wersja,
         c.status, c.snoozed_until AS odlozoneDo,
         c.priorytet, c.reklamacyjna,
         o.body AS ostatniaWiadomosc,
         COALESCE(o.sent_at, c.updated_at) AS ostatniaWiadomoscAt,
         o.direction AS ostatniKierunek,
         -- KTO PISAŁ NAPRAWDĘ OSTATNI. Kolumna ostatniKierunek wyżej
         -- celowo preferuje wiadomość KLIENTA, więc stanu z niej nie liczymy.
         -- AUTOODPOWIEDŹ NIE JEST NASZYM RUCHEM: wychodzi sama i nie
         -- odpowiada na nic.
         -- PO CZASIE, NIE PO id: synchronizacja wpisuje paczkę od najnowszej,
         -- więc id nie rośnie z czasem.
         -- Głos Allegro po zamknięciu wątku nie jest ruchem (glos-allegro.ts).
         r.direction AS ostatniRuch,
         -- Chwila tego ruchu i stan wątku u Allegro: z nich zakończenie
         -- liczy się samo (reguła w wyliczStatus).
         r.sent_at AS ostatniRuchAt,
         -- Kto napisał ten ruch: głos Allegro nie jest podziękowaniem klienta.
         r.autor_rola AS ostatniRuchRola,
         w.watek_status AS watekStatus, w.watek_typ AS watekTyp, w.watek_podtyp AS watekPodtyp,
         c.otwarta_recznie_at AS otwartaRecznieAt,
         -- Czas oczekiwania liczy się od ostatniej wiadomości KLIENTA, nie od
         -- ostatniaWiadomoscAt: tamto ma COALESCE na updated_at, więc wątek
         -- zaczęty przez nas dostałby zegar, którego nikt nie odmierza.
         (SELECT MAX(k.sent_at) FROM message k
           WHERE k.conversation_id=c.id AND k.direction='incoming'
             AND NOT ${glosAllegroPoZamknieciu("k")}) AS pytanieAt,
         -- Licznik dopisków liczy się OD NASZEJ PRAWDZIWEJ ODPOWIEDZI,
         -- bo autoodpowiedź po pytaniu nie jest odpowiedzią.
         (SELECT COUNT(*) FROM message k
           WHERE k.conversation_id=c.id AND k.direction='incoming'
             AND NOT ${glosAllegroPoZamknieciu("k")}
             AND k.id > COALESCE((SELECT MAX(n.id) FROM message n
                                   WHERE n.conversation_id=c.id
                                     AND n.direction='outgoing' AND n.auto_odpowiedz=0), 0)
         ) AS nowych,
         EXISTS(SELECT 1 FROM zadanie_terenowe z
                 WHERE z.conversation_id=c.id AND z.status IN ('nowe','w_toku')) AS zadanie,
         kop.kategoria AS kopKategoria, kop.pewnosc AS kopPewnosc,
         kop.kategorie_dodatkowe AS kopDodatkowe, kop.akcja AS kopAkcja,
         kop.akcja_modelu AS kopAkcjaModelu, kop.wymaga_czlowieka AS kopWymaga,
         kop.brak_danych_zamowienia AS kopBrakZam, kop.brak_danych_produktu AS kopBrakProd,
         kop.zrodlo AS kopZrodlo, kop.status AS kopStatus, kop.kody_polityki AS kopKody,
         kop.uzasadnienie AS kopUzasadnienie, kop.kategoria_czlowieka AS kopCzlowiek,
         kop.kategoria_modelu AS kopModel,
         -- Etykieta starzeje się sama: liczono ją na kop.message_id, a klient
         -- dopisał nowszą. Wiadomość-cel bierze się ze WSPÓLNEGO fragmentu
         -- CEL_KLASYFIKACJI (bez odwrotnych apostrofów: to wnętrze szablonu SQL)
         -- — do 0.426 stała tu kopia „co do znaku", a rozjazd
         -- dawał rozmowę wiecznie nieaktualną, płaconą przy każdym kliknięciu.
         (kop.message_id IS NOT NULL AND kop.message_id <> ${CEL_KLASYFIKACJI}) AS kopNieaktualna,
         -- Nasza PRAWDZIWA odpowiedź w wątku — warunek podziękowania: bez niej
         -- „dziękuję" nie jest podziękowaniem ZA nic. Autoodpowiedź się nie
         -- liczy, z tego samego powodu co przy ostatnim ruchu wyżej.
         EXISTS(SELECT 1 FROM message n WHERE n.conversation_id=c.id
                  AND n.direction='outgoing' AND n.auto_odpowiedz=0) AS naszaOdpowiedz
    FROM conversation c
    LEFT JOIN app_user u ON u.user_id=c.assigned_user_id
    LEFT JOIN allegro_inbox_thread w ON w.id = c.external_conversation_id
    -- JEDEN wiersz ostatniego ruchu dla trzech kolumn wyżej. Podzapytanie na
    -- kolumnę szukałoby tej samej wiadomości trzy razy przy każdej rozmowie.
    LEFT JOIN message r ON r.id = (
      SELECT m.id FROM message m
       WHERE m.conversation_id=c.id AND m.auto_odpowiedz=0
         AND NOT ${glosAllegroPoZamknieciu("m")}
       ORDER BY m.sent_at DESC, m.id DESC LIMIT 1)
    LEFT JOIN decyzja_klasyfikacji kop ON kop.id = ${AKTYWNA_DECYZJA}
    LEFT JOIN message o ON o.id = (
      SELECT m.id FROM message m WHERE m.conversation_id=c.id
       ORDER BY (m.direction='incoming') DESC, m.sent_at DESC, m.id DESC LIMIT 1)`;

const naRozmowe = (
  w: Record<string, unknown>,
  teraz = Date.now(),
): RozmowaSkrzynki => {
  const odlozoneDo = w.odlozoneDo === null ? null : String(w.odlozoneDo);
  const minal = Boolean(odlozoneDo && Date.parse(odlozoneDo) <= teraz);
  const ostatniRuch = w.ostatniRuch == null ? null : String(w.ostatniRuch);
  /* Bramka roli jak w `statusIZakonczenie`: po „dziękuję” klienta doradca
     Allegro może jeszcze prosić o stanowisko, a to nie kończy rozmowy. */
  const podziekowal = ostatniRuch === "incoming" && !ROLE_ALLEGRO.has(String(w.ostatniRuchRola ?? ""))
    && w.kopKategoria != null && klientPodziekowal({
    kategoria: String(w.kopKategoria), akcja: String(w.kopAkcja), status: String(w.kopStatus),
    pewnosc: w.kopPewnosc == null ? null : String(w.kopPewnosc),
    wymagaCzlowieka: Boolean(Number(w.kopWymaga ?? 0)),
    nieaktualna: Boolean(Number(w.kopNieaktualna ?? 0)),
  }, Boolean(Number(w.naszaOdpowiedz ?? 0)));
  /* Te same reguły co w `statusRozmowy`, liczone tu bez dodatkowego
     zapytania na wiersz — kierunek, chwila ostatniego ruchu i stan wątku
     jadą już w `LISTA`. Najpierw wygasa odłożenie (kolumna zostaje
     `snoozed`), potem `wyliczStatus` mówi, kto ma ruch i czy sprawa się
     skończyła. Gdyby kolejka liczyła to po swojemu, mówiłaby co innego niż
     otwarta rozmowa. */
  const { status, zakonczenie } = wyliczStatus({
    zapisany: (String(w.status) === "snoozed" && minal ? "open" : String(w.status)) as StatusRozmowy,
    ostatniKierunek: ostatniRuch, podziekowal,
    ostatniRuchAt: w.ostatniRuchAt == null ? null : String(w.ostatniRuchAt),
    watekZamkniety: w.watekStatus === "CLOSED",
    otwartaRecznieAt: w.otwartaRecznieAt == null ? null : String(w.otwartaRecznieAt),
    teraz,
  });
  return {
    id: Number(w.id), klient: String(w.klient ?? "Klient"),
    ostatniaWiadomosc: String(w.ostatniaWiadomosc ?? ""),
    ostatniaWiadomoscAt: String(w.ostatniaWiadomoscAt),
    /* Pusta rozmowa nie dostaje podpisu „Biuro" — nie ma czego podpisywać. */
    ostatniaOdKlienta: String(w.ostatniKierunek ?? "incoming") === "incoming",
    nieprzeczytana: Boolean(Number(w.unread)),
    wlascicielId: w.wlascicielId === null ? null : Number(w.wlascicielId),
    wlasciciel: w.wlasciciel === null ? null : String(w.wlasciciel),
    wersja: Number(w.wersja),
    status,
    priorytet: String(w.priorytet ?? "normalny") === "pilny" ? "pilny" : "normalny",
    reklamacyjna: Boolean(Number(w.reklamacyjna ?? 0)),
    problemZakupu: w.watekTyp !== "POST_PURCHASE_ISSUE" ? null : {
      powod: w.watekPodtyp == null ? null : String(w.watekPodtyp),
      zamkniety: w.watekStatus === "CLOSED",
    },
    czekaOdMs: w.pytanieAt == null ? null : Math.max(0, teraz - Date.parse(String(w.pytanieAt))),
    nowychOdOdpowiedzi: Number(w.nowych ?? 0),
    zadanieWToku: Boolean(Number(w.zadanie ?? 0)),
    odlozoneDo,
    poTerminie: String(w.status) === "snoozed" && minal,
    /* Znacznik tylko tam, gdzie reguła naprawdę zmieniła stan: przy
       werdykcie zapisanym ręką przed 22 września status jej nie słucha,
       a „Czeka na klienta" po wiadomości klienta daje wyłącznie ona. */
    podziekowal: zakonczenie === "podziekowanie",
    zakonczenie,
    kopilot: w.kopKategoria == null ? null : {
      kategoria: String(w.kopKategoria) as Kategoria,
      dodatkowe: JSON.parse(String(w.kopDodatkowe ?? "[]")) as Kategoria[],
      akcja: String(w.kopAkcja) as Akcja,
      akcjaModelu: w.kopAkcjaModelu == null || w.kopAkcjaModelu === w.kopAkcja
        ? null : String(w.kopAkcjaModelu) as Akcja,
      wymagaCzlowieka: Boolean(Number(w.kopWymaga ?? 0)),
      brakDanychZamowienia: Boolean(Number(w.kopBrakZam ?? 0)),
      brakDanychProduktu: Boolean(Number(w.kopBrakProd ?? 0)),
      pewnosc: w.kopPewnosc == null ? null : String(w.kopPewnosc) as Pewnosc,
      zrodlo: String(w.kopZrodlo) as Zrodlo,
      status: String(w.kopStatus) as StatusDecyzji,
      kody: JSON.parse(String(w.kopKody ?? "[]")) as string[],
      uzasadnienie: w.kopUzasadnienie == null ? null : String(w.kopUzasadnienie),
      nieaktualna: Boolean(Number(w.kopNieaktualna ?? 0)),
      kategoriaCzlowieka: w.kopCzlowiek == null ? null : String(w.kopCzlowiek) as Kategoria,
      kategoriaModelu: w.kopModel == null ? null : String(w.kopModel) as Kategoria,
    },
  };
};

export function stanSkrzynki(): StanSkrzynki {
  const s = db().prepare(
    "SELECT last_success_at, error_count FROM allegro_inbox_sync_state WHERE id=1",
  ).get() as { last_success_at: string | null; error_count: number } | undefined;
  return { ostatniaSynchronizacja: s?.last_success_at ?? null, bledy: s?.error_count ?? 0,
    problemyZakupu: stanProblemowZakupu(db()) };
}

/**
 * Liczby obsługi dla `/api/health` (§21).
 *
 * Trasa zdrowia jest publiczna, więc idą tu wyłącznie LICZBY: ile rozmów
 * czeka i jak stare jest najstarsze zadanie. Bez klientów, bez treści i bez
 * numerów ofert — te same reguły, co przy statystykach audytu obok.
 */
export function stanObslugiHealth(teraz = Date.now()) {
  const rozmowy = db().prepare(
    "SELECT count(*) n FROM conversation WHERE assigned_user_id IS NULL").get() as { n: number };
  const zadania = db().prepare(`SELECT count(*) n, min(utworzono_at) najstarsze
    FROM zadanie_terenowe WHERE status IN ('nowe','w_toku')`).get() as
    { n: number; najstarsze: string | null };
  return {
    rozmowyOczekujace: rozmowy.n,
    zadaniaTerenowe: zadania.n,
    najstarszeZadanieMs: zadania.najstarsze
      ? Math.max(0, teraz - Date.parse(zadania.najstarsze)) : null,
    ...stanKolejkiWysylek(),
  };
}

/* ── Kolejka wysyłek melduje PRAWDĘ ──────────────────────────────────────────
   `doSprawdzenia` liczy stany, które czekają na człowieka: nieudana wysyłka
   znaczy, że odpowiedź NIE poszła do klienta, a niepewna — że nie wiadomo,
   czy poszła. Oba wołają o ruch, a §21 żąda, żeby awaria integracji była
   widoczna. `sending` bez końca to ta sama sprawa widziana wcześniej:
   proces padł w połowie strzału i nikt tego wiersza już nie domknie.        */
export function stanKolejkiWysylek(database = db()) {
  const w = database.prepare(`SELECT
      SUM(CASE WHEN status='sending' THEN 1 ELSE 0 END)        AS wToku,
      SUM(CASE WHEN status='send_failed' THEN 1 ELSE 0 END)    AS nieudane,
      SUM(CASE WHEN status='send_uncertain' THEN 1 ELSE 0 END) AS niepewne,
      SUM(CASE WHEN status='sent' THEN 1 ELSE 0 END)           AS wyslane
    FROM outbox`).get() as Record<string, number | null>;
  const n = (k: string) => Number(w[k] ?? 0);
  const doSprawdzenia = n("nieudane") + n("niepewne") + n("wToku");

  /* Zdanie składamy z tego, co NIEZEROWE. „0 nieudanych, 0 niepewnych"
     czyta się gorzej niż „12 wysłanych", a mówi dokładnie tyle samo. */
  const czesci = [
    n("wyslane") ? `${n("wyslane")} wysłanych` : "",
    n("wToku") ? `${n("wToku")} w toku` : "",
    n("nieudane") ? `${n("nieudane")} nieudanych` : "",
    n("niepewne") ? `${n("niepewne")} niepewnych` : "",
  ].filter(Boolean);

  return {
    kolejkaWysylek: czesci.length ? czesci.join(" · ") : "pusta — nic jeszcze nie poszło",
    /* Osobna LICZBA, nie kolor w zdaniu: barwę wybiera ekran, a serwer ma
       oddać fakt. Ten sam podział co przy rangach w `StanIntegracji`. */
    wysylkiDoSprawdzenia: doSprawdzenia,
  };
}

export function listaRozmow(): RozmowaSkrzynki[] {
  /* PILNE na górze, potem najdłużej czekające pytanie.
     Właściciel wybrał obie drogi naraz: ręczna flaga przebija automatyczną
     kolejność. Terminu odpowiedzi nie ma (§26 zostaje bez rozstrzygnięcia),
     więc automatyczną kolejność niesie CZAS OCZEKIWANIA — najstarsze pytanie
     klienta stoi wyżej. Rozmowa bez pytania klienta idzie na koniec: nie ma
     tam nikogo, kto czeka.

     Data wątku zostaje ostatnim rozstrzygnięciem, a `id` tie-breakerem: bez
     niego dwie rozmowy z tą samą datą stoją w kolejności planera zapytań. */
  return (db().prepare(`${LISTA}
    ORDER BY CASE c.priorytet WHEN 'pilny' THEN 0 ELSE 1 END,
             pytanieAt IS NULL, pytanieAt ASC,
             c.updated_at DESC, c.id DESC`).all() as Array<Record<string, unknown>>)
    .map((w) => naRozmowe(w, Date.now()));
}

/* Statusy, przy których piłka jest PO NASZEJ STRONIE — ten sam zbiór, po którym
   panel pokazuje zegar (`NASZ_RUCH` w `panel/src/skrzynka/Kolejka.tsx`).
   Pomiar na hali też się liczy, bo klient czeka tak samo. */
const NASZ_RUCH: ReadonlySet<StatusRozmowy> = new Set([
  "new", "waiting_for_us", "waiting_for_internal",
]);

/**
 * Rozmowy, w których klient czeka na nas.
 *
 * SAMO `czekaOdMs` TEGO NIE MÓWI: liczy się od ostatniej wiadomości klienta,
 * więc ma je także rozmowa, na którą odpisaliśmy, i zakończona.
 *
 * Status wylicza `naRozmowe`, jak w kolejce. Warunek w SQL tylko odrzuca wiersze,
 * które na pewno nie czekają: zakończone ręką i te, gdzie ostatni ruch jest
 * nasz. Bez niego licznik „Do zrobienia" składałby co pół minuty całą
 * historię skrzynki.
 */
export function rozmowyCzekajace(teraz = Date.now()): RozmowaSkrzynki[] {
  return (db().prepare(`${LISTA}
    WHERE c.status NOT IN ('resolved','closed','spam')
      AND (r.id IS NULL OR r.direction='incoming' OR c.status='waiting_for_internal')`)
    .all() as Array<Record<string, unknown>>)
    .map((w) => naRozmowe(w, teraz))
    .filter((r) => r.czekaOdMs != null && NASZ_RUCH.has(r.status));
}

/**
 * Snapshot oferty dla rozmowy. `null` znaczy „ticker jeszcze nie dociągnął”,
 * a nie „oferta nie istnieje” — panel ma powiedzieć różnicę, bo cisza w tym
 * miejscu wygląda jak usterka.
 */
function snapshotOferty(konto: number, ofertaId: string): OfertaRozmowy["pobrana"] {
  const w = db().prepare(`SELECT nazwa, sku, cena_grosze, waluta, status, synced_at,
        primary_image_url
      FROM offer_snapshot WHERE channel_account_id=? AND external_id=?`)
    .get(konto, ofertaId) as Record<string, unknown> | undefined;
  if (!w) return null;
  return {
    nazwa: String(w.nazwa),
    sku: w.sku == null ? null : String(w.sku),
    cenaGrosze: w.cena_grosze == null ? null : Number(w.cena_grosze),
    waluta: w.waluta == null ? null : String(w.waluta),
    status: w.status == null ? null : String(w.status),
    syncedAt: String(w.synced_at),
    zdjecie: stanZdjeciaOferty(w.primary_image_url as string | null),
  };
}

/* Stan paczki przy zamówieniu rozmowy. Czysty odczyt tego,
   co zapisało ostatnie sprawdzenie — pytanie Allegro wisi na kliknięciu
   „sprawdź" i na układaniu szkicu, nigdy na otwarciu rozmowy. */
function przesylkaRozmowy(konto: number, externalId: string): StanPrzesylkiZamowienia | null {
  const id = idZamowienia(db(), konto, externalId);
  return id === null ? null : przesylkaZamowienia(db(), id);
}

/** Oś rozmowy: wiadomości kanału przeplecione wynikami zadań z hali. */
export function osRozmowy(id: number): {
  rozmowa: RozmowaSkrzynki; os: WpisOsi[]; szkic: Szkic | null;
  ofertaWskazana: OfertaWskazana | null;
  zamowienie: ZamowienieRozmowy | null; oferta: OfertaRozmowy | null;
  /**
   * Zakupy tego kupującego — kandydaci do powiązania.
   *
   * Lista jedzie ZAWSZE, także gdy zamówienie już jest: klient bywa u nas
   * z kilkoma paczkami i pytanie „nie o tę chodzi" pada częściej niż raz.
   * Ekran pokazuje ją mocno, dopóki nic nie jest powiązane, a potem chowa
   * pod przyciskiem — patrz `skrzynka/ZamowienieRozmowy.tsx`.
   */
  kandydaciZamowien: KandydatZamowienia[];
  /**
   * Z czym automat związałby rozmowę, w trybie cienia. `null`, gdy rozmowa
   * ma już zamówienie albo wybór nie jest jednoznaczny.
   */
  automatZamowienie: PropozycjaWiazania | null;
  /**
   * Zwroty TEGO zamówienia. Właściciel: „klienci często pytają
   * pod zamówieniem o zwrot, którego dokonali" — agent szedł po stan zwrotu
   * do ekranu Zwroty i szukał go ręcznie. Mostkiem jest numer zamówienia,
   * ten sam, którym zwrot znajduje swoje rozmowy. Bez zamówienia lista jest
   * pusta.
   */
  zwroty: WierszZwrotu[];
  /**
   * Reklamacje TEGO zamówienia (S1 spoiwa,
   * `docs/obsluga-klienta-calosc.md`). Ten sam mostek co przy zwrotach i ten
   * sam powód, tylko mocniejszy: agent pisał odpowiedź, nie wiedząc, że
   * klient ma u nas otwartą reklamację o ten sam towar. Odpowiedź udająca
   * pierwszy kontakt w sprawie z zegarem ustawowym kosztuje zaufanie.
   */
  sprawy: SprawaZakupu[];
  /**
   * Droga tego zakupu przez kolejki (S3 spoiwa) — pytanie,
   * reklamacja, zwrot w kolejności czasu. ODCZYT, nie zapis: przeskok wylicza
   * się z momentów, które i tak leżą w bazie.
   */
  droga: PrzystanekDrogi[];
  /** Propozycja Copilota (§14.6) — osobny wiersz, nie szkic agenta. `null` = nikt nie prosił. */
  szkicCopilota: SzkicCopilota | null;
  /**
   * Co automat BY zrobił przy bieżącym rozpoznaniu (tryb cienia,
   * `services/przeplyw-kategorii.ts`). Odczyt: propozycje zapisuje
   * szkicowanie po rozpoznaniu, nie otwarcie rozmowy.
   */
  przeplyw: PropozycjaPrzeplywu[];
} {
  const wiersz = db().prepare(`${LISTA} WHERE c.id=?`).get(id) as Record<string, unknown> | undefined;
  if (!wiersz) throw new Error("Nie znaleziono rozmowy");
  const rozmowa = naRozmowe(wiersz, Date.now());

  /* JEDNO zamówienie na rozmowę: numer z najnowszej wiadomości KLIENTA, która
     go niesie (wątek dotyczy jednego zakupu), a gdy klient go nie podał —
     z najnowszej naszej. Treść jest, gdy ticker już dociągnął; odczyt niczego
     nie pobiera („zero zapisu przy patrzeniu"). */
  /* ── WSKAZANIE RĘCZNE JAKO ZAPASOWA DROGA ───────────────────────────────────
     Zgłoszenie właściciela: klient napisał pod OFERTĄ o braku w paczce, a
     rozmowa nie miała zamówienia wcale. Ładunek wątku niesie JEDEN obiekt
     powiązany — pytanie spod oferty numeru zakupu nie ma i mieć nie będzie.

     WIADOMOŚĆ BIJE WSKAZANIE, nie odwrotnie: numer z Allegro jest faktem,
     a wskazanie wnioskiem człowieka. Gdy klient dopisze wiadomość niosącą
     numer, ekran ma pokazać właśnie ten, choćby ktoś wcześniej wskazał inny.
     Reguła ma jeden zapis w `numerZamowieniaRozmowy`, bo czyta ją też szkic
     Copilota, pytając o przesyłkę tego samego zamówienia. */
  const numer = numerZamowieniaRozmowy(id);
  const numerZamowienia = numer?.externalId ?? null;
  const kontoZamowienia = numer?.konto ?? 0;
  const zamowienie: ZamowienieRozmowy | null = numerZamowienia ? {
    externalId: numerZamowienia,
    link: linkZamowienia(numerZamowienia),
    pobrane: zamowienieRozmowy(kontoZamowienia, numerZamowienia),
    przesylka: przesylkaRozmowy(kontoZamowienia, numerZamowienia),
  } : null;

  /* JEDNA oferta na rozmowę. Regułę trzech źródeł i zapas SKU z pozycji
     trzyma `oferta-rozmowy.ts`, bo te same fakty składa szkic Copilota,
     a dwie kopie reguły rozjechały się już raz. Snapshot doczytujemy, gdy
     ticker już go zapisał — odczyt niczego nie pobiera („zero zapisu przy
     patrzeniu”). */
  const kontoRozmowy = Number((db().prepare("SELECT channel_account_id AS konto FROM conversation WHERE id=?")
    .get(id) as { konto: number }).konto);
  const pozycjeZamowienia = zamowienie?.pobrane?.pozycje ?? null;
  const wybrana = wybierzOferteRozmowy(id, pozycjeZamowienia, db());
  const oferta: OfertaRozmowy | null = wybrana ? (() => {
    const pobrana = snapshotOferty(wybrana.konto, wybrana.ofertaId);
    return {
      externalId: wybrana.ofertaId,
      link: linkOferty(wybrana.ofertaId),
      zrodlo: wybrana.zrodlo,
      zgodnosc: zgodnoscOferty(db(), wybrana.konto, wybrana.ofertaId),
      pobrana,
      kartoteka: kartotekaOfertyRozmowy(db(), wybrana, pobrana, pozycjeZamowienia),
    };
  })() : null;

  const kandydaci = kandydaciZamowien(id);

  return {
    rozmowa, os: wpisyOsi(id), szkic: szkicRozmowy(id), ofertaWskazana: ofertaWskazana(id),
    zamowienie, oferta, kandydaciZamowien: kandydaci,
    automatZamowienie: zamowienie ? null : propozycjaWiazania(kandydaci, Date.now()),
    zwroty: zamowienie
      ? listaZwrotow(db(), Date.now(), { channelAccountId: kontoRozmowy, orderId: zamowienie.externalId })
      : [],
    sprawy: sprawyZakupu(db(), kontoRozmowy, zamowienie?.externalId ?? null),
    droga: drogaZakupu(db(), kontoRozmowy, zamowienie?.externalId ?? null),
    szkicCopilota: szkicCopilota(id),
    przeplyw: propozycjeRozmowy(db(), id),
  };
}

export interface Szkic { body: string; wersja: number; expectedLastMessageId: number | null }

export function szkicRozmowy(id: number): Szkic | null {
  const s = db().prepare(
    "SELECT body, version, expected_last_message_id AS oczekiwana FROM conversation_draft WHERE conversation_id=?",
  ).get(id) as { body: string; version: number; oczekiwana: number | null } | undefined;
  return s ? { body: s.body, wersja: s.version, expectedLastMessageId: s.oczekiwana } : null;
}
