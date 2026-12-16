package pl.wertis.kolektor.ui.liczenie

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import pl.wertis.kolektor.AppGraph
import pl.wertis.kolektor.core.liczenie.OstatniWynik
import pl.wertis.kolektor.core.liczenie.PamiecPrzyOkazji
import pl.wertis.kolektor.core.liczenie.PoleIlosci
import pl.wertis.kolektor.core.liczenie.PozycjaPrzyOkazji
import pl.wertis.kolektor.core.liczenie.RodzajWyniku
import pl.wertis.kolektor.core.liczenie.bladIlosci
import pl.wertis.kolektor.core.liczenie.cialoPrzyOkazji
import pl.wertis.kolektor.core.liczenie.iloscLiczenia
import pl.wertis.kolektor.core.liczenie.kodPasuje
import pl.wertis.kolektor.core.liczenie.minusJeden
import pl.wertis.kolektor.core.liczenie.opisPrzyOkazji
import pl.wertis.kolektor.core.liczenie.ostatniWynik
import pl.wertis.kolektor.core.liczenie.plusJeden
import pl.wertis.kolektor.core.liczenie.podpisPrzyOkazji
import pl.wertis.kolektor.core.liczenie.pozycjaPrzyOkazji
import pl.wertis.kolektor.core.liczenie.pytaniePrzyOkazji
import pl.wertis.kolektor.core.liczenie.wpisane
import pl.wertis.kolektor.core.net.ApiError
import pl.wertis.kolektor.core.net.ScanResult
import pl.wertis.kolektor.core.scan.ScanKind
import pl.wertis.kolektor.net.apiCall
import pl.wertis.kolektor.scan.ScanHandlerEffect
import pl.wertis.kolektor.ui.components.OutlineButton
import pl.wertis.kolektor.ui.components.PrimaryButton
import pl.wertis.kolektor.ui.theme.BarlowCond
import pl.wertis.kolektor.ui.theme.Ink
import pl.wertis.kolektor.ui.theme.InkSoft
import pl.wertis.kolektor.ui.theme.Paper

/* ── Liczenie przy okazji: arkusz nad ekranem odkładania ───────────────────
   Arkusz, nie ekran Liczenie. `NavModel` to mapa powrotów, nie stos, więc
   wyjście do Liczenia i powrót gubiłyby otwartą dostawę albo kosz. Arkusz
   zostawia pracę pod spodem, a po zapisie znika (punkt 9: cała trasa).

   NIENACHALNIE. Na etapie pytania skan nie jest połykany: arkusz znika,
   a skan idzie do ekranu pod spodem. Kto skanuje następny towar, ten
   odpowiedział „nie teraz" bez dotykania ekranu.

   LICZBA NA ŚLEPO. Arkusz nie pokazuje stanu, a człowiek liczy tylko tę
   półkę. Krok skanu odpada, bo towar potwierdziło już odłożenie, więc
   pierwszy skan w kroku liczby jest od razu pierwszą sztuką.             */

/**
 * Zapytaj serwer, czy policzyć towar przy okazji. `null` znaczy „nie pytaj".
 *
 * Błąd sieci i odmowa serwera też dają `null`. Pytanie jest dodatkiem,
 * więc żaden jego błąd nie może przeszkodzić w odkładaniu.
 */
suspend fun sprawdzPrzyOkazji(
    graph: AppGraph,
    pamiec: PamiecPrzyOkazji,
    twId: Long,
    symbol: String,
    nazwa: String,
    ean: String?,
    unit: String,
    lokalizacja: String,
): PozycjaPrzyOkazji? {
    if (!pamiec.czyPytac(twId, lokalizacja)) return null
    return try {
        val odp = apiCall { graph.api.przyOkazji(twId, lokalizacja.trim()) }
        pozycjaPrzyOkazji(odp, twId, symbol, nazwa, ean, unit, lokalizacja)
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        null
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PrzyOkazjiSheet(graph: AppGraph, p: PozycjaPrzyOkazji, onZamknij: () -> Unit) {
    val scope = rememberCoroutineScope()
    var liczy by remember { mutableStateOf(false) }
    var przelicz by remember { mutableStateOf(false) }
    var pole by remember { mutableStateOf(PoleIlosci()) }
    var blad by remember { mutableStateOf<String?>(null) }
    var zapisywanie by remember { mutableStateOf(false) }
    var sprawdzanie by remember { mutableStateOf(false) }

    fun zlySkan(tekst: String) {
        graph.feedback.beep(false)
        blad = tekst
    }

    fun plusJeden() {
        val nowe = pole.plusJeden()
        if (nowe == pole) {
            zlySkan("To już górna granica liczby. Wpisz ilość z klawiatury")
            return
        }
        pole = nowe
        blad = null
        graph.feedback.beep(true)
    }

    fun zapisz(pusto: Boolean = false) {
        if (zapisywanie) return
        val tekst = if (pusto) "0" else pole.tekst
        bladIlosci(tekst)?.let { zlySkan(it); return }
        val ilosc = iloscLiczenia(tekst) ?: return
        val liczonoAt = System.currentTimeMillis()
        zapisywanie = true
        blad = null
        scope.launch {
            try {
                when (val z = zapiszLubZbuforuj(graph, cialoPrzyOkazji(p, ilosc), liczonoAt)) {
                    is ZapisLiczenia.Serwer -> {
                        val o = ostatniWynik(p.symbol, z.wynik)
                        if (o.rodzaj == RodzajWyniku.PRZELICZ) {
                            // człowiek nadal stoi przy tej półce: druga liczba od nowa, bez zamykania
                            graph.feedback.beep(false)
                            przelicz = true
                            pole = PoleIlosci()
                        } else {
                            graph.feedback.zapis()
                            if (o.rodzaj == RodzajWyniku.ZGODNE) graph.effects.flashSuccess(opisPrzyOkazji(o)) else graph.effects.toast(opisPrzyOkazji(o))
                            onZamknij()
                        }
                    }
                    ZapisLiczenia.WKolektorze -> {
                        graph.feedback.zapis()
                        graph.effects.toast(opisPrzyOkazji(OstatniWynik(p.symbol, RodzajWyniku.W_KOLEKTORZE)))
                        onZamknij()
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiError) {
                zlySkan(e.message ?: "Serwer nie przyjął liczby. Dotknij NIE TERAZ i wróć do pracy")
            } finally {
                zapisywanie = false
            }
        }
    }

    fun kodTowaru(kod: String) {
        if (kodPasuje(p, kod)) {
            plusJeden()
            return
        }
        if (sprawdzanie) {
            // połknięty skan to zgubiona sztuka, więc ma być słyszalny
            graph.feedback.beep(false)
            return
        }
        sprawdzanie = true
        scope.launch {
            try {
                when (val r = apiCall { graph.api.scan(kod, null, "liczenie") }) {
                    is ScanResult.Product ->
                        if (r.card.id == p.twId) {
                            plusJeden()
                        } else {
                            zlySkan("To inny towar: ${r.card.sym}. Liczba ${p.symbol} się nie zmieniła")
                        }
                    else -> zlySkan("Ten kod nie należy do ${p.symbol}. Liczba się nie zmieniła")
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                zlySkan("Brak sieci, nie rozpoznam tego kodu. Wpisz liczbę z klawiatury")
            } finally {
                sprawdzanie = false
            }
        }
    }

    ScanHandlerEffect { scan ->
        if (!liczy) {
            // pytanie bez odpowiedzi: skan to dalsza praca, więc oddajemy go ekranowi
            onZamknij()
            return@ScanHandlerEffect false
        }
        when {
            zapisywanie -> graph.feedback.beep(false)
            scan.kind == ScanKind.LOC ->
                zlySkan("To etykieta regału. Zapisz liczbę ${p.symbol} albo dotknij NIE TERAZ")
            else -> kodTowaru(scan.code)
        }
        true
    }

    ModalBottomSheet(onDismissRequest = { if (!zapisywanie) onZamknij() }, containerColor = Paper) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(start = 16.dp, end = 16.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(pytaniePrzyOkazji(p), fontFamily = BarlowCond, fontWeight = FontWeight.ExtraBold, fontSize = 24.sp, color = Ink)
            if (p.nazwa.isNotBlank()) Text(p.nazwa, fontSize = 14.sp, color = InkSoft)
            Text(podpisPrzyOkazji(p), fontSize = 14.sp, color = Ink)
            if (!liczy) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    PrimaryButton("POLICZ", modifier = Modifier.weight(1f), tall = true) {
                        graph.feedback.beep(true)
                        liczy = true
                    }
                    OutlineButton("NIE TERAZ", modifier = Modifier.weight(1f), tall = true, onClick = onZamknij)
                }
            } else {
                KrokIlosci(
                    twId = p.twId,
                    unit = p.unit,
                    przelicz = przelicz,
                    opisPrzeliczenia = "Liczba się nie zgadza. Policz od nowa sztuki z ${p.lokalizacja}",
                    props = KrokProps(pole, blad, zapisywanie, sprawdzanie),
                    onIlosc = {
                        pole = pole.wpisane(it)
                        blad = null
                    },
                    onZapisz = { zapisz() },
                    onPusto = { zapisz(pusto = true) },
                    naglowek = "Ile sztuk stoi na ${p.lokalizacja}? Tylko z tej półki",
                    onMinusJeden = {
                        pole = pole.minusJeden()
                        blad = null
                    },
                )
                OutlineButton(
                    "NIE TERAZ",
                    modifier = Modifier.fillMaxWidth(),
                    enabled = !zapisywanie,
                    onClick = onZamknij,
                )
            }
        }
    }
}
