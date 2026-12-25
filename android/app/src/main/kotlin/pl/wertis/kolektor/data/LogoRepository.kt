package pl.wertis.kolektor.data

import android.content.Context
import kotlinx.coroutines.CoroutineScope
import pl.wertis.kolektor.core.product.PamiecObrazow
import pl.wertis.kolektor.net.ApiService

/* ── Logo dostawców: cache na urządzeniu ─────────────────────────────────────
   Te same reguły co przy zdjęciach towarów (`core/product/PamiecObrazow.kt`),
   inne liczby. Zdjęć są tysiące i ważą megabajty; logo jest kilkadziesiąt po
   kilka kilobajtów, więc nie ma tu budżetu rozmiaru, tylko limit sztuk.

   Warstwa wyżej nie pyta o logo bez potrzeby: wiersz listy dostaw ma z serwera
   flagę `maLogo` i bez niej nie woła tego repozytorium w ogóle.              */

class LogoRepository(
    context: Context,
    api: ApiService,
    zakres: CoroutineScope,
    /** Logo jest inne niż dotąd — ekran wyrzuca swoją zdekodowaną kopię. */
    poZmianie: (Long) -> Unit,
) {
    private val pamiec = PamiecObrazow(
        sklad = ObrazyNaDysku(context, "logo", "wertis_logo") { "kh$it.png" },
        pobierz = { id, etag -> api.logoDostawcy(id, etagDoZadania(etag)).naObraz() },
        zakres = zakres,
        /* Lista dostaw pokazuje kilkanaście wierszy naraz, a wracamy na nią po
           każdej dostawie — komplet widocznych logo ma siedzieć w pamięci. */
        pamiecSztuk = 24,
        limitBajtow = Int.MAX_VALUE,
        limitWpisow = 200,
        poZmianie = poZmianie,
    )

    /** Surowe bajty logo dostawcy albo `null`. */
    suspend fun logo(khId: Long): ByteArray? = pamiec.obraz(khId)
}
