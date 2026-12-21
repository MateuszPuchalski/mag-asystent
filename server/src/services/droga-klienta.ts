import { db as defaultDb, type Db } from "../db/db.js";
import { sprawaOtwarta } from "./statusy-spraw.js";
import { opisPomylki } from "./pomylki.js";
import { chwilaUtc, dataLokalna } from "../czas.js";

/* ── Droga klienta przez kolejki (`docs/obsluga-klienta-calosc.md`) ───
   Panel prowadzi TRZY kolejki: skrzynkę, zwroty i reklamacje. Nowe sprawy
   kupujących Allegro zakłada jako Problemy z zakupem w Centrum Wiadomości,
   czyli w skrzynce. Klient ma jedną sprawę i przechodzi przez kolejki po
   kolei. Podział jest NASZ,
   nie jego — i to jest punkt 1 dekalogu.

   Ten plik wiąże każdą kolejkę z każdą, żeby agent odpowiadający na pytanie
   widział otwartą sprawę POSPRZEDAŻOWĄ tego samego klienta.

   MOSTKIEM JEST NUMER ZAMÓWIENIA i nic więcej. `message.related_order_id`,
   `zwrot_klienta.order_id` i `reklamacja_klienta.order_id` mówią o tym samym
   zakupie. Po loginie ten plik nie wiąże, bo droga ZAKUPU to jedno
   zamówienie, a login łączy wszystkie zakupy klienta. Te niesie historia
   klienta (`klient-historia.ts`). Login rozmówcy to login kupującego —
   zweryfikował to właściciel (`docs/allegro-ksztalt.md`).

   ZERO ŻĄDAŃ DO ALLEGRO i zero nowych tabel. Wszystko, czego te odczyty
   potrzebują, leży już w naszej bazie od pierwszej synchronizacji. Tabela
   ze wspólnym statusem nad kolejkami wymagałaby ręcznego SCAL.
   `klient_prowadzenie` (S6) taką tabelą nie jest: nie zbiera statusów
   kolejek, tylko niesie nasz następny krok — powód w
   `prowadzenie-klienta.ts`. */

type Wiersz = Record<string, unknown>;

/**
 * Które rozmowy są o którym zamówieniu — JEDNA relacja SQL dla każdej strony
 * mostka. Kolumny: `conversation_id`, `numer`, `at`.
 *
 * Każda strona czyta tę samą relację, z ręcznym wskazaniem włącznie. Inaczej
 * rozmowa z zamówieniem wskazanym przez agenta widziałaby zwrot, a zwrot jej
 * nie. Wiązanie jednostronne to wiązanie, którego nie ma (CLAUDE.md).
 *
 * Reguła jest ta sama co w `numerZamowieniaRozmowy`: numer z wiadomości bije
 * wskazanie, bo numer z Allegro jest faktem, a wskazanie wnioskiem. Wskazanie
 * liczy się więc tylko przy rozmowie bez żadnego numeru w wiadomościach,
 * i tylko OSTATNIE — pomyłkę poprawia się wskazaniem innego zamówienia.
 * `at` wskazania to pierwsza wiadomość rozmowy: klient pisał, zanim agent
 * wskazał, a droga zakupu układa przystanki po czasie pisania.
 *
 * Konta relacja nie filtruje — robi to zapytanie po `conversation`.
 * Pilnuje jej strażnik źródła w `droga-klienta.test.ts`.
 */
export const ROZMOWA_ZAMOWIENIA = `(
  SELECT m.conversation_id AS conversation_id, m.related_order_id AS numer, m.sent_at AS at
    FROM message m WHERE m.related_order_id IS NOT NULL
  UNION ALL
  SELECT e.conversation_id, json_extract(e.payload, '$.externalId'),
         COALESCE((SELECT MIN(x.sent_at) FROM message x WHERE x.conversation_id = e.conversation_id),
                  e.created_at)
    FROM conversation_event e
   WHERE e.event_type = 'order_linked_manually'
     AND e.id = (SELECT MAX(w.id) FROM conversation_event w
                  WHERE w.conversation_id = e.conversation_id AND w.event_type = 'order_linked_manually')
     AND NOT EXISTS (SELECT 1 FROM message y
                      WHERE y.conversation_id = e.conversation_id AND y.related_order_id IS NOT NULL))`;

const tekst = (v: unknown): string | null => {
  const s = v == null ? "" : String(v).trim();
  return s === "" ? null : s;
};

/**
 * Sprawa posprzedażowa tego samego zakupu — wiersz LEKKI i to jest decyzja.
 *
 * `WierszReklamacji` ma czterdzieści pól, bo obsługuje własną kolejkę. Blok
 * kontekstu odpowiada na jedno pytanie: „czy ten klient ma u nas coś jeszcze
 * otwartego i jak pilne". Pełny wiersz dołożyłby do skrzynki propozycje
 * kartotek i stany rabatów, których nikt tam nie czyta.
 */
export interface SprawaZakupu {
  id: number;
  /** Rodzaj sprawy z Allegro; odczyt zwraca wyłącznie `CLAIM`. */
  typ: string;
  /** `referenceNumber` z Allegro. */
  numer: string | null;
  temat: string | null;
  statusAllegro: string | null;
  /** Termin decyzji z Allegro. */
  decyzjaDo: string | null;
  otwartoAt: string;
  prowadzi: string | null;
  /** Czy sprawa jest jeszcze otwarta — po tym ekran decyduje o sygnale. */
  otwarta: boolean;
}


const naSprawe = (w: Wiersz): SprawaZakupu => ({
  id: Number(w.id),
  typ: String(w.typ),
  numer: tekst(w.reference_number),
  temat: tekst(w.temat),
  statusAllegro: tekst(w.status_allegro),
  decyzjaDo: tekst(w.decyzja_do),
  otwartoAt: String(w.otwarto_at),
  prowadzi: tekst(w.prowadzi),
  otwarta: sprawaOtwarta(tekst(w.status_allegro)),
});

/**
 * Reklamacje TEGO zamówienia (S1 spoiwa).
 *
 * `pomin` wycina sprawę, z której ekran pyta — inaczej reklamacja pokazywałaby
 * w rodzeństwie samą siebie. Skrzynka i zwroty nie mają czego pomijać
 * i przekazują `null`.
 *
 * Konto jest w warunku, bo `order_id` przyjeżdża z Allegro i nie ma gwarancji
 * rozłączności między kontami. Wiersz z cudzego konta na ekranie byłby
 * pokazaniem cudzych zakupów — ta sama zasada, co w `klient-historia.ts`.
 */
export function sprawyZakupu(
  database: Db = defaultDb(), konto: number, orderId: string | null,
  pomin: number | null = null,
): SprawaZakupu[] {
  if (!orderId) return [];
  /* Wiersz dawnej dyskusji, który został w tabeli, nie jest rodzeństwem
     reklamacji: panel tych spraw nie prowadzi. */
  return (database.prepare(`
    SELECT id, typ, reference_number, temat, status_allegro, decyzja_do,
           otwarto_at, prowadzi
      FROM reklamacja_klienta
     WHERE typ = 'CLAIM' AND channel_account_id = ? AND order_id = ? AND id IS NOT ?
     ORDER BY otwarto_at DESC`).all(konto, orderId, pomin) as Wiersz[]).map(naSprawe);
}

/**
 * Przystanek na drodze klienta — jeden byt z jednej kolejki (S3 spoiwa).
 *
 * `rodzaj` mówi, w której kolejce stoi, a `at` kiedy się tam pojawił.
 * Kolejność przystanków JEST drogą i nic poza nią nie trzeba zapisywać.
 */
export interface PrzystanekDrogi {
  rodzaj: "rozmowa" | "reklamacja" | "zwrot" | "pomylka";
  id: number;
  at: string;
  opis: string | null;
}

/**
 * Droga jednego zakupu przez kolejki — ODCZYT, nigdy zapis.
 *
 * Moment otwarcia każdego bytu i tak leży w bazie, więc przeskok wylicza się
 * z kolejności. Zdarzenie zapisywane przy synchronizacji byłoby drugą prawdą
 * o tym samym fakcie, a ta rozjeżdża się przy pierwszej poprawce.
 *
 * Wynika z tego druga rzecz, ważniejsza: otwarcie ekranu niczego nie mutuje.
 */
export function drogaZakupu(
  database: Db = defaultDb(), konto: number, orderId: string | null,
): PrzystanekDrogi[] {
  if (!orderId) return [];
  const przystanki: PrzystanekDrogi[] = [];

  /* Rozmowa wchodzi na drogę PIERWSZĄ wiadomością o tym zamówieniu, nie datą
     założenia wątku: wątek bywa starszy od zakupu, gdy klient pytał przed nim. */
  for (const w of database.prepare(`
    SELECT c.id, c.subject, MIN(rz.at) AS pierwsza
      FROM ${ROZMOWA_ZAMOWIENIA} rz JOIN conversation c ON c.id = rz.conversation_id
     WHERE rz.numer = ? AND c.channel_account_id = ?
     GROUP BY c.id`).all(orderId, konto) as Wiersz[]) {
    const at = tekst(w.pierwsza);
    if (at) przystanki.push({ rodzaj: "rozmowa", id: Number(w.id), at, opis: tekst(w.subject) });
  }

  for (const w of database.prepare(`
    SELECT id, temat, otwarto_at FROM reklamacja_klienta
     WHERE typ = 'CLAIM' AND order_id = ? AND channel_account_id = ?`).all(orderId, konto) as Wiersz[]) {
    przystanki.push({
      rodzaj: "reklamacja",
      id: Number(w.id), at: String(w.otwarto_at), opis: tekst(w.temat),
    });
  }

  for (const w of database.prepare(`
    SELECT id, reference_number, created_at FROM zwrot_klienta
     WHERE order_id = ? AND channel_account_id = ?`).all(orderId, konto) as Wiersz[]) {
    przystanki.push({
      rodzaj: "zwrot", id: Number(w.id), at: String(w.created_at),
      opis: tekst(w.reference_number),
    });
  }

  /* Pomyłka wysyłkowa to nasz rejestr, ale stoi przy zamówieniu jak kolejka.
     Wiązanie w drugą stronę niesie sama pomyłka: konto i numer zamówienia.
     `at` to dzień zgłoszenia, bo godziny rejestr nie zna. */
  for (const w of database.prepare(`
    SELECT id, zgloszono, co_dostal, co_zamowil FROM pomylka_wysylki
     WHERE zamowienie = ? AND konto = ?`).all(orderId, konto) as Wiersz[]) {
    przystanki.push({
      rodzaj: "pomylka", id: Number(w.id), at: String(w.zgloszono),
      opis: opisPomylki(tekst(w.co_dostal), tekst(w.co_zamowil)),
    });
  }

  return przystanki.sort((a, b) => a.at.localeCompare(b.at));
}

/** Miesiąc w postaci `RRRR-MM` — po nim grupuje się miara eskalacji. */
const miesiac = (at: string): string => at.slice(0, 7);

export interface MiesiacEskalacji {
  miesiac: string;
  /** Zakupy, przy których klient napisał do skrzynki. */
  zRozmowa: number;
  /** Z tych zakupów: ile skończyło się reklamacją. */
  eskalowane: number;
}

/**
 * Miara eskalacji (S5 spoiwa): po ilu rozmowach klient szedł dalej.
 *
 * Liczy zakupy, nie sprawy. Klient, który przy jednym zamówieniu napisał
 * trzy razy i złożył jedną reklamację, jest JEDNĄ eskalacją — inaczej miara
 * nagradzałaby milczenie agenta.
 *
 * Liczymy WYŁĄCZNIE eskalacje po rozmowie i w tej kolejności. Reklamacja
 * złożona bez pytania do nas nie mówi nic o naszej odpowiedzi, bo odpowiedzi
 * nie było. To jest różnica między miarą obsługi a licznikiem reklamacji.
 */
export function eskalacje(
  database: Db = defaultDb(),
  /* `null` znaczy WSZYSTKIE konta i jest wartością trasy raportu. Miara mówi
     o pracy biura, a biuro jest jedno, choćby kont Allegro przybyło. Odczyt
     konta osobno musiałby je najpierw wybrać, a wyboru nie ma z czego zrobić:
     `kontoKanalu` ZAPISUJE, więc na trasie odczytu nie ma prawa stanąć. */
  konto: number | null = null,
): MiesiacEskalacji[] {
  const poKoncie = konto === null ? "" : "AND c.channel_account_id = ?";
  const rozmowy = database.prepare(`
    SELECT rz.numer AS zam, MIN(rz.at) AS pierwsza
      FROM ${ROZMOWA_ZAMOWIENIA} rz JOIN conversation c ON c.id = rz.conversation_id
     WHERE 1=1 ${poKoncie}
     GROUP BY rz.numer`).all(...(konto === null ? [] : [konto])) as Wiersz[];

  const sprawy = new Map<string, string>();
  for (const w of database.prepare(`
    SELECT order_id AS zam, MIN(otwarto_at) AS pierwsza FROM reklamacja_klienta
     WHERE typ = 'CLAIM' AND order_id IS NOT NULL ${konto === null ? "" : "AND channel_account_id = ?"}
     GROUP BY order_id`).all(...(konto === null ? [] : [konto])) as Wiersz[]) {
    const at = tekst(w.pierwsza);
    if (at) sprawy.set(String(w.zam), at);
  }

  const wynik = new Map<string, MiesiacEskalacji>();
  for (const w of rozmowy) {
    const pierwsza = tekst(w.pierwsza);
    if (!pierwsza) continue;
    const klucz = miesiac(pierwsza);
    const m = wynik.get(klucz) ?? { miesiac: klucz, zRozmowa: 0, eskalowane: 0 };
    m.zRozmowa += 1;
    const sprawa = sprawy.get(String(w.zam));
    /* Ostro większe, nie „większe bądź równe": sprawa otwarta w tej samej
       sekundzie co pierwsza wiadomość nie wynika z naszej odpowiedzi. */
    if (sprawa && sprawa > pierwsza) m.eskalowane += 1;
    wynik.set(klucz, m);
  }

  return [...wynik.values()].sort((a, b) => b.miesiac.localeCompare(a.miesiac));
}

/**
 * Kontekst posprzedażowy JEDNEGO zwrotu — konto i zamówienie czyta serwis.
 *
 * Trasa nie ma prawa pytać bazy o `channel_account_id`, żeby złożyć argumenty
 * dla drugiego odczytu; to jest logika, nie przekazanie parametru. `WierszZwrotu`
 * konta nie niesie i nie ma powodu zaczynać — czyta je ten jeden zapytanie
 * niżej, w miejscu, które i tak zna tabelę zwrotu.
 */
export function kontekstZwrotu(
  database: Db = defaultDb(), zwrotId: number,
): { sprawy: SprawaZakupu[]; droga: PrzystanekDrogi[] } {
  const w = database.prepare(
    "SELECT channel_account_id, order_id FROM zwrot_klienta WHERE id=?")
    .get(zwrotId) as Wiersz | undefined;
  if (!w) return { sprawy: [], droga: [] };
  const konto = Number(w.channel_account_id);
  const zam = tekst(w.order_id);
  return { sprawy: sprawyZakupu(database, konto, zam), droga: drogaZakupu(database, konto, zam) };
}

/** Jedna pozycja listy terminów biura — z której kolejki i co to za sprawa. */
export interface SprawaZTerminem {
  /* Dwie kolejki, bo termin mają tylko te dwie. Rozmowa go nie ma, a zwrot
     przechodzi przez biuro jako kolejka decyzji, nie jako czyjaś sprawa.

     `klient` to sprawa klienta (S6) — nie kolejka, tylko nasz następny krok
     przy kliencie. Wiersze dokłada `sprawyZTerminem`
     w `prowadzenie-klienta.ts`; ten plik zna wyłącznie TYP, bo import
     w drugą stronę zamknąłby cykl (`statusy-spraw.ts`). */
  kolejka: "reklamacja" | "klient";
  id: number;
  /** Zdanie na wiersz: temat reklamacji albo login z krokiem sprawy. */
  opis: string;
  /** Termin z Allegro albo ustawowy; przy sprawie klienta — termin kroku. */
  terminDo: string;
  poTerminie: boolean;
  /** Imię prowadzącego; `null`, gdy nikt sprawy nie wziął. */
  prowadzi: string | null;
  /** Adres w panelu: ekran reklamacji albo, przy sprawie klienta, źródło
   *  najnowszego zdarzenia lub profil. */
  cel: string;
}

/**
 * Reklamacje z terminem, które wołają o ruch DZIŚ: termin wypada do końca
 * dzisiejszej doby lokalnej magazynu albo już minął. Bez filtra osoby, bo
 * obsługę prowadzi agent, a człowiek zatwierdza — biuro patrzy na jedną
 * listę, nie na swoje sito.
 *
 * Tylko `CLAIM`: wiersze dawnych dyskusji zostały w tabeli i nie są sprawą.
 * Zakończoną rozstrzyga `sprawaOtwarta`, ta sama reguła co na ekranie
 * reklamacji, bo status z Allegro bywa nowy, a nieznany znaczy „otwarta”.
 *
 * DOBA LOKALNA na wejściu, CHWILA przy „po terminie”. Termin Allegro to
 * godzina, nie dzień: werdykt do 12:00 o 13:00 jest już spóźniony, choć
 * doba jeszcze trwa. Wejście po dobie, bo termin o 23:00 też trzeba
 * załatwić dziś, póki biuro jest w pracy.
 *
 * CZYSTY ODCZYT: jedno zapytanie, zero zapisu.
 */
export function reklamacjeZTerminem(
  database: Db = defaultDb(), teraz = new Date(),
): SprawaZTerminem[] {
  const dzis = dataLokalna(teraz.toISOString());
  const lista: SprawaZTerminem[] = [];
  for (const w of database.prepare(`
    SELECT id, reference_number, temat, decyzja_do, prowadzi, status_allegro
      FROM reklamacja_klienta
     WHERE typ = 'CLAIM' AND decyzja_do IS NOT NULL`).all() as Wiersz[]) {
    if (!sprawaOtwarta(tekst(w.status_allegro))) continue;
    const termin = tekst(w.decyzja_do);
    if (!termin || dataLokalna(termin) > dzis) continue;
    lista.push({
      kolejka: "reklamacja",
      id: Number(w.id),
      opis: tekst(w.temat) ?? tekst(w.reference_number) ?? "Sprawa bez tematu",
      terminDo: termin,
      poTerminie: chwilaUtc(termin) < teraz.getTime(),
      prowadzi: tekst(w.prowadzi),
      cel: `/obsluga/reklamacje/${Number(w.id)}`,
    });
  }
  return lista.sort((a, b) => chwilaUtc(a.terminDo) - chwilaUtc(b.terminDo));
}
