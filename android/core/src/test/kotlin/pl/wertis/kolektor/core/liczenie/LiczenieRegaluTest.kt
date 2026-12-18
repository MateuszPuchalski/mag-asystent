package pl.wertis.kolektor.core.liczenie

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import pl.wertis.kolektor.core.net.CofnijLiczenieBody
import pl.wertis.kolektor.core.net.LiczenieBody
import pl.wertis.kolektor.core.net.ListaRegalu
import pl.wertis.kolektor.core.net.PozycjaRegalu
import pl.wertis.kolektor.core.net.ProductCard
import pl.wertis.kolektor.core.net.StockView
import pl.wertis.kolektor.core.net.WynikLiczenia
import pl.wertis.kolektor.core.net.WertisJson

/* Liczenie regałami. Każdy test broni jednej rzeczy, którą ekran mógłby
   zrobić po cichu źle: zgubić towar, policzyć go dwa razy albo pokazać stan. */

class LiczenieRegaluTest {

    private fun poz(id: Long, tu: Boolean = false, inne: List<String> = emptyList(), ean: String? = null) =
        PozycjaRegalu(twId = id, symbol = "S$id", ean = ean, inneAdresy = inne, policzonoTu = tu)

    private val regal = regalZListy(ListaRegalu("A01-02", listOf(poz(1, tu = true), poz(2), poz(3, inne = listOf("B01-01")))))

    private fun czesc(id: Long, vararg pozostale: String) =
        WynikLiczenia(id = null, twId = id, zgodne = null, czesciowe = true, pozostaleAdresy = pozostale.toList())

    @Test fun `policzone juz tutaj ida na koniec, licznik je liczy`() {
        assertEquals(listOf(2L, 3L), regal.kolejka.map { it.twId })
        assertEquals(listOf(1L), regal.zrobione.map { it.twId })
        assertEquals("policzone 1 z 3", regal.opisLicznika())
        assertEquals(2L, regal.biezaca?.twId)
    }

    @Test fun `powrot na regal mowi, ile zrobiono, a przeliczenie idzie pierwsze`() {
        val l = ListaRegalu("A01-02", listOf(poz(1, tu = true), poz(2), poz(3).copy(przeliczTu = true)))
        val s = regalZListy(l)
        assertEquals(listOf(3L, 2L), s.kolejka.map { it.twId })
        assertEquals("Wracasz do regału A01-02: policzone 1 z 3, zostało 1, do przeliczenia 1", s.opisPowrotu())
        assertNull(regalZListy(ListaRegalu("A01-02", listOf(poz(2)))).opisPowrotu())
        // po zapisie flaga znika, żeby policzony towar nie wołał o przeliczenie drugi raz
        val po = s.wybierz(3).poZapisie(WynikLiczenia(id = 7, twId = 3, zgodne = true))
        assertFalse(po.zrobione.first { it.twId == 3L }.przeliczTu)
    }

    @Test fun `regal policzony innego dnia mowi date, dzisiejszy nie`() {
        val dzis = java.time.LocalDate.of(2026, 12, 18)
        val wczoraj = dzis.minusDays(1).atTime(12, 0).atZone(java.time.ZoneId.systemDefault()).toInstant().toString()
        val stary = regalZListy(ListaRegalu("A01-02", listOf(poz(1, tu = true).copy(policzonoAt = wczoraj), poz(2, tu = true).copy(policzonoAt = wczoraj))))
        assertTrue("policzony wczoraj nie wraca do liczenia", stary.koniec)
        assertEquals("Regał A01-02 liczony 17.12: policzone 2 z 2", stary.opisPowrotu(dzis))
        val dzisiaj = dzis.atTime(8, 0).atZone(java.time.ZoneId.systemDefault()).toInstant().toString()
        val swiezy = regalZListy(ListaRegalu("A01-02", listOf(poz(1, tu = true).copy(policzonoAt = dzisiaj), poz(2))))
        assertEquals("Wracasz do regału A01-02: policzone 1 z 2, zostało 1", swiezy.opisPowrotu(dzis))
    }

    @Test fun `kolejnosc serwera zostaje, tylko przeliczenie idzie przed nia`() {
        val l = ListaRegalu("A01-02", listOf(poz(7), poz(8).copy(wDostawie = true), poz(9).copy(przeliczTu = true)))
        assertEquals(listOf(9L, 7L, 8L), regalZListy(l).kolejka.map { it.twId })
        val json = WertisJson.decodeFromString(ListaRegalu.serializer(), """{"kod":"A","pozycje":[{"twId":1,"symbol":"S","wDostawie":true}]}""")
        assertTrue(json.pozycje[0].wDostawie)
    }

    @Test fun `zdjety adres widac w toascie i w linii poprzednio`() {
        val w = WynikLiczenia(id = null, twId = 2, zgodne = null, czesciowe = true, adresUsuniety = "A01-02")
        val o = ostatniWynik("S2", w, ilosc = 0.0, unit = "szt.")
        assertEquals("Zapisane. Usunąłem A01-02 z lokalizacji towaru, COFNIJ przywróci", opisWyniku(o))
        assertTrue(opisPoprzednio(o).endsWith("· usunięty adres A01-02"))
        assertEquals("Zgadza się", opisWyniku(ostatniWynik("S2", WynikLiczenia(id = 1, twId = 2, zgodne = true))))
    }

    @Test fun `skan dowolnego towaru z regalu czyni go biezacym`() {
        val s = regal.wybierz(3)
        assertEquals(3L, s.biezaca?.twId)
        assertEquals(KrokLiczenia.POLICZ, s.krok)
        assertEquals(listOf(3L, 2L), s.kolejka.map { it.twId })
    }

    @Test fun `policzony juz towar wraca do liczenia bez dublowania`() {
        val s = regal.wybierz(1)
        assertEquals(1L, s.biezaca?.twId)
        assertTrue(s.zrobione.isEmpty())
        assertEquals(3, s.wszystkich)
    }

    @Test fun `znajdz dopasowuje po EAN i symbolu`() {
        val s = regalZListy(ListaRegalu("R", listOf(poz(1, ean = "012345678905"))))
        assertEquals(1L, s.znajdz("0012345678905")?.twId)
        assertEquals(1L, s.znajdz("s1")?.twId)
        assertNull(s.znajdz("999"))
    }

    @Test fun `czesc zamyka pozycje na tym regale i mowi dokad isc`() {
        val s = regal.wybierz(3).poZapisie(czesc(3, "B01-01"))
        assertEquals(listOf(2L), s.kolejka.map { it.twId })
        assertEquals(listOf(1L, 3L), s.zrobione.map { it.twId })
        assertEquals(RodzajWyniku.CZESCIOWE, s.ostatni?.rodzaj)
        assertEquals(listOf("B01-01"), s.ostatni?.pozostaleAdresy)
        assertTrue(opisWyniku(s.ostatni!!).contains("stoi też na: B01-01"))
        assertEquals(KrokLiczenia.SKANUJ, s.krok)
    }

    @Test fun `przeliczenie zostawia towar, ale nie blokuje innego`() {
        val s = regal.wybierz(2).poZapisie(WynikLiczenia(id = 5, twId = 2, zgodne = false, przelicz = true))
        assertEquals(KrokLiczenia.PRZELICZ, s.krok)
        assertEquals(2L, s.biezaca?.twId)
        // skan innego towaru przełącza, a porzucony czeka w kolejce zaraz za nim
        val inny = s.wybierz(3)
        assertEquals(listOf(3L, 2L), inny.kolejka.map { it.twId })
        assertEquals(KrokLiczenia.POLICZ, inny.krok)
        assertTrue(s.spozaRegalu(poz(9)).biezacaSpozaRegalu)
        // POMIŃ wymaga ponownego skanu
        val p = s.pomin()
        assertEquals(KrokLiczenia.SKANUJ, p.krok)
        assertEquals(3L, p.biezaca?.twId)
    }

    @Test fun `zgodne i roznica zamykaja pozycje`() {
        val a = regal.wybierz(2).poZapisie(WynikLiczenia(id = 5, twId = 2, zgodne = true))
        assertEquals(RodzajWyniku.ZGODNE, a.ostatni?.rodzaj)
        val b = a.wybierz(3).poZapisie(WynikLiczenia(id = 6, twId = 3, zgodne = false))
        assertEquals(RodzajWyniku.ROZNICA, b.ostatni?.rodzaj)
        assertTrue(b.koniec)
        assertEquals("policzone 3 z 3", b.opisLicznika())
    }

    @Test fun `towar spoza regalu liczy sie osobno od licznika`() {
        val s = regal.spozaRegalu(poz(9))
        assertTrue(s.biezacaSpozaRegalu)
        assertEquals(9L, s.biezaca?.twId)
        assertEquals(KrokLiczenia.POLICZ, s.krok)
        val z = s.poZapisie(WynikLiczenia(id = 7, twId = 9, zgodne = true))
        assertFalse(z.biezacaSpozaRegalu)
        assertEquals(listOf(9L), z.spoza.map { it.twId })
        assertEquals("policzone 1 z 3 · spoza regału 1", z.opisLicznika())
        assertEquals(2L, z.biezaca?.twId)
    }

    @Test fun `towar z kartoteki regalu nie staje sie spoza`() {
        val s = regal.spozaRegalu(poz(3))
        assertFalse(s.biezacaSpozaRegalu)
        assertEquals(3L, s.biezaca?.twId)
    }

    @Test fun `pominiecie towaru spoza go porzuca`() {
        val s = regal.spozaRegalu(poz(9)).pomin()
        assertFalse(s.biezacaSpozaRegalu)
        assertTrue(s.spoza.isEmpty())
        assertEquals(2L, s.biezaca?.twId)
    }

    @Test fun `pusty regal pozwala liczyc tylko spoza`() {
        val s = regalZListy(ListaRegalu("Z99", emptyList()))
        assertTrue(s.pusty)
        assertTrue(s.koniec)
        assertEquals(9L, s.spozaRegalu(poz(9)).biezaca?.twId)
    }

    @Test fun `spozniona odpowiedz dla innego towaru nic nie zmienia`() {
        val s = regal.wybierz(2)
        assertSame(s, s.poZapisie(czesc(3)))
    }

    @Test fun `zapis z regalu niesie kod regalu i nic wiecej`() {
        assertEquals(LiczenieBody(2, 4.0, null, "A01-02"), cialoZapisuRegalu("A01-02", poz(2), 4.0))
        val json = WertisJson.encodeToString(LiczenieBody.serializer(), cialoZapisuRegalu("A01-02", poz(2), 4.0))
        assertEquals("""{"twId":2,"ilosc":4.0,"lokalizacja":"A01-02"}""", json)
    }

    @Test fun `lista na dzis nie wysyla lokalizacji`() {
        val json = WertisJson.encodeToString(LiczenieBody.serializer(), LiczenieBody(2, 4.0))
        assertFalse(json.contains("lokalizacja"))
    }

    @Test fun `pozycja spoza z karty nie niesie stanu`() {
        val karta = ProductCard(
            id = 9, sym = "X9", name = "Nóż", ean = "", unit = "szt.",
            locs = listOf("a01-02", "B03-01"),
            mag = StockView(5.0, 0.0, 5.0, 0.0, 0.0, 5.0), mgp = StockView(0.0, 0.0, 0.0, 0.0, 0.0, 0.0),
        )
        val p = pozycjaSpozaRegalu("A01-02", karta)
        assertEquals(PozycjaRegalu(9, "X9", "Nóż", null, "szt.", listOf("B03-01"), false), p)
    }

    @Test fun `DTO regalu i nowego wyniku czyta odpowiedz serwera`() {
        val json = Json { ignoreUnknownKeys = true }
        val l = json.decodeFromString(
            ListaRegalu.serializer(),
            """{"kod":"A01","pozycje":[{"twId":1,"symbol":"S","nazwa":"n","ean":null,"unit":"szt.","inneAdresy":["B1"],"policzonoTu":true}]}""",
        )
        assertEquals(listOf("B1"), l.pozycje.single().inneAdresy)
        val w = json.decodeFromString(
            WynikLiczenia.serializer(),
            """{"id":null,"twId":1,"zgodne":null,"przelicz":false,"czesciowe":true,"pozostaleAdresy":["B1"]}""",
        )
        assertEquals(RodzajWyniku.CZESCIOWE, rodzajWyniku(w))
        // stary serwer: bez nowych pól
        val stary = json.decodeFromString(WynikLiczenia.serializer(), """{"id":3,"twId":1,"zgodne":true}""")
        assertEquals(RodzajWyniku.ZGODNE, rodzajWyniku(stary))
    }

    @Test fun `cofniecie przy regale wraca do towaru i wysyla kod regalu`() {
        val s = regal.wybierz(3).poZapisie(czesc(3, "B01-01"), ilosc = 5.0)
        assertTrue(s.mozeCofnac)
        assertEquals(CofnijLiczenieBody(twId = 3, lokalizacja = "A01-02"), s.cialoCofniecia(s.doCofniecia!!))
        val c = s.poCofnieciu()
        assertEquals(3L, c.biezaca?.twId)
        assertEquals(KrokLiczenia.POLICZ, c.krok)
        assertFalse(c.zrobione.any { it.twId == 3L })
        assertFalse(c.kolejka.first().policzonoTu)
    }

    @Test fun `cofniecie towaru spoza regalu wraca do niego jako spoza`() {
        val obcy = poz(9)
        val s = regal.spozaRegalu(obcy).poZapisie(WynikLiczenia(id = 7, twId = 9, zgodne = true), ilosc = 1.0)
        assertTrue(s.spoza.any { it.twId == 9L })
        val c = s.poCofnieciu()
        assertTrue(c.biezacaSpozaRegalu)
        assertEquals(9L, c.biezaca?.twId)
        assertTrue(c.spoza.isEmpty())
    }
}
