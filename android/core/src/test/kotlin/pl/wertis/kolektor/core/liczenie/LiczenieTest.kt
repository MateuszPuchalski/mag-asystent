package pl.wertis.kolektor.core.liczenie

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import pl.wertis.kolektor.core.net.CofnijLiczenieBody
import pl.wertis.kolektor.core.net.LiczenieBody
import pl.wertis.kolektor.core.net.ListaDoLiczenia
import pl.wertis.kolektor.core.net.PozycjaDoLiczenia
import pl.wertis.kolektor.core.net.WynikLiczenia

/* Przebieg jednej pozycji liczenia cyklicznego. Każdy test broni jednej
   rzeczy, którą ekran mógłby zrobić po cichu źle.                         */

class LiczenieTest {

    private fun poz(id: Long, sym: String = "S$id", ean: String? = null, zad: Long? = null, lok: String = "A01-0$id") =
        PozycjaDoLiczenia(twId = id, symbol = sym, ean = ean, lokalizacja = lok, zadanieId = zad)

    private val lista = listOf(poz(1, zad = 70), poz(2), poz(3))

    @Test fun `lista idzie w kolejnosci serwera`() {
        /* Serwer ustawia zlecenia biura pierwsze, resztę po adresie.
           Kolektor nie ma prawa tego przestawić. */
        val s = StanLiczenia().zListy(listOf(poz(3), poz(1), poz(2)))
        assertEquals(listOf(3L, 1L, 2L), s.kolejka.map { it.twId })
        assertEquals(KrokLiczenia.SKANUJ, s.krok)
    }

    @Test fun `pominiecie przenosi pozycje na koniec bez serwera`() {
        val s = StanLiczenia().zListy(lista).pomin()
        assertEquals(listOf(2L, 3L, 1L), s.kolejka.map { it.twId })
        assertEquals(0, s.policzone)
    }

    @Test fun `pominiecie przeliczenia wymaga ponownego skanu`() {
        val s = StanLiczenia().zListy(lista).potwierdz()
            .poZapisie(WynikLiczenia(id = 1, twId = 1, zgodne = false, przelicz = true))
        assertEquals(KrokLiczenia.PRZELICZ, s.krok)
        val p = s.pomin()
        assertEquals(KrokLiczenia.SKANUJ, p.krok)
        assertEquals(1L, p.kolejka.last().twId)
    }

    @Test fun `pominiecie jedynej pozycji ja zostawia`() {
        val s = StanLiczenia().zListy(listOf(poz(5))).pomin()
        assertEquals(listOf(5L), s.kolejka.map { it.twId })
    }

    @Test fun `pusta lista to koniec, a pominiecie nic nie psuje`() {
        val s = StanLiczenia().zListy(emptyList())
        assertTrue(s.koniec)
        assertNull(s.biezaca)
        assertSame(s, s.pomin())
    }

    @Test fun `zgodne zamyka pozycje i idzie dalej`() {
        val s = StanLiczenia().zListy(lista).potwierdz()
            .poZapisie(WynikLiczenia(id = 9, twId = 1, zgodne = true))
        assertEquals(2L, s.biezaca?.twId)
        assertEquals(KrokLiczenia.SKANUJ, s.krok)
        assertEquals(1, s.policzone)
        assertEquals(OstatniWynik("S1", RodzajWyniku.ZGODNE), s.ostatni)
    }

    @Test fun `prosba o przeliczenie zostawia te sama pozycje bez skanu`() {
        val s = StanLiczenia().zListy(lista).potwierdz()
            .poZapisie(WynikLiczenia(id = 9, twId = 1, zgodne = false, przelicz = true))
        assertEquals(1L, s.biezaca?.twId)
        assertEquals(KrokLiczenia.PRZELICZ, s.krok)
        assertEquals(0, s.policzone)
        assertEquals(RodzajWyniku.PRZELICZ, s.ostatni?.rodzaj)
    }

    @Test fun `druga roznica idzie do biura i dalej`() {
        val s = StanLiczenia().zListy(lista).potwierdz()
            .poZapisie(WynikLiczenia(id = 9, twId = 1, zgodne = false, przelicz = true))
            .poZapisie(WynikLiczenia(id = 10, twId = 1, zgodne = false, przelicz = false))
        assertEquals(2L, s.biezaca?.twId)
        assertEquals(1, s.policzone)
        assertEquals(RodzajWyniku.ROZNICA, s.ostatni?.rodzaj)
    }

    @Test fun `spozniona odpowiedz dla innego towaru nic nie zmienia`() {
        val s = StanLiczenia().zListy(lista).potwierdz()
        assertSame(s, s.poZapisie(WynikLiczenia(id = 9, twId = 3, zgodne = true)))
    }

    @Test fun `potwierdzenie nie cofa przeliczenia`() {
        val s = StanLiczenia().zListy(lista).potwierdz()
            .poZapisie(WynikLiczenia(id = 9, twId = 1, zgodne = false, przelicz = true))
        assertEquals(KrokLiczenia.PRZELICZ, s.potwierdz().krok)
    }

    @Test fun `zapis niesie zadanie biura takze przy drugim liczeniu`() {
        assertEquals(LiczenieBody(1, 4.0, 70), cialoZapisu(lista[0], 4.0))
        assertEquals(LiczenieBody(2, 0.0, null), cialoZapisu(lista[1], 0.0))
    }

    @Test fun `kod pasuje po symbolu i EAN, takze z zerem z przodu`() {
        val p = poz(1, sym = "W32-01", ean = "012345678905")
        assertTrue(kodPasuje(p, "w32-01 "))
        assertTrue(kodPasuje(p, "012345678905"))
        assertTrue(kodPasuje(p, "0012345678905"))
        assertFalse(kodPasuje(p, "5901234567890"))
        assertFalse(kodPasuje(p, ""))
    }

    @Test fun `towar bez EAN nie pasuje do samych zer`() {
        assertFalse(kodPasuje(poz(1, sym = "X", ean = null), "000"))
        assertFalse(kodPasuje(poz(1, sym = "X", ean = "000"), "0"))
    }

    @Test fun `adresy rozdzielone spacja`() {
        assertEquals(listOf("A01-01", "B02-03"), adresy(poz(1, lok = " A01-01  B02-03 ")))
        assertEquals(emptyList<String>(), adresy(poz(1, lok = "")))
    }

    @Test fun `ilosc przyjmuje zero, ulamek i przecinek`() {
        assertNull(bladIlosci("0"))
        assertNull(bladIlosci("2,5"))
        assertEquals(2.5, iloscLiczenia("2,5")!!, 0.0)
    }

    @Test fun `kod kreskowy w polu ilosci ma wlasny komunikat`() {
        val b = bladIlosci("5901234567890")
        assertNotNull(b)
        assertTrue(b!!.contains("kod kreskowy"))
        assertNull(iloscLiczenia("5901234567890"))
    }

    @Test fun `pusta i ujemna ilosc to blad`() {
        assertNotNull(bladIlosci(" "))
        assertNotNull(bladIlosci("-3"))
        assertNotNull(bladIlosci("abc"))
    }

    @Test fun `DTO czyta odpowiedz serwera`() {
        val json = Json { ignoreUnknownKeys = true }
        val l = json.decodeFromString(
            ListaDoLiczenia.serializer(),
            """{"pozycje":[{"twId":7,"symbol":"A","nazwa":"n","ean":null,"unit":"szt.","lokalizacja":"","ostatnioAt":null,"zadanieId":3}]}""",
        )
        assertEquals(3L, l.pozycje.single().zadanieId)
        val w = json.decodeFromString(WynikLiczenia.serializer(), """{"id":1,"twId":7,"zgodne":false,"przelicz":true}""")
        assertTrue(w.przelicz)
    }

    @Test
    fun `brak towaru zapisuje zero bez skanu, liczba wymaga skanu`() {
        assertTrue(zapisDozwolony(KrokLiczenia.SKANUJ, pusto = true))
        assertFalse(zapisDozwolony(KrokLiczenia.SKANUJ, pusto = false))
        assertTrue(zapisDozwolony(KrokLiczenia.POLICZ, pusto = false))
        assertTrue(zapisDozwolony(KrokLiczenia.PRZELICZ, pusto = true))
    }

    @Test fun `cofniecie wraca do zamknietej pozycji w kroku liczby, bez skanu`() {
        val s = StanLiczenia().zListy(lista).potwierdz().potwierdz()
            .poZapisie(WynikLiczenia(id = 9, twId = 1, zgodne = false), ilosc = 40.0)
        assertTrue(s.mozeCofnac)
        assertEquals(CofnijLiczenieBody(twId = 1), cialoCofniecia(s.doCofniecia!!))
        val c = s.poCofnieciu()
        assertEquals(listOf(1L, 2L, 3L), c.kolejka.map { it.twId })
        assertEquals(KrokLiczenia.POLICZ, c.krok)
        assertEquals(0, c.policzone)
        assertFalse(c.mozeCofnac)
    }

    @Test fun `cofnac nie mozna z bufora, po przeliczeniu ani w kroku liczby nastepnej`() {
        val bufor = StanLiczenia().zListy(lista).potwierdz().poZapisieWKolektorze(1)
        assertFalse(bufor.mozeCofnac)
        val przelicz = StanLiczenia().zListy(lista).potwierdz()
            .poZapisie(WynikLiczenia(id = 9, twId = 1, zgodne = false, przelicz = true))
        assertFalse(przelicz.mozeCofnac)
        val dalej = StanLiczenia().zListy(lista).potwierdz()
            .poZapisie(WynikLiczenia(id = 9, twId = 1, zgodne = true)).potwierdz()
        assertFalse("następny towar ma już swoją liczbę", dalej.mozeCofnac)
    }

    @Test fun `linia poprzednio pokazuje zapisana liczbe`() {
        val s = StanLiczenia().zListy(lista).potwierdz()
            .poZapisie(WynikLiczenia(id = 9, twId = 1, zgodne = true), ilosc = 12.0)
        assertEquals("Poprzednio: S1 — 12 szt. · ✓ zgadza się", opisPoprzednio(s.ostatni!!))
        assertEquals("Poprzednio: S2 — zapisane w kolektorze, czeka na sieć", opisPoprzednio(OstatniWynik("S2", RodzajWyniku.W_KOLEKTORZE)))
    }
}
