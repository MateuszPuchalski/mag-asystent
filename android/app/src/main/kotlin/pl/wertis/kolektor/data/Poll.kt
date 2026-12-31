package pl.wertis.kolektor.data

import pl.wertis.kolektor.core.net.zdanieBledu
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.withTimeoutOrNull

/* Pętla odpytywania — odpowiednik refetchInterval z TanStack Query.
   Ostatnia dobra wartość jest trzymana między nieudanymi odczytami. */

data class Poll<T>(val data: T? = null, val error: String? = null, val loading: Boolean = true)

/**
 * @param initial ostatnia znana wartość (posiew z cache) — emitowana od razu,
 *   PRZED pierwszym żądaniem, żeby ekran nie zaczynał od „Wczytywanie…".
 *   Pierwsza odpowiedź sieci ją nadpisuje, więc posiew żyje najwyżej jeden cykl.
 */
fun <T> pollFlow(
    intervalMs: Long,
    kick: SharedFlow<Unit>? = null,
    initial: T? = null,
    fetch: suspend () -> T,
): Flow<Poll<T>> = flow {
    var last: T? = initial
    if (initial != null) emit(Poll(initial, error = null, loading = false))
    while (true) {
        try {
            last = fetch()
            emit(Poll(last, error = null, loading = false))
        } catch (e: Exception) {
            emit(Poll(last, error = zdanieBledu(e, "Serwer nie oddał danych"), loading = false))
        }
        if (kick != null) withTimeoutOrNull(intervalMs) { kick.first() } else delay(intervalMs)
    }
}
