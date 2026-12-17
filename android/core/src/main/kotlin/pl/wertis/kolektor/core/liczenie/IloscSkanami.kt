package pl.wertis.kolektor.core.liczenie

import pl.wertis.kolektor.core.text.formatQty

/* ── Krok ilości: liczba z klawiatury, ze skanów albo PUSTO ─────────────────
   Drobny towar liczy się szybciej skanerem niż palcem w rękawicy. Każdy
   kolejny skan TEGO SAMEGO towaru dodaje jedną sztukę, a klawiatura zostaje
   drogą dla większych liczb i nadpisuje to, co policzył skaner.

   PIERWSZY SKAN TYLKO POTWIERDZA TOWAR. Pole zostaje puste, a sztuki liczą
   dopiero kolejne skany, od jednej. Gdyby potwierdzenie liczyło się jako
   sztuka, przy towarze liczonym palcem człowiek musiałby najpierw odjąć
   jedynkę. To błąd, który wychodzi dopiero przy remanencie.

   Wyjątek: krok ilości bez kroku skanu. Prośba o przeliczenie i liczenie
   przy okazji mają towar potwierdzony wcześniej, więc tam pierwszy skan
   w kroku ilości jest już pierwszą sztuką. Reguła jest ta sama: liczy
   każdy skan, który przyszedł PO potwierdzeniu.                            */

/** Pole ilości w kroku liczby. `zeSkanow` mówi, ile sztuk dodał skaner. */
data class PoleIlosci(val tekst: String = "", val zeSkanow: Int = 0)

/** Wpis z klawiatury nadpisuje wszystko, także liczbę ze skanów. */
fun PoleIlosci.wpisane(tekst: String): PoleIlosci = PoleIlosci(tekst = tekst, zeSkanow = 0)

/**
 * Skan tego samego towaru: jedna sztuka więcej.
 *
 * Nieczytelny wpis liczy się jak zero. Bierze się zwykle z kodu, który
 * skaner-klawiatura wpisał do pola, a taki kod nie jest żadną liczbą sztuk.
 * Powyżej górnej granicy pole stoi, bo dalsze skany to już nie liczenie.
 */
fun PoleIlosci.plusJeden(): PoleIlosci {
    val baza = iloscLiczenia(tekst) ?: 0.0
    val nowa = baza + 1.0
    if (nowa > MAKS_ILOSC_LICZENIA) return this
    return PoleIlosci(tekst = formatQty(nowa), zeSkanow = zeSkanow + 1)
}

/** W polu stoi już jakaś liczba: wpisana albo zeskanowana. */
val PoleIlosci.maLiczbe: Boolean get() = tekst.isNotBlank()

/**
 * PUSTO działa tylko przy pustym polu.
 *
 * Kto ma w polu liczbę, nie stoi przy pustej półce. Dotknięcie PUSTO
 * w rękawicy obok ZAPISZ skasowałoby wtedy policzone sztuki jednym ruchem.
 * Zablokowany przycisk jest tańszy od komunikatu (punkt 6).
 */
val PoleIlosci.pustoDostepne: Boolean get() = tekst.isBlank()

/** Co zrobić ze skanem towaru w trybie regału. */
enum class ReakcjaNaTowar {
    /** Bieżący towar w kroku ilości: jedna sztuka więcej. */
    PLUS_JEDEN,
    /** Ten towar staje się bieżący: potwierdzenie albo przełączenie. */
    WYBIERZ,
    /** Inny towar, a w polu stoi liczba: przełączenie wymaga drugiego skanu. */
    POTWIERDZ_ZMIANE,
}

/**
 * Reakcja na skan towaru `twId` przy regale.
 *
 * Skan innego towaru normalnie przełącza pozycję, bo przy regale bierze się
 * to, co jest pod ręką. Gdy w polu stoi już liczba, przełączenie bez pytania
 * wyrzuciłoby ją po cichu. Dlatego pierwszy skan tylko ostrzega, a dopiero
 * drugi skan TEGO SAMEGO towaru przełącza.
 *
 * Potwierdzeniem jest skan, nie dotknięcie: ręka i tak trzyma skaner, a cel
 * dotyku w rękawicy kosztuje więcej (punkt 4). Blokada obejmuje też liczbę
 * wpisaną palcem, bo przepada tak samo jak liczba ze skanów.
 *
 * @param czekaNaZmiane towar, o który ekran już raz ostrzegł; `null` = żaden.
 */
fun StanRegalu.reakcjaNaTowar(twId: Long, pole: PoleIlosci, czekaNaZmiane: Long?): ReakcjaNaTowar =
    reakcjaNaSkan(biezaca?.twId, krok != KrokLiczenia.SKANUJ, twId, pole, czekaNaZmiane)

/** Wspólna reguła regału i towaru bez regału; `biezacy` = towar na ekranie. */
internal fun reakcjaNaSkan(
    biezacy: Long?, wKrokuIlosci: Boolean, twId: Long, pole: PoleIlosci, czekaNaZmiane: Long?,
): ReakcjaNaTowar {
    if (biezacy == twId) return if (wKrokuIlosci) ReakcjaNaTowar.PLUS_JEDEN else ReakcjaNaTowar.WYBIERZ
    if (wKrokuIlosci && pole.maLiczbe && czekaNaZmiane != twId) return ReakcjaNaTowar.POTWIERDZ_ZMIANE
    return ReakcjaNaTowar.WYBIERZ
}

/** Zdanie przy pierwszym skanie innego towaru, gdy w polu stoi liczba. */
fun opisPotwierdzeniaZmiany(biezacy: String, pole: PoleIlosci, nowy: String): String =
    "Liczysz $biezacy, w polu ${pole.tekst}. Zapisz najpierw. Zeskanuj $nowy jeszcze raz, żeby porzucić tę liczbę"

/**
 * Jedna sztuka mniej: podwójny skan tej samej sztuki to najczęstsza pomyłka
 * przy liczeniu skanami. Działa tylko na sztuki ze skanów, bo liczbę
 * z klawiatury człowiek poprawia klawiaturą.
 */
fun PoleIlosci.minusJeden(): PoleIlosci {
    if (zeSkanow <= 0) return this
    val baza = iloscLiczenia(tekst) ?: return this
    val nowa = (baza - 1.0).coerceAtLeast(0.0)
    val skany = zeSkanow - 1
    return PoleIlosci(tekst = if (nowa == 0.0 && skany == 0) "" else formatQty(nowa), zeSkanow = skany)
}
