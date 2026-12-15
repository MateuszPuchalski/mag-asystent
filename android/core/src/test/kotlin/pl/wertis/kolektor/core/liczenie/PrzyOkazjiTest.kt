package pl.wertis.kolektor.core.liczenie

import java.time.Instant
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import pl.wertis.kolektor.core.net.LiczenieBody
import pl.wertis.kolektor.core.net.ListaRegalu
import pl.wertis.kolektor.core.net.PozycjaDoLiczenia
import pl.wertis.kolektor.core.net.PozycjaRegalu
import pl.wertis.kolektor.core.net.PrzyOkazjiOdp
import pl.wertis.kolektor.core.net.WertisJson

/* Liczenie przy okazji i zapis bez Wi-Fi. */

class PrzyOkazjiTest {

    @Test fun `o ten sam towar pytamy najwyzej raz`() {
        val m = PamiecPrzyOkazji()
        assertTrue(m.czyPytac(1, "A01-01"))
        assertFalse(m.czyPytac(1, "A01-02"))
        assertTrue(m.czyPytac(2, "A01-01"))
    }

    @Test fun `bez adresu nie ma pytania i towar nie przepada w pamieci`() {
        val m = PamiecPrzyOkazji()
        assertFalse(m.czyPytac(1, null))
        assertFalse(m.czyPytac(1, " "))
        assertTrue(m.czyPytac(1, "A01-01"))
    }

    @Test fun `karta tylko gdy serwer prosi`() {
        assertNull(pozycjaPrzyOkazji(PrzyOkazjiOdp(false, null), 1, "S1", "", null, "", "A01"))
        val p = pozycjaPrzyOkazji(PrzyOkazjiOdp(true, "cykl"), 1, "S1", "Nóż", "", "szt.", " A01-01 ")
        assertNotNull(p)
        assertEquals("A01-01", p!!.lokalizacja)
        assertNull(p.ean)
        assertEquals("Policz przy okazji? S1 na A01-01", pytaniePrzyOkazji(p))
        assertTrue(podpisPrzyOkazji(p.copy(powod = "zlecenie")).contains("Biuro"))
    }

    @Test fun `zapis przy okazji niesie adres i nie niesie chwili liczenia`() {
        val p = PozycjaPrzyOkazji(twId = 4, symbol = "S4", lokalizacja = "B02-01-01")
        val json = WertisJson.encodeToString(LiczenieBody.serializer(), cialoPrzyOkazji(p, 3.0))
        assertEquals("""{"twId":4,"ilosc":3.0,"lokalizacja":"B02-01-01"}""", json)
    }

    @Test fun `PUSTO zapisuje zero`() {
        val p = PozycjaPrzyOkazji(twId = 4, symbol = "S4", lokalizacja = "B02")
        assertEquals(0.0, cialoPrzyOkazji(p, 0.0).ilosc, 0.0)
    }

    @Test fun `cialo do bufora dostaje chwile liczenia w UTC`() {
        val ms = Instant.parse("2026-12-15T10:20:30.456Z").toEpochMilli()
        val b = cialoDoBufora(LiczenieBody(4, 2.0, lokalizacja = "B02"), ms)
        assertEquals("2026-12-15T10:20:30.456Z", b.liczonoAt)
        assertEquals("B02", b.lokalizacja)
        val json = WertisJson.encodeToString(LiczenieBody.serializer(), b)
        assertTrue(json.contains("\"liczonoAt\":\"2026-12-15T10:20:30.456Z\""))
    }

    @Test fun `odpowiedz przy okazji czyta sie z serwera`() {
        val json = Json { ignoreUnknownKeys = true }
        assertEquals(PrzyOkazjiOdp(true, "zlecenie"), json.decodeFromString(PrzyOkazjiOdp.serializer(), """{"policz":true,"powod":"zlecenie"}"""))
        assertEquals(PrzyOkazjiOdp(false, null), json.decodeFromString(PrzyOkazjiOdp.serializer(), """{"policz":false,"powod":null}"""))
    }

    @Test fun `lista - zapis w kolektorze zamyka pozycje bez przeliczenia`() {
        val s = StanLiczenia().zListy(listOf(PozycjaDoLiczenia(1, "S1"), PozycjaDoLiczenia(2, "S2"))).potwierdz()
        val z = s.poZapisieWKolektorze(1)
        assertEquals(listOf(2L), z.kolejka.map { it.twId })
        assertEquals(1, z.policzone)
        assertEquals(RodzajWyniku.W_KOLEKTORZE, z.ostatni?.rodzaj)
        assertEquals(ZAPISANE_W_KOLEKTORZE, opisWyniku(z.ostatni!!))
        // spóźnione zamknięcie innego towaru nic nie rusza
        assertEquals(s, s.poZapisieWKolektorze(9))
    }

    @Test fun `regal - zapis w kolektorze zamyka pozycje na tym regale`() {
        val r = regalZListy(ListaRegalu("A01", listOf(PozycjaRegalu(1, "S1"), PozycjaRegalu(2, "S2")))).wybierz(1)
        val z = r.poZapisieWKolektorze(1)
        assertEquals(listOf(1L), z.zrobione.map { it.twId })
        assertEquals(2L, z.biezaca?.twId)
        assertEquals(KrokLiczenia.SKANUJ, z.krok)
        assertEquals(RodzajWyniku.W_KOLEKTORZE, z.ostatni?.rodzaj)
    }

    @Test fun `kod przy okazji pasuje po symbolu i EAN`() {
        val p = PozycjaPrzyOkazji(twId = 4, symbol = "S4", ean = "012345678905", lokalizacja = "B02")
        assertTrue(kodPasuje(p, "s4"))
        assertTrue(kodPasuje(p, "0012345678905"))
        assertFalse(kodPasuje(p, "S5"))
        assertFalse(kodPasuje(p.copy(ean = null), "012345678905"))
    }

    @Test fun `czesc przy okazji mowi spokojnie, ze wynik przyjdzie pozniej`() {
        val o = OstatniWynik("S4", RodzajWyniku.CZESCIOWE, listOf("B01", "C02"))
        assertEquals("Zapisane. Wynik będzie po policzeniu pozostałych adresów: B01, C02", opisPrzyOkazji(o))
        assertEquals("Zgadza się", opisPrzyOkazji(OstatniWynik("S4", RodzajWyniku.ZGODNE)))
    }
}
