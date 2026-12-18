package pl.wertis.kolektor.core.liczenie

import pl.wertis.kolektor.core.net.LocAction
import pl.wertis.kolektor.core.net.PozycjaRegalu
import pl.wertis.kolektor.core.net.TowarDoLiczenia

/* ── Zmiana adresów w trakcie liczenia ──────────────────────────────────────
   Przy półce wychodzi na jaw, że kartoteka myli się co do adresu. Magazynier
   poprawia go od razu, bez wychodzenia z liczenia (prośba właściciela).
   Karty towaru tu nie otwieramy, bo pokazuje stan, a liczenie jest ślepe.

   Zapis idzie tą samą drogą co z karty towaru (`saveLocation`, bufor offline).
   Ekran poprawia u siebie listę adresów od razu, tak jak policzy ją serwer
   (`computeNewLocs` w `routes/products.ts`). Inaczej zdanie „stoi też na”
   mówiłoby o adresie, który człowiek właśnie usunął. */

/** Nowa lista adresów po akcji, tak jak liczy ją serwer. */
fun noweAdresy(obecne: List<String>, akcja: LocAction, wartosc: String): List<String> {
    val v = wartosc.trim().uppercase()
    return when (akcja) {
        LocAction.REPLACE -> listOf(v)
        LocAction.ADD -> if (v in obecne) obecne else obecne + v
        LocAction.REMOVE -> obecne.filter { it != v }
        LocAction.PROMOTE -> if (v in obecne) listOf(v) + obecne.filter { it != v } else obecne
        // ekran liczenia nie podmienia pojedynczego adresu; serwer zrobi to sam, gdyby kiedyś
        LocAction.REPLACE_ONE -> obecne
    }
}

/**
 * Adresy towaru na regale: ten regał (jeśli kartoteka go zna) i pozostałe.
 * Towar spoza regału nie ma go jeszcze w kartotece, więc zaczyna od innych.
 */
fun adresyNaRegale(kodRegalu: String, p: PozycjaRegalu, spoza: Boolean): List<String> =
    if (spoza) p.inneAdresy else listOf(kodRegalu) + p.inneAdresy

/** Bieżąca pozycja regału z adresami po zmianie. Inne towary zostają bez zmian. */
fun StanRegalu.poZmianieAdresow(twId: Long, akcja: LocAction, wartosc: String): StanRegalu {
    fun popraw(p: PozycjaRegalu, spoza: Boolean): PozycjaRegalu =
        if (p.twId != twId) p
        else p.copy(inneAdresy = noweAdresy(adresyNaRegale(kod, p, spoza), akcja, wartosc).filter { it != kod })
    return copy(
        kolejka = kolejka.map { popraw(it, spoza = false) },
        biezacaSpoza = biezacaSpoza?.let { popraw(it, spoza = true) },
    )
}

/** Towar liczony bez regału, z adresami po zmianie. */
fun StanTowaru.poZmianieAdresow(akcja: LocAction, wartosc: String): StanTowaru =
    copy(biezacy = biezacy?.let { it.copy(adresy = noweAdresy(it.adresy, akcja, wartosc)) })

/** Zdanie po zapisie: co poszło do Subiekta. Jedno miejsce dla regału i towaru. */
fun opisZmianyAdresu(akcja: LocAction, wartosc: String): String {
    val v = wartosc.trim().uppercase()
    return when (akcja) {
        LocAction.REPLACE -> "Zostaje tylko $v"
        LocAction.ADD -> "Dopisano $v"
        LocAction.REMOVE -> "Usunięto $v"
        LocAction.PROMOTE -> "$v jest teraz podstawowy"
        LocAction.REPLACE_ONE -> "Zmieniono adres"
    } + " · czeka na zapis w Subiekcie"
}
