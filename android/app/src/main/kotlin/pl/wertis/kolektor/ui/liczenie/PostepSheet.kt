package pl.wertis.kolektor.ui.liczenie

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
import pl.wertis.kolektor.AppGraph
import pl.wertis.kolektor.core.liczenie.gotowa
import pl.wertis.kolektor.core.liczenie.indeksRegalu
import pl.wertis.kolektor.core.liczenie.opisCalosci
import pl.wertis.kolektor.core.liczenie.opisGotowych
import pl.wertis.kolektor.core.liczenie.opisPolki
import pl.wertis.kolektor.core.net.ApiError
import pl.wertis.kolektor.core.net.PostepLiczenia
import pl.wertis.kolektor.core.net.PostepRegalu
import pl.wertis.kolektor.net.apiCall
import pl.wertis.kolektor.ui.components.LoadingRow
import pl.wertis.kolektor.ui.components.OutlineButton
import pl.wertis.kolektor.ui.theme.BarlowCond
import pl.wertis.kolektor.ui.theme.CardWhite
import pl.wertis.kolektor.ui.theme.Ink
import pl.wertis.kolektor.ui.theme.InkMute
import pl.wertis.kolektor.ui.theme.InkSoft
import pl.wertis.kolektor.ui.theme.cardSurface

/**
 * Co już policzone w całym magazynie: regały, a po dotknięciu ich półki.
 *
 * Arkusz, nie ekran, bo służy jednemu spojrzeniu przed wyborem półki.
 * Półki nie są klikalne: liczenie zaczyna skan etykiety, który potwierdza,
 * że człowiek naprawdę przy niej stoi. Skan zamyka arkusz sam.
 *
 * Dane przychodzą przy otwarciu, bo w tym czasie liczą też inni. Bez
 * odświeżania w tle: lista przeskakująca pod palcem gubi miejsce.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PostepSheet(
    graph: AppGraph,
    /** Półka, przy której człowiek stoi; lista otwiera się na jej regale. */
    kodPolki: String?,
    onClose: () -> Unit,
) {
    var postep by remember { mutableStateOf<PostepLiczenia?>(null) }
    var blad by remember { mutableStateOf<String?>(null) }
    var proba by remember { mutableStateOf(0) }
    /** Jeden rozwinięty regał naraz: dwa po czterdzieści półek to już przewijanie. */
    var rozwiniety by remember { mutableStateOf<String?>(null) }
    val lista = rememberLazyListState()

    LaunchedEffect(proba) {
        blad = null
        try {
            val p = apiCall { graph.api.postepLiczenia() }
            postep = p
            p.indeksRegalu(kodPolki)?.let {
                rozwiniety = p.regaly[it].regal
                lista.scrollToItem(it)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: ApiError) {
            blad = e.message ?: "Serwer nie oddał listy. Spróbuj jeszcze raz"
        } catch (e: Exception) {
            blad = "Brak połączenia z serwerem. Listę zobaczysz, gdy wróci zasięg"
        }
    }

    ModalBottomSheet(
        onDismissRequest = onClose,
        // pełna wysokość od razu: połowa ekranu pokazałaby kilka regałów i kazała ciągnąć arkusz
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = CardWhite,
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text("CO JUŻ POLICZONE", fontFamily = BarlowCond, fontWeight = FontWeight.ExtraBold, fontSize = 24.sp, color = Ink)
            val p = postep
            when {
                blad != null -> {
                    KomunikatBledu(blad.orEmpty())
                    OutlineButton("SPRÓBUJ JESZCZE RAZ", modifier = Modifier.fillMaxWidth()) { proba++ }
                }
                p == null -> LoadingRow("Wczytuję listę…")
                p.regaly.isEmpty() -> Text("Kartoteka nie zna żadnej półki", fontSize = 14.sp, color = InkSoft)
                else -> {
                    Text(opisCalosci(p), fontSize = 18.sp, fontWeight = FontWeight.Bold, color = Ink)
                    Text("Liczą się ostatnie pół roku. Zeskanuj etykietę półki, żeby ją policzyć", fontSize = 14.sp, color = InkSoft)
                    LazyColumn(
                        state = lista,
                        modifier = Modifier.fillMaxWidth(),
                        contentPadding = PaddingValues(bottom = 24.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        items(p.regaly, key = { it.regal }) { r ->
                            WierszPostepu(r, otwarty = r.regal == rozwiniety) {
                                rozwiniety = if (rozwiniety == r.regal) null else r.regal
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun WierszPostepu(r: PostepRegalu, otwarty: Boolean, onDotyk: () -> Unit) {
    Column(modifier = Modifier.fillMaxWidth().cardSurface()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 56.dp)
                .clickable(onClick = onDotyk)
                .padding(horizontal = 14.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                r.regal,
                fontFamily = BarlowCond,
                fontWeight = FontWeight.ExtraBold,
                fontSize = 24.sp,
                color = Ink,
                modifier = Modifier.weight(1f),
            )
            Text(opisGotowych(r), fontSize = 16.sp, fontWeight = FontWeight.Bold, color = InkSoft)
        }
        if (otwarty) {
            Column(
                modifier = Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, bottom = 12.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                // gotowe przygaszone, bo szuka się tych do zrobienia; znak mówi to samo bez koloru
                r.polki.forEach { Text(opisPolki(it), fontSize = 16.sp, color = if (it.gotowa) InkMute else Ink) }
            }
        }
    }
}
