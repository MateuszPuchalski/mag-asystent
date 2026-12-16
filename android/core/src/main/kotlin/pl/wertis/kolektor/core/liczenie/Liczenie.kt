package pl.wertis.kolektor.core.liczenie

import pl.wertis.kolektor.core.net.CofnijLiczenieBody
import pl.wertis.kolektor.core.net.LiczenieBody
import pl.wertis.kolektor.core.net.PozycjaDoLiczenia
import pl.wertis.kolektor.core.net.PozycjaRegalu
import pl.wertis.kolektor.core.net.WynikLiczenia
import pl.wertis.kolektor.core.text.formatQty
import pl.wertis.kolektor.core.text.iloscZWpisu
import pl.wertis.kolektor.core.text.jednostka

/* ── Liczenie cykliczne: przebieg jednej pozycji ────────────────────────────
   Magazyn liczy w trakcie zwykłej pracy, kilkanaście towarów dziennie.
   Ekran prowadzi po kolei: adres, skan towaru, ilość, zapis, następna.

   Reguły mieszkają tutaj, bo tylko tu mają testy. Ekran rysuje stan
   i woła te funkcje; sam niczego nie przestawia.

   KOLEJNOŚĆ LISTY NALEŻY DO SERWERA. Zlecenia biura stoją pierwsze, reszta
   idzie po adresie, czyli w kolejności chodzenia po hali. Kolektor jej
   nie sortuje, bo drugi porządek rozjechałby się z pierwszym.

   POMINIĘCIE ŻYJE TYLKO W PAMIĘCI EKRANU. Półka bywa akurat w użyciu
   przy ruchu w magazynie. To stan chwili, nie decyzja dla biura.        */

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
)

data class StanLiczenia(
    val kolejka: List<PozycjaDoLiczenia> = emptyList(),
    val krok: KrokLiczenia = KrokLiczenia.SKANUJ,
    /** Pozycje zamknięte w tej sesji ekranu: zgodne albo oddane biuru. */
    val policzone: Int = 0,
    val ostatni: OstatniWynik? = null,
    /** Ostatnio zamknięta pozycja, póki da się ją cofnąć. Bufor jej nie daje. */
    val doCofniecia: PozycjaDoLiczenia? = null,
)

/** Nowa lista z serwera, w jego kolejności. Licznik sesji zostaje. */
fun StanLiczenia.zListy(pozycje: List<PozycjaDoLiczenia>): StanLiczenia =
    copy(kolejka = pozycje, krok = KrokLiczenia.SKANUJ)

val StanLiczenia.biezaca: PozycjaDoLiczenia? get() = kolejka.firstOrNull()

/** Lista wyczerpana: „Na dziś koniec". */
val StanLiczenia.koniec: Boolean get() = kolejka.isEmpty()

/**
 * Bieżąca pozycja idzie na koniec kolejki.
 *
 * Krok wraca do SKANUJ także przy przeliczeniu. Do pominiętej pozycji
 * człowiek wraca później i może stać przy innej półce, więc skan ma ją
 * potwierdzić od nowa.
 */
fun StanLiczenia.pomin(): StanLiczenia {
    if (kolejka.isEmpty()) return this
    return copy(kolejka = kolejka.drop(1) + kolejka.first(), krok = KrokLiczenia.SKANUJ)
}

/** Skan potwierdził towar. Przeliczenie zostaje przeliczeniem. */
fun StanLiczenia.potwierdz(): StanLiczenia =
    if (krok == KrokLiczenia.SKANUJ && kolejka.isNotEmpty()) copy(krok = KrokLiczenia.POLICZ) else this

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
    return OstatniWynik(symbol, rodzaj, adresy, ilosc, unit)
}

/**
 * Zdanie o wyniku, to samo w toaście i w linii „poprzednio".
 *
 * Przy części ekran mówi, DOKĄD iść. Bez adresów człowiek musiałby
 * pamiętać, gdzie jeszcze ten towar stoi.
 */
fun opisWyniku(o: OstatniWynik): String = when (o.rodzaj) {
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
 * Stan po odpowiedzi serwera.
 *
 * Przy prośbie o przeliczenie pozycja ZOSTAJE i nie wymaga drugiego skanu:
 * człowiek nadal stoi przy tej samej półce, a skan niczego by nie dodał.
 *
 * Odpowiedź dla innego towaru niż bieżący nie zmienia nic. Taka może
 * przyjść tylko spóźniona, a przestawiłaby kolejkę pod palcem.
 */
fun StanLiczenia.poZapisie(w: WynikLiczenia, ilosc: Double? = null): StanLiczenia {
    val p = biezaca ?: return this
    if (p.twId != w.twId) return this
    val ostatni = ostatniWynik(p.symbol, w, ilosc, p.unit)
    return if (ostatni.rodzaj == RodzajWyniku.PRZELICZ) {
        copy(krok = KrokLiczenia.PRZELICZ, ostatni = ostatni, doCofniecia = null)
    } else {
        copy(kolejka = kolejka.drop(1), krok = KrokLiczenia.SKANUJ, policzone = policzone + 1, ostatni = ostatni, doCofniecia = p)
    }
}

/**
 * Stan po zapisie do bufora offline. Pozycja zamyka się jak po wyniku:
 * człowiek idzie dalej, a liczba dotrze z bufora. Prośby o przeliczenie
 * nie będzie, bo serwer nie prosi o nią przy wyniku z bufora.
 */
fun StanLiczenia.poZapisieWKolektorze(twId: Long): StanLiczenia {
    val p = biezaca ?: return this
    if (p.twId != twId) return this
    val ostatni = OstatniWynik(p.symbol, RodzajWyniku.W_KOLEKTORZE)
    return copy(kolejka = kolejka.drop(1), krok = KrokLiczenia.SKANUJ, policzone = policzone + 1, ostatni = ostatni, doCofniecia = null)
}

/**
 * Ciało zapisu. Zadanie biura jedzie także przy drugim liczeniu, bo
 * dopiero liczenie ostateczne zamyka je po stronie serwera.
 */
fun cialoZapisu(p: PozycjaDoLiczenia, ilosc: Double): LiczenieBody =
    LiczenieBody(twId = p.twId, ilosc = ilosc, zadanieId = p.zadanieId)

/** Adresy półek jako lista. Serwer rozdziela je spacją. */
fun adresy(p: PozycjaDoLiczenia): List<String> =
    p.lokalizacja.split(' ', '\t', '\n').map { it.trim() }.filter { it.isNotEmpty() }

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
fun kodPasuje(p: PozycjaDoLiczenia, kod: String): Boolean = kodPasujeDo(p.symbol, p.ean, kod)

/** To samo dopasowanie dla towaru z kartoteki regału. */
fun kodPasuje(p: PozycjaRegalu, kod: String): Boolean = kodPasujeDo(p.symbol, p.ean, kod)

/** To samo dopasowanie dla liczenia przy okazji. */
fun kodPasuje(p: PozycjaPrzyOkazji, kod: String): Boolean = kodPasujeDo(p.symbol, p.ean, kod)

private fun kodPasujeDo(symbol: String, eanTowaru: String?, kod: String): Boolean {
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

/* ── Cofnięcie pomyłkowej liczby ────────────────────────────────────────────
   Serwer cofa swoje świeże liczenie (`cofnijLiczenie` w serwisie liczenia).
   Kolektor wraca wtedy do tej pozycji w kroku liczby, bez skanu: człowiek
   stoi przy tej samej półce, bo pomyłkę widać od razu w linii „poprzednio".

   COFNIJ TYLKO W KROKU SKANU. W kroku liczby stoi już następny towar
   i jego liczba, a przełączenie wyrzuciłoby ją po cichu.                 */

val StanLiczenia.mozeCofnac: Boolean get() = doCofniecia != null && krok == KrokLiczenia.SKANUJ

/** Ciało cofnięcia z listy. Liczenie z listy nie ma regału. */
fun cialoCofniecia(p: PozycjaDoLiczenia): CofnijLiczenieBody = CofnijLiczenieBody(twId = p.twId)

/** Stan po cofnięciu na serwerze: pozycja wraca na początek, do liczby. */
fun StanLiczenia.poCofnieciu(): StanLiczenia {
    val p = doCofniecia ?: return this
    return copy(
        kolejka = listOf(p) + kolejka.filter { it.twId != p.twId },
        krok = KrokLiczenia.POLICZ,
        policzone = (policzone - 1).coerceAtLeast(0),
        ostatni = null,
        doCofniecia = null,
    )
}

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
    return "Poprzednio: ${o.symbol} —$liczba $opis"
}
