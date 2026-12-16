package pl.wertis.kolektor.core.liczenie

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import pl.wertis.kolektor.core.net.PozycjaRegalu
import pl.wertis.kolektor.core.net.WynikLiczenia

/* Wspólne reguły jednej liczby: kod, pole ilości, wynik. Każdy test broni jednej
   rzeczy, którą ekran mógłby zrobić po cichu źle.                         */

class LiczenieTest {

    private fun poz(id: Long, sym: String = "S$id", ean: String? = null) =
        PozycjaRegalu(twId = id, symbol = sym, ean = ean)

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

    @Test fun `linia poprzednio pokazuje zapisana liczbe`() {
        val o = ostatniWynik("S1", WynikLiczenia(id = 9, twId = 1, zgodne = true), ilosc = 12.0)
        assertEquals("Poprzednio: S1 — 12 szt. · ✓ zgadza się", opisPoprzednio(o))
        assertEquals("Poprzednio: S2 — zapisane w kolektorze, czeka na sieć", opisPoprzednio(OstatniWynik("S2", RodzajWyniku.W_KOLEKTORZE)))
    }
}
