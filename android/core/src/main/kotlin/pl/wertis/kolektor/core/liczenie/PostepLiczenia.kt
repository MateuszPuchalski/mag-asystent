package pl.wertis.kolektor.core.liczenie

import pl.wertis.kolektor.core.net.PostepLiczenia
import pl.wertis.kolektor.core.net.PostepPolki
import pl.wertis.kolektor.core.net.PostepRegalu

/* ── Co już policzone: słowa na liście ──────────────────────────────────────
   Znak stoi przed kodem, bo sam kolor ginie w słońcu z bramy i dla osoby,
   która barw nie rozróżnia (ergonomia, punkt 7). Trzy stany, nie dwa:
   półka zaczęta i porzucona wygląda inaczej niż nietknięta.             */

val PostepPolki.gotowa: Boolean get() = towary > 0 && policzone >= towary

/** Półka gotowa dostaje datę, a zaczęta licznik; nietknięta sam kod. */
fun opisPolki(p: PostepPolki): String = when {
    p.gotowa -> listOfNotNull("✓ ${p.kod}", dzienLiczenia(p.ostatnio)?.format(DZIEN)).joinToString(" · ")
    p.policzone > 0 -> "◐ ${p.kod} · policzone ${p.policzone} z ${p.towary}"
    else -> "○ ${p.kod}"
}

fun opisGotowych(r: PostepRegalu): String =
    if (r.gotowe >= r.polki.size) "✓ wszystkie ${r.polki.size}" else "${r.gotowe} z ${r.polki.size}"

fun opisCalosci(p: PostepLiczenia): String = "Gotowe półki: ${p.gotowe} z ${p.wszystkich}"

/** Miejsce na liście regału z tą półką; `null`, gdy lista go nie zna. */
fun PostepLiczenia.indeksRegalu(kodPolki: String?): Int? =
    kodPolki?.let { k -> regaly.indexOfFirst { r -> r.polki.any { it.kod.equals(k, ignoreCase = true) } } }?.takeIf { it >= 0 }
