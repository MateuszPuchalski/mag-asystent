package pl.wertis.kolektor.core.liczenie

import java.time.Instant
import pl.wertis.kolektor.core.net.LiczenieBody
import pl.wertis.kolektor.core.net.PrzyOkazjiOdp

/* ── Liczenie przy okazji i liczenie bez Wi-Fi ──────────────────────────────
   Magazynier, który właśnie odłożył towar, stoi przy półce z tym towarem.
   Gdy serwer uzna, że towar czeka w cyklu, kolektor proponuje policzyć go
   od razu, na tym adresie. Odpada wtedy osobne chodzenie z listą.

   PYTANIE NIE PRZESZKADZA W GŁÓWNEJ PRACY. Błąd sieci znaczy brak pytania,
   a o jeden towar ekran pyta najwyżej raz. Pytanie przy każdym odłożeniu
   nauczyłoby odruchowego „nie teraz", a wtedy nie działałoby nigdy.       */

/** Towar i adres, przy którym człowiek właśnie stoi. Bez stanu: liczenie jest ślepe. */
data class PozycjaPrzyOkazji(
    val twId: Long,
    val symbol: String,
    val nazwa: String = "",
    val ean: String? = null,
    val unit: String = "",
    val lokalizacja: String,
    /** `zlecenie` albo `cykl`, z odpowiedzi serwera. */
    val powod: String? = null,
)

/**
 * Pamięć pytań jednej sesji ekranu. Towar odnotowany raz nie wraca, także
 * gdy serwer odpowiedział „nie": kolejne odłożenie tej partii niczego nie
 * zmienia, a żądanie kosztuje czas w martwym punkcie Wi-Fi.
 */
class PamiecPrzyOkazji {
    private val zapytane = HashSet<Long>()

    /** Czy pytać serwer o ten towar. Odnotowuje towar przy pierwszym `true`. */
    fun czyPytac(twId: Long, lokalizacja: String?): Boolean {
        if (lokalizacja.isNullOrBlank()) return false
        return zapytane.add(twId)
    }
}

/** Pozycja do pokazania albo `null`, gdy serwer nie prosi o liczenie. */
fun pozycjaPrzyOkazji(
    odp: PrzyOkazjiOdp,
    twId: Long,
    symbol: String,
    nazwa: String,
    ean: String?,
    unit: String,
    lokalizacja: String,
): PozycjaPrzyOkazji? =
    if (!odp.policz) null else PozycjaPrzyOkazji(twId, symbol, nazwa, ean?.ifBlank { null }, unit, lokalizacja.trim(), odp.powod)

/** Pytanie na karcie. Zlecenie biura mówi o sobie wprost, bo ktoś czeka na liczbę. */
fun pytaniePrzyOkazji(p: PozycjaPrzyOkazji): String = "Policz przy okazji? ${p.symbol} na ${p.lokalizacja}"

fun podpisPrzyOkazji(p: PozycjaPrzyOkazji): String =
    if (p.powod == "zlecenie") "Biuro prosi o przeliczenie tego towaru" else "Dawno nieliczony. Policz tylko sztuki z tej półki"

/**
 * Ciało zapisu przy okazji. Adres jedzie zawsze, bo człowiek liczy jedną
 * półkę, a nie cały towar. Zlecenie biura serwer dobiera sam przy wyniku.
 */
fun cialoPrzyOkazji(p: PozycjaPrzyOkazji, ilosc: Double): LiczenieBody =
    LiczenieBody(twId = p.twId, ilosc = ilosc, lokalizacja = p.lokalizacja)

/**
 * Ciało dla bufora offline: to samo plus chwila liczenia w UTC.
 *
 * Chwilę bierzemy z dotknięcia ZAPISZ, nie z wysyłki. Serwer odrzuca wynik
 * starszy niż pół godziny, a wysyłka z bufora przychodzi dowolnie później.
 */
fun cialoDoBufora(body: LiczenieBody, liczonoAtMs: Long): LiczenieBody =
    body.copy(liczonoAt = Instant.ofEpochMilli(liczonoAtMs).toString())

/**
 * Zdanie po zapisie przy okazji. Przy części mówi spokojnie, że wynik
 * przyjdzie później, bez polecenia „idź tam": człowiek wraca do odkładania,
 * a pozostałe adresy obejdzie lista albo regał.
 */
fun opisPrzyOkazji(o: OstatniWynik): String =
    if (o.rodzaj == RodzajWyniku.CZESCIOWE && o.pozostaleAdresy.isNotEmpty()) {
        "Zapisane. Wynik będzie po policzeniu pozostałych adresów: ${o.pozostaleAdresy.joinToString(", ")}"
    } else {
        opisWyniku(o)
    }

/** Zdanie po zapisie do bufora: dokąd poszła liczba i kiedy dotrze. */
const val ZAPISANE_W_KOLEKTORZE = "Zapisane w kolektorze, wyślę po powrocie sieci"
