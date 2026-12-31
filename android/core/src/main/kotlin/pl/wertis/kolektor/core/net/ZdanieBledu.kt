package pl.wertis.kolektor.core.net

import java.io.IOException
import java.util.concurrent.CancellationException

/**
 * Zdanie o błędzie dla człowieka na hali.
 *
 * Serwer mówi po polsku i jego zdanie wygrywa. Wyjątek sieci niesie treść
 * systemową po angielsku („Failed to connect to /192.168…"), a z niej
 * magazynier nie dowie się, co zrobić. Dokładną przyczynę podaje ekran
 * POŁĄCZENIE (`powodOdmowy`), bo pyta o nią informatyk, nie hala.
 *
 * ANULOWANIE NIE JEST BŁĘDEM i leci dalej. Wyjście z ekranu w trakcie żądania
 * odwołuje jego korutynę, a pokazane jako błąd piszczałoby na ekranie,
 * na którym nic złego się nie stało.
 */
fun zdanieBledu(e: Exception, zapas: String): String = when (e) {
    is CancellationException -> throw e
    is ApiError -> e.message?.takeIf { it.isNotBlank() } ?: zapas
    is IOException -> BRAK_POLACZENIA
    else -> zapas
}

/* Bez „spróbuj jeszcze raz". Zapis mógł się udać, a zginąć tylko odpowiedź,
   więc rada do ślepego powtórzenia dołożyłaby towar do kartonu drugi raz. */
const val BRAK_POLACZENIA = "Brak połączenia z serwerem"
