package pl.wertis.kolektor.core.product

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/* ── Obrazy trzymane na kolektorze: zdjęcia towarów i loga dostawców ─────────
   Trzy zasady, na których stoi odczuwana szybkość list:

   1. OBRAZ, KTÓRY JUŻ MAMY, NIE CZEKA NA SIEĆ. Kolejka obejmuje wyłącznie
      pobrania. Wspólna kolejka na wszystko kazała zdjęciu z pamięci czekać,
      aż słabe Wi-Fi odda cudze, nawet do limitu czasu żądania.
   2. PRZETERMINOWANY PLIK RYSUJEMY OD RAZU, a świeżość potwierdzamy w tle.
      Inaczej każdy ranek zaczynałby się od rundy pytań „czy to dalej to samo",
      po jednym na wiersz listy.
   3. DYSK I ZAPIS SPISU POZA WĄTKIEM RYSUJĄCYM. Spis ma do kilkuset wpisów
      i zmienia się przy każdym obejrzeniu, więc zapis czeka chwilę i zbiera
      całą serię w jeden.

   Klasa stoi w `:core`, bo to są reguły współbieżności, a `:app` testów
   nie ma. Dysk i sieć podaje kolektor.                                       */

/** Dysk pod obrazami. Wołany wyłącznie z wątku dyskowego. */
interface SkladObrazow {
    fun wczytajSpis(): Map<Long, WpisZdjecia>
    fun zapiszSpis(spis: Map<Long, WpisZdjecia>)
    fun jest(id: Long): Boolean
    fun czytaj(id: Long): ByteArray?

    /** Podmiana musi być niepodzielna: ktoś może właśnie czytać stary plik. */
    fun zapisz(id: Long, bajty: ByteArray)
    fun usun(id: Long)
}

/** Odpowiedź serwera na pytanie o obraz. */
sealed interface OdpowiedzObrazu {
    data object BezZmian : OdpowiedzObrazu

    /** Potwierdzony brak (404) — zapamiętujemy go, żeby nie pytać co wejście. */
    data object Brak : OdpowiedzObrazu
    class Obraz(val bajty: ByteArray, val etag: String) : OdpowiedzObrazu

    /** 401, 5xx: stan przejściowy, którego nie wolno zapamiętać jako braku. */
    data object Blad : OdpowiedzObrazu
}

class PamiecObrazow(
    private val sklad: SkladObrazow,
    /** Pytanie do serwera; wyjątek znaczy brak sieci. */
    private val pobierz: suspend (id: Long, etag: String?) -> OdpowiedzObrazu,
    /** Zakres życia aplikacji: potwierdzenie w tle ma przeżyć wyjście z ekranu. */
    private val zakres: CoroutineScope,
    private val pamiecSztuk: Int,
    private val limitBajtow: Int,
    private val limitWpisow: Int,
    /** Obraz jest inny niż dotąd — wołający wyrzuca zdekodowaną miniaturę. */
    private val poZmianie: (Long) -> Unit = {},
    private val dysk: CoroutineDispatcher = Dispatchers.IO,
    private val teraz: () -> Long = System::currentTimeMillis,
) {
    private val zamek = Any()
    private val wPamieci = LinkedHashMap<Long, ByteArray>(16, 0.75f, true)

    /** Leniwie, bo pierwszy odczyt spisu ma paść na wątku dyskowym, nie przy starcie. */
    private val spis: MutableMap<Long, WpisZdjecia> by lazy { sklad.wczytajSpis().toMutableMap() }

    /* Numer rośnie przy `zapomnij`. Odpowiedź na pytanie zadane przed
       dodaniem nowego zdjęcia niesie stare i nie ma prawa go przykryć. */
    private val pokolenia = HashMap<Long, Int>()
    private val potwierdzane = HashSet<Long>()
    private var zapisCzeka = false

    /* Dwie kolejki po jednym żądaniu. Pobrania idą sekwencyjnie, żeby lista
       nie zalała serwera; potwierdzenia mają własną, bo zdjęcie, na które
       człowiek patrzy, nie może czekać za tymi, które już widzi. */
    private val kolejkaPobran = Mutex()
    private val kolejkaPotwierdzen = Mutex()
    private val zapisSpisu = Mutex()

    /** Bajty obrazu albo `null`, gdy go nie ma lub nie da się go teraz pobrać. */
    suspend fun obraz(id: Long): ByteArray? {
        synchronized(zamek) { wPamieci[id] }?.let { return it }
        zDysku(id)?.let { return it.bajty }
        return kolejkaPobran.withLock {
            // ktoś przed nami w kolejce mógł pobrać właśnie ten obraz
            synchronized(zamek) { wPamieci[id] }?.let { return@withLock it }
            zDysku(id)?.let { return@withLock it.bajty }
            zSieci(id, etag = null)
        }
    }

    /** Zapomnij obraz razem z wiedzą, że go nie było — po dodaniu nowego. */
    suspend fun zapomnij(id: Long) {
        withContext(dysk) {
            synchronized(zamek) {
                pokolenia[id] = (pokolenia[id] ?: 0) + 1
                wPamieci.remove(id)
                spis.remove(id)
                sklad.usun(id)
            }
            // od razu: zgubiony zapis przywróciłby po restarcie „brak zdjęcia" na dobę
            zapiszSpisTeraz()
        }
    }

    /** Rozstrzygnięte bez sieci; `bajty == null` = wiemy, że obrazu nie ma. */
    private class Lokalnie(val bajty: ByteArray?)

    /** `null` = trzeba zapytać serwer. */
    private suspend fun zDysku(id: Long): Lokalnie? = withContext(dysk) {
        // spis wczytany PRZED zamkiem, bo na zamku czeka też wątek rysujący
        val spis = spis
        val (co, pokolenie, maPlik) = synchronized(zamek) {
            val jest = sklad.jest(id)
            Triple(decyzja(spis[id], jest, teraz()), pokolenia[id] ?: 0, jest && spis[id]?.brak != true)
        }
        when (co) {
            DecyzjaZdjecia.NieMa -> Lokalnie(null)
            /* Plik bez etagu albo bez wpisu (zapis spisu nie zdążył) nadal jest
               obrazem: rysujemy go, a w tle bierzemy cały od nowa. */
            DecyzjaZdjecia.Pobierz ->
                if (maPlik) wezPlik(id, pokolenie)?.also { potwierdzWTle(id, etag = null) } else null
            DecyzjaZdjecia.UzyjLokalnego -> wezPlik(id, pokolenie)
            is DecyzjaZdjecia.Rewaliduj -> wezPlik(id, pokolenie)?.also { potwierdzWTle(id, co.etag) }
        }
    }

    private fun wezPlik(id: Long, pokolenie: Int): Lokalnie? {
        val bajty = runCatching { sklad.czytaj(id) }.getOrNull() ?: return null
        synchronized(zamek) {
            if ((pokolenia[id] ?: 0) == pokolenie) {
                spis[id]?.let { spis[id] = it.copy(uzyto = teraz()) }
                zapamietaj(id, bajty)
            }
        }
        zapiszSpisPozniej()
        return Lokalnie(bajty)
    }

    private fun potwierdzWTle(id: Long, etag: String?) {
        synchronized(zamek) { if (!potwierdzane.add(id)) return }
        zakres.launch {
            try {
                kolejkaPotwierdzen.withLock { zSieci(id, etag) }
            } finally {
                synchronized(zamek) { potwierdzane.remove(id) }
            }
        }
    }

    private suspend fun zSieci(id: Long, etag: String?): ByteArray? {
        val pokolenie = synchronized(zamek) { pokolenia[id] ?: 0 }
        val odp = try {
            pobierz(id, etag)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // bez sieci zostaje to, co jest na dysku
            OdpowiedzObrazu.Blad
        }
        return withContext(dysk) { przyjmij(id, odp, pokolenie) }
    }

    private fun przyjmij(id: Long, odp: OdpowiedzObrazu, pokolenie: Int): ByteArray? {
        if (odp == OdpowiedzObrazu.Blad) return null
        val chwila = teraz()
        fun aktualne() = (pokolenia[id] ?: 0) == pokolenie
        /* Zapis pliku poza zamkiem, bo na zamku czeka też wątek rysujący.
           Pełny dysk nie zabiera obrazu z ekranu: bajty już są, a bez wpisu
           w spisie następne wejście zapyta serwer. */
        val zapisany = odp is OdpowiedzObrazu.Obraz &&
            synchronized(zamek) { aktualne() } &&
            runCatching { sklad.zapisz(id, odp.bajty) }.isSuccess
        val zmiana = synchronized(zamek) {
            if (!aktualne()) {
                // obraz zapomniano w trakcie zapisu — stary plik nie może zostać
                if (zapisany) sklad.usun(id)
                return@synchronized false
            }
            val przed = spis[id]
            when (odp) {
                OdpowiedzObrazu.Blad -> false
                OdpowiedzObrazu.BezZmian -> {
                    if (przed != null) spis[id] = przed.copy(sprawdzono = chwila)
                    false
                }
                OdpowiedzObrazu.Brak -> {
                    sklad.usun(id)
                    wPamieci.remove(id)
                    spis[id] = WpisZdjecia(brak = true, sprawdzono = chwila, uzyto = chwila)
                    przed?.brak == false
                }
                is OdpowiedzObrazu.Obraz -> {
                    if (zapisany) {
                        spis[id] = WpisZdjecia(
                            etag = odp.etag, bajtow = odp.bajty.size, sprawdzono = chwila, uzyto = chwila,
                        )
                    }
                    zapamietaj(id, odp.bajty)
                    posprzataj()
                    przed != null
                }
            }
        }
        if (zmiana) poZmianie(id)
        zapiszSpisPozniej()
        return (odp as? OdpowiedzObrazu.Obraz)?.bajty
    }

    private fun zapamietaj(id: Long, bajty: ByteArray) {
        wPamieci[id] = bajty
        while (wPamieci.size > pamiecSztuk) wPamieci.remove(wPamieci.keys.first())
    }

    private fun posprzataj() {
        for (id in doUsuniecia(spis, limitBajtow, limitWpisow)) {
            sklad.usun(id)
            spis.remove(id)
            wPamieci.remove(id)
        }
    }

    private fun zapiszSpisPozniej() {
        synchronized(zamek) {
            if (zapisCzeka) return
            zapisCzeka = true
        }
        zakres.launch(dysk) {
            delay(ZAPIS_SPISU_MS)
            synchronized(zamek) { zapisCzeka = false }
            zapiszSpisTeraz()
        }
    }

    /** Pod własnym zamkiem, żeby starsza kopia spisu nie przykryła nowszej. */
    private suspend fun zapiszSpisTeraz() = zapisSpisu.withLock {
        val kopia = synchronized(zamek) { spis.toMap() }
        runCatching { sklad.zapiszSpis(kopia) }
        Unit
    }

    private companion object {
        /** Seria miniatur jednej listy mieści się w tym oknie i daje jeden zapis. */
        const val ZAPIS_SPISU_MS = 1_000L
    }
}
