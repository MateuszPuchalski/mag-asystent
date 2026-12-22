/* ── Rejestr kluczy wertis.env ─────────────────────────────────────
   Lista WSZYSTKIEGO, co trzy programy czytają z `wertis.env`: serwer, worker
   Sfery i usługa tła. Do tego wydania jedynym spisem był `wertis.env.example`
   (561 linii), a pytanie „na czym ten serwer faktycznie chodzi" wymagało
   pulpitu zdalnego i edytora tekstu na maszynie z Subiektem.

   Rejestr robi trzy rzeczy, których plik przykładowy nie umie:
   1. panel pokazuje z niego stan konfiguracji, grupami, bez sekretów;
   2. klucz w `wertis.env`, którego nikt nie czyta, zgłasza się w zdrowiu —
      literówka w nazwie była dotąd cicha i kończyła się wartością domyślną;
   3. dzieli klucze na tych, kto je ustawia (`kto`), co jest podstawą pod
      edycję z panelu i pod cięcie pokręteł, których nikt nie powinien ruszać.

   LISTĘ PILNUJE TEST (`konfiguracja-rejestr.test.ts`), nie pamięć. Czyta
   źródła wszystkich trzech programów i porównuje z `czyta` w obie strony,
   tak jak rejestr zdarzeń pilnuje `logEvent`.

   Domyślnych wartości tu NIE MA, celowo. Stoją w `config.ts` i w kodzie C#,
   a druga kopia stu kilkudziesięciu liczb rozjechałaby się przy pierwszej
   zmianie. Wartość domyślną, która OBOWIĄZUJE, panel dostaje od
   `konfiguracja-obowiazuje.ts` (0.543.0): ten czyta ją z gotowego `config`,
   więc nie powstaje druga kopia liczby.                                      */

export type Grupa =
  | "subiekt" | "magazyn" | "allegro" | "zwroty" | "sellasist" | "pim" | "copilot"
  | "agent" | "zdjecia" | "sfera" | "tlo" | "serwer";

export const NAZWY_GRUP: Record<Grupa, string> = {
  subiekt: "Połączenie z Subiektem",
  magazyn: "Magazyny i dokumenty",
  allegro: "Allegro",
  zwroty: "Zwroty i reklamacje",
  sellasist: "Sellasist",
  pim: "Baza PIM",
  copilot: "Copilot",
  agent: "Agent obsługi",
  zdjecia: "Zdjęcia",
  sfera: "Worker Sfery",
  tlo: "Usuwanie tła",
  serwer: "Serwer i kopie",
};

/**
 * Kto ustawia klucz. Rozstrzyga, co panel pokaże na wierzchu, a co schowa.
 *
 * - `instalator` — wpisuje go kreator; ręczna zmiana zwykle znaczy pomyłkę.
 * - `wlasciciel` — decyzja biznesowa, zmieniana świadomie i rzadko.
 * - `zaawansowane` — pokrętło techniczne z dobrą wartością domyślną.
 * - `dev` — wyłącznie rozwój i testy; na produkcji puste.
 */
export type Kto = "instalator" | "wlasciciel" | "zaawansowane" | "dev";

export type Program = "serwer" | "sfera" | "tlo";

/**
 * Jak panel ma edytować klucz. Brak pola = klucz zmienia się
 * wyłącznie w pliku albo instalatorem.
 *
 * Pole mają TYLKO decyzje właściciela czytane przez sam serwer. Klucze
 * instalatora zostają przy instalatorze, bo pomyłka w nich odcina bazę.
 * Klucze workerów C# odpadają, bo serwer nie umie zrestartować ich usług.
 * Trzy decyzje właściciela też zostają w pliku, każda z własnego powodu:
 * `MAG_ID_ODP` i `MAG_ID_SERWIS` wystawiają dokumenty na wskazany magazyn,
 * `TW_ID_PRZESYLKA` steruje pozycją ZW, a `ZDJECIA_DODAWANIE=subiekt`
 * wymaga GRANT-u, który nadaje instalator. Pilnuje tego test.
 */
export interface Edycja {
  rodzaj: "tekst" | "liczba" | "data" | "wybor";
  /** Dozwolone wartości przy `wybor`. */
  opcje?: readonly string[];
}

export interface Klucz {
  klucz: string;
  grupa: Grupa;
  kto: Kto;
  /** Jedno zdanie po polsku: co ustawia. Pełny opis — `wertis.env.example`. */
  opis: string;
  /** Wartość NIGDY nie wychodzi z serwera; panel widzi tylko „ustawione". */
  tajny?: true;
  /** Które programy go czytają. Brak pola = sam serwer. */
  czyta?: readonly Program[];
  edycja?: Edycja;
  /**
   * Nazwa po polsku, pod którą panel pokazuje decyzję właściciela.
   * Klucz z pliku zostaje w dymku: szuka się go przy awarii, nie co dzień.
   * Wymagana przy `kto: "wlasciciel"` — pilnuje tego test.
   */
  nazwa?: string;
  /** Odmiana jednostki liczby dla 1, 2–4 i 5+, np. dzień / dni / dni. */
  jednostka?: readonly [string, string, string];
  /**
   * Słowa zamiast wartości z pliku, np. `"0"` → „wyłączony". Rodzaj
   * gramatyczny idzie za nazwą, więc słowa stoją przy kluczu, nie w panelu.
   */
  wartosci?: Readonly<Record<string, string>>;
}

const TEKST: Edycja = { rodzaj: "tekst" };
const LICZBA: Edycja = { rodzaj: "liczba" };
const DATA: Edycja = { rodzaj: "data" };
const PRZELACZNIK: Edycja = { rodzaj: "wybor", opcje: ["0", "1"] };

const S = ["serwer", "sfera"] as const;

const WL_Y = { "0": "wyłączony", "1": "włączony" } as const;
const WL_E = { "0": "wyłączone", "1": "włączone" } as const;
const NA_GODZINE = ["na godzinę", "na godzinę", "na godzinę"] as const;

export const KLUCZE: readonly Klucz[] = [
  // ── Połączenie z Subiektem ────────────────────────────────────────────────
  { klucz: "SGT_MODE", grupa: "subiekt", kto: "instalator", czyta: S,
    opis: "mssql = prawdziwa baza Subiekta, seeded = dane demo bez kontaktu z Subiektem." },
  { klucz: "MSSQL_SERVER", grupa: "subiekt", kto: "instalator", czyta: S,
    opis: "Adres SQL Servera z bazą Subiekta." },
  { klucz: "MSSQL_INSTANCE", grupa: "subiekt", kto: "instalator", czyta: S,
    opis: "Instancja nazwana SQL Servera, zwykle INSERTGT." },
  { klucz: "MSSQL_PORT", grupa: "subiekt", kto: "instalator", czyta: S,
    opis: "Port TCP; gdy ustawiony, ma pierwszeństwo przed instancją nazwaną." },
  { klucz: "MSSQL_DATABASE", grupa: "subiekt", kto: "instalator", czyta: S,
    opis: "Baza podmiotu, czyli nazwa firmy w oknie wyboru podmiotu Subiekta." },
  { klucz: "MSSQL_USER", grupa: "subiekt", kto: "instalator",
    opis: "Login SQL aplikacji o minimalnych uprawnieniach, zwykle wertis." },
  { klucz: "MSSQL_PASSWORD", grupa: "subiekt", kto: "instalator", tajny: true,
    opis: "Hasło loginu SQL aplikacji; losuje je instalator." },
  { klucz: "MSSQL_ENCRYPT", grupa: "subiekt", kto: "zaawansowane",
    opis: "1 = szyfrowane połączenie z SQL Serverem." },
  { klucz: "MSSQL_TRUST_CERT", grupa: "subiekt", kto: "zaawansowane",
    opis: "0 = wymagaj zaufanego certyfikatu SQL Servera." },
  { klucz: "MSSQL_LOC_COLUMN", grupa: "subiekt", kto: "instalator",
    opis: "Pole własne kartoteki (tw_Pole1–8), które trzyma lokalizację." },
  { klucz: "WYMIARY_POLE_DLUGOSC", grupa: "subiekt", kto: "instalator",
    opis: "Kolumna pola własnego (pwd_Tekst01–10) z długością w cm; puste = zakładka Wymiary wyłączona." },
  { klucz: "WYMIARY_POLE_SZEROKOSC", grupa: "subiekt", kto: "instalator",
    opis: "Kolumna pola własnego (pwd_Tekst01–10) z szerokością w cm." },
  { klucz: "WYMIARY_POLE_WYSOKOSC", grupa: "subiekt", kto: "instalator",
    opis: "Kolumna pola własnego (pwd_Tekst01–10) z wysokością w cm." },
  { klucz: "MSSQL_ZD_ZREAL_COLUMN", grupa: "subiekt", kto: "instalator",
    opis: "Kolumna ilości już odebranej z zamówienia; puste, gdy baza jej nie ma." },
  { klucz: "MSSQL_ZD_TERMIN_COLUMN", grupa: "subiekt", kto: "zaawansowane",
    opis: "Kolumna terminu realizacji zamówienia; puste = zamówienia bez terminu." },
  { klucz: "MSSQL_SYNC_MS", grupa: "subiekt", kto: "zaawansowane",
    opis: "Co ile milisekund odświeżać kopię danych Subiekta." },
  { klucz: "MSSQL_REQUEST_TIMEOUT_MS", grupa: "subiekt", kto: "zaawansowane",
    opis: "Limit czasu jednego zapytania do bazy Subiekta w milisekundach." },
  { klucz: "MSSQL_SPRZEDAZ_NR_ORYG_COLUMN", grupa: "subiekt", kto: "zaawansowane",
    opis: "Kolumna numeru obcego na sprzedaży, do wiązania zwrotów." },
  { klucz: "MSSQL_KOREKTA_COLUMN", grupa: "subiekt", kto: "zaawansowane",
    opis: "Kolumna dokumentu korygowanego; puste wyłącza automat numerów korekt." },

  // ── Magazyny i dokumenty ──────────────────────────────────────────────────
  { klucz: "MAG_ID_MAG", grupa: "magazyn", kto: "instalator", opis: "mag_Id magazynu głównego." },
  { klucz: "MAG_ID_MGP", grupa: "magazyn", kto: "instalator", opis: "mag_Id strefy przyjęć." },
  { klucz: "MAG_ID_ZWROTY", grupa: "magazyn", kto: "instalator", opis: "mag_Id magazynu zwrotów." },
  { klucz: "MAG_ID_ODP", grupa: "magazyn", kto: "wlasciciel",
    nazwa: "Magazyn odpadu", wartosci: { "0": "wyłączony" },
    opis: "Numer magazynu w Subiekcie dla towaru do utylizacji; 0 wyłącza." },
  { klucz: "MAG_ID_SERWIS", grupa: "magazyn", kto: "wlasciciel",
    nazwa: "Magazyn serwisowy", wartosci: { "0": "wyłączony" },
    opis: "Numer magazynu w Subiekcie dla braków w dostawie; 0 wyłącza." },
  { klucz: "DOK_TYPY_DOSTAW", grupa: "magazyn", kto: "wlasciciel", edycja: TEKST,
    nazwa: "Dokumenty dostaw", wartosci: { "1": "sama FZ", "1,10": "FZ i PZ" },
    opis: "Kody dokumentów dostaw do rozkładania: 1 = sama FZ, 1,10 = FZ i PZ." },
  { klucz: "POZYCJE_NIE_TOWAROWE", grupa: "magazyn", kto: "wlasciciel", edycja: TEKST,
    nazwa: "Pozycje, które nie są towarem", wartosci: { "": "brak" },
    opis: "Symbole pozycji, które nie są towarem, np. PRZESYŁKA; puste wyłącza." },
  { klucz: "TW_ID_PRZESYLKA", grupa: "magazyn", kto: "wlasciciel",
    nazwa: "Kartoteka PRZESYŁKA", wartosci: { "0": "nieustawiona" },
    opis: "tw_Id kartoteki PRZESYŁKA z paragonów Allegro; wymagane przy SFERA_ZW=1." },
  { klucz: "ALLOW_MANUAL_LOC", grupa: "magazyn", kto: "wlasciciel", edycja: PRZELACZNIK,
    nazwa: "Lokalizacja z klawiatury", wartosci: { "0": "zabroniona", "1": "dozwolona" },
    opis: "Czy kolektor pozwala wpisać lokalizację zamiast ją zeskanować." },
  { klucz: "POMIAR_PRZY_DOSTAWIE", grupa: "magazyn", kto: "wlasciciel", edycja: PRZELACZNIK,
    nazwa: "Pomiar przy rozkładaniu dostawy", wartosci: { "0": "dobrowolny", "1": "obowiązkowy" },
    opis: "Czy kolektor wymaga wagi i wymiarów, zanim towar bez nich trafi na półkę." },
  { klucz: "DOK_TYPY_KOREKT", grupa: "magazyn", kto: "zaawansowane",
    opis: "Kody dokumentów oddających towar na stan po zwrocie." },
  { klucz: "DOK_STATUS_ZD_OTWARTE", grupa: "magazyn", kto: "zaawansowane",
    opis: "Statusy zamówień do dostawcy uznawane za otwarte." },
  { klucz: "DOK_DNI_WSTECZ", grupa: "magazyn", kto: "zaawansowane",
    opis: "Ile dni wstecz importować dostawy." },
  { klucz: "DOK_SPRZEDAZ_DNI_WSTECZ", grupa: "magazyn", kto: "zaawansowane",
    opis: "Ile dni wstecz importować sprzedaż: do zwrotów, paragonu reklamacji i sprzedaży w przekroju towaru." },
  { klucz: "MM_ZWROTY_DNI_WSTECZ", grupa: "magazyn", kto: "zaawansowane",
    opis: "Ile dni wstecz czytać przesunięcia MM na regał zwrotów." },
  { klucz: "LOC_FIELD_LIMIT", grupa: "magazyn", kto: "zaawansowane",
    opis: "Długość pola lokalizacji w Subiekcie, w znakach." },
  { klucz: "LOC_FORMAT_STANDARD", grupa: "magazyn", kto: "zaawansowane",
    opis: "Wzorzec kodu półki." },
  { klucz: "LOC_FORMAT_PALLET", grupa: "magazyn", kto: "zaawansowane",
    opis: "Wzorzec kodu miejsca paletowego." },
  { klucz: "LOC_STRICT", grupa: "magazyn", kto: "zaawansowane",
    opis: "0 wyłącza twarde sprawdzanie wzorca lokalizacji." },

  // ── Allegro ───────────────────────────────────────────────────────────────
  { klucz: "ALLEGRO_CLIENT_ID", grupa: "allegro", kto: "wlasciciel", edycja: TEKST,
    nazwa: "Aplikacja Allegro", wartosci: { "": "brak — integracja wyłączona" },
    opis: "Client ID aplikacji z developer.allegro.pl; puste wyłącza integrację." },
  { klucz: "ALLEGRO_CLIENT_SECRET", grupa: "allegro", kto: "wlasciciel", edycja: TEKST, tajny: true,
    nazwa: "Sekret aplikacji Allegro",
    opis: "Client secret tej samej aplikacji." },
  { klucz: "ALLEGRO_USER_AGENT", grupa: "allegro", kto: "wlasciciel", edycja: TEKST,
    nazwa: "Podpis aplikacji (User-Agent)", wartosci: { "": "brak" },
    opis: "Nagłówek User-Agent wygenerowany na developer.allegro.pl." },
  { klucz: "ALLEGRO_INBOX_OD", grupa: "allegro", kto: "wlasciciel", edycja: DATA,
    nazwa: "Skrzynka od",
    opis: "Od kiedy skrzynka widzi rozmowy." },
  { klucz: "ALLEGRO_SELLER_ID", grupa: "allegro", kto: "zaawansowane",
    opis: "Numer sprzedawcy w linkach do Centrum Sprzedaży." },
  { klucz: "ALLEGRO_SANDBOX", grupa: "allegro", kto: "dev",
    opis: "1 = środowisko testowe Allegro." },
  { klucz: "ALLEGRO_MODE", grupa: "allegro", kto: "dev",
    opis: "Wymusza dane fikcyjne (dev) albo prawdziwe API (http); puste = z SGT_MODE." },
  { klucz: "ALLEGRO_AUTH_URL", grupa: "allegro", kto: "zaawansowane",
    opis: "Host autoryzacji Allegro." },
  { klucz: "ALLEGRO_API_URL", grupa: "allegro", kto: "zaawansowane",
    opis: "Host API Allegro." },
  { klucz: "ALLEGRO_WATKI_BETA", grupa: "allegro", kto: "zaawansowane",
    opis: "0 wyłącza beta.v1 skrzynki: listę z Problemami z zakupem i strukturę wątku." },
  { klucz: "ALLEGRO_INBOX_SYNC_MS", grupa: "allegro", kto: "zaawansowane",
    opis: "Takt skrzynki w milisekundach; 0 wyłącza." },
  { klucz: "ALLEGRO_OFERTY_SYNC_MS", grupa: "allegro", kto: "zaawansowane",
    opis: "Takt uzupełniania ofert do rozmów w milisekundach; 0 wyłącza." },
  { klucz: "ALLEGRO_ZAMOWIENIA_SYNC_MS", grupa: "allegro", kto: "zaawansowane",
    opis: "Takt uzupełniania zamówień w milisekundach; 0 wyłącza." },
  { klucz: "ALLEGRO_PANEL_OFERTA", grupa: "allegro", kto: "zaawansowane",
    opis: "Wzorzec adresu oferty; {id} zastępuje numer." },
  { klucz: "ALLEGRO_PANEL_ZAMOWIENIE", grupa: "allegro", kto: "zaawansowane",
    opis: "Wzorzec adresu zamówienia w panelu sprzedawcy." },
  { klucz: "ALLEGRO_PANEL_ZWROT", grupa: "allegro", kto: "zaawansowane",
    opis: "Wzorzec adresu zwrotu w Centrum Sprzedaży." },
  { klucz: "ALLEGRO_PANEL_REKLAMACJA", grupa: "allegro", kto: "zaawansowane",
    opis: "Wzorzec adresu reklamacji w Centrum Sprzedaży." },

  // ── Zwroty i reklamacje ───────────────────────────────────────────────────
  { klucz: "ALLEGRO_ZWROTY_OD", grupa: "zwroty", kto: "wlasciciel", edycja: DATA,
    nazwa: "Zwroty od",
    opis: "Od kiedy pobierane są zwroty." },
  { klucz: "REKLAMACJE_OD", grupa: "zwroty", kto: "wlasciciel", edycja: DATA,
    nazwa: "Reklamacje od",
    opis: "Od kiedy kolejka reklamacji pokazuje sprawy; puste = bez progu." },
  { klucz: "ZWROT_ROZLICZONE_OD", grupa: "zwroty", kto: "wlasciciel", edycja: DATA,
    nazwa: "Rekoncyliacja zwrotów od",
    opis: "Od kiedy rekoncyliacja zgłasza zwrot rozliczony poza aplikacją." },
  { klucz: "ZWROT_TERMIN_DNI", grupa: "zwroty", kto: "wlasciciel", edycja: LICZBA,
    nazwa: "Termin na zwrot", jednostka: ["dzień", "dni", "dni"],
    opis: "Dni na obsłużenie zwrotu od doręczenia paczki (regulamin Allegro)." },
  { klucz: "ZWROT_WYGASA_DNI", grupa: "zwroty", kto: "wlasciciel", edycja: LICZBA,
    nazwa: "Zwrot bez decyzji wygasa po", jednostka: ["dniu", "dniach", "dniach"],
    opis: "Po ilu dniach zwrot bez decyzji uznaje się za rozliczony." },
  { klucz: "ALLEGRO_ZWROTY_SYNC_MS", grupa: "zwroty", kto: "zaawansowane",
    opis: "Takt synchronizacji zwrotów w milisekundach; 0 wyłącza." },
  { klucz: "ALLEGRO_RABATY_SYNC_MS", grupa: "zwroty", kto: "zaawansowane",
    opis: "Takt wniosków o rabat w milisekundach; 0 wyłącza." },
  { klucz: "PIM_URL", grupa: "pim", kto: "wlasciciel", edycja: TEKST,
    nazwa: "Adres bazy PIM",
    opis: "Adres serwera PIM, np. http://127.0.0.1:8000; puste wyłącza PIM w szkicach." },
  { klucz: "PIM_USER_ID", grupa: "pim", kto: "wlasciciel", edycja: TEKST,
    nazwa: "Numer konta w PIM",
    opis: "Wartość user_id, którą pokazuje konto_ai.py w PIM-ie." },
  { klucz: "PIM_PIN", grupa: "pim", kto: "wlasciciel", edycja: TEKST, tajny: true,
    nazwa: "PIN konta w PIM",
    opis: "PIN, który konto_ai.py pokazuje raz, przy zakładaniu konta." },
  { klucz: "PIM_TIMEOUT_MS", grupa: "pim", kto: "zaawansowane",
    opis: "Ile milisekund czekać na odpowiedź PIM-a." },
  { klucz: "SELLASIST_KONTO", grupa: "sellasist", kto: "wlasciciel", edycja: TEKST,
    nazwa: "Konto Sellasist",
    opis: "Subdomena konta Sellasist; puste wyłącza integrację." },
  { klucz: "SELLASIST_API_KEY", grupa: "sellasist", kto: "wlasciciel", edycja: TEKST, tajny: true,
    nazwa: "Klucz API Sellasist",
    opis: "Klucz z zakładki Integracje > Klucze API w Sellasist." },
  { klucz: "SELLASIST_STATUSY_ZEBRANE", grupa: "sellasist", kto: "wlasciciel", edycja: TEKST,
    nazwa: "Statusy „zebrane” w Sellasist",
    opis: "Numery statusów zamówienia, które znaczą „zebrane”; puste bierze dzień etykiety." },
  { klucz: "SELLASIST_STATUSY_POMYLKA", grupa: "sellasist", kto: "wlasciciel", edycja: TEKST,
    nazwa: "Statusy „pomyłka złapana przy pakowaniu”",
    opis: "Numery statusów, w które wchodzi zamówienie z pomyłką zbierania; puste wyłącza miarę." },
  { klucz: "SELLASIST_STATUSY_BRAK", grupa: "sellasist", kto: "wlasciciel", edycja: TEKST,
    nazwa: "Statusy „brak podczas kompletacji”",
    opis: "Numery statusów, w których magazyn szuka brakującego towaru; puste wyłącza wiersz w „Do zrobienia”." },
  { klucz: "SELLASIST_BRAK_GODZINA", grupa: "sellasist", kto: "wlasciciel", edycja: LICZBA,
    nazwa: "Godzina graniczna braku",
    opis: "Pełna godzina, po której brak przy kurierze innym niż InPost idzie do biura; od 0 do 23." },
  { klucz: "SELLASIST_BRAK_GODZINA_INPOST", grupa: "sellasist", kto: "wlasciciel", edycja: LICZBA,
    nazwa: "Godzina graniczna braku (InPost)",
    opis: "Pełna godzina, po której brak przy wysyłce InPostem idzie do biura; od 0 do 23." },
  { klucz: "SELLASIST_SYNC_MS", grupa: "sellasist", kto: "zaawansowane",
    opis: "Takt lustra zamówień Sellasist w milisekundach; 0 wyłącza." },
  { klucz: "SELLASIST_API_URL", grupa: "sellasist", kto: "dev",
    opis: "Inny adres API Sellasist; tylko do testów." },
  { klucz: "ALLEGRO_DOSYLKI_SYNC_MS", grupa: "zwroty", kto: "zaawansowane",
    opis: "Takt wykrywania i śledzenia dosyłek w milisekundach; 0 wyłącza." },
  { klucz: "ALLEGRO_REKLAMACJE_PACZKI_SYNC_MS", grupa: "zwroty", kto: "zaawansowane",
    opis: "Takt wykrywania i śledzenia paczek odsyłanych w reklamacji w milisekundach; 0 wyłącza." },
  { klucz: "ALLEGRO_REKLAMACJE_SYNC_MS", grupa: "zwroty", kto: "zaawansowane",
    opis: "Takt synchronizacji reklamacji w milisekundach; 0 wyłącza." },
  { klucz: "ALLEGRO_ZWROTY_DNI_WSTECZ", grupa: "zwroty", kto: "zaawansowane",
    opis: "Wycofany w 0.152.0; serwer odmawia startu, dopóki stoi w pliku." },

  // ── Copilot ───────────────────────────────────────────────────────────────
  { klucz: "COPILOT_MODE", grupa: "copilot", kto: "wlasciciel", edycja: { rodzaj: "wybor", opcje: ["off", "anthropic"] },
    nazwa: "Copilot", wartosci: { off: "wyłączony", anthropic: "włączony" },
    opis: "Główny wyłącznik Copilota." },
  { klucz: "ANTHROPIC_API_KEY", grupa: "copilot", kto: "wlasciciel", edycja: TEKST, tajny: true,
    nazwa: "Klucz API modelu",
    opis: "Klucz API dostawcy modelu." },
  { klucz: "TYPESAFE_API_KEY", grupa: "copilot", kto: "wlasciciel", edycja: TEKST, tajny: true,
    nazwa: "Klucz API Jeva",
    opis: "Klucz TypeSafe. Gdy stoi, wiadomości rozpoznaje Jev; szkice zawsze robi Claude." },
  { klucz: "COPILOT_MODEL", grupa: "copilot", kto: "wlasciciel", edycja: TEKST,
    nazwa: "Model szkiców",
    opis: "Model, który układa szkice odpowiedzi." },
  { klucz: "COPILOT_MODEL_KLASYFIKACJA", grupa: "copilot", kto: "wlasciciel", edycja: TEKST,
    nazwa: "Model rozpoznawania",
    opis: "Model Claude do rozpoznawania wiadomości; puste = ten sam co do szkiców. Przy kluczu TypeSafe rozpoznaje Jev." },
  { klucz: "COPILOT_AUTO_SZKIC", grupa: "copilot", kto: "wlasciciel", edycja: PRZELACZNIK,
    nazwa: "Szkic w tle", wartosci: WL_Y,
    opis: "Szkic sam dla nowego pytania pod ofertą." },
  { klucz: "COPILOT_AUTO_KLASYFIKACJA", grupa: "copilot", kto: "wlasciciel", edycja: PRZELACZNIK,
    nazwa: "Rozpoznanie w tle", wartosci: WL_E,
    opis: "Rozpoznanie każdej nowej wiadomości klienta." },
  { klucz: "COPILOT_SZKIC_PO_ROZPOZNANIU", grupa: "copilot", kto: "wlasciciel", edycja: PRZELACZNIK,
    nazwa: "Szkic po rozpoznaniu", wartosci: WL_Y,
    opis: "Szkic układany zaraz po rozpoznaniu wiadomości." },
  { klucz: "COPILOT_SZKIC_NARZEDZIA", grupa: "copilot", kto: "zaawansowane",
    opis: "0 = szkic nie sięga sam do kartoteki i naszych ofert; domyślnie sięga." },
  { klucz: "COPILOT_ZAPIS_WEJSCIA", grupa: "copilot", kto: "zaawansowane",
    opis: "0 = bez zapisu zamaskowanego wejścia szkicu; domyślnie trzymamy je 90 dni do porównań." },
  { klucz: "COPILOT_AUTO_NA_GODZINE", grupa: "copilot", kto: "wlasciciel", edycja: LICZBA,
    nazwa: "Sufit szkiców w tle", jednostka: NA_GODZINE,
    opis: "Sufit automatycznych szkiców na godzinę; hamulec kosztów." },
  { klucz: "COPILOT_AUTO_KLASYFIKACJA_NA_GODZINE", grupa: "copilot", kto: "wlasciciel", edycja: LICZBA,
    nazwa: "Sufit rozpoznań w tle", jednostka: NA_GODZINE,
    opis: "Sufit automatycznych rozpoznań na godzinę; hamulec kosztów." },
  { klucz: "COPILOT_PRZED_PRACA", grupa: "copilot", kto: "wlasciciel", edycja: PRZELACZNIK,
    nazwa: "Szkice przed pracą", wartosci: WL_E,
    opis: "Przed biurem Copilot rozpoznaje i szkicuje zaległość z własnym limitem, nie z sufitu godzinowego." },
  { klucz: "COPILOT_PRZED_PRACA_OKNO", grupa: "copilot", kto: "wlasciciel", edycja: TEKST,
    nazwa: "Okno szkiców przed pracą",
    opis: "Godziny szkiców przed pracą, czas magazynu, np. 6-8; zwykłe takty Copilota wtedy czekają." },
  { klucz: "COPILOT_PRZED_PRACA_LIMIT", grupa: "copilot", kto: "wlasciciel", edycja: LICZBA,
    nazwa: "Limit poranka", jednostka: ["rozmowa", "rozmowy", "rozmów"],
    opis: "Ile rozmów na jeden poranek: tyle rozpoznań i tyle szkiców; hamulec kosztów poranka." },
  /* Grupa „agent" ma własny ekran (Ustawienia → Agent), więc te klucze
     nie stoją w tabelach kluczy, tylko tam, gdzie się o nich myśli. */
  { klucz: "PRZEPLYW_NA_ZYWO", grupa: "agent", kto: "wlasciciel", edycja: TEKST,
    nazwa: "Odpowiedzi bez człowieka",
    opis: "Kategorie wysyłane bez człowieka: ORDER_STATUS, PRODUCT_QUESTION, PRODUCT_AVAILABILITY, RETURN; puste = nic." },
  { klucz: "PRZEPLYW_NA_ZYWO_NA_GODZINE", grupa: "agent", kto: "wlasciciel", edycja: LICZBA,
    nazwa: "Sufit odpowiedzi bez człowieka", jednostka: NA_GODZINE,
    opis: "Ile odpowiedzi automat wyśle sam w ciągu godziny; hamulec na awarię." },
  { klucz: "AGENT_TRYBY", grupa: "agent", kto: "wlasciciel", edycja: TEKST,
    nazwa: "Kategorie tylko ze szkicem",
    opis: "KATEGORIA=ty po przecinku: automat tylko podsuwa szkic, bez propozycji; brak wpisu = cień." },
  { klucz: "AGENT_WSKAZOWKI", grupa: "agent", kto: "wlasciciel", edycja: TEKST,
    nazwa: "Wskazówki dla agenta",
    opis: "Zdania o stylu, które stoją w każdym szkicu, najwyżej 500 znaków." },
  { klucz: "AGENT_PROPONUJ_TOWAR", grupa: "agent", kto: "wlasciciel", edycja: PRZELACZNIK,
    nazwa: "Propozycja towaru w szkicu", wartosci: WL_E,
    opis: "Czy szkic proponuje pasujący towar z naszej oferty, gdy jest okazja." },
  { klucz: "AGENT_POTRZEBNE", grupa: "agent", kto: "wlasciciel", edycja: PRZELACZNIK,
    nazwa: "Czego brakuje do pewnej odpowiedzi", wartosci: WL_E,
    opis: "Czy szkic wypisuje dane, których mu brakuje, i kto je ma; taki szkic nie wychodzi bez człowieka." },
  { klucz: "WERDYKT_UZNANIE_DO_ZL", grupa: "agent", kto: "wlasciciel", edycja: LICZBA,
    nazwa: "Reklamacja: uznanie do kwoty", jednostka: ["zł", "zł", "zł"],
    opis: "Do tej kwoty automat proponuje uznanie reklamacji bez innego kryterium." },
  { klucz: "WERDYKT_SUFIT_ZL", grupa: "agent", kto: "wlasciciel", edycja: LICZBA,
    nazwa: "Reklamacja: nigdy powyżej", jednostka: ["zł", "zł", "zł"],
    opis: "Powyżej tej kwoty reklamację zawsze rozstrzyga człowiek." },
  { klucz: "WERDYKT_ZNANA_WADA_UZNANYCH", grupa: "agent", kto: "wlasciciel", edycja: LICZBA,
    nazwa: "Znana wada po uznanych", jednostka: ["reklamacji", "reklamacjach", "reklamacjach"],
    opis: "Po tylu uznanych reklamacjach towaru jego usterkę traktujemy jako znaną wadę." },
  { klucz: "COPILOT_MAX_PARTIA", grupa: "copilot", kto: "zaawansowane",
    opis: "Ile rozmów bierze jedno kliknięcie." },
  { klucz: "COPILOT_AUTO_NA_PRZEBIEG", grupa: "copilot", kto: "zaawansowane",
    opis: "Ile szkiców na jeden przebieg taktu." },
  { klucz: "COPILOT_AUTO_KLASYFIKACJA_NA_PRZEBIEG", grupa: "copilot", kto: "zaawansowane",
    opis: "Ile rozpoznań na jeden przebieg taktu." },
  { klucz: "COPILOT_KLASYFIKACJA_OKNO_DNI", grupa: "copilot", kto: "zaawansowane",
    opis: "Z ilu dni wstecz automat bierze wiadomości do rozpoznania." },

  // ── Zdjęcia ───────────────────────────────────────────────────────────────
  { klucz: "ZDJECIA_ZRODLO", grupa: "zdjecia", kto: "instalator",
    opis: "Źródło zdjęć kartotek: blob (tabela Subiekta), plik albo puste (wyłączone)." },
  { klucz: "ZDJECIA_TABELA", grupa: "zdjecia", kto: "instalator", opis: "Tabela zdjęć w bazie Subiekta." },
  { klucz: "ZDJECIA_KOLUMNA_KLUCZA", grupa: "zdjecia", kto: "instalator", opis: "Kolumna z tw_Id towaru." },
  { klucz: "ZDJECIA_KOLUMNA", grupa: "zdjecia", kto: "instalator", opis: "Kolumna z obrazem." },
  { klucz: "ZDJECIA_KOLUMNA_GLOWNE", grupa: "zdjecia", kto: "instalator",
    opis: "Kolumna znacznika zdjęcia głównego." },
  { klucz: "ZDJECIA_KOLUMNA_KOLEJNOSC", grupa: "zdjecia", kto: "instalator",
    opis: "Kolumna kolejności zdjęć." },
  { klucz: "ZDJECIA_KATALOG", grupa: "zdjecia", kto: "instalator",
    opis: "Katalog ze zdjęciami przy źródle plik." },
  { klucz: "ZDJECIA_WZORZEC_PLIKU", grupa: "zdjecia", kto: "instalator",
    opis: "Wzorzec nazwy pliku zdjęcia, np. {symbol}.jpg." },
  { klucz: "ZDJECIA_DODAWANIE", grupa: "zdjecia", kto: "wlasciciel",
    nazwa: "Zdjęcie z kolektora", wartosci: { "": "nie wolno", wertis: "zostaje u nas", subiekt: "u nas i w kartotece Subiekta" },
    opis: "Czy wolno zrobić zdjęcie kartoteki kolektorem i gdzie ono trafia." },
  { klucz: "ZDJECIA_KOLUMNA_CRC", grupa: "zdjecia", kto: "zaawansowane",
    opis: "Kolumna sumy kontrolnej zdjęcia; przy tw_ZdjecieTw domyślnie zd_CRC, jawnie puste = nie wpisujemy." },
  { klucz: "ZDJECIA_MAX_KB", grupa: "zdjecia", kto: "zaawansowane",
    opis: "Największe zdjęcie kartoteki, jakie serwer weźmie." },
  { klucz: "ZDJECIA_UPLOAD_MAX_KB", grupa: "zdjecia", kto: "zaawansowane",
    opis: "Największe zdjęcie przyjmowane z kolektora." },
  { klucz: "ZDJECIA_PODGLAD_MIN", grupa: "zdjecia", kto: "zaawansowane",
    opis: "Ile minut żyje podgląd zdjęcia przed zatwierdzeniem." },

  // ── Worker Sfery ──────────────────────────────────────────────────────────
  { klucz: "SFERA_WORKER", grupa: "sfera", kto: "instalator", czyta: S,
    opis: "1 = dokumenty MM wystawia worker Sfery." },
  { klucz: "SFERA_OPERATOR", grupa: "sfera", kto: "instalator", czyta: ["sfera"],
    opis: "Operator Subiekta, którym worker wystawia dokumenty." },
  { klucz: "SFERA_OPERATOR_HASLO", grupa: "sfera", kto: "instalator", tajny: true, czyta: ["sfera"],
    opis: "Hasło tego operatora." },
  { klucz: "SFERA_ZW", grupa: "sfera", kto: "wlasciciel", edycja: PRZELACZNIK,
    nazwa: "Automatyczny ZW do paragonu", wartosci: WL_Y,
    opis: "Dokument ZW wystawia worker Sfery; wymaga SFERA_WORKER=1." },
  { klucz: "SFERA_ZW_WYDANIE_KAT_ID", grupa: "sfera", kto: "wlasciciel", czyta: ["sfera"],
    nazwa: "Kategoria dokumentu ZW", wartosci: { "0": "domyślna Subiekta" },
    opis: "Kategoria dokumentu ZW; 0 = domyślna Subiekta." },
  { klucz: "SFERA_SQL_LOGIN", grupa: "sfera", kto: "zaawansowane", czyta: ["sfera"],
    opis: "Login SQL Sfery, gdy inny niż konto usługi." },
  { klucz: "SFERA_SQL_HASLO", grupa: "sfera", kto: "zaawansowane", tajny: true, czyta: ["sfera"],
    opis: "Hasło tego loginu." },
  { klucz: "SFERA_PROGID", grupa: "sfera", kto: "zaawansowane", czyta: ["sfera"],
    opis: "Identyfikator COM Sfery." },
  { klucz: "SFERA_PRODUKT", grupa: "sfera", kto: "zaawansowane", czyta: ["sfera"],
    opis: "Produkt InsERT otwierany przez Sferę; 1 = Subiekt." },
  { klucz: "SFERA_AUTENTYKACJA", grupa: "sfera", kto: "zaawansowane", czyta: ["sfera"],
    opis: "Tryb logowania Sfery do SQL Servera." },
  { klucz: "SFERA_TRYB_URUCHOMIENIA", grupa: "sfera", kto: "zaawansowane", czyta: ["sfera"],
    opis: "Tryb uruchomienia Subiekta przez Sferę." },

  // ── Usuwanie tła ──────────────────────────────────────────────────────────
  { klucz: "TLO_URL", grupa: "tlo", kto: "instalator", czyta: ["serwer", "tlo"],
    opis: "Adres usługi wertis-tlo; puste wyłącza usuwanie tła." },
  { klucz: "TLO_TIMEOUT_MS", grupa: "tlo", kto: "zaawansowane",
    opis: "Ile milisekund czekać na wycięcie tła." },
  { klucz: "TLO_MODEL", grupa: "tlo", kto: "zaawansowane", czyta: ["tlo"],
    opis: "Ścieżka pliku modelu ONNX." },
  { klucz: "TLO_BOK", grupa: "tlo", kto: "zaawansowane", czyta: ["tlo"],
    opis: "Dłuższy bok zdjęcia po wycięciu, w pikselach." },

  // ── Serwer i kopie ────────────────────────────────────────────────────────
  { klucz: "PORT", grupa: "serwer", kto: "instalator", opis: "Port API; kolektory łączą się na ten port." },
  { klucz: "SRODOWISKO", grupa: "serwer", kto: "instalator",
    opis: "Etykieta instancji, np. dev; produkcja zostawia puste." },
  { klucz: "KOPIE_KATALOG", grupa: "serwer", kto: "wlasciciel", edycja: TEKST,
    nazwa: "Katalog kopii",
    opis: "Katalog kopii bazy aplikacji; najlepiej na innym dysku." },
  { klucz: "AKTUALIZACJA_AUTO", grupa: "serwer", kto: "wlasciciel",
    edycja: { rodzaj: "wybor", opcje: ["noc", "zaraz", "wylaczona"] },
    nazwa: "Aktualizacja automatyczna", wartosci: { zaraz: "zaraz, gdy nikt nie pracuje", noc: "w oknie nocnym", wylaczona: "wyłączona" },
    opis: "Kiedy serwer sam wgrywa nowe wydanie." },
  { klucz: "AKTUALIZACJA_OKNO", grupa: "serwer", kto: "wlasciciel", edycja: TEKST,
    nazwa: "Okno aktualizacji",
    opis: "Godziny okna aktualizacji automatycznej, czas magazynu, np. 3-5." },
  { klucz: "AKTUALIZACJA_DOJRZALOSC_H", grupa: "serwer", kto: "wlasciciel", edycja: LICZBA,
    nazwa: "Dojrzałość wydania", jednostka: ["godzina", "godziny", "godzin"],
    opis: "Ile godzin wydanie musi mieć, zanim wejdzie samo; produkcja 1, dev 0." },
  { klucz: "AKTUALIZACJA_KANAREK", grupa: "serwer", kto: "wlasciciel", edycja: TEKST,
    nazwa: "Instancja próbna", wartosci: { "": "brak" },
    opis: "Adres instancji dev; produkcja wgrywa tylko wersję, na której ona już pracuje." },
  { klucz: "STREFA_CZASU", grupa: "serwer", kto: "zaawansowane",
    opis: "Strefa czasu magazynu do wyświetlania godzin i okna nocnej kopii." },
  { klucz: "HOST", grupa: "serwer", kto: "zaawansowane", opis: "Adres nasłuchu API." },
  { klucz: "DB_PATH", grupa: "serwer", kto: "zaawansowane", czyta: S,
    opis: "Ścieżka bazy aplikacji; domyślnie server\\data\\wertis.db." },
  { klucz: "WORKER_POLL_MS", grupa: "serwer", kto: "zaawansowane", czyta: S,
    opis: "Co ile milisekund workery pytają o kolejkę zapisów." },
  { klucz: "LOG_LEVEL", grupa: "serwer", kto: "zaawansowane", opis: "Poziom dziennika serwera." },
  { klucz: "WERTIS_ENV_FILE", grupa: "serwer", kto: "zaawansowane", czyta: ["serwer", "sfera", "tlo"],
    opis: "Ścieżka pliku ustawień; działa tylko jako zmienna środowiska." },
  { klucz: "FORCE_SEED", grupa: "serwer", kto: "dev", opis: "Wymusza zasilenie danymi demo." },
  { klucz: "SEED_PRODUCTS", grupa: "serwer", kto: "dev", opis: "Plik kartoteki demo dla npm run seed." },
  { klucz: "ADMIN_HASLO", grupa: "serwer", kto: "dev", tajny: true,
    opis: "Hasło konta demo przy npm run seed; puste = losowe." },
  { klucz: "WORKER_SIM_ERRORS", grupa: "serwer", kto: "dev",
    opis: "1 = worker udaje błędy zapisu; zakazane przy mssql." },
];

const PO_NAZWIE = new Map(KLUCZE.map((k) => [k.klucz, k]));

export function kluczZRejestru(nazwa: string): Klucz | undefined {
  return PO_NAZWIE.get(nazwa);
}

/**
 * Zdanie do `/api/health` o kluczach z pliku, których nie czyta żaden program.
 *
 * Najczęstsza przyczyna to literówka: `ALEGRO_CLIENT_ID` zamiast
 * `ALLEGRO_CLIENT_ID`. Skutkiem była cicha wartość domyślna, a objaw —
 * funkcja „nie działa" — nie prowadził do pliku. Zdanie pada w każdym
 * trybie, bo literówka na demo zostaje literówką po przełączeniu na mssql.
 */
export function problemNieznanychKluczy(kluczePliku: readonly string[], plik: string | null): string | null {
  const obce = kluczePliku.filter((k) => !PO_NAZWIE.has(k));
  if (obce.length === 0) return null;
  return `W ${plik ?? "wertis.env"} ${obce.length === 1 ? "stoi klucz" : "stoją klucze"}, `
    + `których nie czyta żaden program: ${obce.join(", ")}. `
    + "To zwykle literówka w nazwie, a wtedy działa wartość domyślna. "
    + "Popraw nazwę albo usuń wpis; listę kluczy pokazuje panel w ustawieniach.";
}
