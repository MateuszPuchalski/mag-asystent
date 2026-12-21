import {
  type StatusWerdyktu, type Kubelek, type Sygnal, dniDoTerminu, kwotaSprawy, poTerminieDni,
  dniOdZakupu, NAZWA_WERDYKTU, kubelek, sygnaly, dniZakupuDoZgloszenia,
} from "./reklamacja-reguly.js";
import { type StanZdjeciaOferty, stanZdjeciaOferty } from "./zdjecia-ofert.js";
import { rdzenPaczkiZWiersza, KOLUMNY_PACZKI, ZLACZENIE_PACZKI } from "./reklamacja-paczka-opis.js";
import { linkReklamacji, linkZamowienia, linkOferty } from "./allegro-linki.js";
import { type Db, db as defaultDb } from "../db/db.js";
import { config } from "../config.js";

/* ── Reklamacje klienckie — model pracy biura ────────────────────────────────
   TE PLIKI PROWADZĄ WYŁĄCZNIE REKLAMACJE (`typ = 'CLAIM'`) i muszą to mówić
   KAŻDYM zapytaniem. Tabela `reklamacja_klienta` trzyma też wiersze dawnych
   dyskusji (`DISPUTE`), których nikt już nie pobiera ani nie pokazuje, ale
   nikt ich też nie usunął. Pominięcie warunku pokazałoby taki wiersz
   w kolejce reklamacji — z pustym paskiem werdyktu i pustą kolumną terminu.
   Pilnuje tego strażnik w `reklamacje-typ.test.ts`, który czyta ŹRÓDŁO
   serwisów i tras i wymaga warunku na `typ` przy każdym zapytaniu.

   ZEGAR CZYTAMY, NIE LICZYMY. `decisionDueDate` z Allegro jest terminem na
   uznanie albo odrzucenie reklamacji. Liczba wzięta z naszego kodu rozjeżdżałaby się z tą, którą widzi kupujący, a rozstrzyga
   jego.

   KUBEŁEK NIE JEST KOLUMNĄ. Wynika ze statusu Allegro i ze stanu rozmowy,
   więc liczy go `reklamacja-reguly.ts`. Zdenormalizowany rozjechałby się
   z pierwszym przebiegiem synchronizacji, który go zapomni.

   PODZIAŁ. Ten plik składa kolejkę, `reklamacja-szczegol.ts` jedną sprawę,
   a `reklamacja-statystyki.ts` liczby nad kolejką. Notatkę i prowadzącego
   zapisuje `reklamacja-zapis.ts`.                                         */

export interface WierszReklamacji {
  id: number;
  externalId: string;
  numer: string | null;
  orderId: string | null;
  offerId: string | null;
  kupujacyLogin: string | null;
  prawo: string | null;
  powodTyp: string | null;
  powodOpis: string | null;
  temat: string | null;
  opis: string | null;
  oczekiwanie: string | null;
  oczekiwanaKwotaGrosze: number | null;
  waluta: string;
  statusAllegro: string | null;
  decyzjaDo: string | null;
  /** `null` znaczy „Allegro terminu nie podało" — to co innego niż „minął". */
  dniDoTerminu: number | null;
  poTerminie: boolean;
  zwrotWymagany: boolean | null;
  czatAktywny: boolean;
  wiadomosciIle: number;
  /** Czy rozmowę urwał NASZ bezpiecznik stron — patrz `czat_urwany`. */
  czatUrwany: boolean;
  ostatniaWiadomoscStatus: string | null;
  ostatniaWiadomoscAt: string | null;
  otwartoAt: string;
  /* ── Kiedy to kupiono ────────────────────────────────────────────────────
     DWA ŹRÓDŁA I JEDNA ETYKIETA BYŁABY KŁAMSTWEM. `zrodlo: "zamowienie"`
     znaczy `LineItem.boughtAt` z pełnego zamówienia — kanoniczna data zakupu.
     `zrodlo: "sprawa"` znaczy `checkoutForm.createdAt` z ładunku reklamacji,
     czyli moment złożenia koszyka; bywa wcześniejszy, gdy koszyk zbierano
     kilka dni. Ekran nazywa je różnie, bo to różne zegary. */
  kupionoAt: string | null;
  kupionoZrodlo: "zamowienie" | "sprawa" | null;
  /* ── WIEK ZAKUPU ─────────────────────────────────────────────────────────
     Odjęcie jednej daty od drugiej w głowie to praca, którą kolumna ma zdjąć. Przy reklamacji ta
     liczba rozstrzyga więcej niż sama data — rękojmia biegnie dwa lata od
     wydania rzeczy (art. 568 k.c.), a „usterka wyszła w użyciu" po trzech
     dniach i po dwudziestu miesiącach to dwie różne sprawy.

     LICZYMY, NIE OCENIAMY: ekran podaje wiek, a nie werdykt „po rękojmi".
     Zegar bywa `sprawa` zamiast `zamowienie` (patrz `kupionoZrodlo`), a data
     wydania rzeczy jest jeszcze późniejsza od obu — wyrok z takiej podstawy
     byłby zgadywaniem pod formalnym pozorem. */
  dniOdZakupu: number | null;
  prowadzi: string | null;
  /** Tożsamość prowadzącego — po NIEJ liczy się filtr „Moje". */
  prowadziId: number | null;
  prowadziAt: string | null;
  notatka: string | null;
  /* ── Droga powrotna z notatki ────────────────────────────────────────────
     Poprzedniej TREŚCI panel nie dostaje — wystarcza mu wiedza, że jest do
     czego wracać. Cofnięcie jest zamianą, więc drugie kliknięcie i tak
     przywraca stan sprzed pierwszego. */
  notatkaAt: string | null;
  notatkaPrzez: string | null;
  maPoprzedniaNotatke: boolean;
  /* ── Werdykt z panelu (przyrost trzeci) — NASZ, nie `statusAllegro` ───────
     `null` w `werdykt` przy `CLAIM_ACCEPTED` znaczy „rozstrzygnięte poza
     panelem" i to jest informacja, nie brak. */
  werdykt: string | null;
  werdyktNazwa: string | null;
  werdyktStatus: StatusWerdyktu | null;
  werdyktWiadomosc: string | null;
  werdyktKwotaGrosze: number | null;
  werdyktAt: string | null;
  werdyktPrzez: string | null;
  werdyktBlad: string | null;
  /** Krok „towar do odesłania?" — decyzja lokalna; `zwrotWymagany` ją potwierdza. */
  zwrotTowaru: "wymagany" | "niewymagany" | null;
  zwrotTowaruAt: string | null;
  /** `offer.quantity` — sufit częściowego zwrotu, gdy klient nie podał kwoty. */
  ilosc: number | null;
  wersja: number;
  kubelek: Kubelek;
  sygnaly: Sygnal[];
  /* Odnośniki do Allegro. `null` znaczy „nie ma czego linkować" i ekran
     pokazuje wtedy sam tekst, a nie odnośnik prowadzący donikąd. */
  link: string | null;
  linkZamowienia: string | null;
  linkOferty: string | null;
  /* ── Co widać na wierszu ──────────────────────────────────────────────────
     Reklamacja dotyczy JEDNEJ oferty, więc obraz jest tu tożsamością sprawy,
     a nie ozdobą: „pękła obudowa" przy zdjęciu kosiarki czyta się w biegu,
     a przy samym numerze wymaga otwarcia sprawy. */
  ofertaNazwa: string | null;
  /** Trzy stany, jak przy zwrocie: `jest`, `brak`, `nieznane`. */
  ofertaZdjecie: StanZdjeciaOferty;
  /** Kartoteka POTWIERDZONA (`oferta_kartoteka`); propozycję liczy szczegół. */
  twId: number | null;
  twSymbol: string | null;
  /* ── SKĄD JEST TA SYGNATURA ────────────────────────────────────────────────
     Paragon i dzisiejsze mapowanie oferty bywają RÓŻNE. Agent czytający wiersz towaru ma prawo wiedzieć, czemu ufa. */
  twZParagonu: boolean;
  /* ── ILE JEST W GRZE ─────────────────────────────────────────────────────
     Właściciel o cenach: „są kluczowe do szybkiego oceniania, czy warto
     rozpatrywać reklamację". Kolejka pokazuje kwotę przy każdym wierszu, więc
     liczy ją serwer: panel nie zna paragonu, a druga kopia reguły w panelu
     rozjechałaby się z tą przy pierwszej poprawce. */
  /** Cena brutto ZA SZTUKĘ z pozycji zamówienia tej oferty; `null` = paragonu nie mamy. */
  cenaParagonuGrosze: number | null;
  /**
   * DZISIEJSZA cena oferty ze snapshotu Allegro, za sztukę.
   *
   * Obok paragonu, nie zamiast niego: paragon mówi, ile klient zapłacił,
   * a ta liczba — ile ta sama rzecz kosztuje dziś. Różnica między nimi
   * podpowiada, czy wymiana albo zwrot pieniędzy wyjdzie taniej.
   * `null` = snapshotu nie ma albo jego waluta jest inna niż waluta sprawy:
   * dwie kwoty w różnych walutach obok siebie wyglądałyby na porównywalne.
   */
  ofertaCenaGrosze: number | null;
  /** Kwota sprawy wg `kwotaSprawy`; `null` = nie wiemy, nigdy „zero". */
  kwotaGrosze: number | null;
  /** Skąd kwota: żądanie klienta czy paragon. Ekran podpisuje ją różnie. */
  kwotaZrodlo: "zadanie" | "paragon" | null;
  /** Pełne dni od zakupu do zgłoszenia; patrz `dniZakupuDoZgloszenia`. */
  zgloszonoPoDniach: number | null;
}

export type Wiersz = Record<string, unknown>;

export const tekst = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v : null;

const liczba = (v: unknown): number | null => (v == null ? null : Number(v));

/**
 * Stan sprawy, z którego liczą się kubełek i sygnały.
 *
 * Osobno od `zWiersza`, bo czytają go DWA miejsca: wiersz kolejki i statystyki
 * kafli. Gdyby statystyki składały ten stan po swojemu, „do decyzji" na kaflu
 * i licznik kubełka rozjechałyby się przy pierwszej nowej regule kubełka.
 */
export function rdzenWiersza(w: Wiersz, teraz: number) {
  return {
    statusAllegro: tekst(w.status_allegro),
    dniDoTerminu: dniDoTerminu(tekst(w.decyzja_do), teraz),
    ostatniaWiadomoscStatus: tekst(w.ostatnia_wiadomosc_status),
    ostatniaWiadomoscAt: tekst(w.ostatnia_wiadomosc_at),
    czatAktywny: Number(w.czat_aktywny ?? 1) === 1,
    zwrotWymagany: w.zwrot_wymagany == null ? null : Number(w.zwrot_wymagany) === 1,
    werdykt: tekst(w.werdykt),
    werdyktStatus: tekst(w.werdykt_status) as StatusWerdyktu | null,
    zwrotTowaru: tekst(w.zwrot_towaru) as "wymagany" | "niewymagany" | null,
    /* Kolumny paczki niesie złączenie wiersza kolejki i szczegółu. Goły
       wiersz w odpowiedzi zapisu ich nie ma, więc sygnałów paczki tam nie
       będzie — panel i tak odświeża po zapisie kolejkę i szczegół. */
    paczka: rdzenPaczkiZWiersza(w),
  };
}

/**
 * Dzisiejsza cena oferty, ale tylko w walucie sprawy.
 *
 * Waluta snapshotu bez wartości to też `null`: `Price` w specyfikacji wymaga
 * `currency`, więc jej brak znaczy uszkodzony wiersz, a nie „pewnie PLN".
 */
function cenaOfertyWWalucie(w: Wiersz, walutaSprawy: string): number | null {
  const cena = liczba(w.oferta_cena_grosze);
  const waluta = tekst(w.oferta_waluta);
  if (cena === null || !Number.isFinite(cena) || waluta === null) return null;
  return waluta.trim().toUpperCase() === walutaSprawy.trim().toUpperCase() ? cena : null;
}

export function zWiersza(w: Wiersz, teraz: number): WierszReklamacji {
  const rdzen = rdzenWiersza(w, teraz);
  const {
    statusAllegro, dniDoTerminu: dni, czatAktywny, ostatniaWiadomoscStatus: ostatnia,
    zwrotWymagany, werdykt, werdyktStatus, zwrotTowaru,
  } = rdzen;
  const decyzjaDo = tekst(w.decyzja_do);
  const waluta = String(w.waluta ?? "PLN");
  const kupiono = tekst(w.kupiono_at) ?? tekst(w.zamowienie_at);
  /* Kolumny paragonu i snapshotu oferty niesie wyłącznie `wierszeReklamacji`.
     Odpowiedź zapisu czyta goły wiersz sprawy, więc tam wychodzą `null` —
     panel i tak odświeża po zapisie kolejkę i szczegół. */
  const cenaParagonu = liczba(w.cena_paragonu_grosze);
  const oczekiwanaKwota = liczba(w.oczekiwana_kwota_grosze);
  const ilosc = liczba(w.ilosc);
  const kwota = kwotaSprawy({
    oczekiwanaKwotaGrosze: oczekiwanaKwota, cenaParagonuGrosze: cenaParagonu,
    ilosc, iloscParagonu: liczba(w.ilosc_paragonu),
  });
  return {
    id: Number(w.id),
    externalId: String(w.external_id),
    numer: tekst(w.reference_number),
    orderId: tekst(w.order_id),
    offerId: tekst(w.offer_id),
    kupujacyLogin: tekst(w.kupujacy_login),
    prawo: tekst(w.prawo),
    powodTyp: tekst(w.powod_typ),
    powodOpis: tekst(w.powod_opis),
    temat: tekst(w.temat),
    opis: tekst(w.opis),
    oczekiwanie: tekst(w.oczekiwanie),
    oczekiwanaKwotaGrosze: oczekiwanaKwota,
    waluta,
    statusAllegro,
    decyzjaDo,
    dniDoTerminu: dni,
    poTerminie: poTerminieDni(dni),
    zwrotWymagany,
    czatAktywny,
    wiadomosciIle: Number(w.wiadomosci_ile ?? 0),
    czatUrwany: Number(w.czat_urwany ?? 0) === 1,
    ostatniaWiadomoscStatus: ostatnia,
    ostatniaWiadomoscAt: tekst(w.ostatnia_wiadomosc_at),
    otwartoAt: String(w.otwarto_at),
    kupionoAt: kupiono,
    kupionoZrodlo: tekst(w.kupiono_at) ? "zamowienie"
      : tekst(w.zamowienie_at) ? "sprawa" : null,
    dniOdZakupu: dniOdZakupu(kupiono, teraz),
    prowadzi: tekst(w.prowadzi),
    prowadziId: w.prowadzi_user_id == null ? null : Number(w.prowadzi_user_id),
    prowadziAt: tekst(w.prowadzi_at),
    notatka: tekst(w.notatka),
    notatkaAt: tekst(w.notatka_at),
    notatkaPrzez: tekst(w.notatka_przez),
    maPoprzedniaNotatke: tekst(w.notatka_poprzednia) !== null,
    werdykt,
    werdyktNazwa: werdykt ? (NAZWA_WERDYKTU[werdykt] ?? werdykt) : null,
    werdyktStatus,
    werdyktWiadomosc: tekst(w.werdykt_wiadomosc),
    werdyktKwotaGrosze: w.werdykt_kwota_grosze == null ? null : Number(w.werdykt_kwota_grosze),
    werdyktAt: tekst(w.werdykt_at),
    werdyktPrzez: tekst(w.werdykt_przez),
    werdyktBlad: tekst(w.werdykt_blad),
    zwrotTowaru,
    zwrotTowaruAt: tekst(w.zwrot_towaru_at),
    ilosc,
    wersja: Number(w.wersja ?? 1),
    kubelek: kubelek(rdzen, teraz),
    sygnaly: sygnaly(rdzen, teraz),
    /* W ADRESIE STOI UUID, nie numer czytelny. Sprawa ma własną
       stronę `/claims/{uuid}` i adresuje się identyfikatorem zasobu; numer
       `2585498/2026` jest dla CZŁOWIEKA i zostaje etykietą odnośnika. */
    link: linkReklamacji(String(w.external_id)),
    linkZamowienia: linkZamowienia(tekst(w.order_id)),
    linkOferty: linkOferty(tekst(w.offer_id)),
    ofertaNazwa: tekst(w.oferta_nazwa),
    /* Trzy stany, nie dwa. NULL znaczy „jeszcze nie wiemy" —
       i to samo znaczy BRAK WIERSZA snapshotu przy złączeniu lewym, więc obie
       drogi schodzą się w jednej odpowiedzi. Pusty łańcuch znaczy co innego:
       „snapshot jest, Allegro zdjęcia tej oferty nie ma" — a tego nie naprawi
       żadna synchronizacja. Kafel mówi w każdym z tych przypadków co innego. */
    ofertaZdjecie: stanZdjeciaOferty(w.oferta_zdjecie as string | null | undefined),
    twId: w.tw_id == null ? null : Number(w.tw_id),
    twSymbol: tekst(w.tw_symbol),
    twZParagonu: false,
    cenaParagonuGrosze: cenaParagonu,
    ofertaCenaGrosze: cenaOfertyWWalucie(w, waluta),
    kwotaGrosze: kwota.grosze,
    kwotaZrodlo: kwota.zrodlo,
    zgloszonoPoDniach: dniZakupuDoZgloszenia(kupiono, tekst(w.otwarto_at)),
  };
}

/**
 * Cała kolejka jednym odczytem — od progu daty w górę.
 *
 * Reklamacji W PRACY są dziesiątki, nie tysiące, więc panel dostaje listę
 * w całości i filtruje kubełkiem u siebie — przełączenie kubełka nie kosztuje
 * wtedy ani jednego żądania. Ten sam wybór co przy zwrotach.
 *
 * PRÓG DATY jest konieczny, bo pełny przelot listy zapisuje CAŁE archiwum
 * konta, a do panelu nie ma prawa jechać cała tabela.
 *
 * PORZĄDEK BIERZE SIĘ Z TERMINU DECYZJI, nie z daty wpływu: pytanie biura
 * brzmi „co się dziś przeterminuje", a nie „co przyszło pierwsze". Sprawy bez
 * terminu idą na koniec — nie mają zegara, więc nie mają pilności.
 *
 * `od` to próg po `otwarto_at`; `null` znaczy „bez progu" i tak wchodzi
 * przełącznik „pokaż starsze" z panelu.
 */
/**
 * Symbol towaru z PARAGONU, nie z dzisiejszego mapowania oferty.
 *
 * Zgłoszenie właściciela: „symbol towaru w reklamacji powinno ściągać
 * z paragonu do danego zamówienia". Sprzedawca przepina sygnaturę oferty, gdy
 * towar od jednego dostawcy się wyczerpie, więc dzisiejsze mapowanie pokazałoby
 * część, której klient nigdy nie dostał.
 *
 * PARAGON BIJE MAPOWANIE, i to jest świadome odwrócenie reguły „za pamięcią
 * stoi decyzja człowieka, więc bije automat". Tamta reguła rozstrzyga, czym
 * JEST oferta; tutaj pytanie brzmi, co klient DOSTAŁ — a to jest fakt
 * zapisany na pozycji zamówienia, nie wniosek. Gdy zamówienia nie mamy
 * pobranego albo pozycja nie niesie sygnatury, zostaje mapowanie jak dotąd.
 *
 * DWA TRAFIENIA TO NIE POWÓD DO WYBRANIA PIERWSZEGO — ta sama zasada, co
 * w `kartotekaPoSku`. Symbol miał być unikalny; skoro nie jest, wiersz zostaje
 * przy tym, co wiedział, a rozstrzyga człowiek przy otwartej sprawie.
 *
 * JEDNO ZAPYTANIE NA CAŁĄ KOLEJKĘ, nie jedno na wiersz: `listaReklamacji`
 * pilnuje tego wprost przy propozycjach kartoteki, a lista bywa
 * kilkusetwierszowa.
 */
export function zParagonu(database: Db, skus: Array<string | null>): Map<string, { twId: number; symbol: string }> {
  const szukane = [...new Set(skus
    .map((s) => (s ?? "").trim())
    .filter((s) => s !== "")
    .map((s) => s.toLowerCase()))];
  const wynik = new Map<string, { twId: number; symbol: string }>();
  if (szukane.length === 0) return wynik;
  const luki = szukane.map(() => "?").join(",");
  const wiersze = database.prepare(
    `SELECT tw_id, symbol FROM sgt_towar
      WHERE LOWER(TRIM(symbol)) IN (${luki})`).all(...szukane) as
    Array<{ tw_id: number; symbol: string }>;
  const ile = new Map<string, number>();
  for (const w of wiersze) {
    const klucz = String(w.symbol).trim().toLowerCase();
    ile.set(klucz, (ile.get(klucz) ?? 0) + 1);
    wynik.set(klucz, { twId: Number(w.tw_id), symbol: String(w.symbol) });
  }
  /* Symbol trafiający w dwie kartoteki wypada — patrz preambuła. */
  for (const [klucz, n] of ile) if (n > 1) wynik.delete(klucz);
  return wynik;
}

/** Nadpisanie kartoteki wiersza sygnaturą z paragonu; brak trafienia nie rusza nic. */
export function zParagonuNaWiersz(
  r: WierszReklamacji, sku: unknown, mapa: Map<string, { twId: number; symbol: string }>,
): void {
  const klucz = String(sku ?? "").trim().toLowerCase();
  if (klucz === "") return;
  const k = mapa.get(klucz);
  if (!k) return;
  r.twId = k.twId;
  r.twSymbol = k.symbol;
  r.twZParagonu = true;
}

/* ── SKŁAD WIERSZA REKLAMACJI — JEDEN DLA KOLEJKI I SZCZEGÓŁU ────────────────
   Jedno zapytanie dla kolejki i szczegółu, bo dwie kopie rozjechałyby się
   przy pierwszym nowym złączeniu. Kwota z paragonu dołożona do jednej kopii
   pokazałaby inną liczbę w kolejce i w głowicy sprawy. Kolejka i szczegół
   różnią się więc tylko warunkiem, nie składem wiersza.

   Złączenia LEWE, każde po koncie RAZEM z numerem: identyfikator oferty
   i zamówienia jest unikalny w obrębie konta, nie globalnie.
   - Snapshot Allegro daje nazwę, adres zdjęcia i dzisiejszą cenę oferty
     (cenę razem z walutą, bo bez niej kwoty nie da się z niczym porównać).
   - Potwierdzona kartoteka Subiekta daje dzisiejsze mapowanie oferty.
     Propozycji kartoteki tu NIE liczymy: `kartotekaOferty` to kilka zapytań
     na wiersz, a kolejka czyta setki wierszy naraz.
   - Zamówienie daje datę zakupu. Wiersz bywa go pozbawiony, bo Allegro
     odmawia 404 przy zamówieniach starszych niż jego retencja; wtedy zostaje
     data z ładunku sprawy.
   - PARAGON, czyli pozycja zamówienia z tą ofertą, daje sygnaturę z chwili
     zakupu (patrz `zParagonu`) i cenę za sztukę. Ta sama oferta bywa na
     zamówieniu dwa razy, więc bierzemy pozycję o najniższym numerze — obie
     wartości z TEJ SAMEJ pozycji, żeby cena nie przyszła z innej linii niż
     symbol.

   Złączenia stoją w stałej, a FROM z warunkiem na typ w samym zapytaniu.
   Dzięki temu strażnik źródła w `reklamacje-typ.test.ts` widzi warunek, a nie
   musi wierzyć komentarzowi. W stałych nie ma backticków, bo to literały
   szablonowe. */
const KOLUMNY_WIERSZA = `r.*, o.nazwa AS oferta_nazwa, o.primary_image_url AS oferta_zdjecie,
           o.cena_grosze AS oferta_cena_grosze, o.waluta AS oferta_waluta,
           k.tw_id, k.tw_symbol, zk.kupiono_at,
           zp.sku AS sku_paragonu, zp.cena_grosze AS cena_paragonu_grosze,
           zp.ilosc AS ilosc_paragonu, ${KOLUMNY_PACZKI}`;

const ZLACZENIA_WIERSZA = `
      LEFT JOIN offer_snapshot o
        ON o.channel_account_id = r.channel_account_id AND o.external_id = r.offer_id
      LEFT JOIN oferta_kartoteka k
        ON k.channel_account_id = r.channel_account_id AND k.offer_id = r.offer_id
      LEFT JOIN zamowienie_klienta zk
        ON zk.channel_account_id = r.channel_account_id AND zk.external_id = r.order_id
      LEFT JOIN zamowienie_klienta_pozycja zp
        ON zp.id = (SELECT MIN(x.id) FROM zamowienie_klienta_pozycja x
                     WHERE x.zamowienie_id = zk.id AND x.offer_id = r.offer_id)${ZLACZENIE_PACZKI}`;

/** Wiersze reklamacji z ofertą, kartoteką i paragonem; `warunek` zawęża listę. */
export function wierszeReklamacji(
  database: Db, warunek: string, ...parametry: Array<string | number | null>
): Wiersz[] {
  return database.prepare(`
    SELECT ${KOLUMNY_WIERSZA}
      FROM reklamacja_klienta r ${ZLACZENIA_WIERSZA}
     WHERE r.typ = 'CLAIM' AND (${warunek})
     ORDER BY r.decyzja_do IS NULL, r.decyzja_do ASC, r.otwarto_at DESC`)
    .all(...parametry) as Wiersz[];
}

export function listaReklamacji(
  database: Db = defaultDb(), teraz = Date.now(),
  od: string | null = config.allegro.reklamacjeOd,
): WierszReklamacji[] {
  const wiersze = wierszeReklamacji(database, "? IS NULL OR r.otwarto_at >= ?", od, od);
  /* Sygnatury z paragonów JEDNYM zapytaniem na całą kolejkę. */
  const zParagonow = zParagonu(database, wiersze.map((w) => w.sku_paragonu as string | null));
  return wiersze.map((w) => {
    const r = zWiersza(w, teraz);
    zParagonuNaWiersz(r, w.sku_paragonu, zParagonow);
    return r;
  });
}

/**
 * Reklamacje jednego kupującego, po loginie bez wielkości liter, w tym samym
 * składzie co kolejka. Czyta je następny krok automatu, który patrzy na
 * klienta, nie na sprawę. Bez progu daty, bo klient z reklamacją sprzed progu
 * dalej jest tym samym klientem.
 */
export function reklamacjeKlienta(
  database: Db, login: string, teraz = Date.now(),
): WierszReklamacji[] {
  const wiersze = wierszeReklamacji(database, "r.kupujacy_login = ? COLLATE NOCASE", login);
  const zParagonow = zParagonu(database, wiersze.map((w) => w.sku_paragonu as string | null));
  return wiersze.map((w) => {
    const r = zWiersza(w, teraz);
    zParagonuNaWiersz(r, w.sku_paragonu, zParagonow);
    return r;
  });
}

export function licznikiKubelkow(lista: WierszReklamacji[]): Record<Kubelek, number> {
  const l: Record<Kubelek, number> = { decyzja: 0, odpowiedz: 0, zamknieta: 0, bez_ruchu: 0 };
  for (const r of lista) l[r.kubelek] += 1;
  return l;
}
