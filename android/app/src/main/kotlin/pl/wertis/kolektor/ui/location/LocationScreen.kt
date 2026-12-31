package pl.wertis.kolektor.ui.location

import pl.wertis.kolektor.ui.components.BrakDanych
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import pl.wertis.kolektor.AppGraph
import pl.wertis.kolektor.core.loc.normalizeLoc
import pl.wertis.kolektor.core.net.ProductRow
import pl.wertis.kolektor.core.recent.RecentEntry
import pl.wertis.kolektor.core.recent.etykietaAdresu
import pl.wertis.kolektor.core.scan.ScanKind
import pl.wertis.kolektor.data.Poll
import pl.wertis.kolektor.data.pollFlow
import pl.wertis.kolektor.net.apiCall
import pl.wertis.kolektor.scan.ScanHandlerEffect
import pl.wertis.kolektor.ui.components.LoadingRow
import pl.wertis.kolektor.ui.components.PrimaryButton
import pl.wertis.kolektor.ui.components.ProductRowCard
import pl.wertis.kolektor.ui.components.SectionLabel
import pl.wertis.kolektor.ui.components.WertisTextField
import pl.wertis.kolektor.ui.theme.Amber
import pl.wertis.kolektor.ui.theme.AmberBgSoft
import pl.wertis.kolektor.ui.theme.BarlowCond
import pl.wertis.kolektor.ui.theme.Ink
import pl.wertis.kolektor.ui.theme.InkMute

/* ── Podgląd zawartości lokalizacji — port web/src/screens/Location.tsx ─────
   Skan etykiety regału → co powinno tu leżeć. Skan innej etykiety = przełącz
   podgląd; skan EAN przechodzi do fallbacku (karta towaru).

   KOD REGAŁU CZYTAMY Z FLOW, NIE DO LOKALNEJ KOPII. Wcześniej stało tu
   `remember { mutableStateOf(graph.nav.locCode.orEmpty()) }` — bez klucza,
   czyli odczyt JEDEN RAZ, przy pierwszym wejściu na ekran. Skan drugiego
   regału przy otwartym podglądzie pierwszego nie zmieniał nic widocznego,
   niezależnie od tego, którą drogą przyszedł (własny handler czy globalny
   fallback po odpowiedzi serwera). Lokalna kopia dodatkowo rozjeżdżała się
   z `nav.locCode`, więc „regał X" w audycie przejęcia pracy mógł nie zgadzać
   się z regałem NA EKRANIE.                                                  */

@Composable
fun LocationScreen(graph: AppGraph) {
    val code = graph.nav.locCodeFlow.collectAsState().value.orEmpty()
    var manual by remember { mutableStateOf("") }

    ScanHandlerEffect { scan ->
        if (scan.kind != ScanKind.LOC) return@ScanHandlerEffect false
        graph.feedback.beep(true)
        graph.nav.openLocation(scan.code)
        true
    }

    if (code.isEmpty()) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            // Wejście przyciskiem — dziś to ścieżka AWARYJNA (zdarta etykieta),
            // bo skan regału z ekranu głównego otwiera zawartość wprost.
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .border(2.dp, Amber, RoundedCornerShape(14.dp))
                    .background(AmberBgSoft)
                    .padding(vertical = 28.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text("▮▮▯▮▯▮▮", fontSize = 22.sp, color = Ink)
                Text(
                    "ZESKANUJ ETYKIETĘ LOKALIZACJI",
                    fontFamily = BarlowCond,
                    fontWeight = FontWeight.Bold,
                    fontSize = 16.sp,
                    letterSpacing = 1.sp,
                    color = Ink,
                )
                Text("czekam na skan…", fontSize = 13.sp, color = InkMute)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                WertisTextField(
                    value = manual,
                    onValueChange = { manual = it.uppercase() },
                    placeholder = "albo wpisz kod, np. A01-02-03",
                    modifier = Modifier.weight(1f),
                    onDone = {
                        manual.trim().takeIf { it.isNotEmpty() }?.let {
                            graph.nav.openLocation(normalizeLoc(it))
                            manual = "" // przyjęty kod nie może czekać w polu na pomyłkę
                        }
                    },
                )
                PrimaryButton("POKAŻ") {
                    manual.trim().takeIf { it.isNotEmpty() }?.let {
                        graph.nav.openLocation(normalizeLoc(it))
                        manual = ""
                    }
                }
            }
            Text(
                "Ręczne wpisanie ma sens przy zdartej etykiecie — skan jest pewniejszy.",
                fontSize = 13.sp,
                color = InkMute,
            )
        }
        return
    }

    // odpytywanie, nie jednorazowy odczyt: znaczniki „jedzie tutaj / schodzi
    // stąd" biorą się z kolejki, więc muszą same znikać po zapisie
    val seed = remember(code) { graph.cards.peekLocation(code) }
    val poll by remember(code) {
        pollFlow(2000, initial = seed) {
            apiCall { graph.api.locationProducts(code) }.products
                .also { graph.cards.putLocation(code, it) }
        }
    }.collectAsState(initial = Poll(seed, loading = seed == null))
    /* Brak odpowiedzi NIE jest pustym regałem. „Nic tu nie powinno leżeć"
       pokazane przy zerwanym Wi-Fi odsyłało od półki pełnej towaru. */
    val contents: List<ProductRow>? = poll.data

    /* Leniwa: regał miewa do dwustu towarów, każdy ze zdjęciem, a na ekranie
       mieści się kilka. Zwykła kolumna składała wszystkie i prosiła o wszystkie
       zdjęcia naraz. Klucz `code`: nowy regał zaczyna się od góry. */
    LazyColumn(
        state = remember(code) { LazyListState() },
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item(key = "kod") {
            Text(
                code,
                fontFamily = BarlowCond,
                fontWeight = FontWeight.ExtraBold,
                fontSize = 28.sp,
                color = Ink,
            )
        }

        when {
            contents == null -> item(key = "stan") {
                // bez przycisku: ekran pyta serwer sam co dwie sekundy
                poll.error?.let { BrakDanych("$it. Nie wiem, co leży na tym regale — pytam dalej.") } ?: LoadingRow()
            }
            // pusty regał to poprawna odpowiedź, nie awaria — magazynier skanuje
            // półkę także po to, żeby sprawdzić, czy jest wolna
            contents.isEmpty() -> item(key = "stan") {
                Text(
                    "Regał pusty (0 towarów) — nic tu nie powinno leżeć",
                    color = InkMute,
                    fontSize = 14.sp,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth().padding(vertical = 20.dp),
                )
            }
            else -> {
                item(key = "stan") { SectionLabel("Powinno tu leżeć (${contents.size})") }
                items(contents, key = { it.id }) { row ->
                    ProductRowCard(graph, row) {
                        graph.nav.openProduct(
                            row.id,
                            RecentEntry(row.id, row.sym, etykietaAdresu(row.locs.firstOrNull()), row.name),
                        )
                    }
                }
            }
        }

        item(key = "podpowiedz") {
            Text(
                "skan innej etykiety = przełącz podgląd · skan towaru = karta",
                fontSize = 13.sp,
                color = InkMute,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}
