import { db } from "../db/db.js";
import { podzielStopke } from "./stopka.js";
import { czyObrazZNazwy } from "./reklamacja-szczegol.js";
import { zdarzeniaZwrotowRozmowy } from "./zwrot-na-osi.js";
import { czyPdfZNazwy, typPodgladu, typPodgladuOsi } from "./typ-podgladu.js";
import { ROLE_ALLEGRO } from "./glos-allegro.js";

/* ── Oś rozmowy ────────────────────────────────────────────────────
   Oś składa się z niezależnych źródeł: wiadomości, zadań hali, komentarzy
   i zdarzeń. Każde ma tu swoją funkcję, a kolejność nadaje `wpisyOsi`.
   Wszystko jest odczytem, bo otwarcie rozmowy niczego nie zapisuje.        */

/** Załącznik wiadomości. `SAFE` znaczy „wolno pobrać"; reszta tylko informuje. */
export interface ZalacznikOsi {
  id: number; nazwa: string; typ: string | null; status: string; doPobrania: boolean;
  /* Czy pokazać obraz WPROST na osi. Decyduje SERWER, bo to on zna
     listę typów, które trasa podglądu odda — panel zgadujący po `typ`
     rysowałby zepsuty obrazek przy każdym rozjeździe tych dwóch list. */
  podglad: boolean;
  /* Czy pokazać miniaturę PDF-a. Wyklucza się z `podglad`: kafel ma jeden
     układ, a o wydaniu i tak rozstrzyga sygnatura na trasie podglądu. */
  pdf: boolean;
}

export interface WpisOsi {
  id: string;
  /* `odeslanie_zadania` to ODPOWIEDŹ HALI BEZ WYNIKU. Osobny rodzaj,
     nie `wynik_zadania` z treścią „nie da się": agent czytający oś ma widzieć,
     że pomiaru NIE MA, a nie że pomiar brzmi jak wymówka. */
  rodzaj: "wiadomosc" | "zlecenie" | "wynik_zadania" | "odeslanie_zadania" | "komentarz" | "status"
    /* Kamień milowy zwrotu tego zamówienia — `zwrot-na-osi.ts`. */
    | "zwrot";
  autor: string; odKlienta: boolean; tresc: string; at: string;
  ofertaId: string | null; zadanieId?: number; messageId?: number;
  /**
   * Szczegóły ZLECENIA dla hali — tylko przy `rodzaj: "zlecenie"`.
   *
   * Osobne pole, nie doklejka do `tresc`: panel rysuje z tego blok ze
   * statusem, priorytetem i kartoteką, a sklejanie tego w jeden łańcuch
   * kazałoby frontowi rozbierać tekst z powrotem na części.
   */
  zlecenie?: {
    rodzaj: string; tytul: string; status: string; priorytet: string;
    /** Kto wziął zadanie na kolektorze. `null` = jeszcze nikt. */
    przypisanoPrzez: string | null;
    twId: number | null; symbol: string | null; nazwaTowaru: string | null;
  };
  /**
   * Zdarzenie w postaci KLUCZY — przy `status` i `zwrot`.
   * `tresc` zostaje zdaniem dla podpowiedzi, a to pole niesie
   * to samo rozłożone na części, żeby pasek zdarzeń mógł pokazać krótką
   * etykietę po polsku. Słownik polszczyzny stoi w panelu — angielskie klucze
   * zostają w bazie i w API. Panel nie ma prawa rozbierać `tresc` z powrotem:
   * to jest zdanie dla człowieka, a nie format.
   */
  zdarzenie?:
    | { rodzaj: "status"; po: string | null }
    | { rodzaj: "zwrot"; co: string; zwrotId: number; numer: string | null };
  /* Nazwa towaru przy ofercie — Z ZAMÓWIENIA, nie z oferty (§4.3: każdy fakt
     niesie źródło). Ofert nie pobieramy; nazwę znamy tylko dla oferty, która
     kiedykolwiek przeszła przez pobrane zamówienie. `null` = nie znamy. */
  nazwaOferty?: string | null;
  /* Zamówienie, którego dotyczy wiadomość — gałąź `relatesTo.order`. */
  zamowienieId?: string | null;
  zalaczniki?: ZalacznikOsi[];
  /* Nasze automatyczne potwierdzenie „Dziękujemy za kontakt". Panel
     zwija taki wpis do jednej linijki. Flaga stoi wyłącznie przy wiadomościach
     WYCHODZĄCYCH — uzasadnienie w `czyAutoresponder`. */
  automatyczna?: boolean;
  /* Wiadomość doradcy albo komunikat Allegro w Problemie z zakupem
     (`glos-allegro.ts`). Stoi po stronie przychodzącej, ale klientem nie
     jest: świeżość szkicu Copilota liczy się od słów KUPUJĄCEGO. */
  odAllegro?: true;
  /* Blok firmowy odcięty od treści: nazwa spółki, adres, NIP, KRS,
     REGON, telefon. `tresc` jest wtedy BEZ niego, a panel chowa go pod
     przyciskiem. Też tylko przy wychodzących — patrz `podzielStopke`. */
  stopka?: string;
}
function zalacznikiRozmowy(id: number): Map<number, ZalacznikOsi[]> {
  /* Załączniki jednym zapytaniem dla całej rozmowy, nie po jednym na
     wiadomość: siedem na trzydzieści dziewięć wiadomości to zbyt mało, żeby
     płacić za to osobnym odpytaniem przy każdym wierszu osi. */
  const zalaczniki = new Map<number, ZalacznikOsi[]>();
  for (const z of db().prepare(`
    SELECT a.id, a.message_id, a.file_name, a.mime_type, a.status, a.url
      FROM message_attachment a JOIN message m ON m.id=a.message_id
     WHERE m.conversation_id=? ORDER BY a.id
  `).all(id) as Array<Record<string, unknown>>) {
    const lista = zalaczniki.get(Number(z.message_id)) ?? [];
    const doPodgladu = String(z.status) === "SAFE" && z.url != null;
    const obraz = doPodgladu
      && (typPodgladu(z.mime_type as string | null) !== null
        || czyObrazZNazwy(String(z.file_name)));
    lista.push({
      id: Number(z.id), nazwa: String(z.file_name),
      typ: z.mime_type == null ? null : String(z.mime_type),
      status: String(z.status),
      /* Pobranie oferujemy WYŁĄCZNIE przy `SAFE`. `UNSAFE` znaczy, że Allegro
         uznało plik za niebezpieczny — nie mamy powodu wiedzieć lepiej, a plik
         i tak wędrowałby przez maszynę biura. `EXPIRED` i `NEW` nie mają czego
         oddać. */
      doPobrania: String(z.status) === "SAFE",
      /* Podgląd wymaga OBU warunków: obrazu i zgody Allegro. Sam obraz nie
         wystarcza — `UNSAFE` znaczy, że plik jest podejrzany, a rysowanie go
         na osi byłoby wpuszczeniem go do biura tylnymi drzwiami.

         `mimeType` jest w schemacie Allegro OPCJONALNE i bywa kłamliwe:
         telefony przysyłają `image/jpg`, `application/octet-stream` albo pusty
         ciąg przy `IMG_….jpg`. O UKŁADZIE decyduje więc typ ALBO nazwa pliku
         (jak w reklamacjach), a o WYDANIU — sygnatura bajtów na trasie
         podglądu; plik nazwany `usterka.jpg` bez sygnatury obrazu dostaje 415,
         panel to zapamiętuje i zostaje przy nazwie z pobraniem. */
      podglad: obraz,
      /* PDF tą samą bramką: `SAFE`, adres i typ ALBO nazwa. Pierwszeństwo ma
         obraz, bo `podglad` zostaje bez zmian, a kafel ma jeden układ. */
      pdf: doPodgladu && !obraz
        && (typPodgladuOsi(z.mime_type as string | null) === "application/pdf"
          || czyPdfZNazwy(String(z.file_name))),
    });
    zalaczniki.set(Number(z.message_id), lista);
  }
  return zalaczniki;
}

function wiadomosciOsi(id: number): WpisOsi[] {
  /* Nazwa towaru przy ofercie: NAJPIERW snapshot oferty, a gdy go
     jeszcze nie ma — ostatnia pozycja zamówienia o tym numerze oferty.
     Kolejność nie jest obojętna: snapshot to tytuł SAMEJ oferty, a pozycja
     zamówienia opisuje ten towar tak, jak nazywał się w chwili zakupu,
     a pytanie SPRZED zakupu żadnej pozycji nie ma. */
  const wiadomosci = db().prepare(`
    SELECT m.id, m.direction, m.body, m.sent_at, m.auto_odpowiedz AS auto,
           m.related_object_type AS typ,
           m.related_object_id AS oferta, m.related_order_id AS zamowienie,
           m.channel_account_id AS konto, m.autor_rola AS rola,
           /* ── PODPIS TO LOGIN, NIE TEMAT ──────────────────────────────────
              Temat wątku bywa nazwą części.

              Login stoi w allegro_inbox_thread, złączony po identyfikatorze
              wątku, tak samo jak w klient-historia.ts (§4.3: jedno źródło na
              jeden fakt). COALESCE zostawia temat jako drugą drogę i słowo
              „Klient" jako trzecią — wątek bez rozmówcy istnieje. */
           COALESCE(
             (SELECT t.interlocutor_login FROM allegro_inbox_thread t
               WHERE t.id = c.external_conversation_id),
             c.subject, 'Klient') AS klient,
           COALESCE(
             (SELECT o.nazwa FROM offer_snapshot o
               WHERE o.channel_account_id = m.channel_account_id
                 AND m.related_object_type = 'OFFER' AND o.external_id = m.related_object_id),
             (SELECT p.nazwa FROM zamowienie_klienta_pozycja p
                JOIN zamowienie_klienta k ON k.id = p.zamowienie_id
               WHERE k.channel_account_id = m.channel_account_id
                 AND m.related_object_type = 'OFFER' AND p.offer_id = m.related_object_id
               ORDER BY p.id DESC LIMIT 1)) AS nazwaOferty
      FROM message m JOIN conversation c ON c.id=m.conversation_id
     WHERE m.conversation_id=? ORDER BY m.sent_at, m.id
  `).all(id) as Array<Record<string, unknown>>;
  const zalaczniki = zalacznikiRozmowy(id);

  /* Kolejność niesie `message.id`, nie `sent_at`, bo jest stabilna także
     przy dwóch wiadomościach z tej samej sekundy. */
  return wiadomosci.map((m) => {
    /* Stopkę odcinamy TYLKO od naszych wiadomości: cytat naszej odpowiedzi
       w liście klienta niesie ją w środku, a cięcie „do końca" zabrałoby to,
       co klient dopisał pod spodem. */
    const wychodzaca = String(m.direction) === "outgoing";
    const { tresc, stopka } = wychodzaca
      ? podzielStopke(String(m.body))
      : { tresc: String(m.body), stopka: null };
    return {
    id: `msg-${m.id}`, rodzaj: "wiadomosc" as const, messageId: Number(m.id),
    /* Doradca Allegro w Problemie z zakupem pisze jako strona
       przychodząca. Podpis loginem klienta wkładałby mu w usta słowa
       Allegro, więc ta wiadomość podpisuje się „Allegro". */
    autor: String(m.direction) !== "incoming" ? "Biuro"
      : ROLE_ALLEGRO.has(String(m.rola)) ? "Allegro" : String(m.klient ?? "Klient"),
    odKlienta: String(m.direction) === "incoming",
    tresc, at: String(m.sent_at),
    ofertaId: String(m.typ ?? "") === "OFFER" ? String(m.oferta) : null,
    nazwaOferty: m.nazwaOferty == null ? null : String(m.nazwaOferty),
    zamowienieId: m.zamowienie == null ? null : String(m.zamowienie),
    ...(zalaczniki.has(Number(m.id)) ? { zalaczniki: zalaczniki.get(Number(m.id)) } : {}),
    /* Znacznik z KOLUMNY, nie liczony drugi raz: tę samą wartość
       czyta kolejka przy wyliczaniu, kto ma ruch, a jedno źródło znaczy, że
       oba miejsca nie mogą się rozejść. */
    ...(Number(m.auto ?? 0) ? { automatyczna: true } : {}),
    ...(ROLE_ALLEGRO.has(String(m.rola)) ? { odAllegro: true as const } : {}),
    ...(stopka == null ? {} : { stopka }),
    };
  });
}

function zleceniaOsi(id: number): WpisOsi[] {
  const os: WpisOsi[] = [];
  /* ── ZLECENIE I WYNIK TO DWA WPISY ──────────────────────────────────────
     Zgłoszenie właściciela: „zlecenie zmierzenia też powinno zostać pokazane
     jako blok w wiadomości".

     Rozdzielenie na dwa wpisy, a nie jeden blok „zlecenie z wynikiem", bo to
     dwa różne momenty i oś jest chronologiczna: między prośbą a odpowiedzią
     hali mija czas, a w nim bywają wiadomości klienta. Sklejenie ich w jeden
     kafelek przesunęłoby prośbę do godziny odpowiedzi i skłamało o kolejności.

     Zlecenie jedzie w KAŻDYM statusie, także niewykonane — to jest cała jego
     wartość przy otwartej rozmowie: „poprosiłem halę i czekam" widać dopiero
     wtedy, gdy prośba ma swój wpis. Wynik dalej wymaga `wykonane` i treści. */
  const zlecenia = db().prepare(`
    SELECT z.id, z.rodzaj, z.tytul, z.instrukcja, z.status, z.priorytet,
           z.utworzono_at, z.utworzono_przez, z.przypisano_przez, z.tw_id AS twId,
           t.symbol, t.nazwa AS nazwaTowaru
      FROM zadanie_terenowe z
      LEFT JOIN sgt_towar t ON t.tw_id = z.tw_id
     WHERE z.conversation_id=? ORDER BY z.utworzono_at, z.id
  `).all(id) as Array<Record<string, unknown>>;
  for (const z of zlecenia) {
    os.push({
      id: `zlecenie-${z.id}`, rodzaj: "zlecenie",
      autor: String(z.utworzono_przez ?? "biuro"), odKlienta: false,
      /* Treścią wpisu jest INSTRUKCJA, nie tytuł: to ona mówi, o co dokładnie
         poproszono halę, a tytuł jest etykietą i jedzie osobnym polem. */
      tresc: String(z.instrukcja ?? ""), at: String(z.utworzono_at),
      ofertaId: null, zadanieId: Number(z.id),
      zlecenie: {
        rodzaj: String(z.rodzaj), tytul: String(z.tytul), status: String(z.status),
        priorytet: String(z.priorytet ?? "normalny"),
        przypisanoPrzez: z.przypisano_przez == null ? null : String(z.przypisano_przez),
        twId: z.twId == null ? null : Number(z.twId),
        symbol: z.symbol == null ? null : String(z.symbol),
        nazwaTowaru: z.nazwaTowaru == null ? null : String(z.nazwaTowaru),
      },
    });
  }
  return os;
}

function wynikiOsi(id: number): WpisOsi[] {
  const os: WpisOsi[] = [];
  /* Wynik z hali jest osobnym wpisem osi, nigdy podmianą treści klienta —
     to zasada z docs/obsluga-klienta.md i ona decyduje o tym kształcie. */
  const zadania = db().prepare(`
    SELECT id, wynik, wykonano_at, wykonano_przez FROM zadanie_terenowe
     WHERE conversation_id=? AND status='wykonane' AND wynik IS NOT NULL ORDER BY wykonano_at
  `).all(id) as Array<Record<string, unknown>>;
  for (const z of zadania) {
    os.push({
      id: `zadanie-${z.id}`, rodzaj: "wynik_zadania",
      autor: String(z.wykonano_przez ?? "magazyn"), odKlienta: false,
      tresc: String(z.wynik), at: String(z.wykonano_at), ofertaId: null, zadanieId: Number(z.id),
    });
  }
  return os;
}

function odeslaniaOsi(id: number): WpisOsi[] {
  const os: WpisOsi[] = [];
  /* ODESŁANIE Z HALI — ten sam kształt co wynik, bo dla osi to ten
     sam moment: hala odpowiedziała. Różnica jest w treści odpowiedzi, więc
     w rodzaju wpisu, a nie w tym, czy wpis w ogóle jest. Przed tą wersją hala
     nie miała jak odpowiedzieć „nie da się", więc oś kończyła się zleceniem
     i rozmowa czekała na pomiar, którego nikt nie robił. */
  /* Czytamy z KSIĘGI ZDARZEŃ, nie ze stanu zadania. Pierwsza wersja tej
     zmiany brała wiersze `WHERE status='odeslane'` — i wtedy ponowienie
     zadania przez biuro kasowało odesłanie z osi rozmowy, bo status wracał na
     `nowe`. Oś jest historią: „hala odesłała, biuro ponowiło" to dwa fakty,
     a nie jeden stan. Ta sama droga co przy zmianach statusu i sprawach. */
  const odeslane = db().prepare(`
    SELECT e.id, e.payload, e.created_at, z.odeslano_przez
      FROM conversation_event e
      LEFT JOIN zadanie_terenowe z
        ON z.id = CAST(json_extract(e.payload,'$.taskId') AS INTEGER)
     WHERE e.conversation_id=? AND e.event_type='field_task_returned' ORDER BY e.id
  `).all(id) as Array<Record<string, unknown>>;
  for (const w of odeslane) {
    const p = JSON.parse(String(w.payload ?? "{}")) as
      { taskId?: number; reasonCode?: string; reason?: string | null };
    const z = {
      id: p.taskId ?? 0, powod_kod: p.reasonCode ?? "", powod: p.reason ?? null,
      odeslano_at: w.created_at, odeslano_przez: w.odeslano_przez,
    };
    const kod = String(z.powod_kod ?? "");
    /* Zdanie po polsku składa SERWER, bo oś czyta je także eksport do PDF-u
       i podpowiedź w kolejce — a te nie mają słownika panelu pod ręką.
       Sam kod jedzie osobnym polem dla tych, którzy chcą go rozstrzygnąć. */
    const nazwa = kod === "brak_towaru" ? "brak towaru" : "nie da się wykonać";
    os.push({
      id: `odeslanie-${w.id}`, rodzaj: "odeslanie_zadania",
      autor: String(z.odeslano_przez ?? "magazyn"), odKlienta: false,
      tresc: z.powod ? `${nazwa}: ${String(z.powod)}` : nazwa,
      at: String(z.odeslano_at), ofertaId: null, zadanieId: Number(z.id),
    });
  }
  return os;
}

function komentarzeOsi(id: number): WpisOsi[] {
  const os: WpisOsi[] = [];
  /* KOMENTARZE WEWNĘTRZNE. §10.3 wymienia je wśród rzeczy, które ma nieść
     oś, a §6.4 każe odróżnić ją wizualnie od treści klienta;
     tu dajemy do tego `rodzaj`, a wygląd robi panel. */
  const komentarze = db().prepare(`
    SELECT k.id, k.body, k.created_at, u.name AS autor
      FROM conversation_comment k JOIN app_user u ON u.user_id = k.author_user_id
     WHERE k.conversation_id=? ORDER BY k.created_at, k.id
  `).all(id) as Array<Record<string, unknown>>;
  for (const k of komentarze) {
    os.push({
      id: `komentarz-${k.id}`, rodzaj: "komentarz", autor: String(k.autor),
      /* `odKlienta` zostaje FAŁSZEM i to nie jest szczegół: na tym polu stoi
         cały wygląd wpisu klienta. Komentarz, który je zapala, wyglądałby jak
         cudza wiadomość — a §6.4 żąda dokładnie odwrotnego. */
      odKlienta: false, tresc: String(k.body), at: String(k.created_at), ofertaId: null,
    });
  }
  return os;
}

function statusyOsi(id: number): WpisOsi[] {
  const os: WpisOsi[] = [];
  /* ZMIANY STATUSU. §10.3 wymienia je wprost wśród rzeczy, które
     ma nieść oś. Nie są ozdobą: „dlaczego ta rozmowa wróciła na wierzch"
     odpowiada wyłącznie wpis mówiący, że klient dopisał do sprawy uznanej za
     rozwiązaną. Autor bywa KLIENTEM, nie agentem — patrz `obudzPrzychodzaca`.

     `created_at` bierzemy z wiersza zdarzenia, bo oś sortuje się po czasie
     i wpis bez daty wylądowałby na samej górze, przed pierwszym pytaniem. */
  for (const z of db().prepare(`
    SELECT id, payload, created_at FROM conversation_event
     WHERE conversation_id=? AND event_type='status_changed' ORDER BY id
  `).all(id) as Array<Record<string, unknown>>) {
    const p = JSON.parse(String(z.payload ?? "{}")) as
      { przed?: string; po?: string; autor?: string };
    os.push({
      id: `status-${z.id}`, rodzaj: "status", autor: String(p.autor ?? "system"),
      odKlienta: false, tresc: `${p.przed ?? "?"} → ${p.po ?? "?"}`,
      at: String(z.created_at), ofertaId: null,
      /* KLUCZ, NIE ZDANIE. `tresc` zostaje dla podpowiedzi, ale pasek
         zdarzeń potrzebuje krótkiej etykiety PO POLSKU, a słownik polszczyzny
         stoi w panelu (`skrzynka/statusy.ts`) — tak jak wszędzie indziej:
         angielskie klucze w bazie i w API, polszczyzna na ekranie. Panel nie
         ma parsować `tresc`, bo to jest zdanie dla człowieka, nie format. */
      zdarzenie: { rodzaj: "status", po: p.po ?? null },
    });
  }
  return os;
}

function znacznikiReklamacyjneOsi(id: number): WpisOsi[] {
  const os: WpisOsi[] = [];
  /* ZNACZNIK REKLAMACYJNY NA OSI. Nadanie i zdjęcie są tak samo
     ważne: „czemu ta rozmowa wypadła z sita reklamacyjnego" ma mieć
     odpowiedź, a `events` nie ma retencji. */
  for (const z of db().prepare(`
    SELECT id, payload, created_at FROM conversation_event
     WHERE conversation_id=? AND event_type='reklamacyjna_changed' ORDER BY id
  `).all(id) as Array<Record<string, unknown>>) {
    const p = JSON.parse(String(z.payload ?? "{}")) as { na?: number; autor?: string };
    const nadano = Number(p.na ?? 0) === 1;
    os.push({
      id: `reklamacyjna-${z.id}`, rodzaj: "status", autor: String(p.autor ?? "system"),
      odKlienta: false,
      tresc: nadano ? "oznaczono jako sprawę reklamacyjną" : "zdjęto znacznik reklamacyjny",
      at: String(z.created_at), ofertaId: null,
      zdarzenie: { rodzaj: "status", po: nadano ? "reklamacyjna" : "nie_reklamacyjna" },
    });
  }
  return os;
}

function zwrotyOsi(id: number): WpisOsi[] {
  const os: WpisOsi[] = [];
  /* ZWROT NA OSI — decyzja, korekta i pieniądze zwrotu tego
     zamówienia jako zdarzenia, jak status. Powód i zakres
     w `services/zwrot-na-osi.ts`. */
  for (const z of zdarzeniaZwrotowRozmowy(db(), id)) {
    os.push({
      id: `zwrot-${z.id}`, rodzaj: "zwrot", autor: z.kto ?? "system", odKlienta: false,
      tresc: `zwrot${z.numer ? ` ${z.numer}` : ""}: ${z.tresc ?? z.rodzaj}`,
      at: z.kiedy, ofertaId: null,
      zdarzenie: { rodzaj: "zwrot", co: z.rodzaj, zwrotId: z.zwrotId, numer: z.numer },
    });
  }
  return os;
}

/** Wszystkie wpisy osi rozmowy w kolejności czasu. */
export function wpisyOsi(id: number): WpisOsi[] {
  const os = [
    ...wiadomosciOsi(id), ...zleceniaOsi(id), ...wynikiOsi(id), ...odeslaniaOsi(id),
    ...komentarzeOsi(id), ...statusyOsi(id), ...znacznikiReklamacyjneOsi(id), ...zwrotyOsi(id),
  ];
  /* OŚ JEST CHRONOLOGICZNA, bo wszystkie źródła wpisów opowiadają jeden
     przebieg sprawy.

     Sortowanie jest STABILNE, więc wiadomości z tą samą datą zostają
     w kolejności identyfikatorów. To ważne: Allegro potrafi oddać dwie
     wiadomości z jedną sekundą, a wtedy porządek niesie `message.id`. */
  os.sort((a, b) => a.at.localeCompare(b.at));
  return os;
}
