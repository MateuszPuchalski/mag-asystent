package pl.wertis.kolektor.core.liczenie

import org.junit.Assert.assertEquals
import org.junit.Test
import pl.wertis.kolektor.core.net.LocAction
import pl.wertis.kolektor.core.net.PozycjaRegalu
import pl.wertis.kolektor.core.net.TowarDoLiczenia

/* Zmiana adresów w trakcie liczenia. Testy bronią dwóch rzeczy: lista
   po zmianie jest ta sama, którą policzy serwer, a regał, przy którym
   człowiek stoi, nie trafia do zdania „stoi też na”. */

class AdresyTowaruTest {

    private val don = PozycjaRegalu(twId = 5, symbol = "DON-30", inneAdresy = listOf("A01-01-01", "C03-01-01"))
    private val kon = PozycjaRegalu(twId = 6, symbol = "KON-10", inneAdresy = listOf("A01-01-01"))
    private val regal = StanRegalu(kod = "B02-01-01", kolejka = listOf(don, kon))

    @Test fun `lista po akcji jak na serwerze`() {
        val l = listOf("A01-01-01", "B02-01-01")
        assertEquals(listOf("C03-01-01"), noweAdresy(l, LocAction.REPLACE, "c03-01-01"))
        assertEquals(l + "C03-01-01", noweAdresy(l, LocAction.ADD, " c03-01-01 "))
        assertEquals(l, noweAdresy(l, LocAction.ADD, "A01-01-01"))
        assertEquals(listOf("B02-01-01"), noweAdresy(l, LocAction.REMOVE, "A01-01-01"))
        assertEquals(listOf("B02-01-01", "A01-01-01"), noweAdresy(l, LocAction.PROMOTE, "B02-01-01"))
        assertEquals(l, noweAdresy(l, LocAction.PROMOTE, "X9-01-01"))
    }

    @Test fun `zostaw tylko ten regal czysci inne adresy biezacego towaru i nie rusza reszty`() {
        val po = regal.poZmianieAdresow(5, LocAction.REPLACE, "B02-01-01")
        assertEquals(emptyList<String>(), po.biezaca?.inneAdresy)
        assertEquals(listOf("A01-01-01"), po.kolejka[1].inneAdresy)
    }

    @Test fun `usuniecie innego adresu i dopisanie nowego zmieniaja zdanie stoi tez na`() {
        val usun = regal.poZmianieAdresow(5, LocAction.REMOVE, "A01-01-01")
        assertEquals(listOf("C03-01-01"), usun.biezaca?.inneAdresy)
        val dopisz = usun.poZmianieAdresow(5, LocAction.ADD, "D04-01-01")
        assertEquals(listOf("C03-01-01", "D04-01-01"), dopisz.biezaca?.inneAdresy)
    }

    @Test fun `przeniesienie gdzie indziej zostawia nowy adres, a regal nie wraca do listy`() {
        val po = regal.poZmianieAdresow(5, LocAction.REPLACE, "E05-01-01")
        assertEquals(listOf("E05-01-01"), po.biezaca?.inneAdresy)
    }

    @Test fun `towar spoza regalu zmienia dotychczasowe adresy`() {
        val spoza = regal.copy(biezacaSpoza = PozycjaRegalu(twId = 9, symbol = "SPZ", inneAdresy = listOf("A01-01-01")))
        val po = spoza.poZmianieAdresow(9, LocAction.REMOVE, "A01-01-01")
        assertEquals(emptyList<String>(), po.biezaca?.inneAdresy)
        assertEquals(9L, po.biezaca?.twId)
    }

    @Test fun `towar bez regalu dostaje nowa liste adresow`() {
        val t = StanTowaru().wybierz(TowarDoLiczenia(twId = 5, symbol = "DON-30", adresy = listOf("A01-01-01", "B02-01-01")))
        assertEquals(listOf("B02-01-01"), t.poZmianieAdresow(LocAction.REMOVE, "A01-01-01").biezacy?.adresy)
    }

    @Test fun `zdanie po zapisie mowi co poszlo i ze czeka na Subiekta`() {
        assertEquals("Zostaje tylko B02-01-01 · czeka na zapis w Subiekcie", opisZmianyAdresu(LocAction.REPLACE, "b02-01-01"))
        assertEquals("Usunięto A01-01-01 · czeka na zapis w Subiekcie", opisZmianyAdresu(LocAction.REMOVE, "A01-01-01"))
    }
}
