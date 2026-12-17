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
import pl.wertis.kolektor.core.net.ProductCard
import pl.wertis.kolektor.core.net.StockView
import pl.wertis.kolektor.core.net.TowarDoLiczenia
import pl.wertis.kolektor.core.net.WynikLiczenia

/* Liczenie od skanu towaru, bez regału. Testy bronią trzech rzeczy:
   liczba idzie jako cały towar, stan nie przecieka z karty, a ekran
   wraca do skanu z COFNIJ tylko wtedy, gdy wolno. */

class LiczenieTowaruTest {

    private val don = TowarDoLiczenia(twId = 5, symbol = "DON-30", ean = "5905", unit = "szt.", adresy = listOf("A01-01-01", "B02-01-01"))
    private val wybrany = StanTowaru().wybierz(don)

    @Test fun `skan towaru otwiera go od razu na kroku liczby`() {
        assertEquals(5L, wybrany.biezacy?.twId)
        assertEquals(KrokLiczenia.POLICZ, wybrany.krok)
        assertFalse("w kroku liczby nie cofamy", wybrany.mozeCofnac)
    }

    @Test fun `zapis bez regalu to caly towar, a cofniecie tez bez regalu`() {
        assertEquals(LiczenieBody(twId = 5, ilosc = 6.0, zadanieId = null, lokalizacja = null), cialoZapisuTowaru(don, 6.0))
        assertEquals(CofnijLiczenieBody(twId = 5, lokalizacja = null), cialoCofnieciaTowaru(don))
    }

    @Test fun `wynik wraca do skanu z COFNIJ, a cofniecie wraca do liczby`() {
        val po = wybrany.poZapisie(WynikLiczenia(id = 9, twId = 5, zgodne = true), 6.0)
        assertNull(po.biezacy)
        assertEquals(RodzajWyniku.ZGODNE, po.ostatni?.rodzaj)
        assertEquals(6.0, po.ostatni?.ilosc!!, 0.0)
        assertTrue(po.mozeCofnac)
        val cof = po.poCofnieciu()
        assertEquals(5L, cof.biezacy?.twId)
        assertEquals(KrokLiczenia.POLICZ, cof.krok)
        assertNull(cof.ostatni)
        assertFalse(cof.mozeCofnac)
    }

    @Test fun `prosba o przeliczenie trzyma towar na kroku liczby`() {
        val po = wybrany.poZapisie(WynikLiczenia(id = 9, twId = 5, zgodne = false, przelicz = true), 4.0)
        assertEquals(5L, po.biezacy?.twId)
        assertEquals(KrokLiczenia.PRZELICZ, po.krok)
        assertFalse(po.mozeCofnac)
        assertSame("odpowiedź dla innego towaru niczego nie rusza", po, po.poZapisie(WynikLiczenia(twId = 7, zgodne = true)))
    }

    @Test fun `bufor bez sieci zamyka towar bez COFNIJ`() {
        val po = wybrany.poZapisieWKolektorze(5)
        assertNull(po.biezacy)
        assertEquals(RodzajWyniku.W_KOLEKTORZE, po.ostatni?.rodzaj)
        assertFalse(po.mozeCofnac)
    }

    @Test fun `nowy towar chowa COFNIJ poprzedniego, a NIE LICZE wraca do skanu`() {
        val po = wybrany.poZapisie(WynikLiczenia(id = 9, twId = 5, zgodne = true), 6.0)
        val inny = po.wybierz(don.copy(twId = 7, symbol = "X"))
        assertFalse(inny.mozeCofnac)
        assertEquals("linia poprzednio zostaje", RodzajWyniku.ZGODNE, inny.ostatni?.rodzaj)
        assertNull(inny.pomin().biezacy)
    }

    @Test fun `skan tego samego towaru liczy sztuke, inny z liczba w polu pyta`() {
        val pole = PoleIlosci("3", 3)
        assertEquals(ReakcjaNaTowar.PLUS_JEDEN, wybrany.reakcjaNaTowar(5, pole, null))
        assertEquals(ReakcjaNaTowar.POTWIERDZ_ZMIANE, wybrany.reakcjaNaTowar(7, pole, null))
        assertEquals(ReakcjaNaTowar.WYBIERZ, wybrany.reakcjaNaTowar(7, pole, 7))
        assertEquals(ReakcjaNaTowar.WYBIERZ, StanTowaru().reakcjaNaTowar(7, pole, null))
        assertTrue(wybrany.pasuje("0005905"))
        assertTrue(wybrany.pasuje("don-30"))
        assertFalse(StanTowaru().pasuje("DON-30"))
    }

    @Test fun `towar z karty bierze adresy i kody, nic ze stanu`() {
        val karta = ProductCard(
            id = 5, sym = "DON-30", name = "Donica", ean = "", unit = "szt.", locs = listOf("a01-01-01"),
            mag = StockView(12.0, 0.0, 12.0, 0.0, 0.0, 12.0), mgp = StockView(3.0, 0.0, 3.0, 0.0, 0.0, 3.0),
        )
        val t = towarZKarty(karta)
        assertEquals(listOf("A01-01-01"), t.adresy)
        assertNull(t.ean)
        val json = Json.encodeToString(TowarDoLiczenia.serializer(), t)
        assertFalse("ślepe: $json", Regex("stan|mag|mgp|12").containsMatchIn(json))
    }

    @Test fun `opis mowi, co policzyc, i uwagi tylko gdy cos zmieniaja`() {
        val o = opisTowaru(don)
        assertEquals("A01-01-01, B02-01-01", o.adresy)
        assertTrue(o.uwagi.isEmpty())
        val bez = opisTowaru(don.copy(adresy = emptyList()))
        assertNull(bez.adresy)
        assertTrue(bez.polecenie.startsWith("Nie ma adresu"))
        val pelny = opisTowaru(don.copy(zlecenie = true, liczoneRegaly = listOf("B02-01-01"), wDostawie = true))
        assertEquals(3, pelny.uwagi.size)
        assertTrue(pelny.uwagi[1].contains("B02-01-01"))
    }

    @Test fun `stary serwer bez pol towaru tez sie dekoduje`() {
        val t = Json { ignoreUnknownKeys = true }.decodeFromString(TowarDoLiczenia.serializer(), """{"twId":5,"symbol":"DON-30"}""")
        assertEquals(emptyList<String>(), t.adresy)
        assertFalse(t.zlecenie)
    }
}
