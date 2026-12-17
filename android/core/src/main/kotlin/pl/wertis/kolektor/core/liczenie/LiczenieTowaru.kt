package pl.wertis.kolektor.core.liczenie

import pl.wertis.kolektor.core.net.CofnijLiczenieBody
import pl.wertis.kolektor.core.net.LiczenieBody
import pl.wertis.kolektor.core.net.ProductCard
import pl.wertis.kolektor.core.net.TowarDoLiczenia
import pl.wertis.kolektor.core.net.WynikLiczenia

/* ── Liczenie od skanu towaru, bez regału ───────────────────────────────────
   Człowiek trzyma towar albo stoi przy nim i nie chce szukać etykiety regału.
   Skan towaru na pierwszym ekranie liczenia otwiera ten towar od razu na
   kroku liczby: skan już potwierdził, że to on.

   LICZY SIĘ CAŁOŚĆ, ze wszystkich miejsc. Bez etykiety nie wiemy, przy
   którym regale stoi człowiek, więc liczba nie może być częścią jednego
   adresu. Ekran pokazuje adresy z kartoteki, żeby wiedział, gdzie zajrzeć.
   Serwer porównuje liczbę z całym stanem i adresów nie zmienia.

   Po zapisie ekran wraca do skanu regału albo towaru, a wynik zostaje
   w linii „poprzednio” z COFNIJ. Prośba o przeliczenie trzyma towar na
   kroku liczby, jak przy regale.                                         */

data class StanTowaru(
    /** Liczony towar; `null` = ekran czeka na skan regału albo towaru. */
    val biezacy: TowarDoLiczenia? = null,
    val krok: KrokLiczenia = KrokLiczenia.POLICZ,
    val ostatni: OstatniWynik? = null,
    /** Ostatnio zamknięty towar, póki da się go cofnąć. */
    val doCofniecia: TowarDoLiczenia? = null,
)

/**
 * Towar staje się bieżący, od razu na kroku liczby. Linia „poprzednio”
 * zostaje, ale COFNIJ znika: w kroku liczby stoi już nowy towar.
 */
fun StanTowaru.wybierz(t: TowarDoLiczenia): StanTowaru =
    copy(biezacy = t, krok = KrokLiczenia.POLICZ, doCofniecia = null)

/** NIE LICZĘ: towar odpada bez zapisu, ekran wraca do skanu. */
fun StanTowaru.pomin(): StanTowaru = copy(biezacy = null, krok = KrokLiczenia.POLICZ)

/** Skan towaru bez regału: ta sama reguła co przy regale (`reakcjaNaSkan`). */
fun StanTowaru.reakcjaNaTowar(twId: Long, pole: PoleIlosci, czekaNaZmiane: Long?): ReakcjaNaTowar =
    reakcjaNaSkan(biezacy?.twId, biezacy != null, twId, pole, czekaNaZmiane)

fun StanTowaru.poZapisie(w: WynikLiczenia, ilosc: Double? = null): StanTowaru {
    val t = biezacy ?: return this
    if (t.twId != w.twId) return this
    val ostatni = ostatniWynik(t.symbol, w, ilosc, t.unit)
    if (ostatni.rodzaj == RodzajWyniku.PRZELICZ) return copy(krok = KrokLiczenia.PRZELICZ, ostatni = ostatni, doCofniecia = null)
    return StanTowaru(ostatni = ostatni, doCofniecia = t)
}

/** Liczba czeka w buforze: praca przy tym towarze skończona, cofnąć się nie da. */
fun StanTowaru.poZapisieWKolektorze(twId: Long): StanTowaru {
    val t = biezacy ?: return this
    if (t.twId != twId) return this
    return StanTowaru(ostatni = OstatniWynik(t.symbol, RodzajWyniku.W_KOLEKTORZE))
}

/** COFNIJ tylko w kroku skanu, z tego samego powodu co przy regale. */
val StanTowaru.mozeCofnac: Boolean get() = doCofniecia != null && biezacy == null

/** Po cofnięciu towar wraca na krok liczby, bez skanu. */
fun StanTowaru.poCofnieciu(): StanTowaru {
    val t = doCofniecia ?: return this
    return StanTowaru(biezacy = t, krok = KrokLiczenia.POLICZ)
}

/**
 * Ciało zapisu bez regału: brak `lokalizacja` to dla serwera cały towar.
 * Bez zadania biura, bo serwer sam znajdzie otwarte zlecenie przeliczenia.
 */
fun cialoZapisuTowaru(t: TowarDoLiczenia, ilosc: Double): LiczenieBody =
    LiczenieBody(twId = t.twId, ilosc = ilosc, zadanieId = null, lokalizacja = null)

fun cialoCofnieciaTowaru(t: TowarDoLiczenia): CofnijLiczenieBody = CofnijLiczenieBody(twId = t.twId, lokalizacja = null)

/**
 * Towar z karty, gdy serwer nie zna jeszcze trasy towaru (starsze wydanie).
 * Karta niesie stany, a liczenie jest ślepe, więc bierzemy tylko kody i adresy.
 */
fun towarZKarty(c: ProductCard): TowarDoLiczenia = TowarDoLiczenia(
    twId = c.id,
    symbol = c.sym,
    nazwa = c.name,
    ean = c.ean.ifBlank { null },
    unit = c.unit,
    adresy = c.locs.map { it.uppercase() },
)

/** Czy kod należy do bieżącego towaru; bez pytania serwera, bo to natychmiast. */
fun StanTowaru.pasuje(kod: String): Boolean = biezacy?.let { kodPasujeDo(it.symbol, it.ean, kod) } == true

/* ── Co ekran mówi przy towarze ─────────────────────────────────────────────
   Polecenie i adresy, bez stanu. Uwagi tylko wtedy, gdy coś zmienia liczenie:
   prośba biura, liczby z regałów tej zmiany i dostawa w drodze na półkę.   */

data class OpisTowaru(
    /** Zdanie pod nagłówkiem: co policzyć. */
    val polecenie: String,
    /** Adresy z kartoteki jednym ciągiem; `null`, gdy towar nie ma żadnego. */
    val adresy: String?,
    val uwagi: List<String>,
)

fun opisTowaru(t: TowarDoLiczenia): OpisTowaru = OpisTowaru(
    polecenie = if (t.adresy.isEmpty()) {
        "Nie ma adresu w kartotece. Policz wszystkie sztuki, które znajdziesz w magazynie"
    } else {
        "Policz sztuki ze wszystkich miejsc i wpisz sumę. Adresów to liczenie nie zmienia"
    },
    adresy = t.adresy.takeIf { it.isNotEmpty() }?.joinToString(", "),
    uwagi = buildList {
        if (t.zlecenie) add("Biuro prosi o przeliczenie tego towaru")
        if (t.liczoneRegaly.isNotEmpty()) {
            add("Dziś liczono go już na: ${t.liczoneRegaly.joinToString(", ")}. Ta liczba je zastąpi, więc policz też tam")
        }
        // sztuki przy rampie łatwo pominąć albo policzyć dwa razy; po rozłożeniu liczba porówna się czysto
        if (t.wDostawie) add("Część czeka w dostawie, jeszcze nierozłożona. Lepiej policz go po rozłożeniu dostawy")
    },
)
