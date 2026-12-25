package pl.wertis.kolektor.ui.delivery

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import pl.wertis.kolektor.AppGraph
import pl.wertis.kolektor.core.delivery.ramkaWidoczna
import pl.wertis.kolektor.core.delivery.wartoPrzyciac

/* ── Logo dostawcy w wierszu listy dostaw (0.56.0) ───────────────────────────
   Bliźniak `MiniaturaTowaru`, z dwiema różnicami, i obie wynikają z tego, czym
   logo JEST.

   1. `ContentScale.Fit`, nie `Crop`. Zdjęcie towaru wypełnia kwadrat i obcięcie
      brzegów niczego nie psuje — logo bywa wąskim paskiem z nazwą firmy, więc
      przycięte do kwadratu traci dokładnie tę część, po której się je poznaje.
   2. Oddech dookoła. Logo ma zwykle przezroczyste tło i własny margines
      wewnętrzny bliski zeru; bez tej ramki dotykałoby krawędzi kafelka.

   Od 0.87.0 dochodzi trzecia rzecz: PRZYCINAMY PRZEZROCZYSTY MARGINES. Panel
   biura zapisywał do tej pory każde logo wyśrodkowane w kwadracie 128×128,
   a logotyp jest szerokim paskiem — więc `Fit` skalował do ekranu głównie
   powietrze i żadne poszerzanie slotu tego nie ruszało. Nowy panel zapisuje
   obraz już przycięty, ale loga wgrane wcześniej leżą w bazie takie, jakie
   były, a serwer nie ma czym ich przerobić. Kolektor robi to więc sam, raz na
   logo, przy dekodowaniu — reguła i jej arytmetyka stoją w `:core`
   (`core/delivery/LogoRamka.kt`), bo tam da się je przetestować.

   Zastępstwo (`zamiast`) rysuje się TAKŻE w trakcie pobierania, a nie dopiero
   po potwierdzeniu braku — inaczej wiersz mignąłby pustką, zanim cokolwiek się
   pojawi. To ta sama reguła co przy miniaturach towaru.                       */

/** Zdekodowane logo, klucz „khId:px" — patrz `zdekodowane` w `ZdjecieTowaru`. */
private val zdekodowane = android.util.LruCache<String, android.graphics.Bitmap>(24)

/** Biuro podmieniło logo: zdekodowana kopia rysowałaby stare do końca procesu. */
fun zapomnijLogo(khId: Long) {
    for (klucz in zdekodowane.snapshot().keys) {
        if (klucz.startsWith("$khId:")) zdekodowane.remove(klucz)
    }
}

@Composable
fun LogoDostawcy(
    graph: AppGraph,
    khId: Long,
    bok: Dp,
    modifier: Modifier = Modifier,
    /**
     * Szerokość slotu; domyślnie kwadrat.
     *
     * Rozdzielone od wysokości w 0.64.0, bo logo dostawcy prawie nigdy nie jest
     * kwadratem — to zwykle szeroki pasek z nazwą firmy. W kwadracie 40 dp
     * `ContentScale.Fit` skalował je do wysokości kilkunastu punktów i stąd
     * brało się „mogłoby być trochę większe". Szerszy slot daje więcej logo
     * BEZ wydłużania wiersza, czyli bez zabierania listy jednej pozycji.
     */
    szerokosc: Dp = bok,
    zamiast: (@Composable () -> Unit)? = null,
) {
    // stały mnożnik zamiast LocalDensity — klucz cache'a dekodowania nie może
    // zależeć od ekranu, na którym akurat rysujemy. Liczymy z DŁUŻSZEGO boku,
    // bo to on rozstrzyga, ile pikseli naprawdę widać.
    val px = maxOf(bok.value, szerokosc.value).toInt() * 3
    // zdekodowane logo w pierwszej klatce — wiersz wracający na ekran nie miga
    var logo by remember(khId) { mutableStateOf(zdekodowane.get("$khId:$px")) }

    LaunchedEffect(khId) {
        val bajty = graph.logoRepo.logo(khId)
        logo = bajty?.let { dane ->
            val klucz = "$khId:$px"
            zdekodowane.get(klucz)
                ?: withContext(Dispatchers.Default) { dekoduj(dane, px) }?.also { zdekodowane.put(klucz, it) }
        }
    }

    val bmp = logo
    if (bmp == null) {
        zamiast?.invoke()
        return
    }
    Image(
        bitmap = bmp.asImageBitmap(),
        contentDescription = "Logo dostawcy",
        contentScale = ContentScale.Fit,
        modifier = modifier
            .size(width = szerokosc, height = bok)
            .clip(RoundedCornerShape(10.dp))
            // 1 dp zamiast 2: obraz jest już przycięty do samego logo, więc
            // każdy punkt oddechu to punkt mniej znaku. Zero nie wchodzi —
            // logo z ramką w swoim projekcie dotykałoby wtedy krawędzi wiersza
            .padding(1.dp),
    )
}

/**
 * Dekodowanie z podpróbkowaniem — logo z panelu ma 128 px, ale kolektor rysuje
 * je mniejsze i nie ma powodu trzymać w pamięci więcej, niż widać.
 */
private fun dekoduj(bajty: ByteArray, px: Int): android.graphics.Bitmap? = runCatching {
    val miary = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
    android.graphics.BitmapFactory.decodeByteArray(bajty, 0, bajty.size, miary)
    var probka = 1
    while (miary.outWidth / probka > px * 2 && miary.outHeight / probka > px * 2) probka *= 2
    val opcje = android.graphics.BitmapFactory.Options().apply { inSampleSize = probka }
    android.graphics.BitmapFactory.decodeByteArray(bajty, 0, bajty.size, opcje)?.let(::przytnijPuste)
}.getOrNull()

/**
 * Zdejmuje przezroczysty margines — powód stoi w nagłówku pliku.
 *
 * Robi się to RAZ na logo, bo wynik siada w `zdekodowane`. Jedno przejście po
 * pikselach obrazu 128 px to ułamek tego, co kosztowało samo dekodowanie.
 */
private fun przytnijPuste(bmp: android.graphics.Bitmap): android.graphics.Bitmap {
    val szer = bmp.width
    val wys = bmp.height
    if (szer <= 0 || wys <= 0) return bmp
    val piksele = IntArray(szer * wys)
    bmp.getPixels(piksele, 0, szer, 0, 0, szer, wys)
    val ramka = ramkaWidoczna(piksele, szer, wys) ?: return bmp
    if (!wartoPrzyciac(ramka, szer, wys)) return bmp
    return android.graphics.Bitmap.createBitmap(bmp, ramka.x, ramka.y, ramka.szer, ramka.wys)
}
