package pl.wertis.kolektor.core.liczenie

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import pl.wertis.kolektor.core.net.PozycjaRegalu
import pl.wertis.kolektor.core.net.ProductRow
import pl.wertis.kolektor.core.net.WertisJson
import pl.wertis.kolektor.core.net.WynikLiczenia

/* Towar spoza regału dostaje ten regał przy zapisie liczby, a człowiek
   widzi od razu, gdzie stał dotąd. Wpis symbolu prowadzi do listy wyboru
   bez stanów, bo liczenie jest ślepe. */

class TowarSpozaRegaluTest {

    private fun poz(inne: List<String>) = PozycjaRegalu(twId = 9, symbol = "S9", inneAdresy = inne)

    @Test fun `karta spoza pokazuje dotychczasowe adresy i co zrobi zapis`() {
        val o = opisSpozaRegalu("C09-09-09", poz(listOf("A01-01-01", "B02-01-01")))
        assertEquals("A01-01-01, B02-01-01", o.dotychczas)
        assertTrue(o.coZrobie.contains("dopisze mu ten regał"))
        assertTrue(o.wskazowka.startsWith("Sprawdź tam"))
    }

    @Test fun `towar bez adresu nie udaje, ze gdzies stal`() {
        val o = opisSpozaRegalu("C09-09-09", poz(emptyList()))
        assertNull(o.dotychczas)
        assertTrue(o.wskazowka.contains("żadnej lokalizacji"))
    }

    @Test fun `biezacy regal nie trafia do dotychczasowych adresow`() {
        assertEquals("A01-01-01", opisSpozaRegalu("c09-09-09", poz(listOf("A01-01-01", "C09-09-09"))).dotychczas)
    }

    @Test fun `dopisany adres widac w toascie i w linii poprzednio`() {
        val w = WynikLiczenia(id = null, twId = 9, zgodne = null, czesciowe = true, adresDopisany = "C09-09-09")
        val o = ostatniWynik("S9", w, ilosc = 2.0, unit = "szt.")
        assertEquals("Zapisane. Dopisałem C09-09-09 do lokalizacji towaru, COFNIJ odwoła", opisWyniku(o))
        assertTrue(opisPoprzednio(o).endsWith("· dopisany adres C09-09-09"))
    }

    @Test fun `niedopisany adres mowi dlaczego`() {
        val w = WynikLiczenia(id = null, twId = 9, zgodne = null, czesciowe = true, adresNiedopisany = "Pole adresów jest pełne")
        val o = ostatniWynik("S9", w)
        assertEquals("Zapisane. Regału nie dopisałem: Pole adresów jest pełne", opisWyniku(o))
        assertTrue(opisPoprzednio(o).endsWith("· adres niedopisany"))
    }

    @Test fun `stary serwer bez pol o dopisaniu dalej sie dekoduje`() {
        val w = WertisJson.decodeFromString<WynikLiczenia>("""{"id":null,"twId":9,"zgodne":null,"czesciowe":true}""")
        assertNull(w.adresDopisany)
        assertNull(w.adresNiedopisany)
    }

    private fun wiersz(id: Long, sym: String) = ProductRow(id = id, sym = sym, name = "Towar $sym", ean = "", mag = 12.0, mgp = 3.0)

    @Test fun `lista wyboru niesie symbol i nazwe, bez stanow`() {
        val w = wyborTowarow(listOf(wiersz(1, "SEK-01"), wiersz(2, "SEK-02"), wiersz(1, "SEK-01")))
        assertEquals(listOf(1L, 2L), w.map { it.twId })
        // wiersz wyszukiwarki ma stan 12, a wybór nie może go nieść dalej
        assertEquals(WyborTowaru(1, "SEK-01", "Towar SEK-01"), w.first())
        assertFalse(w.first().toString().contains("12.0"))
    }

    @Test fun `lista wyboru ma gorna granice`() {
        assertEquals(MAKS_WYBORU, wyborTowarow((1L..20L).map { wiersz(it, "S$it") }).size)
    }

    @Test fun `pelny symbol wybiera sam, niepelny prowadzi do listy`() {
        val w = wyborTowarow(listOf(wiersz(1, "SEK-01"), wiersz(2, "SEK-012")))
        assertEquals(1L, dokladnySymbol(" sek-01 ", w)?.twId)
        assertNull(dokladnySymbol("SEK", w))
    }
}
