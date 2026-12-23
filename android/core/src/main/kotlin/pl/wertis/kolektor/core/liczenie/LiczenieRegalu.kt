package pl.wertis.kolektor.core.liczenie

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import pl.wertis.kolektor.core.net.CofnijLiczenieBody
import pl.wertis.kolektor.core.net.LiczenieBody
import pl.wertis.kolektor.core.net.ListaRegalu
import pl.wertis.kolektor.core.net.PozycjaRegalu
import pl.wertis.kolektor.core.net.ProductCard
import pl.wertis.kolektor.core.net.ProductRow
import pl.wertis.kolektor.core.net.WynikLiczenia

/* ── Liczenie regałami: przebieg jednego regału ─────────────────────────────
   Magazynier skanuje etykietę regału i liczy wszystko, co na nim stoi.
   Subiekt zna ilość na towar, nie na adres. Liczba z regału to więc część,
   a wynik przychodzi dopiero po policzeniu wszystkich adresów towaru.

   KOLEJNOŚĆ JEST PODPOWIEDZIĄ, NIE NAKAZEM. Przy regale człowiek bierze to,
   co ma przed sobą. Skan dowolnego towaru z tego regału czyni go bieżącym,
   bo zmuszanie do kolejności listy kosztowałoby chodzenie wzdłuż półki.

   PROŚBA O PRZELICZENIE NIE BLOKUJE PRACY. Serwer trzyma wtedy części
   otwarte i czeka na ten towar. Kto przejdzie do innego towaru albo regału,
   zostawia go niepoliczonym: wraca do kolejki regału, a następne liczenie
   tej półki zastąpi część i porówna sumę od nowa. Blokada kazała szukać
   POMIŃ, zanim można było zrobić cokolwiek innego.

   TOWAR SPOZA REGAŁU też się liczy. Leży tu, choć kartoteka go tu nie zna.
   Serwer dolicza go do sumy i dopisuje mu ten regał, a ekran trzyma go
   osobno od licznika regału. Dotychczasowe adresy pokazuje od razu, żeby
   człowiek wiedział, gdzie sprawdzić, czy coś tam jeszcze stoi. */

data class StanRegalu(
    val kod: String = "",
    /** Do policzenia na tym regale; pierwsza pozycja jest bieżąca. */
    val kolejka: List<PozycjaRegalu> = emptyList(),
    /** Policzone tutaj: przez serwer w tej zmianie albo na tym ekranie. */
    val zrobione: List<PozycjaRegalu> = emptyList(),
    /** Towary spoza kartoteki regału, już policzone tutaj. */
    val spoza: List<PozycjaRegalu> = emptyList(),
    /** Bieżący towar spoza regału; ma pierwszeństwo przed kolejką. */
    val biezacaSpoza: PozycjaRegalu? = null,
    val krok: KrokLiczenia = KrokLiczenia.SKANUJ,
    val ostatni: OstatniWynik? = null,
    /** Ostatnio zamknięty towar tego regału, póki da się go cofnąć. */
    val doCofniecia: PozycjaRegalu? = null,
    /** Czy cofany towar był spoza regału: wraca wtedy na swoje miejsce. */
    val doCofnieciaSpoza: Boolean = false,
)

/**
 * Stan z odpowiedzi serwera. Policzone już tutaj idą na koniec: zostają
 * widoczne, ale nie zabierają miejsca przed tym, co zostało do zrobienia.
 */
fun regalZListy(l: ListaRegalu): StanRegalu {
    val (zrobione, kolejka) = l.pozycje.partition { it.policzonoTu && !it.przeliczTu }
    // czekające przeliczenie pierwsze, potem kolejność serwera (bez rezerwacji przodem)
    return StanRegalu(kod = l.kod, kolejka = kolejka.sortedByDescending { it.przeliczTu }, zrobione = zrobione)
}

/**
 * Zdanie przy powrocie na regał, na którym ktoś już liczył.
 * Bez niego licznik „policzone 3 z 7” wyglądałby jak pomyłka ekranu.
 * Liczenie sprzed dnia dostaje datę: „policzony” bez niej nie mówi, czy to
 * dzisiejsza praca, czy sprzed miesięcy. `null`, gdy regał jest świeży.
 */
fun StanRegalu.opisPowrotu(dzis: LocalDate = LocalDate.now()): String? {
    if (zrobione.isEmpty()) return null
    val kiedy = zrobione.mapNotNull { dzienLiczenia(it.policzonoAt) }.maxOrNull()
    val przelicz = kolejka.count { it.przeliczTu }
    val reszta = kolejka.size - przelicz
    val czesci = buildList {
        if (reszta > 0) add("zostało $reszta")
        if (przelicz > 0) add("do przeliczenia $przelicz")
    }
    val ogon = if (czesci.isEmpty()) "" else ", " + czesci.joinToString(", ")
    val gdzie = if (kiedy == null || !kiedy.isBefore(dzis)) "Wracasz do regału $kod" else "Regał $kod liczony ${kiedy.format(DZIEN)}"
    return "$gdzie: policzone ${zrobione.size} z $wszystkich$ogon"
}

internal val DZIEN = DateTimeFormatter.ofPattern("dd.MM")

/** Dzień liczenia w strefie kolektora; `null`, gdy serwer nie podał albo podał źle. */
internal fun dzienLiczenia(iso: String?): LocalDate? =
    iso?.let { runCatching { Instant.parse(it).atZone(ZoneId.systemDefault()).toLocalDate() }.getOrNull() }

val StanRegalu.biezaca: PozycjaRegalu? get() = biezacaSpoza ?: kolejka.firstOrNull()

val StanRegalu.biezacaSpozaRegalu: Boolean get() = biezacaSpoza != null

/** Towary z kartoteki regału, bez tych spoza niego. */
val StanRegalu.wszystkich: Int get() = kolejka.size + zrobione.size

/** Regał bez ani jednego towaru w kartotece. Liczyć można tylko spoza. */
val StanRegalu.pusty: Boolean get() = wszystkich == 0

/** Nic nie zostało: „Regał policzony". */
val StanRegalu.koniec: Boolean get() = biezaca == null

/** Licznik w nagłówku. Towar spoza regału nie podbija „z Y", bo go tu nie było. */
fun StanRegalu.opisLicznika(): String {
    val baza = "policzone ${zrobione.size} z $wszystkich"
    return if (spoza.isEmpty()) baza else "$baza · spoza regału ${spoza.size}"
}

/**
 * Towar z tego regału pasujący do kodu: najpierw niepoliczony, potem
 * policzony, na końcu spoza. `null` znaczy „zapytaj serwer".
 */
fun StanRegalu.znajdz(kod: String): PozycjaRegalu? =
    biezacaSpoza?.takeIf { kodPasuje(it, kod) }
        ?: kolejka.firstOrNull { kodPasuje(it, kod) }
        ?: zrobione.firstOrNull { kodPasuje(it, kod) }
        ?: spoza.firstOrNull { kodPasuje(it, kod) }

/** Czy ten towar stoi w kartotece regału albo był już tu liczony. */
fun StanRegalu.zawiera(twId: Long): Boolean =
    kolejka.any { it.twId == twId } || zrobione.any { it.twId == twId } ||
        spoza.any { it.twId == twId } || biezacaSpoza?.twId == twId

/**
 * Skan potwierdził towar `twId`; ten towar staje się bieżący i czeka na liczbę.
 *
 * Policzony już tutaj wraca do liczenia. Serwer i tak zastępuje część
 * z tego regału, więc druga liczba niczego nie dubluje. Towar porzucony
 * w przeliczeniu zostaje w kolejce, tuż za nowym bieżącym.
 *
 * Zwraca `this`, gdy towaru tu nie ma.
 */
fun StanRegalu.wybierz(twId: Long): StanRegalu {
    if (biezaca?.twId == twId) return copy(krok = KrokLiczenia.POLICZ)
    kolejka.firstOrNull { it.twId == twId }?.let { p ->
        return copy(kolejka = listOf(p) + kolejka.filter { it.twId != twId }, biezacaSpoza = null, krok = KrokLiczenia.POLICZ)
    }
    zrobione.firstOrNull { it.twId == twId }?.let { p ->
        return copy(
            kolejka = listOf(p) + kolejka,
            zrobione = zrobione.filter { it.twId != twId },
            biezacaSpoza = null,
            krok = KrokLiczenia.POLICZ,
        )
    }
    spoza.firstOrNull { it.twId == twId }?.let { p ->
        return copy(spoza = spoza.filter { it.twId != twId }, biezacaSpoza = p, krok = KrokLiczenia.POLICZ)
    }
    return this
}

/**
 * Towar spoza regału staje się bieżący, od razu na kroku liczby.
 *
 * Skan już go potwierdził, a ekran mówi wprost, że kartoteka go tu nie
 * zna. Dodatkowe „czy na pewno" byłoby drugim potwierdzeniem tego samego.
 */
fun StanRegalu.spozaRegalu(p: PozycjaRegalu): StanRegalu {
    if (zawiera(p.twId)) return wybierz(p.twId)
    return copy(biezacaSpoza = p, krok = KrokLiczenia.POLICZ)
}

/**
 * Pozycja z karty towaru, tylko pola potrzebne do rozpoznania.
 *
 * Karta niesie stany, a liczenie jest ślepe. Dlatego kopiujemy symbol,
 * nazwę i kody, a reszta karty nie wychodzi poza tę funkcję.
 */
fun pozycjaSpozaRegalu(kodRegalu: String, c: ProductCard): PozycjaRegalu = PozycjaRegalu(
    twId = c.id,
    symbol = c.sym,
    nazwa = c.name,
    ean = c.ean.ifBlank { null },
    unit = c.unit,
    inneAdresy = c.locs.filter { !it.equals(kodRegalu, ignoreCase = true) },
    policzonoTu = false,
)

/**
 * Bieżąca pozycja idzie na koniec kolejki. Towar spoza regału po prostu
 * znika: nic o nim nie zapisano, a kolejka regału go nie zna.
 */
fun StanRegalu.pomin(): StanRegalu {
    if (biezacaSpoza != null) return copy(biezacaSpoza = null, krok = KrokLiczenia.SKANUJ)
    if (kolejka.isEmpty()) return this
    return copy(kolejka = kolejka.drop(1) + kolejka.first(), krok = KrokLiczenia.SKANUJ)
}

/**
 * Stan po odpowiedzi serwera.
 *
 * Przy przeliczeniu towar zostaje bieżący i nie wymaga skanu, jak w liście.
 * Serwer podmieni część z tego regału, a części z innych zostawi.
 *
 * Część i wynik ostateczny zamykają pozycję tak samo. Dla tego regału
 * praca jest skończona, a pozostałe adresy mówi linia „poprzednio".
 */
fun StanRegalu.poZapisie(w: WynikLiczenia, ilosc: Double? = null): StanRegalu {
    val p = biezaca ?: return this
    if (p.twId != w.twId) return this
    val ostatni = ostatniWynik(p.symbol, w, ilosc, p.unit)
    if (ostatni.rodzaj == RodzajWyniku.PRZELICZ) return copy(krok = KrokLiczenia.PRZELICZ, ostatni = ostatni, doCofniecia = null)
    return zamknij(p, ostatni).copy(doCofniecia = p, doCofnieciaSpoza = biezacaSpoza != null)
}

/**
 * Stan po zapisie do bufora offline. Pozycja zamyka się jak po części:
 * dla tego regału praca jest skończona, a liczba dotrze z bufora.
 */
fun StanRegalu.poZapisieWKolektorze(twId: Long): StanRegalu {
    val p = biezaca ?: return this
    if (p.twId != twId) return this
    return zamknij(p, OstatniWynik(p.symbol, RodzajWyniku.W_KOLEKTORZE)).copy(doCofniecia = null, doCofnieciaSpoza = false)
}

private fun StanRegalu.zamknij(p: PozycjaRegalu, ostatni: OstatniWynik): StanRegalu {
    val zamkniety = p.copy(policzonoTu = true, przeliczTu = false)
    return if (biezacaSpoza != null) {
        copy(spoza = spoza + zamkniety, biezacaSpoza = null, krok = KrokLiczenia.SKANUJ, ostatni = ostatni)
    } else {
        copy(kolejka = kolejka.drop(1), zrobione = zrobione + zamkniety, krok = KrokLiczenia.SKANUJ, ostatni = ostatni)
    }
}

/**
 * Ciało zapisu z regału. Bez zadania biura: serwer sam znajduje otwarte
 * zlecenie przeliczenia tego towaru i zamyka je wynikiem z regału.
 */
fun cialoZapisuRegalu(kodRegalu: String, p: PozycjaRegalu, ilosc: Double): LiczenieBody =
    LiczenieBody(twId = p.twId, ilosc = ilosc, zadanieId = null, lokalizacja = kodRegalu)

/* ── Cofnięcie pomyłkowej liczby ────────────────────────────────────────────
   Serwer cofa część z TEGO regału albo całe liczenie, gdy ta część domknęła
   sumę (`cofnijLiczenie` w serwisie liczenia). Ekran wraca do towaru
   w kroku liczby, bez skanu: człowiek stoi przy tej samej półce.

   COFNIJ TYLKO W KROKU SKANU. W kroku liczby stoi już następny towar
   i jego liczba, a przełączenie wyrzuciłoby ją po cichu.                 */

val StanRegalu.mozeCofnac: Boolean get() = doCofniecia != null && krok == KrokLiczenia.SKANUJ && biezacaSpoza == null

fun StanRegalu.cialoCofniecia(p: PozycjaRegalu): CofnijLiczenieBody = CofnijLiczenieBody(twId = p.twId, lokalizacja = kod)

fun StanRegalu.poCofnieciu(): StanRegalu {
    val p = doCofniecia ?: return this
    val otwarty = p.copy(policzonoTu = false)
    val bez = copy(
        zrobione = zrobione.filter { it.twId != p.twId },
        spoza = spoza.filter { it.twId != p.twId },
        krok = KrokLiczenia.POLICZ,
        ostatni = null,
        doCofniecia = null,
        doCofnieciaSpoza = false,
    )
    return if (doCofnieciaSpoza) {
        bez.copy(biezacaSpoza = otwarty)
    } else {
        bez.copy(kolejka = listOf(otwarty) + kolejka.filter { it.twId != p.twId })
    }
}

/* ── Towar spoza regału: co ekran mówi przy nim ─────────────────────────────
   Zapis liczby dopisze ten regał do lokalizacji towaru. Stare adresy zostają,
   bo nie wiemy, czy tam coś jeszcze stoi. Dlatego karta pokazuje je wprost:
   to miejsca do sprawdzenia, a zero przy tamtym regale zdejmie zbędny adres. */

data class OpisSpoza(
    /** Zdanie pod nagłówkiem karty: co się stanie po zapisie. */
    val coZrobie: String,
    /** Dotychczasowe adresy jednym ciągiem; `null`, gdy towar nie miał żadnego. */
    val dotychczas: String?,
    /** Zdanie pod adresami: po co je pokazujemy. */
    val wskazowka: String,
)

fun opisSpozaRegalu(kodRegalu: String, p: PozycjaRegalu): OpisSpoza {
    val stare = p.inneAdresy.filter { !it.equals(kodRegalu, ignoreCase = true) }
    return OpisSpoza(
        coZrobie = "Kartoteka nie zna go na $kodRegalu. Policz sztuki stojące tutaj. Zapis dopisze mu ten regał",
        dotychczas = stare.takeIf { it.isNotEmpty() }?.joinToString(", "),
        wskazowka = if (stare.isEmpty()) {
            "Nie miał dotąd żadnej lokalizacji. Ten regał będzie pierwszą"
        } else {
            "Sprawdź tam, czy coś zostało. Pusty regał policz zerem, adres zejdzie"
        },
    )
}

/* ── Wybór towaru po wpisanym symbolu ───────────────────────────────────────
   Część towarów nie ma EAN-u, więc człowiek wpisuje symbol. Symbol bywa
   niepełny albo pasuje do kilku kartotek. Wtedy ekran pokazuje krótką listę
   do wyboru. Dotyk na wierszu potwierdza towar tak, jak skan, bo człowiek
   sam wpisał kod i porównuje symbol z etykietą na półce.

   Wynik wyszukiwarki niesie stany, a liczenie jest ślepe. Z wiersza bierzemy
   wyłącznie numer, symbol i nazwę. */

data class WyborTowaru(val twId: Long, val symbol: String, val nazwa: String)

/** Ile wierszy na liście. Więcej to już przewijanie, a nie wybór. */
const val MAKS_WYBORU = 8

fun wyborTowarow(wyniki: List<ProductRow>): List<WyborTowaru> =
    wyniki.distinctBy { it.id }.take(MAKS_WYBORU).map { WyborTowaru(it.id, it.sym, it.name) }

/**
 * Wpis pasuje dokładnie do jednego symbolu z listy. Wtedy wybór jest
 * zbędny: człowiek wpisał cały symbol, a lista tylko by go powtórzyła.
 */
fun dokladnySymbol(wpis: String, wybor: List<WyborTowaru>): WyborTowaru? =
    wybor.filter { it.symbol.trim().equals(wpis.trim(), ignoreCase = true) }.singleOrNull()
