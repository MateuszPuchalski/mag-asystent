package pl.wertis.kolektor.core.net

import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonClassDiscriminator

/* ── DTO REST — LUSTRO server/src/types.ts ─────────────────────────────────
   Zmieniasz typ tu → sprawdź tam (i odwrotnie); rozjazd kończy się błędem
   deserializacji na hali, nie w kompilatorze. Ilości/stany jako Double
   (JS number bywa ułamkiem), identyfikatory Long.                           */

/** Wspólna konfiguracja JSON dla całej aplikacji. */
val WertisJson = Json {
    ignoreUnknownKeys = true
    coerceInputValues = true
    explicitNulls = false
    encodeDefaults = false
}

@Serializable
data class StockView(
    val stan: Double,
    val rez: Double,
    val avail: Double,
    val pendingIn: Double,
    val pendingOut: Double,
    val effective: Double,
)

/**
 * Stan towaru w magazynie BEZ ROLI (nie MAG/MGP/Zwroty).
 *
 * Odpowiada na pytanie „gdzie ten towar jeszcze leży", którego do lipca 2026
 * nie dało się zadać: serwer znał wyłącznie trzy magazyny z konfiguracji.
 * Które magazyny tu wchodzą, rozstrzyga SERWER — ukrywanie jest globalne,
 * więc kolektor niczego nie filtruje, tylko rysuje to, co dostał.
 */
@Serializable
data class MagazynStan(
    val magId: Long,
    /** `mag_Symbol` — ten sam krótki kod, który biuro widzi w Subiekcie. */
    val kod: String,
    val nazwa: String = "",
    val stan: Double = 0.0,
    val rez: Double = 0.0,
    /** Ile stąd wyjeżdża w zakolejkowanych przesunięciach (⏳ w drodze). */
    val wDrodze: Double = 0.0,
)

/** Magazyn na liście ustawień: z rolą i informacją, czy jest ukryty. */
@Serializable
data class MagazynInfo(
    val magId: Long,
    val kod: String,
    val nazwa: String = "",
    /** "MAG" | "MGP" | "ZWROTY" | null — z rolą nie da się ukryć. */
    val rola: String? = null,
    val ukryty: Boolean = false,
    /** Magazyn odpadu — cel, przy którym trzeba napisać dlaczego. */
    val odpad: Boolean = false,
)

@Serializable
data class MagazynyResponse(val magazyny: List<MagazynInfo> = emptyList())

/* ── Ciała żądań ──────────────────────────────────────────────────────── */

@Serializable
enum class LocAction {
    @SerialName("replace") REPLACE,
    @SerialName("add") ADD,
    @SerialName("remove") REMOVE,
    @SerialName("replace_one") REPLACE_ONE,

    /**
     * Podniesienie istniejącego adresu na PIERWSZE miejsce (0.38.0).
     *
     * Pickingową jest pierwsza lokalizacja z pola, więc „uczyń podstawową" to
     * przestawienie kolejności — reszta adresów zostaje. Do 0.38.0 jedyną drogą
     * było skasowanie i nadanie na nowo, czyli utrata drugiego miejsca.
     */
    @SerialName("promote") PROMOTE,
}

@Serializable
data class SetLocationBody(
    val action: LocAction,
    val value: String? = null,
    val replaced: String? = null,
    /** Kod WPISANY z ręki, nie zeskanowany — zasila raport etykiet do przedruku. */
    val recznie: Boolean? = null,
)

/**
 * Nadanie kodu kreskowego kartotece (0.37.0).
 *
 * `potwierdzone` jest WYMAGANE tylko przy PODMIANIE istniejącego kodu. Serwer
 * odmawia bez niego kodem 409 i odsyła stary kod, żeby dało się pokazać
 * STARY → NOWY. Uzupełnienie pustego pola idzie jednym skanem, bez pytania —
 * nic wtedy nie ginie.
 */
@Serializable
data class SetEanBody(
    val ean: String,
    val potwierdzone: Boolean? = null,
)

/* ── Dodanie zdjęcia kartoteki (0.88.0) ──────────────────────────────────────
   DWA KROKI, bo wycinanie tła bywa nieudane i człowiek ma zobaczyć wynik,
   ZANIM cokolwiek trafi do kartoteki w Subiekcie. Powód i cała reguła —
   `core/product/DodanieZdjecia.kt`.                                          */

/** Krok 1: zdjęcie jedzie na serwer (base64 bez nagłówka `data:`). */
@Serializable
data class ZdjecieWstepneBody(val zdjecie: String)

/**
 * Odpowiedź kroku 1 — podgląd do obejrzenia.
 *
 * `png` niesie OBRAZ, nie adres: przejechał przez tę sieć przed chwilą,
 * a drugie pobranie przez Wi-Fi hali to kolejne sekundy patrzenia w kółko.
 */
@Serializable
data class ZdjecieWstepneResponse(
    val podgladId: String = "",
    /** `usuniete` albo `zostawione` — mówi wprost, na co człowiek patrzy. */
    val tlo: String = "zostawione",
    val png: String = "",
    val mime: String = "image/jpeg",
    /** Dlaczego tła nie usunięto. Puste = usunięto. */
    val powod: String? = null,
) {
    val tloUsuniete: Boolean get() = tlo == "usuniete"
}

/** Krok 2: zatwierdzenie. `zTlem` = człowiek wybrał „ZOSTAW TŁO". */
@Serializable
data class ZdjecieZapisBody(
    val podgladId: String,
    val zTlem: Boolean,
    /** `aparat` albo `galeria` — do analizy „dlaczego te zdjęcia wychodzą źle". */
    val zrodlo: String,
    /**
     * Gotowy biały kwadrat JPEG w base64, złożony na kolektorze
     * (`core/product/KwadratZdjecia.kt`). Serwer zapisuje te bajty zamiast
     * podglądu, bo sam nie ma czym składać obrazu. `zTlem` mówi już tylko,
     * z której wersji kwadrat powstał.
     */
    val gotowy: String? = null,
)

@Serializable
data class ZdjecieZapisResponse(
    val queueId: Long? = null,
    val etag: String = "",
    val bajtow: Long = 0,
    /** Czy zdjęcie pojedzie też do kartoteki w Subiekcie. */
    val wSubiekcie: Boolean = false,
)


/**
 * Przesunięcie stanu między magazynami.
 *
 * `location` wypełnia się WYŁĄCZNIE przy celu MAG: adres w kartotece Subiekta
 * to jedno pole na towar, bez wymiaru magazynu, więc opisuje regał na hali.
 * Serwer odrzuca kod przy innym celu — i dobrze, bo zapisany nadpisałby adres
 * hali adresem, którego na hali nie ma.
 */
@Serializable
data class PrzesuniecieBody(
    val twId: Long,
    val qty: Double,
    val magFrom: Long,
    val magTo: Long,
    val location: String? = null,
    /** Pozycja dostawy, gdy przesunięcie wyszło ze skrótu na liście. */
    val lineId: Long? = null,
    /** Kod półki WPISANY z ręki — zasila raport etykiet do przedruku. */
    val recznie: Boolean? = null,
    /** Dlaczego na odpad. Przy innym celu pole nie leci. */
    val powod: String? = null,
)

@Serializable
data class PrzesuniecieResponse(
    val ok: Boolean = true,
    val queueIds: List<Long> = emptyList(),
    val dostepnePrzed: Double = 0.0,
)

/**
 * `/api/health` — kolektor czyta stąd DWA pola i tak ma zostać.
 *
 * `wersja` — numer obok własnego, bo rozjazd „serwer nowszy niż APK" to
 * najczęstsze pytanie po aktualizacji. `srodowisko` — etykieta instancji
 * (0.69.0): serwer dev obok produkcji różni się tylko portem w adresie,
 * a portu nikt nie czyta, więc pastylka na górnym pasku musi. Domyślna
 * „produkcja" obsługuje też starszy serwer, który pola jeszcze nie wysyła.
 *
 * Reszta pól (tryb, worker, problemy) zostaje po stronie serwera.
 */
@Serializable
data class HealthResponse(val wersja: String = "", val srodowisko: String = "produkcja")

@Serializable
data class WidocznoscRequest(val ukryte: List<Long>)

/**
 * Co serwer ma dla kolektorów do zainstalowania (0.52.0).
 *
 * `wersja` jest `null`, gdy serwer nie ma pliku — i to jest ODPOWIEDŹ, nie
 * błąd. Domyślne wartości niosą tu drugie znaczenie: starszy serwer, który tej
 * trasy nie zna, odda 404, a nowszy zawsze 200; kolektor w obu przypadkach ma
 * milczeć, zamiast pokazywać cokolwiek.
 */
@Serializable
data class AktualizacjaResponse(
    val wersja: String? = null,
    val kodWersji: Int = 0,
    val bajtow: Long = 0,
    val sha256: String = "",
)

/** Zmiana lokalizacji czekająca w kolejce — pojedynczy kod, nie całe pole. */
@Serializable
data class PendingLocChange(
    val code: String,
    /** `add` = dochodzi na tę półkę, `remove` = z niej schodzi. */
    val kind: String = "add",
    /** `pending` = worker to jeszcze zrobi; `error` = nie zrobi bez PONÓW. */
    val status: String = "pending",
    val queueId: Long = 0,
)

@Serializable
data class ProductCard(
    val id: Long,
    val sym: String,
    val name: String,
    val ean: String,
    val unit: String,
    val desc: String = "",
    /** Lokalizacje POTWIERDZONE — to, co naprawdę jest w Subiekcie. */
    val locs: List<String> = emptyList(),
    /** Zmiany w kolejce; `locs` celowo ich nie zawiera. */
    val pendingLocs: List<PendingLocChange> = emptyList(),
    val mag: StockView,
    val mgp: StockView,
    /** Strefa zwrotów od klientów (magazyn Zwroty). */
    val zwroty: StockView? = null,
    /**
     * Pozostałe magazyny firmy — bez trójki z rolami i bez ukrytych.
     * Pusta domyślna trzyma zgodność ze starszym serwerem, który tego pola
     * nie wysyła (tak samo jak przy `zwroty` i `zamienniki`).
     */
    val magazyny: List<MagazynStan> = emptyList(),
    /**
     * Przyjechało na dokumencie, jeszcze nie odłożone. Puste = wszystko, co
     * przyszło, leży już w regale.
     *
     * Odpowiada na pytanie, którego kafle stanów nie zamykają: „MAG pokazuje
     * 12 szt, a półka pusta". Przy dostawie krajowej towar figuruje na MAG od
     * zaksięgowania dokumentu, więc stan nie odróżnia „leży w regale" od „stoi
     * na palecie w przyjęciach". Liczy SERWER — kolektor tylko rysuje.
     */
    val wDostawie: List<WDostawie> = emptyList(),
    /** Otwarte zamówienia u dostawcy — czego jeszcze nie ma i kiedy przyjedzie. */
    val zamowione: List<ZamowioneUDostawcy> = emptyList(),
    /** Zamienniki wyczytane z opisu — regułę ma serwer, kolektor tylko rysuje. */
    val zamienniki: Zamienniki = Zamienniki(),
    /**
     * Podpowiedź „przenieś do strefy złotej" z danych o zbiórkach. `null` =
     * nic do zrobienia (albo starszy serwer bez tego pola). Kto i po czym to
     * liczy — decyduje serwer; kolektor tylko rysuje linię w faktach.
     */
    val zlotaStrefa: ZlotaStrefa? = null,
    /**
     * Czy serwer tej instalacji przyjmuje zdjęcia z kolektora (0.88.0).
     *
     * `false` domyślnie i to jest ODPOWIEDŹ, nie brak danych: starszy serwer
     * pola nie wysyła, a przycisk „+" na pustym slocie kończyłby się wtedy
     * odmową, której magazynier nie ma jak zrozumieć.
     */
    val mozeDodacZdjecie: Boolean = false,
)

/** Adnotacja przeslotowania: jak często towar jest zbierany i dokąd ma trafić. */
@Serializable
data class ZlotaStrefa(
    val zbiorekNaDzien: Double = 0.0,
    /** Poziomy strefy dla regału towaru, np. `2 albo 3`. */
    val poziomy: String = "",
)

/** Jedna dostawa, na której ten towar przyjechał i nie został odłożony. */
@Serializable
data class WDostawie(
    val dokId: Long = 0,
    val typ: String = "",
    val nrPelny: String = "",
    val dataWyst: String = "",
    /** Ile z tego dokumentu jeszcze nie trafiło w regał. Zawsze > 0. */
    val ilosc: Double = 0.0,
    /** Symbol kontrahenta z dokumentu; puste, gdy dokument go nie niesie. */
    val dostawca: String = "",
    val wBuforze: Boolean = false,
    /** `null` = dokumentu nikt nie otwierał; inaczej status linii rozkładania. */
    val status: String? = null,
)

/** Jedno otwarte zamówienie do dostawcy, na którym stoi ten towar. */
@Serializable
data class ZamowioneUDostawcy(
    val dokId: Long = 0,
    val nrPelny: String = "",
    val dataWyst: String = "",
    /** Termin realizacji; pusty, gdy baza go nie udostępnia. */
    val termin: String? = null,
    val dostawca: String = "",
    /** Ile jeszcze nie przyjechało. Zawsze > 0. */
    val ilosc: Double = 0.0,
    /**
     * Serwer nie umiał odjąć części już odebranej — ilość jest GÓRNYM
     * oszacowaniem. Ekran musi to napisać, bo inaczej magazynier liczy na
     * towar, którego nikt już nie wyśle.
     */
    val szacunek: Boolean = false,
)

/**
 * Zamienniki z opisu kartoteki, rozstrzygnięte przez serwer.
 *
 * `znane` to nasze towary — zwykłe wiersze listy, więc rysuje je ten sam
 * komponent co wyniki wyszukiwania, i da się w nie wejść. `obce` to numery OEM
 * i katalogi innych producentów: zostają jako tekst, bo nie ma dokąd z nimi
 * pójść, ale to one idą w rozmowę z dostawcą.
 *
 * Wartości domyślne trzymają zgodność ze starszym serwerem, który tego pola
 * jeszcze nie zna.
 */
@Serializable
data class Zamienniki(
    val znane: List<ProductRow> = emptyList(),
    val obce: List<String> = emptyList(),
)

@Serializable
data class ProductRow(
    val id: Long,
    val sym: String,
    val name: String,
    val ean: String,
    val mag: Double,
    val mgp: Double,
    val locs: List<String> = emptyList(),
    /**
     * Tylko na liście zawartości regału: `add` = towar właśnie tu jedzie,
     * `remove` = schodzi, `error` = zapis się nie udał. W wyszukiwarce null.
     */
    val pendingHere: String? = null,
)

@Serializable
@OptIn(ExperimentalSerializationApi::class)
@JsonClassDiscriminator("type")
sealed interface ScanResult {
    @Serializable
    @SerialName("product")
    data class Product(val card: ProductCard) : ScanResult

    @Serializable
    @SerialName("search")
    data class Search(val results: List<ProductRow>) : ScanResult

    /**
     * Skan etykiety regału. Pusta lista to POPRAWNA odpowiedź — magazynier
     * skanuje półkę między innymi po to, żeby sprawdzić, czy jest wolna.
     */
    @Serializable
    @SerialName("location")
    data class Location(
        val code: String,
        /** Czy ten adres występuje dziś w kartotece (a nie: czy jest poprawny). */
        val known: Boolean = false,
        val products: List<ProductRow> = emptyList(),
    ) : ScanResult

    @Serializable
    @SerialName("notfound")
    data class NotFound(val code: String) : ScanResult
}

@Serializable
data class SearchResponse(
    val results: List<ProductRow>,
    /**
     * `true` = wyniki wyszły z furtki na literówki, a nie z dopasowania
     * dosłownego. Serwer wysyła to pole od 0.117.0 i czekało na ekran, który
     * je pokaże; KARTON jest pierwszym, bo tam wybór z listy KOŃCZY SIĘ
     * dołożeniem towaru do pudła, a nie samym otwarciem karty.
     */
    val przyblizone: Boolean = false,
)

@Serializable
data class MovementEntry(
    val type: String,
    val user: String,
    val at: String,
    val detail: String,
)

@Serializable
data class HistoryResponse(val entries: List<MovementEntry>)

/**
 * Słownik lokalizacji i REGUŁA rozpoznawania kodu — serwer jest jej jedynym
 * właścicielem (plan §3). Klient cache'uje to, co dostanie, i nie ma własnej
 * kopii wzorca.
 */
@Serializable
data class LocationsInfo(
    val codes: List<String> = emptyList(),
    /** Wzorce kodu lokalizacji. Puste = starszy serwer, patrz `locPatterns()`. */
    val patterns: List<String> = emptyList(),
    /** Zgodność wsteczna: starszy serwer wysyła jeden wzorzec zamiast listy. */
    val format: String = "",
    val strict: Boolean = false,
    val allowManual: Boolean = true,
    /** Kiedy kolektor to pobrał (ms epoch); 0 = nigdy, tryb ostrożny. */
    val fetchedAt: Long = 0,
) {
    /** Wzorce niezależnie od wersji serwera; pusta lista = reguła nieznana. */
    fun locPatterns(): List<String> =
        if (patterns.isNotEmpty()) patterns else listOfNotNull(format.ifEmpty { null })
}

@Serializable
data class LocationProductsResponse(
    val code: String,
    val products: List<ProductRow> = emptyList(),
)

/* ── Rodzaj zadania w kolejce Sfery ─────────────────────────────────────────
   Ta lista MUSI znieść wartość, której nie zna — i to nie jest ostrożność,
   tylko wniosek z awarii. `set_ean` doszedł na serwerze w 0.37.0 i nie doszedł
   tutaj. Skutek: pierwsze nadanie kodu kreskowego wkładało do kolejki wiersz,
   którego kolektor nie umiał odczytać, więc CAŁA odpowiedź `/api/queue` padała
   na deserializacji — co 1,5 sekundy, w kółko, na każdym ekranie.

   Objaw kłamał. Zapalał się baner „Serwer nie odpowiada", choć serwer
   odpowiadał bez zarzutu; pastylka kolejki zamarzała, a ekran KOLEJKA SFERY
   przestawał pokazywać zadania w błędzie — czyli jedyne miejsce, w którym
   widać, że zapis do Subiekta NIE wszedł. Awaria wyglądała jak słabe Wi-Fi
   i mogła tak wyglądać miesiącami.

   Stąd `INNE` z wartością domyślną: `coerceInputValues` sprowadza do niej
   każdą nieznaną wartość, więc kolejka przeżyje następny rodzaj zadania
   dodany po stronie serwera. Pole nie jest dziś nigdzie czytane — wiersz
   opisują `label` i `detail` z serwera — więc nieznany rodzaj rysuje się
   normalnie zamiast wywracać ekran.                                          */
@Serializable
enum class QueueItemType {
    @SerialName("set_location") SET_LOCATION,
    /**
     * HISTORYCZNE. Aplikacja nie tworzy już zadań flagi faktury, ale w kolejce
     * na wdrożonych instalacjach leżą dawne wiersze. Zostaje nazwana, bo nazwa
     * niesie znaczenie — `INNE` byłoby dla niej degradacją, nie ratunkiem.
     */
    @SerialName("set_doc_flag") SET_DOC_FLAG,
    /** Dokument MM — powstaje wyłącznie z wózka trybu B (zatwierdzenie rundy). */
    @SerialName("mm") MM,
    /** Nadanie podstawowego kodu kreskowego kartotece (0.37.0). */
    @SerialName("set_ean") SET_EAN,
    /**
     * Rodzaj, którego ta wersja kolektora nie zna — wiersz i tak się rysuje.
     *
     * Wartość domyślna pola `type`, więc `coerceInputValues` tu właśnie ląduje.
     * Nazwa serializacyjna jest nieosiągalna dla serwera celowo: nikt nie ma
     * prawa wysłać `INNE` wprost, to jest wyłącznie miejsce lądowania.
     */
    @SerialName("__inne__") INNE,
}

@Serializable
enum class QueueStatus {
    @SerialName("pending") PENDING,
    @SerialName("processing") PROCESSING,
    @SerialName("waiting_for_doc") WAITING_FOR_DOC,
    @SerialName("done") DONE,
    @SerialName("error") ERROR,
    @SerialName("cancelled") CANCELLED,
}

@Serializable
data class QueueItem(
    val id: Long,
    /** Wartość domyślna JEST mechanizmem — bez niej nieznany rodzaj rzuca. */
    val type: QueueItemType = QueueItemType.INNE,
    val status: QueueStatus,
    val label: String,
    val detail: String = "",
    val errMsg: String? = null,
    val time: String = "",
)

@Serializable
data class QueueSummary(val pending: Int = 0, val error: Int = 0, val done: Int = 0)

@Serializable
data class QueueResponse(
    val items: List<QueueItem> = emptyList(),
    val summary: QueueSummary = QueueSummary(),
)

@Serializable
data class DeviceEventBody(
    val type: String,
    val magnitude: Double? = null,
    val level: Double? = null,
    /** `scan_timing`: skan → odpowiedź, mierzone u człowieka (cel p95 < 150 ms). */
    val ms: Long? = null,
    /* ── `siec_przerwa`: przerwa w łączności z serwerem ────────────────────
       Wysyłane PO jej końcu, bo w trakcie nie ma czym. Pola opisują SIEĆ,
       nie człowieka: kto pracował, wie i tak dziennik z nagłówków żądania.  */
    /** Początek przerwy, ISO 8601 — dziennik szereguje po czasie serwera. */
    val odKiedy: String? = null,
    val trwanieMs: Long? = null,
    /** Ile nieudanych prób złożyło się na tę przerwę. */
    val prob: Int? = null,
    /** Zdanie z `powodOdmowy` — mówi, CZEGO szukać. */
    val powod: String? = null,
    /** Rodzaj sieci w chwili zapisu: „Wi-Fi", „komórkowa", „ethernet". */
    val siec: String? = null,
    /** Adres kolektora — z niego widać drugą podsieć. */
    val adres: String? = null,
    /** Adres serwera z ustawień kolektora — bywa różny na różnych sztukach. */
    val serwer: String? = null,
    /** `czasy_zadan`: paczka czasów odpowiedzi per ekran i trasa (`CzasyZadan.kt`). */
    val czasy: List<WierszCzasow>? = null,
)

/* ── Odpowiedzi ───────────────────────────────────────────────────────── */

@Serializable
data class QueueIdResponse(val queueId: Long, val kind: String? = null)

@Serializable
data class OkResponse(val ok: Boolean = true)

@Serializable
data class ApiErrorBody(
    val error: String? = null,
    val available: Double? = null,
    /** Odmowa nadania kodu (0.37.0): `podmiana` albo `zajety`. */
    val powod: String? = null,
    /** Kod stojący dziś na kartotece — do pokazania STARY → NOWY. */
    val eanPrzed: String? = null,
    /** Symbol kartoteki, która ten kod już ma. */
    val symKolidujacy: String? = null,
    /** Znaczenie odmowy dla ekranu, np. `juz_zamknieta` przy dostawie (0.54.0). */
    val kod: String? = null,
)

/* ── Tryb A: rozkładanie faktur zakupu (redesign v2.0) ──────────────────────
   Dokument jest jednostką pracy. Aplikacja zapisuje wyłącznie lokalizację
   (D1) — bez MM i bez czekania na bufor SGT.                                  */

@Serializable
data class DeliveryDocument(
    val dokId: Long,
    val typ: String = "",
    val nrPelny: String = "",
    val dataWyst: String = "",
    val dostawca: String = "",
    /** Identyfikator kontrahenta z Subiekta; `null`, gdy dokument nie ma płatnika. */
    val khId: Long? = null,
    /**
     * Czy ten dostawca ma wgrane logo (0.56.0).
     *
     * Flaga, a nie „spróbuj i zobacz": lista dwudziestu dokumentów pytałaby
     * inaczej o dwadzieścia obrazów, z których większość nie istnieje.
     */
    val maLogo: Boolean = false,
    /** Nierozwiązane wyjątki na tym dokumencie — pasek postępu ich nie pokaże (D8). */
    val wyjatkiOtwarte: Int = 0,
    val positions: Int = 0,
    /** Dokument w buforze SGT — nadal można na nim pracować. */
    val wBuforze: Boolean = false,
    /**
     * Dokument księgowany POZA halą (kontener). Rozkłada się tak samo, ale
     * zostaje po nim przesunięcie stanu na halę — i to jedyna rzecz, którą
     * warto powiedzieć PRZED wejściem w dokument.
     */
    val wPrzyjeciach: Boolean = false,
    val linesTotal: Int = 0,
    val linesDone: Int = 0,
    val status: String? = null,
)

@Serializable
data class DeliveryDocumentsResponse(
    val documents: List<DeliveryDocument> = emptyList(),
    /** Okno listy w dniach (`DOK_DNI_WSTECZ`) — nagłówek pokazuje tę liczbę,
     *  zamiast mieć ją wpisaną po swojej stronie i cicho rozjeżdżać się
     *  z serwerem. Domyślne 14 dotyczy starszego serwera bez tego pola. */
    val dniWstecz: Int = 14,
)

@Serializable
data class DeliveryLineView(
    val id: Long,
    val twId: Long,
    val sym: String = "",
    val name: String = "",
    val qtyDoc: Double = 0.0,
    val qtyDone: Double = 0.0,
    /**
     * Jednostka z kartoteki (`szt.`, `kpl.`, `par`). Pusta = starszy serwer
     * albo kartoteka bez jednostki — `jednostka()` podstawia wtedy „szt.".
     */
    val unit: String = "",
    val locExpected: String? = null,
    val locActual: String? = null,
    val status: String = "todo",
    /**
     * Kiedy pozycję odłożono (ISO); `null` — jeszcze nikt jej nie tknął albo
     * odpowiada starszy serwer, który tego pola nie wysyła.
     *
     * Po tym układa się grupa zrobionych: ostatnio odłożona na górze, bo to
     * jej dotyczy pytanie „czy na pewno na tę półkę".
     */
    val doneAt: String? = null,
    /**
     * Stan na hali i w przyjęciach — surowy, bez korekty o kolejkę i rezerwacje.
     * Przy dostawie krajowej `stanMag` zawiera już rozkładaną partię (towar
     * figuruje na MAG od zaksięgowania dokumentu). Domyślne zera dotyczą
     * starszego serwera, który tych pól nie wysyła.
     */
    val stanMag: Double = 0.0,
    val stanMgp: Double = 0.0,
    /**
     * Podpowiedź przeslotowania — ta sama, którą niesie karta towaru (0.71.0).
     *
     * Przy odkładaniu trafia w moment decyzji: człowiek stoi z towarem w ręce
     * i właśnie wybiera półkę. `null` znaczy „nie ma czego radzić" — towar
     * rotuje wolno, leży już w strefie złotej albo o jego regale nie ma
     * reguły. Starszy serwer tego pola nie wysyła i to też jest `null`.
     */
    val zlotaStrefa: ZlotaStrefa? = null,
    /**
     * Ostatnie odłożenie, które da się jeszcze cofnąć; `null` = nie ma czego
     * (pozycja nietknięta, po korekcie albo po cofnięciu). Starszy serwer
     * tego pola nie wysyła, więc przycisku wtedy po prostu nie ma.
     */
    val cofnij: CofnijOdlozenie? = null,
    /**
     * Wszystkie odłożenia, które da się cofnąć, najstarsze pierwsze. Pozycja
     * rozłożona na dwie półki ma tu obie; `locActual` trzyma tylko ostatnią.
     */
    val odlozenia: List<CofnijOdlozenie> = emptyList(),
    /** Najnowsze nierozstrzygnięte zgłoszenie człowieka przy tej pozycji. */
    val zgloszenie: ZgloszenieLinii? = null,
    /**
     * Kody kreskowe towaru — do rozpoznania skanu BEZ SIECI
     * (`pozycjaPoKodzie`). Pusta lista u starszego serwera: wtedy bez sieci
     * pasuje tylko symbol.
     */
    val kody: List<String> = emptyList(),
)

/** Co cofnie COFNIJ: ile sztuk i z której półki. */
@Serializable
data class CofnijOdlozenie(val qty: Double = 0.0, val lok: String = "")

/** Zgłoszenie przy pozycji, które jego autor może wycofać. */
@Serializable
data class ZgloszenieLinii(val id: Long, val typLabel: String = "", val autor: String = "")

@Serializable
data class DeliveryProgress(
    val total: Int = 0,
    val done: Int = 0,
    val remaining: Int = 0,
    /** Podzbiór `done`: linie wyjęte z rutyny przez zgłoszony wyjątek (D8). */
    val problems: Int = 0,
)

@Serializable
data class DeliveryView(
    val id: Long,
    val dokId: Long = 0,
    val nrPelny: String = "",
    val dostawca: String = "",
    val dataWyst: String = "",
    val status: String = "open",
    val progress: DeliveryProgress = DeliveryProgress(),
    /** Numer przesyłki, jeśli już go podano — pytamy o niego raz na dostawę. */
    val nrPrzesylki: String? = null,
    /** `tak` / `nie` / null (nie pytano) — trzy stany, nie dwa. */
    val kurierProtokol: String? = null,
    /** Notatki biura; bez odpowiedzi blokują domknięcie dostawy. */
    val notatki: List<NotatkaDostawy> = emptyList(),
    /**
     * Magazyn skutku, gdy NIE jest halą. `null` znaczy „nie ma czego
     * przesuwać" — kolektor nie musi wtedy znać identyfikatorów z konfiguracji.
     */
    val sourceMagId: Long? = null,
    /**
     * Czy towar bez wagi i wymiarów musi być zmierzony przed odłożeniem —
     * przełącznik właściciela w panelu. Brak pola (starszy serwer) to `true`,
     * bo tak kolektor pracował, zanim przełącznik powstał.
     */
    val pomiarWymagany: Boolean = true,
    /**
     * Czy zamkniętą dostawę da się otworzyć ponownie. `null` na otwartej
     * i u starszego serwera. Powód przychodzi gotowym zdaniem — ekran ma go
     * pokazać zamiast przycisku, który by odmówił.
     */
    val otwarcie: OtwarcieDostawy? = null,
    val lines: List<DeliveryLineView> = emptyList(),
)

@Serializable
data class OtwarcieDostawy(val mozna: Boolean = false, val powod: String? = null)

@Serializable
data class OpenDeliveryResponse(val deliveryId: Long)

/** Kandydat przy niejednoznacznym kodzie kreskowym (D7). */
@Serializable
data class EanCandidate(
    val twId: Long,
    val sym: String = "",
    val name: String = "",
    val inDocument: Boolean = false,
    val qtyDoc: Double? = null,
    /** Jednostka z kartoteki; pusta = starszy serwer (patrz `jednostka()`). */
    val unit: String = "",
    val locExpected: String? = null,
)

/** Wynik skanu towaru w kontekście dostawy (dyskryminator `kind`). */
@Serializable
@OptIn(ExperimentalSerializationApi::class)
@JsonClassDiscriminator("kind")
sealed class ScanResolution {
    @Serializable @SerialName("line")
    data class Line(val line: DeliveryLineView) : ScanResolution()

    /** Kod wskazuje >1 kartotekę — operacja STOI, użytkownik wybiera (D7). */
    @Serializable @SerialName("conflict")
    data class Conflict(val code: String = "", val candidates: List<EanCandidate> = emptyList()) : ScanResolution()

    @Serializable @SerialName("off_document")
    data class OffDocument(val code: String = "", val twId: Long = 0, val sym: String = "", val name: String = "") : ScanResolution()

    @Serializable @SerialName("unknown")
    data class Unknown(val code: String = "") : ScanResolution()
}

@Serializable
data class ScanBody(val code: String)

/**
 * Notatka biura do dostawy (0.43.0).
 *
 * `odpowiedz == null` znaczy „czeka" — i to jest jedyny stan, który blokuje
 * domknięcie dostawy. Reguła siedzi na serwerze; kolektor rysuje i pyta.
 */
@Serializable
data class NotatkaDostawy(
    val id: Long = 0,
    val tresc: String = "",
    val createdAt: String = "",
    val createdBy: String = "",
    val odpowiedz: String? = null,
    val odpAt: String? = null,
    val odpBy: String? = null,
)

/** Pozycja, która przy zakończeniu dostawy stanie się wyjątkiem albo pominięciem. */
@Serializable
data class PozycjaZakonczenia(
    val lineId: Long = 0,
    val sym: String = "",
    val nazwa: String = "",
    val qtyDoc: Double = 0.0,
    /** Ile odłożono; przy pozycji nietkniętej pola nie ma. */
    val qtyDone: Double = 0.0,
    /** Jednostka z kartoteki; pusta = starszy serwer (patrz `jednostka()`). */
    val unit: String = "",
)

/**
 * Co się stanie (albo stało) przy zakończeniu dostawy.
 *
 * Dwie listy, bo to dwie różne rzeczy: `braki` idą do dostawcy jako wyjątek
 * „zła ilość", `nietkniete` są tylko pominięte. Kolektor pokazuje jedno i drugie
 * PRZED zapisem — zgłoszenie do dostawcy nie powstaje z przycisku, którego
 * skutku nikt nie widział.
 */
@Serializable
data class ZakonczenieDostawy(
    val braki: List<PozycjaZakonczenia> = emptyList(),
    val nietkniete: List<PozycjaZakonczenia> = emptyList(),
    /** Odłożone PONAD dokument — zakończenie zgłosi je biuru i dostawcy. */
    val nadmiary: List<PozycjaZakonczenia> = emptyList(),
)

/**
 * Zakończenie dostawy. `nietkniete` jest obowiązkowe, gdy są pozycje
 * nietknięte: `brak` — zgłoszenie „brak w przesyłce", `pomin` — bez
 * zgłoszenia. Bez wyboru serwer odmawia z kodem `wybor_nietknietych`.
 */
@Serializable
data class ZakonczBody(val nietkniete: String? = null)

/** Odpowiedź korekty — `adres` mówi, co stało się z półką przy korekcie do zera. */
@Serializable
data class KorektaResponse(
    val ok: Boolean = true,
    val status: String = "",
    /** `przywrocony` — adres wrócił sprzed dostawy; `zostaje` — stoi dalej. */
    val adres: String? = null,
    val lok: String? = null,
)

/** Odpowiedź na notatkę biura. Pusta nie przechodzi — serwer odmawia. */
@Serializable
data class OdpowiedzBody(val odpowiedz: String)

/**
 * Korekta ilości odłożonej (0.45.0).
 *
 * `qty` jest wartością BEZWZGLĘDNĄ, nie różnicą: człowiek przy palecie wie,
 * ile naprawdę odłożył, a nie o ile się pomylił. Serwer przelicza z niej status
 * pozycji, więc korekta w dół otwiera ją z powrotem do dokończenia.
 */
@Serializable
data class KorektaBody(val qty: Double)

/* ── Drogi powrotu z pomyłki (serwer: `services/cofanie-dostawy.ts`) ───────
   `adres` mówi, co stało się z adresem w Subiekcie: `anulowany` — błędny
   zapis nie wyszedł; `zapisany` — poszedł zapis poprawiający; `bez_zmian` —
   odłożenie adresu nie zmieniało. Ekran mówi to człowiekowi, bo od tego
   zależy, czy karta towaru pokaże nowy adres od razu, czy po kolejce.      */

@Serializable
data class CofniecieOdlozeniaResponse(
    val ok: Boolean = true,
    val adres: String = "bez_zmian",
    /** To odłożenie domknęło dostawę, a cofnięcie ją otworzyło. */
    val otwartaPonownie: Boolean = false,
    /** Pozycja po cofnięciu — ekran otwiera ją od razu do ponownego skanu. */
    val line: DeliveryLineView? = null,
)

@Serializable
data class ZmianaPolkiBody(val location: String, val recznie: Boolean? = null)

@Serializable
data class ZmianaPolkiResponse(val ok: Boolean = true, val lok: String = "", val adres: String = "bez_zmian")

@Serializable
data class OtwarcieResponse(val ok: Boolean = true, val wycofane: Int = 0, val przywrocone: Int = 0)

@Serializable
data class WycofanieResponse(val ok: Boolean = true, val statusLinii: String? = null)

/* ── Szukanie zgubionego kolektora — lustro services/szukanie-kolektora.ts ── */

@Serializable
data class WezwanieKolektora(
    val przez: String,
    val od: String,
    val doKiedy: String,
    /** Kolektor zapytał od chwili wezwania, czyli dzwoni. */
    val odebrane: Boolean = false,
)

/** Odpowiedź na pytanie kolektora o własne wezwanie; `null` = cisza. */
@Serializable
data class WezwanieResponse(val wezwanie: WezwanieKolektora? = null)

@Serializable
data class KolektorView(
    val deviceId: String,
    val etykieta: String,
    /* `osoba` na drucie, inna nazwa tutaj: `osoba` jest już rozszerzeniem
       stanu sesji w `core.session`, a dwa znaczenia jednej nazwy w jednym
       ekranie to pomyłka czekająca na okazję. */
    @SerialName("osoba") val ostatniaOsoba: String? = null,
    val zalogowany: Boolean = false,
    val ostatnioWidziany: String? = null,
    val slucha: Boolean = false,
    val wezwanie: WezwanieKolektora? = null,
)

/** `ten` to `x-device` pytającego — samego siebie się nie szuka. */
@Serializable
data class KolektoryResponse(val kolektory: List<KolektorView> = emptyList(), val ten: String? = null)

@Serializable
data class WezwijResponse(val ok: Boolean = true, val kolektor: KolektorView? = null)

@Serializable
data class KoniecSzukaniaResponse(val ok: Boolean = true, val bylo: Boolean = false)

@Serializable
data class PutawayLineBody(
    val location: String,
    val qty: Double? = null,
    /**
     * Rozjazd lokalizacji (§4.3) — decyduje magazynier, nie serwer: „ZAMIEŃ"
     * gdy towar przeniesiono, „DODAJ" gdy leży teraz w dwóch miejscach.
     * `null` = ścieżka bez rozjazdu (serwer przyjmuje domyślne `replace`).
     */
    val locAction: LocApplyAction? = null,
    /** Kod WPISANY z ręki, nie zeskanowany — zasila raport etykiet do przedruku. */
    val recznie: Boolean? = null,
)

/** Wybór operatora przy skanie innej półki niż oczekiwana (§4.3). */
@Serializable
enum class LocApplyAction {
    @SerialName("add") ADD,
    @SerialName("replace") REPLACE,
}

@Serializable
data class PutawayLineResponse(
    val ok: Boolean = true,
    val queueId: Long? = null,
    val mismatch: Boolean = false,
    val status: String = "",
)

/* ── Faza 2: wyjątki jako obiekt pierwszej klasy (D8) ────────────────────────
   Wyjątek to wiersz w bazie ze zdjęciem, nie notatka w głowie magazyniera —
   inaczej nie da się go zmierzyć ani zgłosić reklamacji dostawcy.            */

@Serializable
data class ProblemView(
    val id: Long,
    val deliveryId: Long? = null,
    val lineId: Long? = null,
    val typ: String = "",
    /** Nazwa kategorii policzona przez serwer — także dla kluczy sprzed 0.21.0. */
    val typLabel: String? = null,
    val qty: Double? = null,
    /** Numer katalogowy artykułu spoza dokumentu (błędny / niezamówiony). */
    val symObcy: String? = null,
    /** Ile miało przyjść tego, co zamówiono, a nie dostarczono. */
    val zamiastIlosc: Double? = null,
    /** Ilość z dokumentu w chwili zgłoszenia — snapshot, nie odczyt na żywo. */
    val qtyDok: Double? = null,
    val opis: String? = null,
    val hasPhoto: Boolean = false,
    val createdAt: String = "",
    val createdBy: String? = null,
    // Co postanowiło biuro (0.357.0). Do 0.356.0 kolektor pobierał wyłącznie
    // nierozwiązane, więc te trzy pola nie miały jak do niego dotrzeć —
    // zgłoszenie po zamknięciu po prostu znikało z ekranu.
    val resolvedAt: String? = null,
    val resolvedNote: String? = null,
    val resolvedBy: String? = null,
    /** Kontekst do listy „nierozwiązane" — bez wchodzenia w dostawę. */
    val docNumber: String? = null,
    val sym: String? = null,
    val name: String? = null,
    /** Jednostka z kartoteki; pusta = starszy serwer (patrz `jednostka()`). */
    val unit: String = "",
)

@Serializable
data class ProblemsResponse(val problems: List<ProblemView> = emptyList())

@Serializable
data class RaiseProblemBody(
    val typ: String,
    val lineId: Long? = null,
    val qty: Double? = null,
    /** Numer katalogowy artykułu, którego NIE MA na dokumencie. */
    val symObcy: String? = null,
    /** Ile miało przyjść zamiast tego, co przyszło (opcjonalne w formularzu). */
    val zamiastIlosc: Double? = null,
    val opis: String? = null,
    /** JPEG w base64 — dowód do reklamacji; serwer zapisuje na dysk. */
    val photoBase64: String? = null,
)

/**
 * Numer przesyłki i odpowiedź o protokole kuriera — dane CAŁEJ paczki,
 * pytane raz na dostawę, więc idą osobną trasą na dostawie, nie w zgłoszeniu.
 */
@Serializable
data class PrzesylkaBody(
    val nrPrzesylki: String? = null,
    /** `tak` albo `nie`; null znaczy „nie pytano". */
    val kurierProtokol: String? = null,
)

@Serializable
data class RaiseProblemResponse(val id: Long)

@Serializable
data class ResolveProblemBody(val note: String? = null)

/** Kartoteka z kolizji EAN — symbol i nazwa zamiast surowego tw_Id. */
@Serializable
data class KolizjaTowar(
    val twId: Long = 0,
    /** Pusty = kartoteka skasowana po zapisaniu kolizji; zostaje samo twId. */
    val sym: String = "",
    val name: String = "",
)

/** Kolizja EAN w kartotece — raport dla biura (§4.5). */
@Serializable
data class EanConflictRow(
    val ean: String = "",
    val hits: Int = 0,
    val autoResolved: Int = 0,
    val twIds: List<Long> = emptyList(),
    /** Puste przy starszym serwerze — karta wraca wtedy do listy twIds. */
    val towary: List<KolizjaTowar> = emptyList(),
    val lastSeen: String = "",
    /* ── CO BIURO POSTANOWIŁO (0.360.0) ─────────────────────────────────────
       `null` przy starszym serwerze i przy kolizji, o której nikt się jeszcze
       nie wypowiedział — to dla hali ta sama sytuacja: nikt nie odpowiedział. */
    val rozstrzygniecie: RozstrzygniecieKolizji? = null,
    /**
     * Trafienia PO decyzji.
     *
     * Przy `poprawione` liczba większa od zera znaczy, że poprawka nie
     * zadziałała — i to nie jest niczyja ocena, tylko fakt: biuro obiecało,
     * że kolizja zniknie, a kod zatrzymał kogoś jeszcze raz. Przy
     * `dopuszczone` ta sama liczba nie znaczy nic złego.
     */
    val trafienPoDecyzji: Int = 0,
)

@Serializable
data class RozstrzygniecieKolizji(
    /** `poprawione` albo `dopuszczone` — hala reaguje na nie odwrotnie. */
    val rodzaj: String = "",
    val notatka: String? = null,
    val at: String = "",
    val przez: String = "",
)

@Serializable
data class EanConflictsResponse(val conflicts: List<EanConflictRow> = emptyList())

/* ── Tożsamość: login i hasło, sesja urządzenia (plan §7) ─────────────────── */

@Serializable
data class LoginBody(val login: String, val haslo: String)

@Serializable
data class UserDto(
    val userId: Long = 0,
    /** `null` = konto-ślad z migracji historii: audyt na nie wskazuje, zalogować się nim nie da. */
    val login: String? = null,
    val name: String = "",
    val role: String = "magazynier",
    val active: Boolean = true,
)

@Serializable
data class LoginResponse(val token: String = "", val user: UserDto = UserDto())

/**
 * Odpowiedź `/api/auth/me`.
 *
 * Nie niesie stanu blokady ani TTL — sesja nie wygasa sama. Odpowiada na jedno
 * pytanie: czy zapamiętany token nadal wskazuje czynne konto.
 */
@Serializable
data class MeResponse(val user: UserDto = UserDto())

/** Czy instalacja nie ma jeszcze żadnego konta (kolektor pyta przy starcie). */
@Serializable
data class SetupResponse(val potrzebne: Boolean = false)

/** Założenie konta. Uprawnienie autora rozstrzyga sesja, nie drugi sekret w ciele. */
@Serializable
data class CreateUserBody(
    val name: String,
    val login: String,
    val haslo: String,
    val role: String? = null,
)

@Serializable
data class CreateUserResponse(val user: UserDto = UserDto())

/* ── Meldunek o operacjach odrzuconych na kolektorze ────────────────────────
   Bufor offline to plik na urządzeniu, a urządzenie zginie albo zostanie
   zresetowane. Operacja, której serwer nie przyjął, znikała razem z plikiem —
   bez śladu i bez odpowiedzi na pytanie „co się stało z moim skanem".        */

@Serializable
data class OdrzuconaOperacja(
    val rodzaj: String = "",
    val twId: Long? = null,
    val powod: String = "",
    /** Kod HTTP, którym serwer odmówił. */
    val status: Int = 0,
    /** Ile razy próbowaliśmy przed poddaniem się. */
    val proby: Int = 0,
    /**
     * Czas WYKONANIA na kolektorze w ISO 8601, nie czas dosłania. Operacja
     * mogła czekać w buforze godzinami — bez tego pola audyt datowałby ją na
     * moment, w którym się o niej dowiedział.
     */
    val at: String? = null,
)

@Serializable
data class MeldunekOdrzuconych(val operacje: List<OdrzuconaOperacja> = emptyList())

@Serializable
data class MeldunekPrzyjety(val przyjeto: Int = 0)

/* ── Kosze zwrotowe (Etap 3 zwrotów Allegro) — lustro routes/kosze.ts ─────── */

@Serializable
data class KoszRow(
    val id: Long,
    val kod: String,
    val status: String = "",
    val zwrotow: Int = 0,
    val pozycji: Int = 0,
    val odlozonych: Int = 0,
    /** `zwroty` albo `karton`; puste = starszy serwer, czyli zawsze zwroty. */
    val rodzaj: String = "zwroty",
)

@Serializable
data class KoszeResponse(val kosze: List<KoszRow> = emptyList())

@Serializable
data class StanMagazynu(
    /** Kod magazynu z Subiekta — ten sam napis, który biuro widzi u siebie. */
    val kod: String = "",
    val stan: Double = 0.0,
    /**
     * `MAG` | `MGP` | `ZWROTY` | null — po roli, nie po kodzie, poznaje się
     * regał zwrotów. Kod jest napisem z konfiguracji klienta i porównywanie go
     * w interfejsie byłoby magicznym łańcuchem. Pusta = starszy serwer.
     */
    val rola: String? = null,
)

@Serializable
data class KoszPozycja(
    val id: Long,
    val twId: Long,
    val symbol: String = "",
    val nazwa: String = "",
    val ilosc: Double = 0.0,
    val status: String = "todo",
    /** Jednostka z kartoteki; pusta = starszy serwer, `jednostka()` da „szt.". */
    val unit: String = "",
    /**
     * Gdzie ten towar jeszcze leży — magazyny z niezerowym stanem, malejąco.
     *
     * Przy zwrocie pytanie pada częściej niż przy dostawie: „na regale zwrotów
     * zostały jeszcze 3" mówi, czy kosz jest rozniesiony w całości.
     */
    val stany: List<StanMagazynu> = emptyList(),
    /** Podpowiedź przeslotowania — ta sama, którą niesie karta towaru. */
    val zlotaStrefa: ZlotaStrefa? = null,
    /** Powód pominięcia; niepusty wyłącznie przy statusie `skipped`. */
    val powod: String? = null,
    /** Odłożona na PÓŹNIEJ — stoi na końcu listy, ale wciąż czeka na odłożenie. */
    val pozniejAt: String? = null,
    /* ── CO BIURO Z TYM ZROBIŁO (0.358.0) ───────────────────────────────────
       Serwer oddaje te trzy pola przy KAŻDEJ pozycji od 0.77.0. Kolektor ich
       nie deklarował, więc kotlinx po cichu je zjadał — i pominięcie zamknięte
       przez biuro wyglądało na ekranie hali dokładnie tak samo jak pominięcie,
       którym nikt się nie zajął. Dane leciały po drucie i lądowały w koszu.  */
    val zalatwioneAt: String? = null,
    val zalatwionePrzez: String? = null,
    val zalatwioneNotatka: String? = null,
    /** Adres ŻYWY z kartoteki (serwer koryguje o kolejkę) — nie snapshot. */
    val lokOczekiwana: String? = null,
    /**
     * Wszystkie adresy tego towaru, pickingowy pierwszy; pusta = starszy serwer.
     *
     * Zwrot wraca pojedynczo i najtaniej dołożyć go tam, gdzie ten towar już
     * leży — półka pickingowa bywa pełna albo daleko od miejsca, w którym
     * magazynier akurat stoi.
     */
    val lokalizacje: List<String> = emptyList(),
    val lokFaktyczna: String? = null,
    val mmStatus: String? = null,
)

@Serializable
data class KoszView(
    val id: Long,
    val kod: String,
    val status: String = "",
    val pozycje: List<KoszPozycja> = emptyList(),
    val odlozonych: Int = 0,
    /**
     * Numer przesunięcia MM z Subiekta, gdy kosz powstał z dokumentu.
     * NULL = kosz złożony w aplikacji, czyli ten, po którym ZAKOŃCZ kolejkuje
     * MM cofające bufor. Przy koszu z dokumentu kolektor nie obiecuje żadnego
     * dokumentu — powrotny wystawia biuro.
     */
    val mmNumer: String? = null,
    /**
     * `zwroty` albo `karton` (0.122.0). Karton zbiera się na hali, więc przy
     * statusie `otwarty` ekran pokazuje dokładanie towaru zamiast rozkładania.
     */
    val rodzaj: String = "zwroty",
)

@Serializable
data class KoszResponse(val kosz: KoszView)

/** Wynik skanu towaru w koszu: pozycja ALBO uczciwe „nie z tego kosza". */
@Serializable
data class KoszSkan(
    val pozycjaId: Long? = null,
    val poza: Boolean = false,
    val symbol: String = "",
    val nieznany: Boolean = false,
)

/* ── KARTON: rozkładanie od zera (0.122.0) — lustro routes/karton.ts ──────── */

@Serializable
data class KartonyResponse(val kartony: List<KoszRow> = emptyList())

/** Dodanie towaru; `ilosc` pominięta znaczy JEDNĄ SZTUKĘ, bo tak działa skan. */
@Serializable
data class DodajDoKartonuBody(
    val code: String? = null,
    /** Wskazanie z listy wyszukiwarki — ma pierwszeństwo przed `code`. */
    val twId: Long? = null,
    val ilosc: Double? = null,
)

@Serializable
data class IloscKartonuBody(val ilosc: Double)

/** Wynik anulowania: `usuniety` = pusty karton zniknął z bazy, nie ma dokąd wracać. */
@Serializable
data class AnulowanieKartonu(val usuniety: Boolean = false)

/** Odpowiedź dodania: pozycja po zsumowaniu ALBO uczciwe „nie znam kodu". */
@Serializable
data class DodanieDoKartonu(
    val pozycjaId: Long? = null,
    val symbol: String = "",
    val nazwa: String = "",
    /** Ilość PO dodaniu — drugi skan tego samego towaru podnosi tę pozycję. */
    val ilosc: Double = 0.0,
    val nieznany: Boolean = false,
)

/* ── Przyjęcia na regał zwrotów (kosze z dokumentu MM) ────────────────────── */

@Serializable
data class PrzyjecieRow(
    val dokId: Long,
    /** Liczba z numeru — ta napisana odręcznie na kartce przy koszu. */
    val numer: String,
    val nrPelny: String = "",
    val data: String = "",
    val pozycji: Int = 0,
    /** nietkniety | w_rozkladaniu | rozlozony | poza_aplikacja */
    val stan: String = "nietkniety",
    val koszId: Long? = null,
    val odlozonych: Int = 0,
)

@Serializable
data class PrzyjeciaResponse(val przyjecia: List<PrzyjecieRow> = emptyList())

@Serializable
data class OtworzPrzyjecieBody(val numer: String)

@Serializable
data class OdlozKoszBody(
    val lokalizacja: String,
    val recznie: Boolean = false,
    /**
     * Czym potwierdzono adres (0.189.0): `polka` — zeskanowana etykieta regału,
     * `towar` — drugi skan tego samego towaru, `wpis` — klawiatura albo
     * przycisk ODŁÓŻ TUTAJ. Serwer po tym wie, które odłożenie było
     * ZWERYFIKOWANE półką, a które tylko potwierdzone; `manual_entry` zapisuje
     * wyłącznie `wpis`, żeby raport etykiet do przedruku został prawdziwy.
     *
     * `recznie` zostaje w ciele żądania dla starszych serwerów, które o tym
     * polu nie wiedzą — i musi się z nim zgadzać.
     */
    val potwierdzenie: String? = null,
)

@Serializable
data class OdlozKoszResponse(val ok: Boolean = true, val mismatch: Boolean = false)

/** Pominięcie pozycji, której w koszu nie ma. Powód jest treścią zgłoszenia. */
@Serializable
data class PominKoszBody(val powod: String)

/* Zadanie z panelu obsługi klienta — pomiar lub weryfikacja przy fizycznym towarze. */
@Serializable
data class ZadanieTerenowe(
    val id: Long,
    val rodzaj: String,
    val tytul: String,
    val instrukcja: String,
    val twId: Long? = null,
    val symbol: String? = null,
    val nazwaTowaru: String? = null,
    val lokalizacja: String? = null,
    val priorytet: String = "normalny",
    val status: String,
    val utworzonoAt: String,
    val utworzonoPrzez: String,
    val przypisanoPrzez: String? = null,
    val przypisanoUserId: Long? = null,
    // Odesłanie do biura (0.352.0). Domyślne `null` jest tu ważniejsze niż
    // zwykle: kolektor ze starszym APK dostaje te pola od nowego serwera
    // i ma je zignorować, a nie wywrócić się na deserializacji.
    val odeslanoPrzez: String? = null,
    val powodKod: String? = null,
    val powod: String? = null,
    // Wiek zlecenia liczy SERWER (0.352.0). Kolektor ma własny zegar, który
    // bywa przestawiony — „zlecone 4 dni temu" policzone na nim wyglądałoby
    // na fakt, nie będąc nim. `null` przy zadaniu zamkniętym.
    val zleconeOdMs: Long? = null,
    // Zdjęcia od hali (§13.3, 0.352.0) — sama lista, bez treści plików.
    val zalaczniki: List<ZalacznikZadania> = emptyList(),
    val wynik: String? = null,
    val wykonanoPrzez: String? = null,
    /** Skąd zadanie: `liczenie` prowadzi do ekranu liczenia, nie do pola wyniku. */
    val zrodlo: String? = null,
)
@Serializable data class ZadaniaTerenoweResponse(val zadania: List<ZadanieTerenowe> = emptyList())
@Serializable data class ZadanieTerenoweResponse(val zadanie: ZadanieTerenowe)
@Serializable data class WynikZadaniaBody(val wynik: String)

/**
 * Odesłanie zadania do biura (0.352.0).
 *
 * `powod` jest opcjonalny, bo kod niesie już całą decyzję. Wymóg pisania
 * stałby dokładnie tam, gdzie dekalog ergonomii każe go nie stawiać: kciuk
 * w rękawicy, klawiatura ekranowa i człowiek stojący przed pustą półką.
 */
@Serializable data class ZalacznikZadania(
    val id: Long,
    val opis: String? = null,
    val at: String,
    val przez: String,
)

@Serializable data class OdeslijZadanieBody(val powodKod: String, val powod: String? = null)

/**
 * Zdjęcie do zadania terenowego (§13.3, 0.352.0).
 *
 * Kadr jedzie base64 w JSON, jak przy niezgodności w dostawie — kolektor
 * koduje go do ~200 KB (`PhotoCapture.encode`), a trasa przyjmuje do 4 MiB
 * ciała. Podpis nieobowiązkowy: kciuk w rękawicy ma zrobić zdjęcie, a nie
 * opisać je zdaniem.
 */
@Serializable data class ZalacznikZadaniaBody(val fotoBase64: String, val opis: String? = null)
