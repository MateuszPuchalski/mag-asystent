package pl.wertis.kolektor.core.product

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

@OptIn(ExperimentalCoroutinesApi::class)
class PamiecObrazowTest {

    private class Dysk(var spis: Map<Long, WpisZdjecia> = emptyMap()) : SkladObrazow {
        val pliki = HashMap<Long, ByteArray>()
        var zapisowSpisu = 0
        override fun wczytajSpis() = spis
        override fun zapiszSpis(spis: Map<Long, WpisZdjecia>) { this.spis = spis; zapisowSpisu++ }
        override fun jest(id: Long) = id in pliki
        override fun czytaj(id: Long) = pliki[id]
        override fun zapisz(id: Long, bajty: ByteArray) { pliki[id] = bajty }
        override fun usun(id: Long) { pliki.remove(id) }
    }

    private val teraz = 100L * 24 * 60 * 60 * 1000
    private val stary = byteArrayOf(1)
    private val nowy = byteArrayOf(2, 2)

    private fun TestScope.pamiec(
        dysk: Dysk,
        poZmianie: (Long) -> Unit = {},
        pobierz: suspend (Long, String?) -> OdpowiedzObrazu,
    ) = PamiecObrazow(
        dysk, pobierz, backgroundScope, pamiecSztuk = 8, limitBajtow = 1000, limitWpisow = 50,
        poZmianie = poZmianie, dysk = StandardTestDispatcher(testScheduler), teraz = { teraz },
    )

    private fun zPlikiem(vararg id: Long, sprawdzono: Long = teraz) =
        Dysk(id.associateWith { WpisZdjecia("e", 1, sprawdzono, sprawdzono) })
            .also { d -> id.forEach { d.pliki[it] = stary } }

    @Test fun `plik z dysku nie czeka na cudze pobranie`() = runTest {
        val wisi = CompletableDeferred<OdpowiedzObrazu>()
        val p = pamiec(zPlikiem(2)) { _, _ -> wisi.await() }
        val pierwszy = async { p.obraz(1) }
        runCurrent()
        val drugi = async { p.obraz(2) }
        runCurrent()
        assertTrue(drugi.isCompleted)
        assertArrayEquals(stary, drugi.await())
        assertFalse(pierwszy.isCompleted)
        wisi.complete(OdpowiedzObrazu.Obraz(nowy, "n"))
        assertArrayEquals(nowy, pierwszy.await())
    }

    @Test fun `przeterminowany plik wraca od razu a nowy wchodzi w tle`() = runTest {
        val wisi = CompletableDeferred<OdpowiedzObrazu>()
        val zmienione = mutableListOf<Long>()
        val etagi = mutableListOf<String?>()
        val dysk = zPlikiem(1, sprawdzono = teraz - SWIEZOSC_MS)
        val p = pamiec(dysk, zmienione::add) { _, etag -> etagi += etag; wisi.await() }
        val a = async { p.obraz(1) }
        runCurrent()
        assertTrue(a.isCompleted)
        assertArrayEquals(stary, a.await())
        wisi.complete(OdpowiedzObrazu.Obraz(nowy, "n"))
        runCurrent()
        assertArrayEquals(nowy, p.obraz(1))
        assertEquals(listOf<String?>("e"), etagi)
        assertEquals(listOf(1L), zmienione)
    }

    @Test fun `304 odnawia swiezosc i nie zglasza zmiany`() = runTest {
        val zmienione = mutableListOf<Long>()
        val dysk = zPlikiem(1, sprawdzono = teraz - SWIEZOSC_MS)
        val p = pamiec(dysk, zmienione::add) { _, _ -> OdpowiedzObrazu.BezZmian }
        p.obraz(1)
        testScheduler.advanceTimeBy(2_000)
        runCurrent()
        assertEquals(teraz, dysk.spis[1]?.sprawdzono)
        assertTrue(zmienione.isEmpty())
    }

    @Test fun `brak sieci zostawia plik i nie zapisuje braku`() = runTest {
        val dysk = zPlikiem(1, sprawdzono = teraz - SWIEZOSC_MS)
        val p = pamiec(dysk) { _, _ -> throw IOException("brak sieci") }
        assertArrayEquals(stary, p.obraz(1))
        assertNull(p.obraz(2))
        testScheduler.advanceTimeBy(2_000)
        runCurrent()
        assertTrue(1L in dysk.pliki)
        assertNull(dysk.spis[2])
    }

    @Test fun `plik bez wpisu w spisie rysuje sie takze bez sieci`() = runTest {
        val dysk = Dysk().also { it.pliki[1] = stary }
        val p = pamiec(dysk) { _, _ -> throw IOException("brak sieci") }
        assertArrayEquals(stary, p.obraz(1))
    }

    @Test fun `potwierdzony brak nie pyta drugi raz`() = runTest {
        var pytan = 0
        val p = pamiec(Dysk()) { _, _ -> pytan++; OdpowiedzObrazu.Brak }
        assertNull(p.obraz(1))
        assertNull(p.obraz(1))
        assertEquals(1, pytan)
    }

    @Test fun `dwa pytania o ten sam obraz to jedno pobranie`() = runTest {
        var pytan = 0
        val wisi = CompletableDeferred<OdpowiedzObrazu>()
        val p = pamiec(Dysk()) { _, _ -> pytan++; wisi.await() }
        val a = async { p.obraz(1) }
        val b = async { p.obraz(1) }
        runCurrent()
        wisi.complete(OdpowiedzObrazu.Obraz(nowy, "n"))
        assertArrayEquals(nowy, a.await())
        assertArrayEquals(nowy, b.await())
        assertEquals(1, pytan)
    }

    @Test fun `odpowiedz sprzed zapomnienia nie wraca`() = runTest {
        val wisi = CompletableDeferred<OdpowiedzObrazu>()
        val dysk = zPlikiem(1, sprawdzono = teraz - SWIEZOSC_MS)
        val p = pamiec(dysk) { _, _ -> wisi.await() }
        p.obraz(1)
        runCurrent()
        p.zapomnij(1)
        wisi.complete(OdpowiedzObrazu.Obraz(stary, "e"))
        runCurrent()
        assertFalse(1L in dysk.pliki)
        assertNull(dysk.spis[1])
    }

    @Test fun `seria odczytow zapisuje spis raz`() = runTest {
        val dysk = zPlikiem(1, 2, 3, 4, 5)
        val p = pamiec(dysk) { _, _ -> OdpowiedzObrazu.Blad }
        for (id in 1L..5L) p.obraz(id)
        assertEquals(0, dysk.zapisowSpisu)
        testScheduler.advanceTimeBy(2_000)
        runCurrent()
        assertEquals(1, dysk.zapisowSpisu)
    }

    @Test fun `limit sztuk wyrzuca najdawniej uzyte`() = runTest {
        val dysk = Dysk()
        var czas = teraz
        val p = PamiecObrazow(
            dysk, { _, _ -> OdpowiedzObrazu.Obraz(nowy, "n") }, backgroundScope, pamiecSztuk = 8,
            limitBajtow = 1000, limitWpisow = 2,
            dysk = StandardTestDispatcher(testScheduler), teraz = { czas++ },
        )
        for (id in 1L..3L) p.obraz(id)
        advanceUntilIdle()
        assertEquals(setOf(2L, 3L), dysk.pliki.keys)
    }
}
