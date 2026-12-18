package pl.wertis.kolektor.ui.liczenie

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import pl.wertis.kolektor.core.net.LocAction
import pl.wertis.kolektor.ui.components.OutlineButton
import pl.wertis.kolektor.ui.components.PrimaryButton
import pl.wertis.kolektor.ui.components.WertisTextField
import pl.wertis.kolektor.ui.product.LocChoice
import pl.wertis.kolektor.ui.theme.BarlowCond
import pl.wertis.kolektor.ui.theme.CardWhite
import pl.wertis.kolektor.ui.theme.Ink
import pl.wertis.kolektor.ui.theme.InkMute
import pl.wertis.kolektor.ui.theme.InkSoft
import pl.wertis.kolektor.ui.theme.cardSurface

/**
 * Adresy towaru w trakcie liczenia. Celowo bez stanu i bez karty towaru,
 * bo liczenie jest ślepe. Jest tu tylko to, co zmienia adres.
 *
 * Nowy adres wchodzi skanem etykiety (ekran wpisuje go w pole) albo z ręki.
 * Skan jest pierwszy, bo przy półce etykieta jest pod ręką, a wpis myli znaki.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun AdresySheet(
    symbol: String,
    adresy: List<String>,
    /** Regał, przy którym człowiek stoi; `null` przy liczeniu samego towaru. */
    kodRegalu: String?,
    wpis: String,
    onWpis: (String) -> Unit,
    blad: String?,
    zajety: Boolean,
    onWybor: (LocChoice) -> Unit,
    onClose: () -> Unit,
) {
    ModalBottomSheet(onDismissRequest = onClose, containerColor = CardWhite) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp)
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text("ADRESY TOWARU", fontFamily = BarlowCond, fontWeight = FontWeight.ExtraBold, fontSize = 24.sp, color = Ink)
            Text(symbol, fontSize = 14.sp, fontWeight = FontWeight.Bold, color = InkSoft)

            if (adresy.isEmpty()) {
                Text("Kartoteka nie zna żadnego adresu", fontSize = 14.sp, color = InkSoft)
            }
            adresy.forEach { a ->
                // regał, przy którym człowiek stoi, zostaje: usuwa go zero z liczenia, nie ten arkusz
                val tutaj = a == kodRegalu
                Row(
                    modifier = Modifier.fillMaxWidth().cardSurface().padding(start = 12.dp, end = 6.dp, top = 4.dp, bottom = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        if (tutaj) "$a · tutaj" else a,
                        fontFamily = BarlowCond,
                        fontWeight = FontWeight.ExtraBold,
                        fontSize = 22.sp,
                        color = Ink,
                        modifier = Modifier.weight(1f),
                    )
                    if (!tutaj) {
                        OutlineButton("USUŃ", enabled = !zajety, danger = true) {
                            onWybor(LocChoice(LocAction.REMOVE, a))
                        }
                    }
                }
            }

            /* Najczęstsza poprawka przy regale: towar stoi tylko tutaj, a kartoteka
               wysyła ludzi jeszcze gdzie indziej. Jeden dotyk zamiast kilku USUŃ. */
            if (kodRegalu != null && adresy.any { it != kodRegalu }) {
                PrimaryButton(
                    "STOI TYLKO TUTAJ ($kodRegalu)",
                    tall = true,
                    enabled = !zajety,
                    modifier = Modifier.fillMaxWidth(),
                ) { onWybor(LocChoice(LocAction.REPLACE, kodRegalu)) }
            }

            Text("Nowy adres: zeskanuj etykietę albo wpisz kod", fontSize = 13.sp, color = InkSoft)
            WertisTextField(
                value = wpis,
                onValueChange = onWpis,
                modifier = Modifier.fillMaxWidth(),
                placeholder = "np. A01-02-03",
                onDone = { if (wpis.isNotBlank()) onWybor(LocChoice(LocAction.ADD, wpis.trim(), recznie = true)) },
            )
            blad?.let { KomunikatBledu(it) }
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlineButton(
                    "DOPISZ",
                    modifier = Modifier.weight(1f),
                    enabled = !zajety && wpis.isNotBlank(),
                ) { onWybor(LocChoice(LocAction.ADD, wpis.trim(), recznie = true)) }
                OutlineButton(
                    "ZASTĄP WSZYSTKIE",
                    modifier = Modifier.weight(1f),
                    enabled = !zajety && wpis.isNotBlank(),
                ) { onWybor(LocChoice(LocAction.REPLACE, wpis.trim(), recznie = true)) }
            }
            Text(
                "Zamknij",
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                color = InkMute,
                textAlign = TextAlign.Center,
                modifier = Modifier
                    .fillMaxWidth()
                    // 48 dp — zamknięcie arkusza nie może wymagać celowania
                    .heightIn(min = 48.dp)
                    .clickable(onClick = onClose)
                    .wrapContentHeight(),
            )
        }
    }
}
