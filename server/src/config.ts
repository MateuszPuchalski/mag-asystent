import { fileURLToPath } from "node:url";
import path from "node:path";
import { loadEnvFile } from "./env-file.js";
import { bledyTrybow, czytajTryby } from "./services/tryby-agenta.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/* Wertis.env wczytujemy PRZED literałem konfiguracji — inaczej `process.env`
   byłoby jeszcze puste. Wynik trzymamy, bo `/api/health` pokazuje, skąd wzięła
   się konfiguracja: przy zgłoszeniu „nie działa" pierwsze pytanie brzmi
   „a który plik czytasz". */
export const envFile = loadEnvFile();

/**
 * Adres URL z odwrotnymi ukośnikami wyprostowany na zwykłe.
 *
 * `TLO_URL=http:\\127.0.0.1:8791` zatrzymałby start usług, a objawem
 * byłoby `SERVICE_PAUSED` z NSSM. Ta pomyłka jest na Windowsie NATURALNA, a nie niedbała: w tym samym pliku
 * konfiguracyjnym KAŻDA inna wartość ze znakiem podziału używa `\` — bo są to
 * ścieżki (`C:\wertis`, `ZDJECIA_KATALOG=D:\zdjecia`, `TLO_MODEL`). Ręka
 * pisze dalej to samo.
 *
 * Prostujemy, zamiast odmawiać, bo `\` w adresie hosta NIE MA żadnego innego
 * możliwego znaczenia — przeglądarki robią dokładnie to samo od zawsze.
 * Bramka zostaje: adres bez `http://` albo `https://` nadal zatrzymuje start.
 * Naprawiamy pomyłkę jednoznaczną, nie zgadujemy przy niejednoznacznej.
 */
export const prostujUkosniki = (v: string): string => v.replace(/\\/g, "/");

/** Liczba z env. Śmieci są BŁĘDEM, nie cichym powrotem do domyślnej. */
const num = (v: string | undefined, def: number, name?: string) => {
  if (v === undefined || v === "") return def;
  const n = Number(v);
  if (!Number.isFinite(n)) {
    throw new Error(`${name ?? "wartość"}=${v} — oczekiwano liczby. Popraw w wertis.env.`);
  }
  return n;
};

/**
 * Granica czasu z `wertis.env` jako ISO. Data ma być USTAWIENIEM, nie stałą
 * w kodzie: zabetonowana w źródle jest datą, której nikt nie przesunie bez
 * wydania, a właściciel przesuwa takie progi sam.
 *
 * Puste znaczy „bez granicy" i to jest wartość poprawna, nie brak — inaczej
 * nie dałoby się wyłączyć progu bez edycji kodu.
 */
const data = (v: string | undefined, def: string, name: string): string | null => {
  const s = (v ?? def).trim();
  if (s === "") return null;
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) {
    throw new Error(
      `${name}=${s} — oczekiwano daty ISO, np. 2026-08-31T22:00:00Z. Popraw w wertis.env.`,
    );
  }
  /* Normalizujemy do ISO w UTC, bo porównania idą po TEKŚCIE: daty z Allegro
     przyjeżdżają w tym samym kształcie i tylko wtedy `<` znaczy „wcześniej". */
  return new Date(ms).toISOString();
};

/* Wyniesione przed literał, bo z tej ścieżki wynika też katalog kopii — dwa
   osobne wyrażenia rozjechałyby się przy pierwszej zmianie domyślnej. */
/** Najdłuższe wskazówki właściciela; pilnuje go `bledyKonfiguracji` i panel. */
export const SUFIT_WSKAZOWEK = 500;

const dbPath = process.env.DB_PATH ?? path.resolve(__dirname, "../data/wertis.db");

export const config = {
  /** Port serwera API. */
  port: num(process.env.PORT, 3001, "PORT"),
  host: process.env.HOST ?? "0.0.0.0",

  /** Ścieżka pliku bazy SQLite aplikacji. */
  dbPath,

  /**
   * Kopie bazy aplikacji robione przez sam serwer (`services/kopie-bazy.ts`).
   *
   * Domyślnie obok bazy, bo wtedy działa bez jednego wpisu. To chroni przed
   * migracją i pomyłką, nie przed padnięciem dysku — dlatego klucz istnieje:
   * `KOPIE_KATALOG=D:\kopie-wertis` przenosi kopie na inny dysk.
   */
  kopie: {
    katalog: process.env.KOPIE_KATALOG || path.join(path.dirname(dbPath), "kopie"),
  },

  /**
   * Aktualizacja automatyczna, `services/aktualizacja-auto.ts`.
   *
   * DOMYŚLNIE „zaraz", TAKŻE NA PRODUKCJI — decyzja właściciela z wywiadu
   * o wdrażaniu. Magazyn pracuje na jedną zmianę, dwie minuty
   * postoju są do przyjęcia o każdej porze, a zmiana ma dojść tego samego
   * dnia. Dziesięć minut bez zapisu (`CISZA_MIN`) i godzina od wydania
   * wystarczą; okno nocne zostaje jako tryb `noc` dla tego, kto go zechce.
   * Dev bez dojrzałości: tam nie ma na co czekać.
   */
  aktualizacja: {
    tryb: (process.env.AKTUALIZACJA_AUTO || "zaraz") as string,
    okno: process.env.AKTUALIZACJA_OKNO || "3-5",
    dojrzaloscGodz: Number(process.env.AKTUALIZACJA_DOJRZALOSC_H
      ?? (process.env.SRODOWISKO === "dev" ? 0 : 1)),
    kanarek: (process.env.AKTUALIZACJA_KANAREK ?? "").trim(),
  },

  /**
   * Etykieta instancji — „produkcja" albo nazwa środowiska (np. „dev").
   *
   * Wolny tekst BEZ walidacji, bo to etykieta, nie tryb: nie zmienia żadnego
   * zachowania serwera. Zmienia zachowanie LUDZI — biuro i kolektor rysują
   * z niej ostrzeżenie, żeby nikt nie pomylił instancji dev z produkcją,
   * gdy obie chodzą na tej samej maszynie (DEPLOY.md, dev obok produkcji).
   */
  srodowisko: process.env.SRODOWISKO ?? "produkcja",

  /** Źródło danych Subiekta: 'seeded' (SQLite z magmat.xlsx) lub 'mssql' (produkcja). */
  sgtMode: (process.env.SGT_MODE ?? "seeded") as "seeded" | "mssql",

  /**
   * Adapter zapisu (worker) NIE jest osobną decyzją — wynika wprost ze źródła
   * danych: 'mssql' → UPDATE dwóch kolumn w bazie Subiekta, 'seeded' → mutacja
   * sgt_* (demo). Jeden przełącznik mniej do pomylenia; dawne SFERA_MODE
   * usunięte. Dokumenty MM tworzy worker Sfery (osobny proces C#/COM,
   * sfera-worker/, włączany SFERA_WORKER=1) — nigdy ten proces.
   */
  sferaMode: (process.env.SGT_MODE === "mssql" ? "sql" : "dev") as "dev" | "sql",

  /**
   * Czy dokumenty MM przejmuje osobny worker Sfery (COM, `sfera-worker/`).
   *
   * Domyślnie NIE: worker Node bierze wszystkie zadania, a `mm` w trybie mssql
   * kończy się czytelnym błędem z sfera.sql.ts („dokument MM wystawia biuro").
   * Włączony: worker Node NIE DOTYKA zadań `mm` — wykonuje je usługa
   * wertis-sfera, a jej brak melduje /api/health.
   *
   * To nie jest wybór adaptera (ten nadal wynika z SGT_MODE) — to fakt
   * „istnieje trzeci proces", którego nie da się wywieść z niczego: zależy od
   * licencji Sfery i od tego, czy exe faktycznie leży na maszynie.
   */
  sferaWorker: process.env.SFERA_WORKER === "1",

  /**
   * Automatyczny ZW do paragonu — zlecany sam po zapisaniu kwoty.
   *
   * Domyślnie WYŁĄCZONY. ZW to dokument fiskalny ze skutkiem magazynowym,
   * a pierwszy prawdziwy ma powstać przy właścicielu (DEPLOY §6g, „Automatyczny ZW do paragonu").
   * Wystawia go worker Sfery, więc przełącznik wymaga `SFERA_WORKER=1` —
   * pilnuje tego `bledyKonfiguracji`.
   */
  sferaZw: process.env.SFERA_ZW === "1",

  /**
   * Połączenie z bazą MSSQL Subiekta GT (SGT_MODE=mssql).
   *
   * Co trzeba ustalić na WŁASNEJ bazie — mag_Id magazynów i pole lokalizacji
   * — opisuje rozdział „Jak ustalić wszystkie wartości"
   * w docs/subiekt-gt-struktura.md, w kolejności pytań kreatora.
   *
   * Kody dok_Typ i bufor (dok_Status = 3) NIE są już [WERYFIKUJ]: wynikają
   * ze struktury bazy 1.8731.31.6933, a nie z ustawień podmiotu.
   */
  mssql: {
    server: process.env.MSSQL_SERVER ?? "localhost",
    /** Instancja nazwana (instalator InsERT tworzy zwykle INSERTGT). */
    instance: process.env.MSSQL_INSTANCE ?? "INSERTGT",
    /** Port TCP — gdy ustawiony, ma pierwszeństwo przed instancją nazwaną. */
    port: process.env.MSSQL_PORT ? num(process.env.MSSQL_PORT, 1433, "MSSQL_PORT") : undefined,
    database: process.env.MSSQL_DATABASE ?? "",
    user: process.env.MSSQL_USER ?? "",
    password: process.env.MSSQL_PASSWORD ?? "",
    encrypt: process.env.MSSQL_ENCRYPT === "1",
    trustServerCertificate: process.env.MSSQL_TRUST_CERT !== "0",
    /**
     * Kody `dok_Typ`. Nie są już zgadywane: oficjalny „Opis struktury zbiorów
     * danych InsERT GT" dla wersji bazy 1.8731.31.6933 wylicza je wprost
     * (patrz docs/subiekt-gt-struktura.md):
     *   1-FZ, 2-FS, 3-RZ, 4-RS, 5-KFZ, 6-KFS, 9-MM, 10-PZ, 11-WZ, 12-PW,
     *   13-RW, 14-ZW, 15-ZD, 16-ZK, 21-PA, 29-IW
     */
    /* STAŁE, nie klucze. Wynikają ze struktury bazy, a nie
       z ustawień podmiotu, więc wpis w `wertis.env` mógłby je tylko zepsuć.
       Rejestr zgłasza pozostawiony wpis jako nieznany klucz. */
    dokTypFZ: 1,
    dokTypPZ: 10,
    /** Zamówienie do dostawcy — ZD. Wartość z tej samej listy, więc pewna. */
    dokTypZD: 15,
    /**
     * `dok_Status` zamówień, które UZNAJEMY ZA OTWARTE (CSV).
     *
     * Opis struktury wylicza tylko „5..8-zamówienia (różne stany realizacji)"
     * i NIE mówi, który numer co znaczy — domyślne poniżej bierze więc wszystkie
     * cztery i jest ZAŁOŻENIEM, nie ustaleniem ([WERYFIKUJ], DEPLOY §6).
     * Skutkiem błędu w tę stronę jest zamówienie zamknięte wiszące na karcie;
     * osłania przed tym odjęcie ilości zrealizowanej i okno importu.
     */
    dokStatusyZDOtwarte: (process.env.DOK_STATUS_ZD_OTWARTE ?? "5,6,7,8")
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n >= 0),
    /**
     * Kody `dok_Typ` DOSTAW listowanych do rozłożenia (CSV).
     *
     * Domyślnie `1` — sama FZ. U tego klienta towar wchodzi wyłącznie fakturą
     * zakupu, a PZ powstaje z zupełnie innego procesu, więc na liście pracy
     * magazyniera byłoby czystym szumem.
     *
     * W firmie, gdzie towar wchodzi obiema drogami, ustawia się
     * `DOK_TYPY_DOSTAW=1,10` (FZ i PZ) — dla magazyniera to ta sama praca.
     */
    dokTypyDostaw: (process.env.DOK_TYPY_DOSTAW ?? "1")
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0),
    /**
     * Ile dni wstecz importować dokumenty. Domyślnie 14.
     *
     * To jest okno IMPORTU, nie filtr widoku: dokument spoza niego nie trafia
     * do read-modelu w ogóle. Dlatego zapytanie ma wyjątek — dostawa, której
     * ktoś NIE ROZŁOŻYŁ DO KOŃCA, zostaje widoczna niezależnie od wieku
     * (patrz `otwarteDokumenty` w adapterze MSSQL).
     *
     * Bez tego wyjątku skrócenie okna kasowałoby z ekranu niedokończoną pracę,
     * a brak dostawy na liście wygląda identycznie jak dostawa rozłożona.
     */
    dokDniWstecz: num(process.env.DOK_DNI_WSTECZ, 14, "DOK_DNI_WSTECZ"),
    /**
     * Kolumna lokalizacji na tw__Towar. Nowsze wersje SGT (KSeF i późniejsze)
     * NIE mają natywnego pola „lokalizacja" — trzeba użyć jednego z ośmiu
     * generycznych pól dodatkowych (tw_Pole1..tw_Pole8, varchar(50) każde).
     * Domyślnie tw_Pole1 — [WERYFIKUJ]/wybierz sam, patrz
     * docs/subiekt-gt-edu-setup.md. Walidowana jako bezpieczny identyfikator
     * SQL (białe znaki/średniki odrzucane) przed wstrzyknięciem do zapytania.
     */
    locColumn: process.env.MSSQL_LOC_COLUMN ?? "tw_Pole1",
    /**
     * Kolumna `dok_Pozycja` z ilością JUŻ ZREALIZOWANĄ na zamówieniu. Nasz opis
     * struktury jej nie wymienia, więc domyślna nazwa to [WERYFIKUJ] — sprawdź
     * ją jednym SELECT-em (DEPLOY §6).
     *
     * Gdy kolumny nie ma, import NIE przerywa się: powtarza zapytanie bez niej,
     * wpisuje zero i melduje to w /api/health. Ilość jest wtedy zawyżona
     * o odebrane sztuki, a karta mówi wprost, że to szacunek. Cicha degradacja
     * byłaby gorsza niż brak funkcji: magazynier liczyłby na towar, którego
     * nikt już nie wyśle. Puste = świadoma rezygnacja, bez komunikatu.
     */
    zdZrealColumn: process.env.MSSQL_ZD_ZREAL_COLUMN ?? "ob_IloscZrealizowana",
    /**
     * Kolumna `dok__Dokument` z terminem realizacji zamówienia. Puste = karta
     * pokazuje zamówienia bez terminu (na końcu listy) — bo „nie wiem kiedy"
     * jest uczciwsze niż podstawienie daty wystawienia w miejsce terminu.
     */
    zdTerminColumn: process.env.MSSQL_ZD_TERMIN_COLUMN ?? "",
    /**
     * Wyrażenie SQL 0/1: dokument w buforze. `dok_Status` ma udokumentowane
     * wartości {0-wycofany, 1-wykonany, 2-unieważniony, 3-odłożony, 4-MM wydany,
     * 5..8-zamówienia}. Bufor to dokument **odłożony** (3), nie wycofany (0).
     */
    /* Stała, bo surowy SQL z pliku ustawień byłby drogą do wstrzyknięcia
       czegokolwiek w zapytanie do bazy firmy, a wartość nie zależy od podmiotu. */
    bufferExpr: "CASE WHEN d.dok_Status = 3 THEN 1 ELSE 0 END",
    /** Interwał odświeżania read-modelu sgt_* z MSSQL [ms]. */
    syncMs: num(process.env.MSSQL_SYNC_MS, 60000, "MSSQL_SYNC_MS"),
    /**
     * Limit pojedynczego zapytania do bazy Subiekta [ms]. Domyślne 15 s
     * drivera jest za krótkie dla odczytów wsadowych importu na obciążonej
     * maszynie — 30 s daje zapas, a dłużej znaczy, że baza naprawdę
     * nie wyrabia i błąd jest właściwą odpowiedzią.
     */
    requestTimeoutMs: num(process.env.MSSQL_REQUEST_TIMEOUT_MS, 30000, "MSSQL_REQUEST_TIMEOUT_MS"),
    /**
     * Dokumenty SPRZEDAŻY do dopasowywania zwrotów Allegro.
     *
     * FS i PA z tej samej listy kodów co wyżej, więc wartości pewne. Sprzedaż
     * w tej firmie idzie OBIEMA drogami (część zamówień na fakturę, część na
     * paragon) — dlatego dwa typy, a nie jeden przełącznik.
     */
    dokTypFS: 2,
    dokTypPA: 21,
    /**
     * Ile dni wstecz czytać przesunięcia MM NA regał zwrotów — dokumenty,
     * których numery magazyn pisze na koszach. Domyślne 30 dni to okno,
     * którego biuro używa w Subiekcie („ostatnie 30 dni" na liście przyjęć).
     */
    mmZwrotyDniWstecz: num(process.env.MM_ZWROTY_DNI_WSTECZ, 30, "MM_ZWROTY_DNI_WSTECZ"),
    /**
     * `dok_Typ` przesunięcia międzymagazynowego. Wartość z oficjalnego opisu
     * struktury (9-MM), ta sama lista co pozostałe kody dokumentów.
     */
    dokTypMM: 9,
    /**
     * Ile dni wstecz czytać dokumenty sprzedaży (FS/PA) do read-modelu
     * `sgt_faktura`.
     *
     * Kopia ma trzech czytelników. Zwrot z Allegro wraca zwykle w czternastu
     * dniach, ale odstąpienie liczy się od DORĘCZENIA, a paczka potrafi
     * poleżeć w „do wyjaśnienia". Paragon reklamacji sięga dalej, bo
     * reklamacja przychodzi tygodnie po zakupie. Najdłużej patrzy przekrój
     * towaru: dziewięćdziesiąt dni sprzedaży obok zwrotów z tego samego okna
     * (`OKNO_PRZEKROJU_DNI`). Krótsza kopia skraca jego okno, więc
     * dziewięćdziesiąt to najmniejsza wartość, przy której przekrój jest pełny.
     *
     * Import czyta całe okno przy każdym takcie, więc koszt rośnie z nim
     * liniowo. Ile wierszy to daje, pokazuje `lastSync` w `/api/health`.
     */
    fakturyDniWstecz: num(process.env.DOK_SPRZEDAZ_DNI_WSTECZ, 90, "DOK_SPRZEDAZ_DNI_WSTECZ"),
    /**
     * Kolumna `dok__Dokument` z numerem obcym — tym, który integracja
     * sprzedażowa wpisuje na dokument.
     *
     * `dok_NrPelnyOryg` to varchar(30), a identyfikator zamówienia Allegro
     * jest UUID-em (36 znaków, `format: uuid` w schemacie). CAŁY numer się
     * tam NIE ZMIEŚCI i to nie jest przypuszczenie, tylko arytmetyka. Kolumna
     * zostaje, bo integracja bywa ustawiona na własny, krótszy numer — ale
     * dopasowanie po niej jest premią, nie fundamentem.
     *
     * Puste = świadoma rezygnacja; wtedy zostaje dopasowanie po pozycjach.
     */
    fakturyNrOrygColumn: process.env.MSSQL_SPRZEDAZ_NR_ORYG_COLUMN ?? "dok_NrPelnyOryg",
    /**
     * Kolumna `dok__Dokument` wskazująca dokument KORYGOWANY.
     *
     * Nazwa sprawdzona na bazie firmy, nie zgadnięta: trójka
     * `dok_DoDokId` / `dok_DoDokNrPelny` / `dok_DoDokDataWyst` odpowiada
     * właściwościom obiektu Sfery (`DoDokumentuId`, `DoDokumentuNumerPelny`,
     * `DoDokumentuDataWystawienia`). Zgodność w obie strony jest tu całym
     * dowodem — w tym repo zgadnięta nazwa kosztowała już cztery wydania.
     *
     * Puste = automat numerów korekt wyłączony; biuro przepisuje je ręką.
     * Tak samo działa brak kolumny albo brak prawa do niej:
     * import sprzedaży schodzi wtedy o szczebel niżej, zamiast się wywrócić.
     */
    korektaColumn: process.env.MSSQL_KOREKTA_COLUMN ?? "dok_DoDokId",
    /**
     * Kody `dok_Typ` dokumentów, które ODDAJĄ TOWAR NA STAN po zwrocie.
     *
     * Domyślnie `6` (KFS — korekta faktury sprzedaży) i `14` (ZW — zwrot
     * detaliczny), oba ze struktury bazy 1.8731.31.6933
     * (`docs/subiekt-gt-struktura.md`). Lista, a nie para, bo praktyka
     * podmiotu bywa inna niż kod ze struktury: firma księgująca zwroty do
     * paragonu inaczej przestawia to jedną wartością w `wertis.env`.
     */
    dokTypyKorekt: (process.env.DOK_TYPY_KOREKT ?? "6,14")
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0),
  },

  /**
   * Zwroty Allegro — pierwsza integracja HTTP wychodząca w tym
   * serwerze. Klient na globalnym `fetch` (Node ≥22.5), zero zależności.
   *
   * `clientId` jest WYŁĄCZNIKIEM I KONFIGURACJĄ W JEDNYM (wzorzec
   * `zdjecia.zrodlo`): puste znaczy „funkcji nie ma" i to jest domyślne.
   * Zakładka Zwroty w panelu mówi to wtedy wprost, /api/health milczy.
   * Ustawiony client_id BEZ sparowanego konta → zdanie w /api/health.
   *
   * Poświadczenia aplikacji rejestruje się na developer.allegro.pl (typ
   * „urządzenie" / device flow — bez redirect URI). Token konta NIE mieszka
   * w env, tylko w tabeli allegro_token: odświeżenie wydaje nową parę, więc
   * to stan, nie konfiguracja.
   */
  allegro: {
    clientId: process.env.ALLEGRO_CLIENT_ID ?? "",
    clientSecret: process.env.ALLEGRO_CLIENT_SECRET ?? "",
    /**
     * Nagłówek User-Agent do KAŻDEGO żądania (auth i API). Allegro wymaga go
     * wprost — ekran po rejestracji aplikacji ostrzega, że brak prawidłowego
     * nagłówka może skończyć się ZABLOKOWANIEM klucza. Wklej tu wartość
     * z przycisku „Wygeneruj nagłówek User-Agent" na developer.allegro.pl.
     * Puste = rozsądny fallback `WERTIS/<wersja>` — działa, ale wygenerowany
     * identyfikuje aplikację jednoznacznie i jego użycie jest bezpieczniejsze.
     */
    userAgent: process.env.ALLEGRO_USER_AGENT ?? "",
    /** 1 = środowisko testowe allegro.pl.allegrosandbox.pl. */
    sandbox: process.env.ALLEGRO_SANDBOX === "1",
    /**
     * Wybór adaptera. Puste = wynika z SGT_MODE (seeded → dev, mssql → http)
     * — ten sam wzorzec co `sferaMode`. `dev` wymusza fikcyjne zwroty
     * (demo na produkcyjnej maszynie, testy); `http` wymusza prawdziwe API.
     */
    mode: (process.env.ALLEGRO_MODE ?? "") as "" | "dev" | "http",
    /** Host autoryzacji (device flow + tokeny). Nadpisywalny na czarną godzinę. */
    authUrl:
      process.env.ALLEGRO_AUTH_URL ??
      (process.env.ALLEGRO_SANDBOX === "1"
        ? "https://allegro.pl.allegrosandbox.pl/auth/oauth"
        : "https://allegro.pl/auth/oauth"),
    /** Host REST API. */
    apiUrl:
      process.env.ALLEGRO_API_URL ??
      (process.env.ALLEGRO_SANDBOX === "1"
        ? "https://api.allegro.pl.allegrosandbox.pl"
        : "https://api.allegro.pl"),
    /** Takt synchronizacji Centrum wiadomości; 0 wyłącza ticker. */
    inboxSyncMs: num(process.env.ALLEGRO_INBOX_SYNC_MS, 60_000, "ALLEGRO_INBOX_SYNC_MS"),
    /**
     * Od kiedy skrzynka w ogóle widzi rozmowy. Decyzja właściciela: dzień
     * uruchomienia obsługi klienta.
     *
     * Domyślna wartość to PÓŁNOC CZASU LOKALNEGO, zapisana w UTC — Polska jest
     * we wrześniu na UTC+2. Data w kodzie musi być w UTC, bo porównuje się ją
     * z `lastMessageDateTime` od Allegro, a to jest UTC.
     *
     * Granica działa na WĄTEK, nie na wiadomość: rozmowa z jakąkolwiek
     * wiadomością po tej dacie wchodzi w całości. Agent, który widzi pytanie
     * bez jego początku, odpowiada w ciemno.
     */
    inboxOd: data(process.env.ALLEGRO_INBOX_OD, "2026-08-31T22:00:00Z", "ALLEGRO_INBOX_OD"),
    /**
     * `beta.v1` Centrum Wiadomości przy synchronizacji skrzynki: lista wątków
     * (jedyna z Problemami z zakupem) i struktura wątku — typ, podtyp,
     * zamówienia. Włączone domyślnie, bo bez bety Problemy z zakupem nie
     * dochodzą wcale. Odmowa Allegro (406, 403) wstrzymuje betę sama na sześć
     * godzin, a lista schodzi wtedy na `public.v1`. `0` wyłącza betę całą.
     */
    watkiBeta: process.env.ALLEGRO_WATKI_BETA !== "0",
    /**
     * Takt synchronizacji zwrotów klienckich; 0 wyłącza ticker.
     *
     * RZADZIEJ NIŻ SKRZYNKA, i to jest decyzja, nie zaniedbanie. Zwrot ma
     * termin liczony w dniach, więc pięć minut opóźnienia nie kosztuje nic;
     * pytanie klienta czeka na odpowiedź i kosztuje. Dwa tickery na jednym
     * adresie mają też różnić się rytmem, bo równy chór jest tą sygnaturą
     * maszyny, którą anti-bot Allegro rozpoznaje (patrz `services/takt.ts`).
     */
    zwrotySyncMs: num(process.env.ALLEGRO_ZWROTY_SYNC_MS, 300_000, "ALLEGRO_ZWROTY_SYNC_MS"),
    /* Wnioski o rabat transakcyjny zmieniają stan po stronie Allegro godzinami,
       nie minutami — Allegro część z nich rozpatruje samo. Rzadziej niż zwroty. */
    rabatySyncMs: num(process.env.ALLEGRO_RABATY_SYNC_MS, 900_000, "ALLEGRO_RABATY_SYNC_MS"),
    /**
     * Takt dosyłek: wykrycie numeru przy zamówieniu i śledzenie
     * paczki w sprawach klienta w toku; 0 wyłącza ticker.
     *
     * SIEDEMNAŚCIE MINUT, nie kwadrans. Dosyłka jedzie dniami, więc
     * „doręczona” kilka minut później nie zmienia niczyjej pracy. Kwadrans
     * mają już rabaty, a dwa tickery z jednego adresu tym samym rytmem to
     * równy chór, który anti-bot Allegro rozpoznaje (`services/takt.ts`).
     */
    dosylkiSyncMs: num(process.env.ALLEGRO_DOSYLKI_SYNC_MS, 1_020_000, "ALLEGRO_DOSYLKI_SYNC_MS"),
    /**
     * Takt paczek, które klient odsyła w reklamacji: wykrycie numeru
     * z wiadomości i śledzenie; 0 wyłącza ticker.
     *
     * DWADZIEŚCIA MINUT, bo paczka jedzie dniami, a wykrycie numeru jest
     * lokalnym SQL-em. Rytm inny niż dosyłek, żeby dwa takty trackingu nie
     * szły równym chórem z jednego adresu (`services/takt.ts`).
     */
    reklamacjePaczkiSyncMs: num(
      process.env.ALLEGRO_REKLAMACJE_PACZKI_SYNC_MS, 1_200_000, "ALLEGRO_REKLAMACJE_PACZKI_SYNC_MS"),
    /**
     * Takt synchronizacji reklamacji (`/sale/issues`); 0 wyłącza ticker.
     *
     * GĘŚCIEJ NIŻ ZWROTY, i to jest różnica natury sprawy, nie kaprys.
     * Reklamacja niesie CZAT: klient pisze i czeka na odpowiedź tak samo jak
     * w skrzynce, a `decisionDueDate` bywa krótszy niż zegar zwrotu. Rytm i tak
     * inny niż u sąsiadów — równy chór na jednym adresie jest tą sygnaturą
     * maszyny, którą rozpoznaje anti-bot (patrz `services/takt.ts`).
     */
    reklamacjeSyncMs: num(
      process.env.ALLEGRO_REKLAMACJE_SYNC_MS, 180_000, "ALLEGRO_REKLAMACJE_SYNC_MS"),
    /**
     * Od kiedy kolejka POKAZUJE sprawy. Decyzja właściciela: 1 LIPCA 2026,
     * północ czasu lokalnego (stąd 30 czerwca 22:00 UTC — Polska jest w lipcu
     * na UTC+2).
     *
     * TO JEST PRÓG WIDOKU, NIE POBIERANIA, i tym różni się od `zwrotyOd`.
     * Tamten próg odcina sprawę przy synchronizacji; ten odcina ją na liście,
     * a baza wie dalej wszystko. Powód jest konkretny: pełny przelot listy
     * zamyka sprawy rozstrzygnięte w Centrum Sprzedaży i musi
     * widzieć archiwum, żeby to robić. Próg przy pobieraniu zabrałby nam tę
     * robotę razem z licznikiem „ogona".
     *
     * Próg stoi po `otwarto_at`, czyli po `openedDate`, a specyfikacja opisuje
     * je jako „the most recent date when the issue has been opened or
     * reopened". Sprawa sprzed progu, którą klient WZNOWI, wraca na listę
     * sama — próg jej nie zakopuje, tylko przestaje o niej przypominać.
     *
     * Pusta wartość znaczy „bez progu" i to jest droga powrotna bez wydania.
     */
    reklamacjeOd: data(process.env.REKLAMACJE_OD, "2026-06-30T22:00:00Z", "REKLAMACJE_OD"),
    /**
     * Ile dni ma sprzedawca na OBSŁUŻENIE zwrotu od jego otrzymania.
     *
     * SIEDEM, OD DORĘCZENIA PACZKI — regulamin Allegro. Decyzja właściciela:
     * kolejką ma rządzić
     * ten zegar, który realnie go wiąże, bo to po nim Allegro rozlicza
     * sprzedawcę. Termin ustawowy nie znika z prawa — znika z KOLEJNOŚCI
     * PRACY, a przy paczce jadącej do nas tydzień oba i tak wypadają blisko.
     *
     * Zostaje w env, bo to liczba z cudzego regulaminu, a nie z naszego kodu:
     * zmiana zasad ma być wpisem w `wertis.env`, nie wydaniem.
     */
    zwrotTerminDni: num(process.env.ZWROT_TERMIN_DNI, 7, "ZWROT_TERMIN_DNI"),
    /**
     * Po ilu dniach od ZGŁOSZENIA zwrot bez decyzji uznajemy za rozliczony
     *.
     *
     * Sprzedawca ma siedem dni na oddanie
     * pieniędzy, a ósmego dnia Allegro oddaje je samo. Po czterdziestu pięciu
     * dniach wypłata jest więc faktem, nawet gdy zatrzask z operacji płatniczych
     * go nie złapał. Liczbę wybrał właściciel, z zapasem na paczki,
     * które długo jechały.
     *
     * W env z tego samego powodu co termin wyżej: to liczba z cudzego
     * regulaminu i z naszej ostrożności, a nie z kodu.
     */
    zwrotWygasaDni: num(process.env.ZWROT_WYGASA_DNI, 45, "ZWROT_WYGASA_DNI"),
    /**
     * Od kiedy widzimy zwroty. Decyzja właściciela: 20 SIERPNIA 2026, północ
     * czasu lokalnego (stąd 19 sierpnia 22:00 UTC — Polska jest w sierpniu
     * na UTC+2). To ustawienie, a nie stała, więc próg przesuwa się bez
     * wydania.
     *
     * ZASTĄPIŁO OKNO WZGLĘDNE `ALLEGRO_ZWROTY_DNI_WSTECZ`, i to jest zmiana
     * natury, nie jednostki. Tamto liczyło się WYŁĄCZNIE przy pierwszym
     * przebiegu, bo dalej rządził kursor; próg bezwzględny obowiązuje zawsze,
     * także wtedy, gdy kursor już stoi. Bez tej różnicy zwrot sprzed granicy
     * wjechałby przy pierwszej zmianie po stronie Allegro.
     *
     * Próg zastępuje też tamten bezpiecznik: bez niego pierwszy przebieg
     * ściągnąłby całą historię konta jednym ciągiem zapytań, czyli prostą
     * drogą do 429 przy starcie usługi.
     */
    zwrotyOd: data(process.env.ALLEGRO_ZWROTY_OD, "2026-08-19T22:00:00Z", "ALLEGRO_ZWROTY_OD"),
    /**
     * Od kiedy raport woła o zwrot rozliczony POZA aplikacją.
     *
     * Kontrola `zwrot_rozliczony_bez_korekty` nie daje takiemu zwrotowi
     * zniknąć w ciszy. Na historii firmy wołałaby o setki spraw, których
     * korekt nikt już wstecz nie wystawi, a raport z setką wierszy przestaje
     * być czytany.
     *
     * Decyzja właściciela: liczymy OD DNIA WDROŻENIA kontroli, północ czasu
     * lokalnego zapisana w UTC.
     *
     * Próg stoi po dacie ZGŁOSZENIA zwrotu, bo momentu rozliczenia Allegro
     * nam nie podaje — jest tylko status „teraz". Data zgłoszenia jest
     * zawsze wcześniejsza, więc próg myli się w stronę CISZY, a nie hałasu.
     */
    zwrotyRozliczoneOd: data(
      process.env.ZWROT_ROZLICZONE_OD, "2026-09-14T22:00:00Z", "ZWROT_ROZLICZONE_OD"),
    /**
     * Takt uzupełniania OFERT do rozmów; 0 wyłącza ticker.
     *
     * Rzadszy niż skrzynka i gęstszy niż zamówienia: tytuł oferty jest
     * potrzebny do PIERWSZEJ odpowiedzi, a pytanie klienta czeka na nią
     * w godzinach, nie w dniach. Rytm inny niż u sąsiadów, bo wszystkie trzy
     * takty wychodzą z tego samego adresu IP (nagłówek `services/takt.ts`).
     */
    ofertySyncMs: num(process.env.ALLEGRO_OFERTY_SYNC_MS, 420_000, "ALLEGRO_OFERTY_SYNC_MS"),
    /** Takt uzupełniania zamówień do zwrotów; 0 wyłącza ticker. */
    zamowieniaSyncMs: num(
      process.env.ALLEGRO_ZAMOWIENIA_SYNC_MS, 600_000, "ALLEGRO_ZAMOWIENIA_SYNC_MS"
    ),
    /**
     * Wzorce adresów PANELU SPRZEDAWCY — `{id}` w miejscu identyfikatora.
     *
     * To są strony UI, a nie API, więc NIE opisuje ich `docs/allegro/swagger.yaml`
     * ani żadna inna specyfikacja. Domyślne wartości niżej są założeniem
     * (`[WERYFIKUJ]` w `docs/allegro-ksztalt.md`), a link trafiający w 404
     * kosztuje kliknięcie i zaufanie do całego ekranu.
     *
     * Dlatego stoją w konfiguracji: gdy Allegro przestawi adres, poprawia się
     * to wpisem w `wertis.env`, a nie wydaniem aplikacji.
     */
    /**
     * Zwrot — CENTRUM SPRZEDAŻY z wyszukiwaniem po numerze.
     *
     * Do tego wydania stał tu `moje-allegro/sprzedaz/zwroty/{id}`: adres
     * zgadnięty, bo zwrot nie ma w panelu własnej strony pod identyfikatorem.
     * Właściciel podał działający — lista zwrotów Centrum Sprzedaży
     * z numerem w `search`. To jedyny z trzech wzorców tutaj, który przeszedł
     * przez żywe konto.
     *
     * `{od}` to dolna granica zakresu dat listy. Bierzemy DZIEŃ ZGŁOSZENIA
     * tego zwrotu, nie stałą sprzed trzech miesięcy: filtr zakresu wycina
     * wiersze spoza okna, więc stała data odcięłaby starsze zwroty i wyszukanie
     * oddałoby pustą listę przy poprawnym numerze.
     *
     * Sandboks zostaje przy dawnym wzorcu — hosta Centrum Sprzedaży dla
     * sandboksu nie znamy, a zgadywanie go drugi raz kosztowałoby to samo.
     */
    panelZwrot:
      process.env.ALLEGRO_PANEL_ZWROT ??
      (process.env.ALLEGRO_SANDBOX === "1"
        ? "https://allegro.pl.allegrosandbox.pl/moje-allegro/sprzedaz/zwroty/{id}"
        : "https://salescenter.allegro.com/returns?page=1&limit=25&from={od}&search={id}"),
    panelZamowienie:
      process.env.ALLEGRO_PANEL_ZAMOWIENIE ??
      (process.env.ALLEGRO_SANDBOX === "1"
        ? "https://allegro.pl.allegrosandbox.pl/moje-allegro/sprzedaz/zamowienia/{id}"
        : "https://allegro.pl/moje-allegro/sprzedaz/zamowienia/{id}"),
    /**
     * Oferta — adres PUBLICZNY, nie panel sprzedawcy.
     *
     * Agent klikający ofertę z rozmowy chce zobaczyć to, co widzi klient:
     * zdjęcia, parametry i opis. Panel sprzedawcy pokazałby formularz edycji,
     * czyli nie to pytanie.
     */
    panelOferta:
      process.env.ALLEGRO_PANEL_OFERTA ??
      (process.env.ALLEGRO_SANDBOX === "1"
        ? "https://allegro.pl.allegrosandbox.pl/oferta/{id}"
        : "https://allegro.pl/oferta/{id}"),
    /**
     * Reklamacja w Centrum Sprzedaży — adres ZWERYFIKOWANY.
     *
     * Sprawa ma własną stronę `/claims/{uuid}`, a nie wiersz na liście
     * z wyszukiwaniem, i adresuje się identyfikatorem zasobu, a nie numerem
     * czytelnym.
     *
     * Parametru `sellerId` NIE MA w tym wzorcu świadomie — dokleja go
     * `linkReklamacji`, żeby przy pustym `ALLEGRO_SELLER_ID` w adresie nie
     * zawisł goły `?sellerId=`.
     */
    panelReklamacja:
      process.env.ALLEGRO_PANEL_REKLAMACJA ??
      (process.env.ALLEGRO_SANDBOX === "1"
        ? "https://allegro.pl.allegrosandbox.pl/moje-allegro/sprzedaz/dyskusje"
        : "https://salescenter.allegro.com/claims/{id}"),
    /**
     * Identyfikator sprzedawcy do adresów Centrum Sprzedaży.
     *
     * Strona sprawy chce `?sellerId=` i tej liczby nie mamy skąd wziąć sami:
     * `channel_account.external_account_id` trzyma clientId OAuth (inna
     * liczba), a `GET /me` z Allegro wymaga uprawnienia
     * `allegro:api:profile:read`, którego konto nie ma — ponowne parowanie
     * konta dla jednego odnośnika to zła cena.
     *
     * Domyślna wartość jest wartością WERTIS, decyzja właściciela: link ma
     * działać po `git pull`, bez wpisu przy wdrożeniu. Identyfikator
     * sprzedawcy jest jawny — stoi w adresie każdej oferty — więc nie jest
     * sekretem i nie ma powodu trzymać go poza repo.
     */
    sellerId: process.env.ALLEGRO_SELLER_ID ?? "37755893",
  },

  /**
   * Baza PIM: numery OEM, parametry i dopasowania części do maszyn. Domyślnie
   * WYŁĄCZONA, włącza ją komplet trzech wartości. Konto zakłada w PIM-ie
   * `konto_ai.py`; ma wyłącznie odczyt (`adapters/pim.http.ts`).
   */
  pim: {
    url: prostujUkosniki((process.env.PIM_URL ?? "").trim()),
    userId: (process.env.PIM_USER_ID ?? "").trim(),
    pin: (process.env.PIM_PIN ?? "").trim(),
    timeoutMs: num(process.env.PIM_TIMEOUT_MS, 5_000, "PIM_TIMEOUT_MS"),
  },

  /**
   * Sellasist REST API — system, przez który przechodzą zamówienia firmy.
   * Domyślnie WYŁĄCZONY: bez `SELLASIST_KONTO` i `SELLASIST_API_KEY` serwer
   * nie wysyła tam ani jednego żądania. Klucz generuje się w Sellasist,
   * w zakładce Integracje > Klucze API. Kształt API: `docs/sellasist/api.yaml`.
   */
  sellasist: {
    /** Subdomena konta: `firma` z adresu `https://firma.sellasist.pl`. */
    konto: (process.env.SELLASIST_KONTO ?? "").trim().toLowerCase(),
    apiKey: (process.env.SELLASIST_API_KEY ?? "").trim(),
    /** Host REST API; pusty bierze się z konta. Nadpisywalny dla testów. */
    apiUrl: (process.env.SELLASIST_API_URL ?? "").trim(),
    /**
     * Takt lustra zamówień: dziennik zmian, potem szczegół zmienionych;
     * 0 wyłącza ticker. Cztery minuty z sekundami, bo Allegro ma już minutę,
     * trzy i pięć, a równy chór pętli to sygnatura maszyny (`services/takt.ts`).
     */
    syncMs: num(process.env.SELLASIST_SYNC_MS, 251_000, "SELLASIST_SYNC_MS"),
    /**
     * Identyfikatory statusów zamówienia, które u tej firmy znaczą „zebrane".
     * Lista statusów jest per konto, więc w kodzie jej nie zgadujemy. Pusta
     * lista: dniem zbiórki jest dzień pierwszej etykiety przewoźnika.
     * Statusy konta wypisuje `npm --prefix server run sellasist:sonda`.
     */
    statusyZebrane: (process.env.SELLASIST_STATUSY_ZEBRANE ?? "")
      .split(",").map((s) => s.trim()).filter((s) => s !== "").map(Number),
    /**
     * Statusy, w które zamówienie wchodzi, gdy pakowanie złapie pomyłkę
     * zbierania (u tej firmy „Brak podczas pakowania"). Każde wejście liczy
     * się jako pomyłka złapana, zanim paczka wyszła. Pusta lista wyłącza miarę.
     */
    statusyPomylka: (process.env.SELLASIST_STATUSY_POMYLKA ?? "")
      .split(",").map((s) => s.trim()).filter((s) => s !== "").map(Number),
    /**
     * Statusy braku przy kompletacji (u tej firmy „Brak podczas kompletacji").
     * Magazyn szuka wtedy towaru, którego nie było na półce. Pusta lista
     * wyłącza wiersz w „Do zrobienia".
     */
    statusyBrak: (process.env.SELLASIST_STATUSY_BRAK ?? "")
      .split(",").map((s) => s.trim()).filter((s) => s !== "").map(Number),
    /**
     * Godzina graniczna braku, pełna godzina czasu magazynu. Zamówienie, które
     * o tej porze dalej czeka na towar, nie zdąży na kuriera, więc biuro pisze
     * do klienta. InPost odbiera paczki później, stąd druga godzina.
     */
    brakGodzina: num(process.env.SELLASIST_BRAK_GODZINA, 12, "SELLASIST_BRAK_GODZINA"),
    brakGodzinaInpost: num(process.env.SELLASIST_BRAK_GODZINA_INPOST, 15, "SELLASIST_BRAK_GODZINA_INPOST"),
  },

  /**
   * Kartoteka demo dla `npm run seed`. Leżała pod `web/public/data`, bo
   * serwowała ją skasowana już PWA — po usunięciu aplikacji webowej to są
   * po prostu DANE SERWERA i mieszkają razem z nim.
   */
  seedProducts:
    process.env.SEED_PRODUCTS ?? path.resolve(__dirname, "../seed/products.json"),

  /** Identyfikatory magazynów w SGT (spec §11 pkt 5; [WERYFIKUJ] na własnej bazie). */
  magId: {
    MAG: num(process.env.MAG_ID_MAG, 1, "MAG_ID_MAG"),
    MGP: num(process.env.MAG_ID_MGP, 2, "MAG_ID_MGP"),
    /** Magazyn zwrotów od klientów (biuro kompletuje kartony i wystawia dokument). */
    ZWROTY: num(process.env.MAG_ID_ZWROTY, 3, "MAG_ID_ZWROTY"),
    /**
     * Magazyn ODPADU — towar z oceny „utylizacja".
     *
     * ZERO ZNACZY WYŁĄCZONE i to jest cała domyślna wartość. Pozostałe trzy
     * magazyny mają domyślne numery, bo pomyłka daje najwyżej pusty ekran.
     * Tutaj pomyłka WYSTAWIA DOKUMENT: zgadnięty numer przesunąłby złom na
     * cudzy magazyn, a MM się nie cofa jednym kliknięciem. Dopóki numeru nie
     * ma w `wertis.env`, ocena „utylizacja" zapisuje się jak dotąd i nie
     * zakłada koszyka — czyli zachowanie sprzed tego wydania.
     */
    ODP: num(process.env.MAG_ID_ODP, 0, "MAG_ID_ODP"),
    /**
     * Magazyn SERWISOWY — towar, którego zabrakło w dostawie.
     *
     * ZERO ZNACZY WYŁĄCZONE, dokładnie z tego samego powodu co przy odpadzie
     * wyżej: pomyłka w numerze WYSTAWIA DOKUMENT, a MM nie cofa się jednym
     * kliknięciem. Dopóki numeru nie ma w `wertis.env`, zgłoszenie braku
     * zapisuje się jak dotąd i nie rusza stanu — czyli zachowanie sprzed tego
     * wydania.
     *
     * Po co w ogóle ten ruch: fakturę zakupu księguje Subiekt, więc brakujący
     * towar WISI NA STANIE magazynu głównego jako sprzedawalny, choć fizycznie
     * go nie ma. Do czasu rozliczenia z dostawcą obiecywałby się klientom.
     */
    SERWIS: num(process.env.MAG_ID_SERWIS, 0, "MAG_ID_SERWIS"),
  },

  /**
   * `tw_Id` kartoteki „PRZESYŁKA" z paragonów Allegro.
   *
   * Automatyczny ZW zeruje ten wiersz albo go zostawia — zależnie od pola
   * „Koszt dostawy" przy zwrocie (decyzja właściciela).
   * Numer, a nie symbol z `POZYCJE_NIE_TOWAROWE`: worker porównuje `TowarId`
   * pozycji dokumentu, a symbolu na pozycji ZW nie czyta.
   *
   * Zero znaczy „nie ustawiono" i przy `SFERA_ZW=1` zatrzymuje start. Zgadnięty
   * numer zostawiłby na ZW przesyłkę, której klientowi nie oddano.
   */
  twIdPrzesylka: num(process.env.TW_ID_PRZESYLKA, 0, "TW_ID_PRZESYLKA"),

  /**
   * Symbole kartotek, które na dokumencie NIE są towarem (CSV).
   *
   * Domyślnie `PRZESYŁKA` — wiersz „koszt transportu" stojący na części faktur
   * zakupu. Nie ma go czym zeskanować ani gdzie położyć, więc wypada ze
   * snapshotu dostawy w ogóle; uzasadnienie i cena tej decyzji stoją
   * w `src/pomijane.ts`.
   *
   * Puste = funkcja wyłączona, wszystkie pozycje idą na listę jak dotąd.
   * Porównanie ignoruje wielkość liter, polskie ogonki i myślniki (`zwin`),
   * więc `przesylka` i `PRZESYŁKA` to jedno ustawienie.
   */
  pozycjeNieTowarowe: (process.env.POZYCJE_NIE_TOWAROWE ?? "PRZESYŁKA")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0),

  /** Limit długości pola tw_Lokalizacja (spec §5.2, COL_LENGTH; [WERYFIKUJ]). */
  locFieldLimit: num(process.env.LOC_FIELD_LIMIT, 50, "LOC_FIELD_LIMIT"),

  /**
   * Strefa czasowa do WYŚWIETLANIA godzin (`src/czas.ts`). W bazie wszystko
   * zostaje w UTC — to jest wyłącznie warstwa prezentacji.
   *
   * Ustawienie, nie strefa maszyny: serwer bywa postawiony z lokalizacją
   * systemu inną niż magazyn (obraz z chmury, angielski Windows), a wtedy
   * godzina w kolejce rozjeżdża się z zegarem na ścianie bez żadnego tropu.
   */
  strefaCzasu: process.env.STREFA_CZASU ?? "Europe/Warsaw",

  /**
   * Waga i wymiary kartoteki — ekran „Wymiary" w panelu.
   *
   * Wagi idą do `tw_Masa` i `tw_MasaNetto`, kolumn rdzeniowych kartoteki, więc
   * nie ma tu czego wybierać. Długość, szerokość i wysokość firma trzyma
   * w polach własnych zakładki „Własne" (`pw_Dane.pwd_TekstNN`), a który tekst
   * jest którym wymiarem, mówi jej `pw_Pole`. Puste klucze znaczą „funkcji nie
   * ma": zgadnięte pole nadpisałoby dane firmy, np. „Zamiennik" albo „Aukcję".
   */
  wymiary: {
    poleDlugosc: process.env.WYMIARY_POLE_DLUGOSC ?? "",
    poleSzerokosc: process.env.WYMIARY_POLE_SZEROKOSC ?? "",
    poleWysokosc: process.env.WYMIARY_POLE_WYSOKOSC ?? "",
  },

  /**
   * Zdjęcia kartotek na karcie towaru.
   *
   * `zrodlo` jest WYŁĄCZNIKIEM I KONFIGURACJĄ W JEDNYM — puste znaczy „funkcji
   * nie ma" i to jest domyślne. Dwa osobne klucze (włącznik + źródło) mogłyby
   * się rozjechać ze sobą, a jeden nie może.
   *
   * Gdzie Subiekt trzyma zdjęcie z zakładki „Opis", repozytorium NIE WIE —
   * `docs/subiekt-gt-struktura.md` nie wymienia ani jednej kolumny binarnej.
   * Nazwy tabeli i kolumn są więc [WERYFIKUJ] i ustala się je zapytaniami
   * z rozdziału „Gdzie Subiekt trzyma zdjęcie kartoteki".
   */
  zdjecia: {
    /** `""` (brak funkcji) | `blob` (kolumna w MSSQL) | `plik` (katalog na dysku). */
    zrodlo: (process.env.ZDJECIA_ZRODLO ?? "") as "" | "blob" | "plik",
    /** [WERYFIKUJ] tabela ze zdjęciem; puste = `tw__Towar`. */
    tabela: process.env.ZDJECIA_TABELA ?? "",
    /** [WERYFIKUJ] kolumna wiążąca wiersz z kartoteką. */
    kolumnaKlucza: process.env.ZDJECIA_KOLUMNA_KLUCZA ?? "tw_Id",
    /** [WERYFIKUJ] kolumna varbinary/image ze zdjęciem. */
    kolumna: process.env.ZDJECIA_KOLUMNA ?? "",
    /**
     * [WERYFIKUJ] kolumna „zdjęcie główne" (0/1). Kartoteka może mieć kilka
     * zdjęć — zakładka „Opis" w Subiekcie ma „Ustaw jako główną", „Sortuj"
     * i strzałki między nimi. Kolektor pokazuje jedno i ma to być TO SAMO,
     * które biuro widzi jako główne.
     */
    kolumnaGlowne: process.env.ZDJECIA_KOLUMNA_GLOWNE ?? "",
    /** [WERYFIKUJ] kolumna kolejności („Sortuj") — rozstrzyga przy równych. */
    kolumnaKolejnosc: process.env.ZDJECIA_KOLUMNA_KOLEJNOSC ?? "",
    /** Katalog źródłowy przy `zrodlo=plik` (udział sieciowy albo dysk lokalny). */
    katalog: process.env.ZDJECIA_KATALOG ?? "",
    /** Nazwa pliku przy `zrodlo=plik`: `{symbol}` i `{twId}` są podstawiane. */
    wzorzecPliku: process.env.ZDJECIA_WZORZEC_PLIKU ?? "{symbol}.jpg",
    /**
     * Ponad tyle kilobajtów zdjęcia NIE bierzemy wcale. Serwer nie umie
     * zmniejszać obrazów (zero modułów natywnych — patrz db/db.ts), więc
     * jedyną obroną przed kartoteką ze skanem 20 MB jest odmowa.
     */
    maxKb: num(process.env.ZDJECIA_MAX_KB, 2048, "ZDJECIA_MAX_KB"),
    /* Cztery pokrętła pamięci podręcznej niżej są STAŁYMI: każdy klucz to
       kolejna rzecz do przeczytania. */
    /** Limit katalogu `data/zdjecia` [MB]; ponad to wypada najdawniej oglądane. */
    cacheMb: 512,
    /** Po ilu godzinach pytamy źródło ponownie o to samo zdjęcie. */
    ttlH: 168,
    /**
     * Po ilu godzinach pytamy ponownie o kartotekę, która zdjęcia NIE MIAŁA.
     *
     * MUSI być krótsze niż `ttlH` i krótsze niż doba, a to drugie jest twardym
     * wymaganiem, nie ostrożnością. Kolektor pamięta własny „brak" przez 24 h
     * i obiecuje, że zdjęcie dodane dziś w Subiekcie pojawi się najdalej jutro
     * (`core/product/ZdjecieCache.kt`). Gdy serwer trzyma swój brak dłużej,
     * kolektor po dobie grzecznie pyta, dostaje 404 z tygodniowej pamięci
     * serwera i uzbraja negatyw na kolejne 24 h — obietnica jest wtedy pusta,
     * a zdjęcie pojawia się po tygodniu.
     *
     * Koszt jest mały: to pojedyncze SELECT-y po kluczu głównym i tylko dla
     * kartotek, które ktoś naprawdę otworzył.
     */
    brakTtlH: 12,
    /**
     * Jak długo NIE ponawiamy po błędzie źródła. Bez tej przerwy zepsute
     * źródło zamienia każde wejście na kartę w kilkusekundowy timeout —
     * objaw „aplikacja zamarła", którego nikt nie skojarzy ze zdjęciami.
     */
    bladTtlMin: 5,

    /* ── Dodawanie zdjęcia z kolektora ──────────────────────────────
       Ten klucz przesuwa granicę zapisu do Subiekta — obok lokalizacji
       (spec §5.2) i kodu kreskowego, i jako jedyny INSERT-em.

       JEDEN KLUCZ, nie dwa, i to z tego samego powodu co przy `ZDJECIA_ZRODLO`
       wyżej: jest zarazem wyłącznikiem i wyborem miejsca zapisu. Osobny
       przełącznik „włączone" i osobny „gdzie" mogłyby się rozjechać ze sobą,
       a objawem rozjazdu byłby przycisk, który nie robi nic.                  */

    /**
     * `""` (nie da się dodać) | `wertis` (zdjęcie zostaje u nas) |
     * `subiekt` (dodatkowo wchodzi do kartoteki).
     *
     * Domyślnie puste i to nie jest ostrożność na zapas. `subiekt` żąda
     * `GRANT INSERT` na tabelę zdjęć, a takiego prawa nie nadaje się dlatego,
     * że ktoś zaktualizował aplikację. Przy `wertis` zdjęcie i tak widać na
     * karcie — leży w bazie WERTIS, tak jak `ean_alias` niesie kod kreskowy
     * mimo nieudanego `set_ean`.
     */
    dodawanie: (process.env.ZDJECIA_DODAWANIE ?? "") as "" | "wertis" | "subiekt",
    /**
     * [WERYFIKUJ] kolumna sumy kontrolnej (`zd_CRC` w `tw_ZdjecieTw`).
     *
     * Przy tabeli Subiekta domyślnie `zd_CRC`, bo tam kolumna jest NOT NULL
     * i INSERT bez niej pada. Wpisujemy CRC32 obrazu (`sumaZdjecia`).
     * Jawne puste `ZDJECIA_KOLUMNA_CRC=` znaczy „nie wpisujemy jej wcale" —
     * dla innej tabeli zdjęć, w której ta kolumna dopuszcza NULL.
     */
    kolumnaCrc:
      process.env.ZDJECIA_KOLUMNA_CRC ??
      ((process.env.ZDJECIA_TABELA ?? "") === "tw_ZdjecieTw" ? "zd_CRC" : ""),
    /**
     * Ile kilobajtów wolno przyjąć od kolektora.
     *
     * Osobno od `maxKb` (2048), bo to inny kierunek i inny nadawca. `maxKb`
     * broni się przed kartoteką ze skanem 20 MB, której nikt nie kontroluje;
     * tutaj nadawcą jest nasz własny kolektor, który zdjęcie ZMNIEJSZA przed
     * wysyłką (`PhotoCapture`, 1600 px). Przekroczenie tej liczby znaczy więc,
     * że coś poszło z pominięciem kolektora — i wtedy odmowa jest odpowiedzią
     * właściwą, a nie utrudnieniem.
     */
    uploadMaxKb: num(process.env.ZDJECIA_UPLOAD_MAX_KB, 512, "ZDJECIA_UPLOAD_MAX_KB"),
    /**
     * Ile minut żyje podgląd między wysłaniem zdjęcia a jego zatwierdzeniem.
     *
     * Człowiek ogląda wycięte tło kilkanaście sekund. Kwadrans to zapas na
     * przerwane połączenie i na kolektor odłożony na regał w połowie roboty —
     * po tym czasie wiersz kasuje się sam, bo nikt do niego nie wróci.
     */
    podgladMin: num(process.env.ZDJECIA_PODGLAD_MIN, 15, "ZDJECIA_PODGLAD_MIN"),
  },

  /**
   * Zdjęcia listingowe ofert Allegro.
   *
   * OSOBNY BLOK od `zdjecia`, choć oba opisują cache obrazów — i to nie jest
   * symetria dla samej symetrii. Tamte zdjęcia idą z bazy firmy przez sieć
   * lokalną i bywają skanami po kilka megabajtów; te idą z publicznego CDN-u
   * i są już przygotowane pod stronę www. Jeden komplet progów na oba znaczyłby
   * próg dobrany pod gorszy przypadek i stosowany do lepszego.
   *
   * Wyłącznika nie ma i to jest decyzja: adres jedzie w odpowiedzi, którą
   * pobieramy tak czy owak, a plik ciągnie się dopiero wtedy, gdy ktoś na
   * ekranie na niego patrzy. Nie ma czego wyłączać, bo nie ma stałego kosztu.
   */
  /* Wszystkie pięć pól to STAŁE — pokrętła pamięci podręcznej. */
  allegroZdjecia: {
    /**
     * Szerokość miniatury w pikselach — segment `/s{px}/` w adresie CDN-u.
     * `0` wyłącza próbę i zostawia sam oryginał.
     *
     * 320, bo najszerszy kafel w panelu ma 72 px, a przy podwójnej gęstości
     * ekranu to 144 px; zapas idzie na powiększenie po kliknięciu, które
     * pokazuje ten sam plik. Wariant rozmiarowy jest konwencją CDN-u, nie
     * częścią specyfikacji — dlatego `services/zdjecia-ofert.ts` traktuje go
     * jako PRÓBĘ z powrotem do oryginału, a nie jako pewnik.
     */
    miniaturaPx: 320,
    /** Ponad tyle kilobajtów obrazu NIE bierzemy — serwer nie skaluje. */
    maxKb: 1024,
    /** Limit katalogu `data/zdjecia-ofert` [MB]; ponad to wypada najdawniej oglądane. */
    cacheMb: 256,
    /** Ile czekamy na CDN. Bez limitu jedno zawieszone żądanie blokuje trasę. */
    timeoutMs: 8000,
    /** Jak długo NIE ponawiamy po błędzie — jak przy kartotekach. */
    bladTtlMin: 5,
  },

  /**
   * Usuwanie tła ze zdjęcia wgrywanego z kolektora.
   *
   * OSOBNY PROCES, nie biblioteka. Model działa na runtime ONNX, czyli na
   * module natywnym — a serwer WERTIS ma dwie zależności i zero modułów
   * natywnych, i to jest reguła powtórzona w `db/db.ts`, `services/zdjecia.ts`
   * i `services/logo-dostawcy.ts`. Wzorzec na taki przypadek repozytorium już
   * ma: `sfera-worker/` to trzeci proces, domyślnie wyłączony, a bez niego
   * reszta systemu działa i mówi wprost, czego brakuje.
   *
   * PUSTE `TLO_URL` = funkcja wyłączona. Podgląd pokazuje wtedy zdjęcie
   * z tłem i mówi o tym magazynierowi; nie jest to awaria i nie udaje jej.
   */
  tlo: {
    /**
     * Adres usługi `wertis-tlo`, np. `http://127.0.0.1:8791`. Puste = bez usługi.
     *
     * Odwrotne ukośniki prostujemy — na Windowsie to pomyłka naturalna, a nie
     * niedbała (patrz `prostujUkosniki`). Adres bez schematu nadal zatrzymuje
     * start; tam nie ma czego prostować.
     */
    url: prostujUkosniki(process.env.TLO_URL ?? ""),
    /**
     * Ile milisekund czekamy na wycięcie tła.
     *
     * Człowiek stoi przy regale i patrzy na kręcące się kółko, więc ta liczba
     * jest granicą cierpliwości, nie granicą modelu. Po jej upływie podgląd
     * pokazuje zdjęcie z tłem — gorzej, ale od razu.
     */
    timeoutMs: num(process.env.TLO_TIMEOUT_MS, 20_000, "TLO_TIMEOUT_MS"),
  },

  /**
   * Wzorce kodu lokalizacji — JEDNO źródło prawdy dla całego systemu (plan §3).
   * Serwer jest właścicielem tej reguły; kolektor pobiera ją w `GET /api/locations`
   * i nie ma własnej kopii, bo kopie o różnych kształtach kazały symbolowi
   * towaru `W32-0203` udawać lokalizację.
   *
   * Formaty są rozłączne po liczbie myślników i to jest cały dyskryminator:
   *   regał  `A01-02-03`  2 myślniki    paleta `PAL-042`  1 myślnik + prefiks
   *   EAN    `5901…`      0            symbol `W32-0203` 0–1 myślnik
   */
  locPatterns: [
    process.env.LOC_FORMAT_STANDARD ?? "^[A-Z]\\d{2}-\\d{2}-\\d{2}$",
    process.env.LOC_FORMAT_PALLET ?? "^PAL-\\d{3}$",
  ],
  /**
   * Twarde egzekwowanie wzorca poza trybem A (karta towaru, ekran skanu).
   * Domyślnie WŁĄCZONE: format jest znany i stabilny, a tryb luźny istniał na
   * czas, gdy nie był. Wyłącza się jawnie przez `LOC_STRICT=0`.
   */
  locStrict: process.env.LOC_STRICT !== "0",
  /** Czy zezwolić na ręczne wpisywanie lokalizacji na kolektorze. */
  allowManualLoc: process.env.ALLOW_MANUAL_LOC !== "0",
  /**
   * Czy kolektor wymusza wagę i wymiary przed odłożeniem towaru z dostawy.
   * Domyślnie TAK, bo to decyzja właściciela: rozkładanie to jedyna chwila,
   * w której każdy nowy towar na pewno przechodzi przez ręce. `0` zostawia
   * pomiar dobrowolny, gdy hala nie nadąża z rozkładaniem.
   */
  pomiarPrzyDostawie: process.env.POMIAR_PRZY_DOSTAWIE !== "0",

  /** Symulacja workera (dev): opóźnienie zapisu Sfery [ms] i tryb błędów. */
  worker: {
    pollMs: num(process.env.WORKER_POLL_MS, 1200, "WORKER_POLL_MS"),
    /* Symulacja losowych porażek kolejki jest narzędziem developerskim —
       włączona na produkcji (mssql) wyglądałaby jak awaria Sfery i nikt by
       nie zgadł, że to zmienna środowiskowa. Twardy błąd startu, jak przy
       ALLEGRO_POLL_MS: tańszy niż tydzień szukania ducha. */
    simErrors: (() => {
      const wlaczone = process.env.WORKER_SIM_ERRORS === "1";
      if (wlaczone && (process.env.SGT_MODE ?? "seeded") === "mssql") {
        throw new Error(
          "WORKER_SIM_ERRORS=1 przy SGT_MODE=mssql — symulacja błędów kolejki " +
            "nie może chodzić na produkcji. Usuń zmienną z wertis.env."
        );
      }
      return wlaczone;
    })(),
    // backoff dla retry (spec §9): 5s / 30s / 2min
    backoffMs: [5000, 30000, 120000],
    maxAttempts: 3,
    waitingRetryMs: 60000,
  },

  /* ── Copilot obsługi klienta (etap F, §14) ────────────────────────────────
     KLUCZA TU NIE MA I NIE BĘDZIE. `config` bywa wypisywany do diagnostyki
     i do komunikatów błędów, czyli do logów. Klient SDK czyta
     `ANTHROPIC_API_KEY` ze środowiska sam; my trzymamy wyłącznie odpowiedź
     na pytanie „czy jest". */
  copilot: {
    /** `off` = wyłączony i to jest stan domyślny (decyzja właściciela). */
    mode: (process.env.COPILOT_MODE ?? "off") as "off" | "anthropic",
    /**
     * Model do klasyfikacji. Zejście na tańszy ma być JEDNĄ zmianą tutaj,
     * podjętą po pomiarze trafności — dlatego stoi w konfiguracji, nie w kodzie.
     */
    model: process.env.COPILOT_MODEL ?? "claude-opus-5",
    /**
     * Model WYŁĄCZNIE do klasyfikacji, żeby zejście na tańszy model przy
     * etykiecie nie ciągnęło w dół szkicu — a to szkic czyta klient. Puste pole znaczy „jak `COPILOT_MODEL`":
     * instalacja bez tej zmiennej zachowuje się dokładnie tak jak dotąd.
     */
    modelKlasyfikacji: process.env.COPILOT_MODEL_KLASYFIKACJA
      || process.env.COPILOT_MODEL || "claude-opus-5",
    /**
     * Ile rozmów bierze jedno kliknięcie. Limit stoi TU, a nie w panelu, bo
     * to jest hamulec na wydatek, a nie szczegół wyglądu przycisku.
     */
    maxPartia: Math.max(1, Number(process.env.COPILOT_MAX_PARTIA ?? 20) || 20),
    /**
     * Czy klucz w ogóle jest. `Boolean`, nigdy sama wartość — patrz nagłówek.
     * SDK i tak czyta zmienną sam, więc to pole odpowiada wyłącznie ekranowi
     * na pytanie „czy da się kliknąć".
     */
    klucz: Boolean(process.env.ANTHROPIC_API_KEY),
    /**
     * Czy stoi klucz TypeSafe. `Boolean`, nigdy sama wartość — patrz nagłówek.
     * To jest jedyny przełącznik dostawcy rozpoznawania: z kluczem rozpoznaje
     * Jev, bez niego Claude (`copilot.klasyfikator.ts`). Szkice robi Claude
     * w obu przypadkach, więc `klucz` wyżej nadal jest potrzebny.
     */
    kluczJev: Boolean(process.env.TYPESAFE_API_KEY),
    /**
     * Ustawienia po dawnym przełączniku dostawcy, które mogą stać w
     * `wertis.env`. Serwer ich nie czyta, bo dostawcę wybiera sam klucz
     * TypeSafe. Lista trafia do ostrzeżenia, a serwer z takim wpisem wstaje
     * normalnie zamiast padać na nieznanej wartości.
     */
    wycofane: ["KLASYFIKATOR_DOSTAWCA", "JEV_MODEL"].filter((k) => process.env[k]),
    /**
     * SZKIC SAM DLA NOWEGO PYTANIA POD OFERTĄ.
     *
     * Domyślnie WYŁĄCZONY (decyzja właściciela): włączenie
     * czegoś, co wydaje pieniądze bez kliknięcia, ma być decyzją podjętą przy
     * `wertis.env`, a nie skutkiem ubocznym aktualizacji.
     */
    autoSzkic: process.env.COPILOT_AUTO_SZKIC === "1",
    /**
     * Rytm własny, NIE doklejony do taktu skrzynki. Układanie szkicu trwa
     * sekundy na rozmowę (model plus dociągnięcie treści oferty), więc wpięte
     * w takt skrzynki opóźniałoby pobieranie wiadomości o tyle, ile trwa
     * partia szkiców. Skrzynka ma chodzić równo niezależnie od tego, ile
     * szkiców czeka.
     */
    /* Stała; koszt hamują limity na przebieg i na godzinę. */
    autoMs: 300_000,
    /**
     * Ile szkiców na JEDEN przebieg. Ten sam rodzaj hamulca co `maxPartia`
     * przy klasyfikacji i z tego samego powodu: pierwsze uruchomienie na
     * koncie z zaległą skrzynką ma do nadrobienia wszystko naraz.
     */
    autoNaPrzebieg: Math.max(1, Number(process.env.COPILOT_AUTO_NA_PRZEBIEG ?? 5) || 5),
    /**
     * Twardy sufit na godzinę, liczony z księgi wywołań — łącznie z tymi,
     * które skończyły się BŁĘDEM, bo nieudane wywołanie też kosztuje.
     * Bez tego sufitu awaria powtarzająca wiadomości albo fala pytań płaci
     * się sama, a rachunek przychodzi po fakcie.
     */
    autoNaGodzine: Math.max(1, Number(process.env.COPILOT_AUTO_NA_GODZINE ?? 30) || 30),
    /**
     * KLASYFIKACJA KAŻDEJ NOWEJ WIADOMOŚCI KLIENTA.
     *
     * Decyzja właściciela: rozpoznanie ma biec samo, nie z przycisku nad
     * kolejką. Wyłączone DOMYŚLNIE z tego samego powodu co szkic z taktu:
     * rzecz, która wydaje pieniądze bez kliknięcia, włącza się decyzją przy
     * `wertis.env`, a nie aktualizacją. Przycisk nad kolejką zostaje.
     */
    autoKlasyfikacja: process.env.COPILOT_AUTO_KLASYFIKACJA === "1",
    /**
     * SZKIC ZARAZ PO ROZPOZNANIU (decyzja właściciela:
     * „ułóż odpowiedź automatycznie po klasyfikacji, gotową do zatwierdzenia").
     *
     * WŁĄCZONE DOMYŚLNIE i to jest świadomy wyjątek od reguły dwóch pól wyżej.
     * Tamte wydają pieniądze bez żadnego kliknięcia; ten idzie za rozpoznaniem,
     * które było albo kliknięciem agenta, albo taktem włączonym już decyzją
     * przy `wertis.env`. Właściciel poprosił o to wprost. Wyłącza się
     * `COPILOT_SZKIC_PO_ROZPOZNANIU=0`, a koszt trzyma ten sam sufit godzinowy
     * co szkic z taktu (`autoNaGodzine`).
     */
    szkicPoRozpoznaniu: process.env.COPILOT_SZKIC_PO_ROZPOZNANIU !== "0",
    /**
     * NARZĘDZIA KARTOTEKI PRZY SZKICU (decyzja właściciela). Szkic sięga do bazy, bo klient pyta o towar
     * spoza faktów, a odpowiedź leży obok. Włączone domyślnie, bo to odczyt
     * lokalny bez nowych kosztów poza rundami modelu. `0` albo `false`
     * wyłącza, gdy rundy okażą się za drogie.
     */
    szkicNarzedzia: !["0", "false"].includes(String(process.env.COPILOT_SZKIC_NARZEDZIA ?? "").trim().toLowerCase()),
    /**
     * ZAPIS WEJŚCIA SZKICU na 90 dni (decyzja właściciela).
     * Zamaskowane wejście i surowe wyjście modelu są zestawem testowym do
     * porównania instrukcji i modeli. Włączony domyślnie, bo bez niego
     * porównanie nie ma na czym stanąć. `0` albo `false` wyłącza zapis;
     * sprzątanie starych wierszy chodzi dalej, żeby retencja nie zależała
     * od przełącznika.
     */
    zapisWejscia: !["0", "false"].includes(String(process.env.COPILOT_ZAPIS_WEJSCIA ?? "").trim().toLowerCase()),
    /**
     * Rytm krótszy niż przy szkicu, bo rozpoznanie ma stać przy wiadomości,
     * ZANIM agent ją otworzy — a jedno wywołanie trwa sekundę, nie kilka.
     */
    autoKlasyfikacjaMs: 120_000,
    /** Hamulec na przebieg — pierwsze włączenie zastaje zaległość okna. */
    autoKlasyfikacjaNaPrzebieg: Math.max(1,
      Number(process.env.COPILOT_AUTO_KLASYFIKACJA_NA_PRZEBIEG ?? 10) || 10),
    /**
     * Twardy sufit na godzinę, z księgi wywołań RAZEM z błędami. Sześćdziesiąt
     * to wielokrotność zgłoszonych około pięćdziesięciu pytań na DOBĘ: sufit
     * ma łapać awarię powtarzającą wiadomości, a nie zwykły dzień.
     */
    autoKlasyfikacjaNaGodzine: Math.max(1,
      Number(process.env.COPILOT_AUTO_KLASYFIKACJA_NA_GODZINE ?? 60) || 60),
    /**
     * Ile dni wstecz takt sięga po nierozpoznane wiadomości. Bez okna pierwsze
     * włączenie przerabiałoby całą historię skrzynki — płacąc za rozmowy
     * dawno zamknięte, których nikt już nie otworzy.
     */
    klasyfikacjaOknoDni: Math.max(1,
      Number(process.env.COPILOT_KLASYFIKACJA_OKNO_DNI ?? 7) || 7),
    /**
     * SZKICE PRZED PRACĄ (decyzja właściciela).
     *
     * Po weekendzie zaległość skrzynki trafiała na sufit godzinowy dokładnie
     * wtedy, gdy przychodzili agenci: pierwsza godzina dostawała około
     * trzydziestu szkiców, a reszta kolejki szła od zera w szczycie. Okno
     * przed biurem rozpoznaje i szkicuje zaległość z WŁASNYM limitem.
     *
     * Domyślnie WYŁĄCZONE z tej samej reguły co każdy takt z modelem: rzecz,
     * która wydaje pieniądze bez kliknięcia, włącza właściciel, nie
     * aktualizacja. Powód i rachunek: `services/copilot-przed-praca.ts`.
     */
    przedPraca: process.env.COPILOT_PRZED_PRACA === "1",
    /**
     * Pełne godziny czasu magazynu, „od-do", w tym samym zapisie co okno
     * aktualizacji. Szósta do ósmej, bo biuro zaczyna około ósmej, a dwie
     * godziny mieszczą setkę rozmów po kilka sekund z dużym zapasem.
     */
    przedPracaOkno: process.env.COPILOT_PRZED_PRACA_OKNO ?? "6-8",
    /**
     * Ile rozmów na jeden poranek: tyle rozpoznań i tyle szkiców, osobno,
     * z księgi razem z błędami. Sto to dwie doby weekendu po około
     * pięćdziesiąt pytań. Rozmowa kosztuje najwyżej jedno i jedno, więc
     * liczba czyta się jak „ile rozmów rano".
     */
    przedPracaLimit: Math.max(1,
      Number(process.env.COPILOT_PRZED_PRACA_LIMIT ?? 100) || 100),
  },

  /* ── Przepływ kategorii na żywo ──────────────────────
     Jedyna droga, którą odpowiedź idzie do klienta bez kliknięcia człowieka.
     Powód i bramki stoją w `services/przeplyw-na-zywo.ts`. */
  przeplyw: {
    /**
     * Kategorie wysyłane na żywo, po przecinku. Domyślnie pusto, bo wysyłka
     * bez człowieka to decyzja właściciela przy `wertis.env`, nie skutek
     * aktualizacji. Lista jest SUROWA: przecięcie z kategoriami przejrzanymi
     * w kodzie (`NA_ZYWO_MOZLIWE`) robi serwis, więc literówka nic nie włączy.
     */
    naZywo: (process.env.PRZEPLYW_NA_ZYWO ?? "").split(",")
      .map((k) => k.trim().toUpperCase()).filter(Boolean) as string[],
    /**
     * Sufit wysyłek automatu na godzinę, liczony z bazy. Hamuje awarię, która
     * powtarza wiadomości, zanim klient dostanie dziesięć odpowiedzi naraz.
     */
    naZywoNaGodzine: Math.max(1, Number(process.env.PRZEPLYW_NA_ZYWO_NA_GODZINE ?? 10) || 10),
  },
  /* ── Ustawienia agenta obsługi (ekran „Agent" w Ustawieniach) ──────── */
  agent: {
    /** Kto odpowiada w kategorii: `ty` albo `cien`. Reguły w `services/tryby-agenta.ts`. */
    tryby: czytajTryby(process.env.AGENT_TRYBY ?? ""),
    /**
     * Wskazówki właściciela do każdego szkicu, np. „zwracamy się przez
     * Państwo". Wchodzą jako fakt, nie do instrukcji: instrukcja ma wersję
     * i skrót, a tekst właściciela zmienia się bez wydania.
     */
    wskazowki: (process.env.AGENT_WSKAZOWKI ?? "").trim(),
    /** Czy szkic proponuje pasujący towar z naszej oferty. Domyślnie tak. */
    proponujTowar: !["0", "false"].includes(String(process.env.AGENT_PROPONUJ_TOWAR ?? "").trim().toLowerCase()),
    /** Czy szkic pisze, czego mu brakuje do pewnej odpowiedzi. Domyślnie tak. */
    potrzebne: !["0", "false"].includes(String(process.env.AGENT_POTRZEBNE ?? "").trim().toLowerCase()),
  },
  /* ── Progi automatu reklamacji (`services/werdykt-automatu.ts`) ──────
     W złotych, bo tak je wpisuje właściciel; reguły liczą w groszach. */
  werdykt: {
    uznanieDoGroszy: Math.round(num(process.env.WERDYKT_UZNANIE_DO_ZL, 50, "WERDYKT_UZNANIE_DO_ZL") * 100),
    sufitGroszy: Math.round(num(process.env.WERDYKT_SUFIT_ZL, 300, "WERDYKT_SUFIT_ZL") * 100),
    znanaWadaUznanych: num(process.env.WERDYKT_ZNANA_WADA_UZNANYCH, 3, "WERDYKT_ZNANA_WADA_UZNANYCH"),
  },
};

/**
 * Walidacja trybu przy starcie. Bez tego literówka cicho degradowała działanie —
 * a w usłudze NSSM z `AppExit Default Restart` kończyła się pętlą restartów bez
 * śladu w logu.
 */
/**
 * Prefiksy, po których poznaje się klucz API wklejony nie w to pole.
 *
 * Lista jest krótka i taka ma zostać: rozpoznajemy DWA formaty, których ta
 * aplikacja używa, a wszystko dłuższe niż nazwa trybu i tak schodzi pod
 * maskę regułą niżej.
 */
const PREFIKSY_KLUCZY = ["sk-ant-", "sk-", "Bearer "];

/**
 * Wartość zmiennej środowiskowej bezpieczna do wypisania w komunikacie błędu.
 *
 * Powód jest z produkcji: ktoś wkleił klucz Anthropic do
 * `AI_PROVIDER` zamiast do `ANTHROPIC_API_KEY` — pola sąsiadują ze sobą
 * w `wertis.env.example`. Serwer odmówił startu i wypisał wartość zmiennej
 * do komunikatu, NSSM podniósł go automatycznie, a każdy obieg pętli dopisał
 * kolejną kopię klucza do `logs\wertis-api.err.log`. Klucz trzeba było
 * unieważnić.
 *
 * Komunikat o błędnej konfiguracji ma powiedzieć CO jest nie tak, a nie
 * przepisać sekret na dysk. Wartość dłuższa niż jakakolwiek dozwolona nazwa
 * trybu nie niesie już informacji diagnostycznej — literówkę widać w pierwszych
 * znakach, a reszta to tylko materiał do wycieku.
 */
export function bezpiecznaWartosc(v: string): string {
  if (PREFIKSY_KLUCZY.some((p) => v.startsWith(p))) {
    return "(ukryte — ta wartość wygląda na klucz API, a nie na nazwę trybu)";
  }
  return v.length <= 24 ? v : `${v.slice(0, 12)}… (${v.length} znaków)`;
}

function assertMode(name: string, value: string, allowed: readonly string[]): void {
  if (!allowed.includes(value)) {
    throw new Error(
      `${name}=${bezpiecznaWartosc(value)} — nieobsługiwana wartość. ` +
        `Dozwolone: ${allowed.join(" | ")}.`
    );
  }
}
assertMode("SGT_MODE", config.sgtMode, ["seeded", "mssql"]);
/* COPILOT_MODE idzie przez `assertMode`, bo w `wertis.env.example` sąsiaduje
   z ANTHROPIC_API_KEY: wklejony tu klucz trafiłby do komunikatu bez maski. */
assertMode("COPILOT_MODE", config.copilot.mode, ["off", "anthropic"]);

/**
 * Pola własne na wymiary: wszystkie trzy albo żadne i każde inne.
 *
 * Wymagamy wprost kolumny tekstowej `pwd_Tekst01` … `pwd_Tekst10`, a nie
 * dowolnego identyfikatora. Zapis leci UPDATE-em do `pw_Dane`, a literówka
 * w innej kolumnie nadpisałaby datę, liczbę albo klucz obcy pola własnego.
 */
export function bledyPolWymiarow(
  w: { poleDlugosc: string; poleSzerokosc: string; poleWysokosc: string },
): string[] {
  const pola = [
    ["WYMIARY_POLE_DLUGOSC", w.poleDlugosc],
    ["WYMIARY_POLE_SZEROKOSC", w.poleSzerokosc],
    ["WYMIARY_POLE_WYSOKOSC", w.poleWysokosc],
  ] as const;
  const ustawione = pola.filter(([, v]) => v !== "");
  if (ustawione.length === 0) return [];
  if (ustawione.length < pola.length) {
    return [
      `Ustaw wszystkie trzy klucze WYMIARY_POLE_* albo żaden — brakuje ` +
        pola.filter(([, v]) => v === "").map(([k]) => k).join(", ") +
        ". Ekran wymiarów zapisuje komplet naraz.",
    ];
  }
  const bledy: string[] = [];
  for (const [klucz, v] of pola) {
    if (!/^pwd_Tekst(0[1-9]|10)$/.test(v)) {
      bledy.push(
        `${klucz}=${bezpiecznaWartosc(v)} — dozwolone tylko pwd_Tekst01 … pwd_Tekst10 ` +
          "(kolumna pola własnego z pw_Pole, DEPLOY §6j).",
      );
    }
  }
  if (new Set(pola.map(([, v]) => v.toLowerCase())).size < pola.length) {
    bledy.push("WYMIARY_POLE_DLUGOSC/_SZEROKOSC/_WYSOKOSC muszą wskazywać trzy różne pola.");
  }
  return bledy;
}

/**
 * Reguły, które muszą być spełnione, żeby wdrożenie w ogóle mogło działać.
 *
 * Zwraca listę zdań zamiast rzucać — tej samej funkcji używa diagnostyka, a ta
 * ma pokazać WSZYSTKIE problemy naraz. Naprawianie konfiguracji po jednym
 * błędzie na restart to najgorszy możliwy sposób spędzania czasu przy wdrożeniu.
 */
export function bledyKonfiguracji(c: Config = config): string[] {
  const bledy: string[] = [];

  /* Literówka w trybie albo oknie aktualizacji nie może po cichu znaczyć
     „wyłączona" ani „cała doba" — to są dwa przeciwne błędy. */
  const a = c.aktualizacja;
  if (!["noc", "zaraz", "wylaczona"].includes(a.tryb)) {
    bledy.push(`AKTUALIZACJA_AUTO=${a.tryb} — dozwolone: noc, zaraz, wylaczona.`);
  }
  if (!oknoAktualizacji(a.okno)) {
    bledy.push(`AKTUALIZACJA_OKNO=${a.okno} — oczekuję godzin „od-do", np. 3-5 albo 23-2.`);
  }
  if (!Number.isFinite(a.dojrzaloscGodz) || a.dojrzaloscGodz < 0) {
    bledy.push(`AKTUALIZACJA_DOJRZALOSC_H=${a.dojrzaloscGodz} — oczekuję liczby godzin, 0 lub więcej.`);
  }
  /* Okno przed pracą sprawdzamy także przy wyłączonym przełączniku: panel
     zmienia jeden klucz naraz, więc zła godzina wpisana dziś odezwałaby się
     dopiero przy włączeniu, bez śladu, skąd się wzięła. */
  if (!oknoPrzedPraca(c.copilot.przedPracaOkno)) {
    bledy.push(`COPILOT_PRZED_PRACA_OKNO=${bezpiecznaWartosc(c.copilot.przedPracaOkno)} — oczekuję godzin „od-do" `
      + "w jednej dobie, np. 6-8.");
  }
  /* Tryb agenta z literówką nie może cicho znaczyć „cień". */
  bledy.push(...bledyTrybow(c.agent.tryby));
  if (c.agent.wskazowki.length > SUFIT_WSKAZOWEK) {
    bledy.push(`AGENT_WSKAZOWKI ma ${c.agent.wskazowki.length} znaków — najwyżej ${SUFIT_WSKAZOWEK}. `
      + "Wskazówki stoją w każdym szkicu, a długi tekst zagłusza fakty rozmowy.");
  }
  const w = c.werdykt;
  if (w.uznanieDoGroszy < 0 || w.sufitGroszy < 0 || w.uznanieDoGroszy > w.sufitGroszy) {
    bledy.push(`WERDYKT_UZNANIE_DO_ZL=${w.uznanieDoGroszy / 100} i WERDYKT_SUFIT_ZL=${w.sufitGroszy / 100} — `
      + "kwota uznania nie może być ujemna ani wyższa niż sufit.");
  }
  if (!Number.isInteger(w.znanaWadaUznanych) || w.znanaWadaUznanych < 1) {
    bledy.push(`WERDYKT_ZNANA_WADA_UZNANYCH=${w.znanaWadaUznanych} — oczekuję liczby całkowitej, 1 lub więcej.`);
  }
  if (a.kanarek && !/^https?:\/\/[^\s/]+/.test(a.kanarek)) {
    bledy.push(`AKTUALIZACJA_KANAREK=${a.kanarek} — oczekuję adresu, np. http://localhost:3002.`);
  }

  /* PIM: niepełny komplet to OSTRZEŻENIE, z tego samego powodu co para
     Sellasist niżej. Błędem jest dopiero wartość, która nie zadziała nigdy. */
  if (c.pim.url && !/^https?:\/\/[^\s/]+/.test(c.pim.url)) {
    bledy.push(`PIM_URL=${bezpiecznaWartosc(c.pim.url)} — oczekuję adresu, np. http://127.0.0.1:8000.`);
  }
  if (c.pim.userId && !/^\d+$/.test(c.pim.userId)) {
    bledy.push(`PIM_USER_ID=${bezpiecznaWartosc(c.pim.userId)} — oczekuję numeru konta, np. 5.`);
  }

  /* Sellasist: połowa pary to OSTRZEŻENIE (`ostrzezeniaKonfiguracji`), nie
     błąd. Panel zapisuje jeden klucz naraz, więc błąd odrzuciłby pierwszy
     z dwóch wpisów i pary nie dałoby się ustawić wcale. */
  const s = c.sellasist;
  if (s.konto && !/^[a-z0-9-]+$/.test(s.konto)) {
    bledy.push(`SELLASIST_KONTO=${bezpiecznaWartosc(s.konto)} — sama subdomena, np. firma z firma.sellasist.pl.`);
  }
  if (s.statusyZebrane.some((n) => !Number.isInteger(n) || n <= 0)) {
    bledy.push("SELLASIST_STATUSY_ZEBRANE — oczekuję numerów statusów po przecinku, np. 5,7.");
  }
  if (s.statusyPomylka.some((n) => !Number.isInteger(n) || n <= 0)) {
    bledy.push("SELLASIST_STATUSY_POMYLKA — oczekuję numerów statusów po przecinku, np. 30.");
  }
  if (s.statusyBrak.some((n) => !Number.isInteger(n) || n <= 0)) {
    bledy.push("SELLASIST_STATUSY_BRAK — oczekuję numerów statusów po przecinku, np. 12.");
  }
  for (const [klucz, h] of [["SELLASIST_BRAK_GODZINA", s.brakGodzina],
    ["SELLASIST_BRAK_GODZINA_INPOST", s.brakGodzinaInpost]] as const) {
    if (!Number.isInteger(h) || h < 0 || h > 23) bledy.push(`${klucz}=${h} — oczekuję pełnej godziny od 0 do 23, np. 12.`);
  }

  /* Magazyn skutku rozstrzyga, którym trybem idzie dokument. Dwa te same id
     znaczą, że dostawa i kontener trafiają do tej samej zakładki — a to wygląda
     jak „brakuje dostaw", nie jak błąd konfiguracji. Reguła istniała dotąd
     wyłącznie jako test (config.test.ts); tu pracuje na produkcji. */
  const mag = [c.magId.MAG, c.magId.MGP, c.magId.ZWROTY];
  if (new Set(mag).size !== 3) {
    bledy.push(
      `MAG_ID_MAG/_MGP/_ZWROTY muszą być różne, są [${mag.join(", ")}] — ` +
        "sprawdź SELECT mag_Id, mag_Symbol, mag_Nazwa FROM sl_Magazyn (DEPLOY §6).",
    );
  }

  /* Puste dane logowania przechodziły przez start i wywalały się dopiero przy
     pierwszym zapytaniu — czyli po tym, jak instalator uznał, że skończył. */
  if (c.sgtMode === "mssql") {
    const brak = (["database", "user", "password"] as const).filter((k) => !c.mssql[k]);
    if (brak.length) {
      bledy.push(
        `SGT_MODE=mssql wymaga ${brak.map((k) => "MSSQL_" + k.toUpperCase()).join(", ")} — ` +
          "bez tego nie ma połączenia z bazą Subiekta.",
      );
    }
  }

  /* W demo MM obsługuje DevSferaAdapter w workerze Node. Włączony przełącznik
     kazałby Node'owi omijać zadania mm, których nikt inny tu nie wykona —
     wisiałyby w pending na zawsze, bez objawu poza rosnącą kolejką. */
  if (c.sferaWorker && c.sgtMode === "seeded") {
    bledy.push(
      "SFERA_WORKER=1 wymaga SGT_MODE=mssql — w trybie seeded dokumenty MM " +
        "wykonuje worker Node i zadania mm nie miałyby wykonawcy.",
    );
  }

  /* ZW wystawia wyłącznie worker Sfery (C#). Bez niego zadania `zw` wisiałyby
     w kolejce, a zwrot w DO KOREKTY czekałby na numer, który nie przyjdzie. */
  if (c.sferaZw && !c.sferaWorker) {
    bledy.push(
      "SFERA_ZW=1 wymaga SFERA_WORKER=1 — automatyczny ZW wystawia worker Sfery " +
        "(wertis-sfera), a bez niego zadania zw nie miałyby wykonawcy.",
    );
  }
  if (c.sferaZw && c.twIdPrzesylka <= 0) {
    bledy.push(
      "SFERA_ZW=1 wymaga TW_ID_PRZESYLKA — numeru kartoteki przesyłki z paragonów " +
        "Allegro. Ustalisz go w SSMS: SELECT tw_Id FROM tw__Towar WHERE tw_Symbol = 'PRZESYŁKA'.",
    );
  }

  /* Copilot (etap F). BRAK KLUCZA NIE JEST BŁĘDEM KONFIGURACJI — stoi w
     `ostrzezeniaKonfiguracji()` niżej, bo każda pozycja tej listy wywraca
     start (§14.5). */
  /* Model spoza rodziny `claude-` to niemal na pewno wklejka nie w to pole.
     Wartość przez maskę, bo to pole sąsiaduje z kluczem w wertis.env.example. */
  if (c.copilot.model && !c.copilot.model.startsWith("claude-")) {
    bledy.push(
      `COPILOT_MODEL=${bezpiecznaWartosc(c.copilot.model)} — nazwa modelu Anthropic ` +
        "zaczyna się od „claude-" + "\u201d (np. claude-opus-5).",
    );
  }
  /* Ta sama bramka dla modelu klasyfikacji — to drugie pole obok klucza
     w wertis.env.example, więc i tu wklejka jest kwestią czasu. Zdanie
     odzywa się tylko wtedy, gdy pole różni się od `COPILOT_MODEL`: przy
     wartości odziedziczonej jedno zdanie o `COPILOT_MODEL` wystarczy. */
  if (c.copilot.modelKlasyfikacji && c.copilot.modelKlasyfikacji !== c.copilot.model
    && !c.copilot.modelKlasyfikacji.startsWith("claude-")) {
    bledy.push(
      `COPILOT_MODEL_KLASYFIKACJA=${bezpiecznaWartosc(c.copilot.modelKlasyfikacji)} — nazwa ` +
        "modelu Anthropic zaczyna się od „claude-" + "\u201d (np. claude-sonnet-5).",
    );
  }

  /* Zdjęcia kartotek. Każda z tych pomyłek daje ten sam objaw — pusty slot na
     karcie towaru — i żadna nie prowadzi do przyczyny, bo brak zdjęcia wygląda
     dokładnie tak samo jak zła nazwa kolumny. */
  if (!["", "blob", "plik"].includes(c.zdjecia.zrodlo)) {
    bledy.push(
      `ZDJECIA_ZRODLO=${bezpiecznaWartosc(c.zdjecia.zrodlo)} — dozwolone: puste (bez zdjęć), blob, plik.`,
    );
  }
  if (c.zdjecia.zrodlo === "blob") {
    if (!c.zdjecia.kolumna) {
      bledy.push(
        "ZDJECIA_ZRODLO=blob wymaga ZDJECIA_KOLUMNA — nazwę ustala się na własnej " +
          "bazie zapytaniami z docs/subiekt-gt-struktura.md.",
      );
    }
    if (c.sgtMode === "seeded") {
      bledy.push(
        "ZDJECIA_ZRODLO=blob wymaga SGT_MODE=mssql — w trybie demo nie ma bazy " +
          "Subiekta, z której dałoby się zdjęcia wziąć.",
      );
    }
    /* Osobna tabela znaczy klucz OBCY: `tw_ZdjecieTw.zd_IdTowar` jest ten sam
       dla wszystkich zdjęć jednego towaru, więc jako ostatnie kryterium
       porządku nie rozstrzyga NICZEGO. Bez kolumny kolejności (dla tej tabeli
       `zd_Id`) baza zwracałaby raz jedno zdjęcie, raz drugie — a objawem nie
       byłby błąd, tylko ETag skaczący przy każdym odczycie i kolektory
       ściągające obraz w kółko. */
    if (c.zdjecia.tabela && !c.zdjecia.kolumnaKolejnosc) {
      bledy.push(
        `ZDJECIA_TABELA=${c.zdjecia.tabela} wymaga ZDJECIA_KOLUMNA_KOLEJNOSC — ` +
          "w osobnej tabeli klucz jest obcy i nie rozstrzyga, które zdjęcie wziąć " +
          "(dla tw_ZdjecieTw ustaw zd_Id).",
      );
    }
  }
  if (c.zdjecia.zrodlo === "plik" && !c.zdjecia.katalog) {
    bledy.push("ZDJECIA_ZRODLO=plik wymaga ZDJECIA_KATALOG — katalogu ze zdjęciami.");
  }
  /* Zapis zdjęcia do Subiekta. Objaw pomyłki byłby tu gorszy niż
     pusty slot: magazynier robi zdjęcie, widzi je na karcie — bo leży w bazie
     WERTIS — a do kartoteki nic nie wchodzi, bo zadanie ląduje w błędzie.
     Praca wygląda na wykonaną i nikt nie sprawdza kolejki. Dlatego niepełna
     konfiguracja zatrzymuje start, zamiast czekać na pierwsze zadanie. */
  bledy.push(...bledyPolWymiarow(c.wymiary));

  if (!["", "wertis", "subiekt"].includes(c.zdjecia.dodawanie)) {
    bledy.push(
      `ZDJECIA_DODAWANIE=${bezpiecznaWartosc(c.zdjecia.dodawanie)} — dozwolone: ` +
        "puste (bez dodawania), wertis, subiekt.",
    );
  }
  if (c.zdjecia.dodawanie === "subiekt") {
    if (c.zdjecia.zrodlo !== "blob") {
      /* Zdanie kończy się DROGĄ WYJŚCIA, nie samą diagnozą. Ten błąd czyta się
         z logu usługi, która właśnie nie wstała — najczęściej rano, pod presją,
         na cudzej maszynie. „Czego brakuje" bez „co wpisać zamiast" zostawia
         człowieka przy zgaszonym API. */
      bledy.push(
        "ZDJECIA_DODAWANIE=subiekt wymaga ZDJECIA_ZRODLO=blob — dopisujemy wiersz do tej " +
          "samej tabeli, z której czytamy, a przy źródle plikowym nie ma jej gdzie szukać. " +
          "Nie masz włączonego odczytu zdjęć? Wpisz ZDJECIA_DODAWANIE=wertis — zdjęcia " +
          "będą działać na kolektorze, tylko nie wejdą do kartoteki.",
      );
    }
    if (c.sgtMode === "seeded") {
      bledy.push(
        "ZDJECIA_DODAWANIE=subiekt wymaga SGT_MODE=mssql — w trybie demo nie ma bazy " +
          "Subiekta, do której dałoby się zdjęcie dopisać. Zostaw ZDJECIA_DODAWANIE=wertis.",
      );
    }
    if (!c.zdjecia.tabela) {
      bledy.push(
        "ZDJECIA_DODAWANIE=subiekt wymaga ZDJECIA_TABELA — INSERT musi nazwać tabelę wprost " +
          "(dla tej bazy tw_ZdjecieTw). Zapis do samej kartoteki tw__Towar nie wchodzi w grę.",
      );
    }
    if (!c.zdjecia.kolumnaKlucza) {
      bledy.push(
        "ZDJECIA_DODAWANIE=subiekt wymaga ZDJECIA_KOLUMNA_KLUCZA — bez niej wiersz nie wskaże kartoteki.",
      );
    }
    /* Bez kolumny „główne" pierwszy dopisany wiersz nigdy nie byłby zdjęciem
       głównym, a odczyt bierze WŁAŚNIE główne. Zdjęcie wchodziłoby do Subiekta
       i nie pokazywało się ani tam, ani na karcie po zsynchronizowaniu. */
    if (!c.zdjecia.kolumnaGlowne) {
      bledy.push(
        "ZDJECIA_DODAWANIE=subiekt wymaga ZDJECIA_KOLUMNA_GLOWNE — nowe zdjęcie kartoteki " +
          "bez zdjęć musi stać się głównym, inaczej odczyt go nie znajdzie.",
      );
    }
  }
  if (c.tlo.url && !/^https?:\/\//.test(c.tlo.url)) {
    bledy.push(
      `TLO_URL=${bezpiecznaWartosc(c.tlo.url)} — ma być adresem http(s), np. http://127.0.0.1:8791.`,
    );
  }
  // Wzorce adresów przychodzą z env; zły regex wysypuje każdy skan, nie start.
  for (const p of c.locPatterns) {
    try {
      new RegExp(p);
    } catch {
      bledy.push(`Wzorzec lokalizacji "${p}" nie jest poprawnym wyrażeniem regularnym.`);
    }
  }

  /* Zwroty Allegro. Client_id bez sekretu przechodziłby start i wywalał się
     dopiero przy parowaniu — czyli w chwili, gdy ktoś przy panelu czeka na
     kod. Objaw („nie da się połączyć konta") nie prowadzi do przyczyny. */
  if (c.allegro.clientId && !c.allegro.clientSecret) {
    bledy.push(
      "ALLEGRO_CLIENT_ID bez ALLEGRO_CLIENT_SECRET — oba wydaje rejestracja " +
        "aplikacji na developer.allegro.pl (typ „urządzenie”). Uzupełnij wertis.env.",
    );
  }
  if (!["", "dev", "http"].includes(c.allegro.mode)) {
    bledy.push(
      `ALLEGRO_MODE=${bezpiecznaWartosc(c.allegro.mode)} — dozwolone: puste (wg SGT_MODE), dev, http.`,
    );
  }
  /* Tryb http bez poświadczeń aplikacji nie ma jak zapytać o cokolwiek —
     a wymuszony jawnie znaczy, że ktoś liczy na prawdziwe API. */
  if (c.allegro.mode === "http" && !c.allegro.clientId) {
    bledy.push("ALLEGRO_MODE=http wymaga ALLEGRO_CLIENT_ID i ALLEGRO_CLIENT_SECRET.");
  }
  /* Ustawienie zdjęte. Ciche zignorowanie byłoby gorsze niż błąd:
     kto je zostawił, ten liczy, że działa, a zwroty milczałyby wtedy inaczej,
     niż każe wpis w `wertis.env`. */
  if ((process.env.ALLEGRO_ZWROTY_DNI_WSTECZ ?? "") !== "") {
    bledy.push(
      "ALLEGRO_ZWROTY_DNI_WSTECZ zniknęło w 0.152.0 — okno względne zastąpił próg " +
        "bezwzględny ALLEGRO_ZWROTY_OD (data ISO). Usuń stary wpis z wertis.env.",
    );
  }

  return bledy;
}

/**
 * Ostrzeżenia: zdania do dziennika, które NIE zatrzymują startu.
 *
 * Osobna lista, bo „błąd konfiguracji" znaczy tu odmowę startu, a odmowa
 * startu w usłudze NSSM to pętla restartów. Brak klucza
 * Copilota ma dać działający serwer i zdanie na ekranie zamiast przycisku.
 */
export function ostrzezeniaKonfiguracji(c: Config = config): string[] {
  const ostrzezenia: string[] = [];
  if (c.copilot.mode === "anthropic" && !c.copilot.klucz) {
    ostrzezenia.push(
      "COPILOT_MODE=anthropic bez ANTHROPIC_API_KEY — Copilot będzie wyłączony, " +
        "a przycisk w panelu powie o tym wprost. Serwer działa dalej.",
    );
  }
  if (c.copilot.wycofane.length) {
    ostrzezenia.push(
      `${c.copilot.wycofane.join(", ")} w wertis.env nic już nie robi — dostawcę rozpoznawania wybiera ` +
        "sam TYPESAFE_API_KEY. Wpis można usunąć. Serwer działa dalej.",
    );
  }
  const brakPim = ([["PIM_URL", c.pim.url], ["PIM_USER_ID", c.pim.userId], ["PIM_PIN", c.pim.pin]] as const)
    .filter(([, w]) => !w).map(([k]) => k);
  if (brakPim.length === 1 || brakPim.length === 2) {
    ostrzezenia.push(`Baza PIM wyłączona: brak ${brakPim.join(" i ")}. Szkice powstają bez niej. Serwer działa dalej.`);
  }
  /* Połowa pary Sellasist zostawia integrację wyłączoną (`sellasistWlaczony`
     wymaga obu). Mówimy o tym przy starcie, bo biuro czekałoby na numery. */
  if (Boolean(c.sellasist.konto) !== Boolean(c.sellasist.apiKey)) {
    ostrzezenia.push(
      `Sellasist wyłączony: brak ${c.sellasist.konto ? "SELLASIST_API_KEY" : "SELLASIST_KONTO"}. ` +
        "Integracja ruszy po wpisaniu obu. Serwer działa dalej.",
    );
  }
  return ostrzezenia;
}

const bledy = bledyKonfiguracji();
if (bledy.length) {
  throw new Error("Błędna konfiguracja:\n  - " + bledy.join("\n  - "));
}
for (const o of ostrzezeniaKonfiguracji()) console.warn(`[konfiguracja] ${o}`);

export type Config = typeof config;

/**
 * Okno aktualizacji „od-do" w pełnych godzinach czasu magazynu. `23-2` przechodzi
 * przez północ; `od == do` odrzucamy, bo nie wiadomo, czy znaczy zero, czy dobę.
 */
export function oknoAktualizacji(tekst: string): { od: number; do: number } | null {
  const m = /^\s*(\d{1,2})\s*-\s*(\d{1,2})\s*$/.exec(tekst);
  if (!m) return null;
  const od = Number(m[1]), doG = Number(m[2]);
  if (od > 23 || doG > 24 || od === doG % 24) return null;
  return { od, do: doG };
}

/**
 * Okno szkiców przed pracą: ten sam zapis co okno aktualizacji, ale BEZ
 * przejścia przez północ. Limit poranka liczy się po dacie lokalnej, więc
 * okno rozcięte północą miałoby dwa limity na jeden poranek.
 */
export function oknoPrzedPraca(tekst: string): { od: number; do: number } | null {
  const o = oknoAktualizacji(tekst);
  return o && o.od < o.do ? o : null;
}
