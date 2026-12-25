package pl.wertis.kolektor.data

import android.content.Context
import android.graphics.BitmapFactory
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import pl.wertis.kolektor.core.product.PamiecObrazow
import pl.wertis.kolektor.net.ApiService

/* ── Zdjęcia kartotek: trwały cache na urządzeniu ────────────────────────────
   Świeżość i wypieranie liczy `core/product/ZdjecieCache.kt`, a kolejność
   i współbieżność `core/product/PamiecObrazow.kt` — oba z testami JVM. Tutaj
   zostają liczby i adres trasy.                                              */

class ZdjeciaRepository(
    context: Context,
    api: ApiService,
    zakres: CoroutineScope,
    /** Zdjęcie towaru jest inne niż dotąd — ekran wyrzuca swoją miniaturę. */
    poZmianie: (Long) -> Unit,
) {
    private val pamiec = PamiecObrazow(
        sklad = ObrazyNaDysku(context, "zdjecia", "wertis_zdjecia") { "t$it.img" },
        pobierz = { id, etag -> api.zdjecie(id, etagDoZadania(etag)).naObraz() },
        zakres = zakres,
        pamiecSztuk = PAMIEC_SZTUK,
        limitBajtow = LIMIT_BAJTOW,
        limitWpisow = LIMIT_WPISOW,
        poZmianie = poZmianie,
    )

    /**
     * Surowe bajty zdjęcia albo `null`, gdy go nie ma. Dekodowanie należy do
     * ekranu, bo zależy od tego, czy rysujemy miniaturę, czy pełny ekran.
     */
    suspend fun zdjecie(twId: Long): ByteArray? = pamiec.obraz(twId)

    /**
     * Po dodaniu zdjęcia z kolektora. Bez tego karta rysowałaby stary stan
     * aż do wygaśnięcia negatywu („ta kartoteka zdjęcia nie ma"), a ten
     * trzyma się DOBĘ — magazynier zobaczyłby własne zdjęcie nazajutrz.
     */
    suspend fun zapomnij(twId: Long) = pamiec.zapomnij(twId)

    private companion object {
        /** 32 MB albo 300 sztuk, co pierwsze — kolektor to nie galeria. */
        const val LIMIT_BAJTOW = 32 * 1024 * 1024
        const val LIMIT_WPISOW = 300

        /**
         * Pojemność musi mieścić ekran listy (~20 wierszy) PLUS kartę, inaczej
         * każda rekompozycja listy mieli pamięć od zera. ~100 KB/zdjęcie → ~3 MB.
         */
        const val PAMIEC_SZTUK = 32
    }
}

/**
 * Dekodowanie do rozmiaru, który naprawdę jest rysowany.
 *
 * Bitmapa 1024×1024 w ARGB_8888 to 4 MB — trzy takie naraz na tanim kolektorze
 * kończą się `OutOfMemoryError`. Miniatura w slocie 76 dp nie potrzebuje
 * niczego powyżej ~200 px, więc schodzimy `inSampleSize` (ta sama technika co
 * `PhotoCapture.encode` i `ProblemSheet.thumbOpts`).
 */
suspend fun dekodujDo(bajty: ByteArray, docelowyPx: Int): android.graphics.Bitmap? =
    withContext(Dispatchers.IO) {
        runCatching {
            val wymiary = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bajty, 0, bajty.size, wymiary)
            var probka = 1
            var wiekszyBok = maxOf(wymiary.outWidth, wymiary.outHeight)
            while (wiekszyBok / 2 >= docelowyPx) {
                probka *= 2
                wiekszyBok /= 2
            }
            BitmapFactory.decodeByteArray(bajty, 0, bajty.size, BitmapFactory.Options().apply {
                inSampleSize = probka
            })
        }.getOrNull()
    }
