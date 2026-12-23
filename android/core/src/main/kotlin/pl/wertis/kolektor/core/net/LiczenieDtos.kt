package pl.wertis.kolektor.core.net

import kotlinx.serialization.Serializable

/* ── DTO liczenia cyklicznego — lustro `server/src/services/liczenie.ts` ────
   LICZENIE NA ŚLEPO: żadne z tych pól nie niesie stanu ani oczekiwanej
   liczby. Ich tu nie ma celowo. Pole dopisane „na wszelki wypadek" trafi
   kiedyś na ekran, a magazynier, który widzi „powinno być 12", liczy do
   dwunastu i przestaje.                                                    */

/**
 * Zapis liczenia. Pola `null` nie jadą wcale (`explicitNulls = false`),
 * a serwer czyta brak i `null` tak samo.
 *
 * `lokalizacja` to kod regału, na którym liczono. Wysyła ją tryb regału
 * i liczenie przy okazji. Bez niej serwer porównuje liczbę z całym stanem.
 *
 * `liczonoAt` niesie WYŁĄCZNIE wynik z bufora offline: chwilę liczenia,
 * ISO 8601 w UTC. Serwer wtedy nie prosi o powtórkę, bo człowiek stoi już
 * gdzie indziej. Zwykły zapis jej nie wysyła, inaczej straciłby powtórkę.
 */
@Serializable
data class LiczenieBody(
    val twId: Long,
    val ilosc: Double,
    val zadanieId: Long? = null,
    val lokalizacja: String? = null,
    val liczonoAt: String? = null,
)

/**
 * Odpowiedź na zapis. Ani stanu, ani różnicy w sztukach — patrz nagłówek.
 *
 * Nowe pola mają wartości domyślne, bo serwer sprzed trybu regału ich
 * nie wysyła. Bez nich dekodowanie wywróciłoby każdy zapis.
 */
@Serializable
data class WynikLiczenia(
    /** Numer liczenia; `null`, gdy zapisano dopiero część z jednego regału. */
    val id: Long? = null,
    val twId: Long,
    /** `null` przy części: porównania jeszcze nie było. */
    val zgodne: Boolean? = null,
    val przelicz: Boolean = false,
    /** Towar stoi też na innych adresach, wynik będzie po wszystkich. */
    val czesciowe: Boolean = false,
    /** Adresy towaru, których w tej zmianie jeszcze nie policzono. */
    val pozostaleAdresy: List<String> = emptyList(),
    /** Regał, który zero zdjęło z lokalizacji towaru; ekran mówi to wprost. */
    val adresUsuniety: String? = null,
    /** Regał dopisany towarowi, którego kartoteka tu nie znała. */
    val adresDopisany: String? = null,
    /** Dlaczego regału NIE dopisano, choć towar tu leży; zdanie dla człowieka. */
    val adresNiedopisany: String? = null,
)

/**
 * Towar z kartoteki regału. Tak samo ślepy jak pozycja listy: bez stanu
 * i bez liczby, ani na tym regale, ani w sumie.
 */
@Serializable
data class PozycjaRegalu(
    val twId: Long,
    val symbol: String,
    val nazwa: String = "",
    val ean: String? = null,
    val unit: String = "",
    /** Pozostałe adresy towaru. Wynik przyjdzie dopiero po ich policzeniu. */
    val inneAdresy: List<String> = emptyList(),
    /** Towar policzono tu niedawno; serwer bierze pół roku, nie jedną zmianę. */
    val policzonoTu: Boolean = false,
    /** Kiedy, ISO. Brak u serwera sprzed tego pola i przy niepoliczonym. */
    val policzonoAt: String? = null,
    /** Serwer czeka na drugie liczenie tego towaru z tego regału. */
    val przeliczTu: Boolean = false,
    /** Część towaru czeka nierozłożona w dostawie; tych sztuk nie ma na regale. */
    val wDostawie: Boolean = false,
)

/**
 * Towar do liczenia bez regału (`GET /api/liczenie/towar/{twId}`). Ślepy
 * jak pozycja regału: adresy do obejścia tak, stan i liczba nie.
 */
@Serializable
data class TowarDoLiczenia(
    val twId: Long,
    val symbol: String,
    val nazwa: String = "",
    val ean: String? = null,
    val unit: String = "",
    /** Wszystkie adresy towaru: miejsca, które trzeba obejść. */
    val adresy: List<String> = emptyList(),
    /** Część towaru czeka nierozłożona w dostawie. */
    val wDostawie: Boolean = false,
    /** Biuro prosi o przeliczenie, a ta osoba może je zrobić. */
    val zlecenie: Boolean = false,
    /** Regały z liczbami tej zmiany; liczba całego towaru je zastąpi. */
    val liczoneRegaly: List<String> = emptyList(),
)

@Serializable
data class ListaRegalu(val kod: String = "", val pozycje: List<PozycjaRegalu> = emptyList())

/**
 * Czy policzyć towar przy okazji odłożenia na `lokalizacja`.
 *
 * Tak samo ślepe jak reszta: sama decyzja i jej powód, bez stanu.
 * `powod`: `zlecenie` (biuro prosi) albo `cykl` (dawno nieliczony).
 */
@Serializable
data class PrzyOkazjiOdp(val policz: Boolean = false, val powod: String? = null)

/** Cofnięcie własnego, świeżego liczenia. `lokalizacja` tylko przy regale. */
@Serializable
data class CofnijLiczenieBody(
    val twId: Long,
    val lokalizacja: String? = null,
)

/** Co cofnął serwer: całe liczenie albo część z jednego regału. */
@Serializable
data class CofniecieLiczenia(val cofnieto: String = "")

/**
 * Co już policzone (`GET /api/liczenie/postep`). Lustro
 * `server/src/services/liczenie-postep.ts`. Liczby to towary i półki,
 * nigdy sztuki, bo liczenie jest ślepe.
 */
@Serializable
data class PostepLiczenia(val gotowe: Int = 0, val wszystkich: Int = 0, val regaly: List<PostepRegalu> = emptyList())

@Serializable
data class PostepRegalu(
    val regal: String,
    /** Półki policzone do końca. */
    val gotowe: Int = 0,
    val polki: List<PostepPolki> = emptyList(),
)

@Serializable
data class PostepPolki(
    val kod: String,
    /** Ile towarów z tej półki jest policzonych. */
    val policzone: Int = 0,
    val towary: Int = 0,
    /** Najświeższe liczenie na półce, ISO; `null`, gdy żadnego. */
    val ostatnio: String? = null,
)
