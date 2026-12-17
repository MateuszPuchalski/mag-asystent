package pl.wertis.kolektor.core.liczenie

import pl.wertis.kolektor.core.net.PozycjaRegalu
import pl.wertis.kolektor.core.net.WynikLiczenia
import pl.wertis.kolektor.core.text.formatQty
import pl.wertis.kolektor.core.text.iloscZWpisu
import pl.wertis.kolektor.core.text.jednostka

/* ── Liczenie cykliczne: wspólne reguły jednej liczby ───────────────────────
   Magazyn liczy w trakcie zwykłej pracy, regał po regale. Przebieg regału
   stoi w `LiczenieRegalu.kt`, a tu to, co dzieli z liczeniem przy okazji:
   kroki, wynik, dopasowanie kodu i reguły pola liczby.

   Reguły mieszkają tutaj, bo tylko tu mają testy. Ekran rysuje stan
   i woła te funkcje; sam niczego nie przestawia.                         */

/** Co ekran czeka od człowieka przy bieżącej pozycji. */
enum class KrokLiczenia {
    /** Skan towaru potwierdza, że człowiek stoi przy właściwym. */
    SKANUJ,
    /** Towar potwierdzony, czekamy na liczbę. */
    POLICZ,
    /** Serwer poprosił o drugie liczenie tej samej pozycji. */
    PRZELICZ,
}

/**
 * Jak skończyła się poprzednia pozycja — do sygnału i linii „poprzednio".
 *
 * CZESCIOWE to nie błąd: liczba z jednego regału czeka na pozostałe adresy
 * towaru. Dlatego ma dźwięk zapisu, a nie dźwięk błędu.
 *
 * W_KOLEKTORZE też nie: liczba czeka w buforze na sieć. Wyniku jeszcze nie
 * ma, ale praca przy tej półce jest skończona.
 */
enum class RodzajWyniku { ZGODNE, PRZELICZ, ROZNICA, CZESCIOWE, W_KOLEKTORZE }

data class OstatniWynik(
    val symbol: String,
    val rodzaj: RodzajWyniku,
    /** Adresy do obejścia przy wyniku częściowym; przy reszcie puste. */
    val pozostaleAdresy: List<String> = emptyList(),
    /**
     * Liczba, którą człowiek zapisał. Jego własna, więc nie psuje liczenia
     * na ślepo, a literówka po „Gotowe" widać dopiero tutaj.
     */
    val ilosc: Double? = null,
    val unit: String = "",
    /** Regał zdjęty z lokalizacji przez to zero. Ciche usunięcie łatwo przeoczyć. */
    val adresUsuniety: String? = null,
    /** Regał dopisany towarowi spoza kartoteki. Zmiana kartoteki ma być widoczna. */
    val adresDopisany: String? = null,
    /** Powód, dla którego regału nie dopisano; człowiek zrobi to na karcie. */
    val adresNiedopisany: String? = null,
)

/**
 * Rodzaj wyniku z odpowiedzi serwera.
 *
 * Brak `zgodne` bez flagi części też jest częścią. Porównania nie było,
 * więc „różnicę sprawdzi biuro" byłoby nieprawdą.
 */
fun rodzajWyniku(w: WynikLiczenia): RodzajWyniku = when {
    w.przelicz -> RodzajWyniku.PRZELICZ
    w.czesciowe || w.zgodne == null -> RodzajWyniku.CZESCIOWE
    w.zgodne == true -> RodzajWyniku.ZGODNE
    else -> RodzajWyniku.ROZNICA
}

fun ostatniWynik(symbol: String, w: WynikLiczenia, ilosc: Double? = null, unit: String = ""): OstatniWynik {
    val rodzaj = rodzajWyniku(w)
    val adresy = if (rodzaj == RodzajWyniku.CZESCIOWE) w.pozostaleAdresy else emptyList()
    return OstatniWynik(symbol, rodzaj, adresy, ilosc, unit, w.adresUsuniety, w.adresDopisany, w.adresNiedopisany)
}

/**
 * Zdanie o wyniku, to samo w toaście i w linii „poprzednio".
 *
 * Przy części ekran mówi, DOKĄD iść. Bez adresów człowiek musiałby
 * pamiętać, gdzie jeszcze ten towar stoi.
 */
fun opisWyniku(o: OstatniWynik): String = opisRodzaju(o) + dopisekAdresu(o)

/** Zdanie o zmienionym adresie, doklejane do opisu wyniku. */
private fun dopisekAdresu(o: OstatniWynik): String =
    o.adresUsuniety?.let { ". Usunąłem $it z lokalizacji towaru, COFNIJ przywróci" }
        ?: o.adresDopisany?.let { ". Dopisałem $it do lokalizacji towaru, COFNIJ odwoła" }
        ?: o.adresNiedopisany?.let { ". Regału nie dopisałem: $it" }
        ?: ""


private fun opisRodzaju(o: OstatniWynik): String = when (o.rodzaj) {
    RodzajWyniku.ZGODNE -> "Zgadza się"
    RodzajWyniku.ROZNICA -> "Zapisane, różnicę sprawdzi biuro"
    RodzajWyniku.PRZELICZ -> "Do przeliczenia"
    RodzajWyniku.W_KOLEKTORZE -> ZAPISANE_W_KOLEKTORZE
    RodzajWyniku.CZESCIOWE ->
        if (o.pozostaleAdresy.isEmpty()) {
            "Zapisane"
        } else {
            "Zapisane. Ten towar stoi też na: ${o.pozostaleAdresy.joinToString(", ")} — " +
                "policz go tam, wynik będzie po wszystkich adresach"
        }
}

/**
 * Czy kod należy do tej pozycji: EAN albo symbol.
 *
 * Wielkość liter i spacje nie mają znaczenia, bo symbol bywa wpisany
 * z ręki. Zera wiodące przy samych cyfrach też nie: skaner czyta UPC-A
 * jako EAN-13 z zerem z przodu, a kartoteka trzyma jedną z tych postaci.
 *
 * `false` nie znaczy jeszcze „zły towar". Serwer zna aliasy kodów, więc
 * ekran pyta go, zanim pokaże błąd.
 */
fun kodPasuje(p: PozycjaRegalu, kod: String): Boolean = kodPasujeDo(p.symbol, p.ean, kod)

/** To samo dopasowanie dla liczenia przy okazji. */
fun kodPasuje(p: PozycjaPrzyOkazji, kod: String): Boolean = kodPasujeDo(p.symbol, p.ean, kod)

internal fun kodPasujeDo(symbol: String, eanTowaru: String?, kod: String): Boolean {
    val k = kod.trim()
    if (k.isEmpty()) return false
    if (k.equals(symbol.trim(), ignoreCase = true)) return true
    val ean = eanTowaru?.trim().orEmpty()
    if (ean.isEmpty()) return false
    if (k == ean) return true
    val cyfry = { s: String -> s.all { it.isDigit() } }
    return cyfry(k) && cyfry(ean) && k.trimStart('0') == ean.trimStart('0') && k.trimStart('0').isNotEmpty()
}

/** Górna granica liczby. Ta sama co na serwerze: wyżej to kod kreskowy, nie ilość. */
const val MAKS_ILOSC_LICZENIA = 1_000_000.0

/** Ile cyfr ma już kod kreskowy. EAN-8 jest najkrótszy w obiegu. */
private const val CYFRY_KODU = 8

/** Ilość wpisana do liczenia; `null`, gdy nie da się jej przyjąć. */
fun iloscLiczenia(tekst: String): Double? = iloscZWpisu(tekst, MAKS_ILOSC_LICZENIA)

/**
 * Komunikat o złej ilości albo `null`, gdy liczba jest dobra.
 *
 * Pole z fokusem przyjmuje też skan, więc kod kreskowy w polu ilości
 * zdarza się naprawdę. Dlatego ma osobne zdanie, a nie ogólne „zła liczba".
 */
fun bladIlosci(tekst: String): String? {
    if (tekst.isBlank()) return "Brak liczby. Wpisz, ile policzyłeś, także 0 przy pustej półce"
    if (iloscLiczenia(tekst) != null) return null
    if (tekst.count { it.isDigit() } >= CYFRY_KODU) {
        return "To wygląda na kod kreskowy, nie na ilość. Wyczyść pole i wpisz liczbę"
    }
    return "Ilość to liczba nieujemna, np. 12 albo 2,5. Popraw wpis"
}

/**
 * Czy krok przyjmuje zapis. Liczba z pola wymaga potwierdzonego skanem
 * towaru, bo inaczej trafiłaby pod towar z sąsiedniej półki. Zero nie:
 * towaru, którego nie ma, nie da się zeskanować. Pomyłkę adresu łapie
 * prośba o przeliczenie, bo zero przy stanie powyżej zera to różnica.
 */
fun zapisDozwolony(krok: KrokLiczenia, pusto: Boolean): Boolean =
    pusto || krok != KrokLiczenia.SKANUJ

/** Linia „poprzednio" z zapisaną liczbą, żeby literówkę dało się zobaczyć. */
fun opisPoprzednio(o: OstatniWynik): String {
    val liczba = o.ilosc?.let { " ${formatQty(it)} ${jednostka(o.unit)} ·" }.orEmpty()
    val opis = when (o.rodzaj) {
        RodzajWyniku.ZGODNE -> "✓ zgadza się"
        RodzajWyniku.ROZNICA -> "zapisane, różnicę sprawdzi biuro"
        RodzajWyniku.PRZELICZ -> "⟳ do przeliczenia"
        RodzajWyniku.CZESCIOWE -> "zapisane"
        RodzajWyniku.W_KOLEKTORZE -> "zapisane w kolektorze, czeka na sieć"
    }
    val adres = o.adresUsuniety?.let { " · usunięty adres $it" }
        ?: o.adresDopisany?.let { " · dopisany adres $it" }
        ?: o.adresNiedopisany?.let { " · adres niedopisany" }
        ?: ""
    return "Poprzednio: ${o.symbol} —$liczba $opis$adres"
}
