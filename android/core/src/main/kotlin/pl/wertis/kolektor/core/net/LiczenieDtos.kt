package pl.wertis.kolektor.core.net

import kotlinx.serialization.Serializable

/* ── DTO liczenia cyklicznego — lustro `server/src/services/liczenie.ts` ────
   LICZENIE NA ŚLEPO: żadne z tych pól nie niesie stanu ani oczekiwanej
   liczby. Ich tu nie ma celowo. Pole dopisane „na wszelki wypadek" trafi
   kiedyś na ekran, a magazynier, który widzi „powinno być 12", liczy do
   dwunastu i przestaje.                                                    */

/** Pozycja listy na dziś. */
@Serializable
data class PozycjaDoLiczenia(
    val twId: Long,
    val symbol: String,
    val nazwa: String = "",
    val ean: String? = null,
    val unit: String = "",
    /** Adresy półek rozdzielone spacją; pusty = towar bez adresu. */
    val lokalizacja: String = "",
    /** Ostatnie liczenie; `null` = nie liczony nigdy. */
    val ostatnioAt: String? = null,
    /** Przeliczenie zlecone przez biuro; takie stoją na początku listy. */
    val zadanieId: Long? = null,
)

@Serializable
data class ListaDoLiczenia(val pozycje: List<PozycjaDoLiczenia> = emptyList())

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
    /** Ten regał policzono już w tej zmianie. */
    val policzonoTu: Boolean = false,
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
