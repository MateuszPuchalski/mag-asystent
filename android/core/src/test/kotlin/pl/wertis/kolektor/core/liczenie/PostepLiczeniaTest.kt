package pl.wertis.kolektor.core.liczenie

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import pl.wertis.kolektor.core.net.PostepLiczenia
import pl.wertis.kolektor.core.net.WertisJson

/* Lista „co już policzone”. Testy bronią rozróżnienia trzech stanów półki
   i tego, że lista otwiera się na regale, przy którym człowiek stoi. */
class PostepLiczeniaTest {
    private val p = WertisJson.decodeFromString<PostepLiczenia>(
        """{"gotowe":2,"wszystkich":4,"regaly":[
          {"regal":"A01","gotowe":1,"polki":[{"kod":"A01-01-01","policzone":2,"towary":2,"ostatnio":"2026-11-12T12:00:00.000Z"}]},
          {"regal":"B02","gotowe":1,"polki":[
            {"kod":"B02-01-01","policzone":3,"towary":7,"ostatnio":"2026-12-01T12:00:00.000Z"},
            {"kod":"B02-01-02","policzone":0,"towary":4,"ostatnio":null},
            {"kod":"B02-01-03","policzone":1,"towary":1,"ostatnio":null}]}]}""",
    )

    @Test fun `trzy stany polki roznia sie znakiem`() {
        assertEquals("✓ A01-01-01 · 12.11", opisPolki(p.regaly[0].polki[0]))
        assertEquals(
            listOf("◐ B02-01-01 · policzone 3 z 7", "○ B02-01-02", "✓ B02-01-03"),
            p.regaly[1].polki.map(::opisPolki),
        )
    }

    @Test fun `regal i calosc licza polki`() {
        assertEquals("✓ wszystkie 1", opisGotowych(p.regaly[0]))
        assertEquals("1 z 3", opisGotowych(p.regaly[1]))
        assertEquals("Gotowe półki: 2 z 4", opisCalosci(p))
    }

    @Test fun `lista otwiera sie na regale biezacej polki`() {
        assertEquals(1, p.indeksRegalu("b02-01-02"))
        assertNull(p.indeksRegalu("C09-01-01"))
        assertNull(p.indeksRegalu(null))
    }
}
