package pl.wertis.kolektor.core.liczenie

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import pl.wertis.kolektor.core.net.ListaRegalu
import pl.wertis.kolektor.core.net.PozycjaRegalu
import pl.wertis.kolektor.core.net.WynikLiczenia

/* Krok ilości: skany +1, klawiatura i PUSTO. Każdy test broni liczby,
   która mogłaby przepaść albo urosnąć po cichu.                         */

class IloscSkanamiTest {

    private fun poz(id: Long) = PozycjaRegalu(twId = id, symbol = "S$id")
    private val regal = regalZListy(ListaRegalu("A01", listOf(poz(1), poz(2), poz(3))))

    @Test fun `kolejne skany licza od jednej`() {
        val p = PoleIlosci().plusJeden().plusJeden().plusJeden()
        assertEquals("3", p.tekst)
        assertEquals(3, p.zeSkanow)
    }

    @Test fun `skan dolicza do liczby wpisanej palcem`() {
        assertEquals("13", PoleIlosci().wpisane("12").plusJeden().tekst)
        assertEquals("3.5", PoleIlosci().wpisane("2,5").plusJeden().tekst)
    }

    @Test fun `klawiatura nadpisuje liczbe ze skanow`() {
        val p = PoleIlosci().plusJeden().plusJeden().wpisane("40")
        assertEquals("40", p.tekst)
        assertEquals(0, p.zeSkanow)
    }

    @Test fun `kod wpisany do pola przez skaner nie jest liczba sztuk`() {
        assertEquals("1", PoleIlosci().wpisane("5901234123457").plusJeden().tekst)
    }

    @Test fun `powyzej granicy skan nie dolicza`() {
        val p = PoleIlosci().wpisane("1000000")
        assertSame(p, p.plusJeden())
    }

    @Test fun `PUSTO tylko przy pustym polu`() {
        assertTrue(PoleIlosci().pustoDostepne)
        assertTrue(PoleIlosci().wpisane("  ").pustoDostepne)
        assertFalse(PoleIlosci().plusJeden().pustoDostepne)
        assertFalse(PoleIlosci().wpisane("0").pustoDostepne)
    }

    @Test fun `regal - skan biezacego w kroku skanu potwierdza, w kroku ilosci dolicza`() {
        assertEquals(ReakcjaNaTowar.WYBIERZ, regal.reakcjaNaTowar(1, PoleIlosci(), null))
        val s = regal.wybierz(1)
        assertEquals(ReakcjaNaTowar.PLUS_JEDEN, s.reakcjaNaTowar(1, PoleIlosci(), null))
    }

    @Test fun `regal - inny towar przy pustym polu przelacza od razu`() {
        val s = regal.wybierz(1)
        assertEquals(ReakcjaNaTowar.WYBIERZ, s.reakcjaNaTowar(2, PoleIlosci(), null))
    }

    @Test fun `regal - inny towar przy liczbie w polu wymaga drugiego skanu`() {
        val s = regal.wybierz(1)
        val pole = PoleIlosci().plusJeden()
        assertEquals(ReakcjaNaTowar.POTWIERDZ_ZMIANE, s.reakcjaNaTowar(2, pole, null))
        // ostrzeżenie o innym towarze nie potwierdza tego
        assertEquals(ReakcjaNaTowar.POTWIERDZ_ZMIANE, s.reakcjaNaTowar(2, pole, 3))
        assertEquals(ReakcjaNaTowar.WYBIERZ, s.reakcjaNaTowar(2, pole, 2))
        // liczba wpisana palcem jest chroniona tak samo
        assertEquals(ReakcjaNaTowar.POTWIERDZ_ZMIANE, s.reakcjaNaTowar(2, PoleIlosci().wpisane("7"), null))
    }

    @Test fun `regal - w przeliczeniu inny towar przelacza, a biezacy dolicza`() {
        val s = regal.wybierz(1).poZapisie(WynikLiczenia(id = 1, twId = 1, zgodne = false, przelicz = true))
        assertEquals(ReakcjaNaTowar.WYBIERZ, s.reakcjaNaTowar(2, PoleIlosci(), null))
        assertEquals(ReakcjaNaTowar.PLUS_JEDEN, s.reakcjaNaTowar(1, PoleIlosci(), null))
    }

    @Test fun `opis potwierdzenia mowi co przepadnie i co zrobic`() {
        val t = opisPotwierdzeniaZmiany("S1", PoleIlosci(tekst = "4"), "S2")
        assertTrue(t.contains("S1"))
        assertTrue(t.contains("4"))
        assertTrue(t.contains("Zeskanuj S2 jeszcze raz"))
    }

    @Test fun `minus jeden cofa podwojny skan, a liczby z klawiatury nie rusza`() {
        val trzy = PoleIlosci().plusJeden().plusJeden().plusJeden()
        assertEquals(PoleIlosci("2", 2), trzy.minusJeden())
        assertEquals(PoleIlosci(), PoleIlosci().plusJeden().minusJeden())
        val wpisane = PoleIlosci().wpisane("7")
        assertSame(wpisane, wpisane.minusJeden())
    }
}
