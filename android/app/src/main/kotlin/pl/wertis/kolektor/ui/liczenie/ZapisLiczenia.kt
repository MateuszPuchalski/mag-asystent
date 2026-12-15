package pl.wertis.kolektor.ui.liczenie

import kotlinx.coroutines.CancellationException
import pl.wertis.kolektor.AppGraph
import pl.wertis.kolektor.core.liczenie.cialoDoBufora
import pl.wertis.kolektor.core.net.ApiError
import pl.wertis.kolektor.core.net.LiczenieBody
import pl.wertis.kolektor.core.net.WynikLiczenia
import pl.wertis.kolektor.core.offline.PendingOp
import pl.wertis.kolektor.core.session.userId
import pl.wertis.kolektor.net.apiCall

/* ── Zapis liczenia: wprost, a bez sieci do bufora ──────────────────────────
   Jedno miejsce dla ekranu Liczenie i dla liczenia przy okazji, żeby
   reguła bufora nie rozjechała się między nimi.

   Online liczba idzie wprost i BEZ `liczonoAt`: tylko wtedy serwer może
   poprosić o przeliczenie, póki człowiek stoi przy półce. Odmowa serwera
   (ApiError) wraca do ekranu, bo bufor jej nie naprawi.                    */

sealed interface ZapisLiczenia {
    data class Serwer(val wynik: WynikLiczenia) : ZapisLiczenia
    /** Liczba czeka w buforze na sieć. */
    data object WKolektorze : ZapisLiczenia
}

/**
 * @param liczonoAtMs chwila dotknięcia ZAPISZ; serwer odrzuca wynik
 *   z bufora starszy niż pół godziny, więc liczy się chwila liczenia.
 * @throws ApiError odmowa serwera, do pokazania człowiekowi.
 */
suspend fun zapiszLubZbuforuj(graph: AppGraph, body: LiczenieBody, liczonoAtMs: Long): ZapisLiczenia =
    try {
        ZapisLiczenia.Serwer(apiCall { graph.api.zapiszLiczenie(body) })
    } catch (e: CancellationException) {
        throw e
    } catch (e: ApiError) {
        throw e
    } catch (e: Exception) {
        graph.offlineQueue.zbuforuj(
            kind = PendingOp.OpKind.LICZENIE,
            user = graph.session.currentUser,
            // konto autora z chwili liczenia: wysłać może już kolejna osoba
            userRef = graph.session.state.value.userId,
            productId = body.twId,
            liczenie = cialoDoBufora(body, liczonoAtMs),
        )
        ZapisLiczenia.WKolektorze
    }
