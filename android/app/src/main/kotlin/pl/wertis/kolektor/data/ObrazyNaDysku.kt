package pl.wertis.kolektor.data

import android.content.Context
import androidx.core.content.edit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import okhttp3.ResponseBody
import pl.wertis.kolektor.core.net.WertisJson
import pl.wertis.kolektor.core.product.OdpowiedzObrazu
import pl.wertis.kolektor.core.product.SkladObrazow
import pl.wertis.kolektor.core.product.WpisZdjecia
import retrofit2.Response
import java.io.File
import java.io.IOException

/* ── Dysk i sieć pod `PamiecObrazow` ─────────────────────────────────────────
   Wspólne dla zdjęć towarów i logo dostawców. Reguły — co czeka na sieć, co
   wraca od razu, kiedy zapisuje się spis — stoją w `:core` razem z testami.  */

/**
 * Pliki idą do `filesDir`, NIE do `cacheDir`: system czyści `cacheDir` pod
 * presją miejsca, czyli wtedy, gdy obraz ma być na ekranie w martwej strefie
 * Wi-Fi przy regale.
 */
class ObrazyNaDysku(
    private val context: Context,
    private val katalogNazwa: String,
    private val prefsNazwa: String,
    private val nazwaPliku: (Long) -> String,
) : SkladObrazow {
    /* Leniwie: obie rzeczy dotykają dysku, a obiekt powstaje przy starcie
       aplikacji, na wątku rysującym. */
    private val katalog by lazy { File(context.filesDir, katalogNazwa).apply { mkdirs() } }
    private val prefs by lazy { context.getSharedPreferences(prefsNazwa, Context.MODE_PRIVATE) }

    private fun plik(id: Long) = File(katalog, nazwaPliku(id))

    override fun wczytajSpis(): Map<Long, WpisZdjecia> = runCatching {
        prefs.getString(KLUCZ, null)?.let { WertisJson.decodeFromString(SPIS, it) }
    }.getOrNull() ?: emptyMap()

    override fun zapiszSpis(spis: Map<Long, WpisZdjecia>) {
        val json = WertisJson.encodeToString(SPIS, spis)
        prefs.edit { putString(KLUCZ, json) }
    }

    override fun jest(id: Long): Boolean = plik(id).exists()

    override fun czytaj(id: Long): ByteArray? = plik(id).takeIf { it.exists() }?.readBytes()

    override fun zapisz(id: Long, bajty: ByteArray) {
        // plik obok i podmiana nazwy: czytający widzi stary albo nowy, nigdy pół
        val roboczy = File(katalog, nazwaPliku(id) + ".tmp")
        roboczy.writeBytes(bajty)
        if (!roboczy.renameTo(plik(id))) {
            roboczy.delete()
            throw IOException("Nie udało się podmienić pliku obrazu")
        }
    }

    override fun usun(id: Long) {
        plik(id).delete()
    }

    private companion object {
        const val KLUCZ = "indeks"
        val SPIS = MapSerializer(Long.serializer(), WpisZdjecia.serializer())
    }
}

/** ETag jedzie w cudzysłowach (RFC 9110); w spisie trzymamy samą wartość. */
fun etagDoZadania(etag: String?): String? = etag?.let { "\"$it\"" }

/** Odpowiedź Retrofita na język `PamiecObrazow`. Treść czyta się poza ekranem. */
suspend fun Response<ResponseBody>.naObraz(): OdpowiedzObrazu = when {
    code() == 304 -> OdpowiedzObrazu.BezZmian
    code() == 404 -> OdpowiedzObrazu.Brak
    isSuccessful -> {
        val bajty = withContext(Dispatchers.IO) { body()?.use { it.bytes() } }
        if (bajty == null || bajty.isEmpty()) OdpowiedzObrazu.Blad
        else OdpowiedzObrazu.Obraz(bajty, headers()["ETag"].orEmpty().removeSurrounding("\""))
    }
    else -> OdpowiedzObrazu.Blad
}
