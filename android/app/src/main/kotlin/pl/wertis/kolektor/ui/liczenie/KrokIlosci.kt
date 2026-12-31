package pl.wertis.kolektor.ui.liczenie

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import pl.wertis.kolektor.core.liczenie.PoleIlosci
import pl.wertis.kolektor.core.liczenie.pustoDostepne
import pl.wertis.kolektor.core.text.jednostka
import pl.wertis.kolektor.ui.components.OutlineButton
import pl.wertis.kolektor.ui.components.PrimaryButton
import pl.wertis.kolektor.ui.components.WIcons
import pl.wertis.kolektor.ui.components.WertisTextField
import pl.wertis.kolektor.ui.theme.Amber
import pl.wertis.kolektor.ui.theme.AmberBg
import pl.wertis.kolektor.ui.theme.AmberInk
import pl.wertis.kolektor.ui.theme.BarlowCond
import pl.wertis.kolektor.ui.theme.CardWhite
import pl.wertis.kolektor.ui.theme.Destructive
import pl.wertis.kolektor.ui.theme.Ink
import pl.wertis.kolektor.ui.theme.InkSoft
import pl.wertis.kolektor.ui.theme.cardSurface

/* ── Krok liczby, wspólny dla listy, regału i liczenia przy okazji ─────────
   Dwie drogi do liczby: skan za skanem po sztuce albo klawiatura.
   Zero ma własny przycisk w kroku skanu, bo pusta półka nie ma czego skanować.
   Tutaj PUSTO zostaje tylko przy przeliczeniu, które kroku skanu nie ma.
   Reguły pola stoją w `:core`, w `liczenie/IloscSkanami.kt`.             */

/** Stan kroku wspólny dla wszystkich miejsc liczenia. */
internal data class KrokProps(
    val pole: PoleIlosci,
    val blad: String?,
    val zapisywanie: Boolean,
    val sprawdzanie: Boolean,
)

/**
 * Pole dostaje fokus samo, z klawiaturą numeryczną, bo po skanie nie ma
 * już innej czynności. „Gotowe" na klawiaturze zapisuje tak samo jak
 * przycisk: jedno sięgnięcie mniej przy każdej pozycji.
 *
 * Cały krok to jedna karta z obwódką, ta sama co karta skanu. Wzrok szuka
 * czynności zawsze w tym samym miejscu, a błąd stoi w środku, przy polu.
 */
@Composable
internal fun KrokIlosci(
    twId: Long,
    unit: String,
    przelicz: Boolean,
    opisPrzeliczenia: String,
    props: KrokProps,
    onIlosc: (String) -> Unit,
    onZapisz: () -> Unit,
    onPusto: () -> Unit,
    naglowek: String = "Ile jest ${jednostka(unit)}?",
    /** −1 dla sztuk ze skanów; `null` chowa przycisk. */
    onMinusJeden: (() -> Unit)? = null,
) {
    val fokus = remember { FocusRequester() }
    LaunchedEffect(twId, przelicz) { runCatching { fokus.requestFocus() } }
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .cardSurface(
                background = if (przelicz) AmberBg else CardWhite,
                borderColor = if (przelicz) AmberInk else Amber,
            )
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (przelicz) {
            /* Słowami i znakiem, nie samym kolorem (punkt 7). Bez liczby
               z pierwszego liczenia: druga ma być od nowa, nie poprawką. */
            Text("⟳ POLICZ JESZCZE RAZ", fontFamily = BarlowCond, fontWeight = FontWeight.ExtraBold, fontSize = 24.sp, color = AmberInk)
            Text(opisPrzeliczenia, fontSize = 14.sp, color = Ink)
        } else {
            Text(naglowek, fontFamily = BarlowCond, fontWeight = FontWeight.ExtraBold, fontSize = 24.sp, color = Ink)
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            /* Podpowiedź skanowania w samym polu, a nie w osobnym zdaniu:
               znika, gdy człowiek zacznie liczyć, i nie dokłada wiersza. */
            WertisTextField(
                value = props.pole.tekst,
                onValueChange = onIlosc,
                modifier = Modifier.weight(1f).focusRequester(fokus),
                placeholder = "Wpisz albo skanuj sztuki",
                keyboardType = KeyboardType.Decimal,
                imeAction = ImeAction.Done,
                onDone = onZapisz,
                duzaLiczba = true,
            )
            Text(jednostka(unit), fontSize = 18.sp, fontWeight = FontWeight.Bold, color = InkSoft)
        }
        /* Licznik skanów słowami: człowiek słyszy sygnał, ale ma też móc
           sprawdzić wzrokiem, ile sztuk zliczył skaner, a ile wpisał palcem. */
        if (props.pole.zeSkanow > 0) {
            /* −1 obok licznika, nie przy ZAPISZ: podwójny skan widać właśnie
               tutaj, a odjęcie sztuki nie może trafić w zapis. */
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "Ze skanów: ${props.pole.zeSkanow}",
                    modifier = Modifier.weight(1f),
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = InkSoft,
                )
                if (onMinusJeden != null) {
                    OutlineButton("−1", modifier = Modifier.widthIn(min = 72.dp), enabled = !props.zapisywanie, onClick = onMinusJeden)
                }
            }
        }
        props.blad?.let { KomunikatBledu(it) }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            /* Po skanie towar leży w ręce, więc zero nie jest odpowiedzią
               i PUSTO tylko zabierałoby miejsce ZAPISZ. Przy przeliczeniu
               skanu nie było, a półka mogła się opróżnić. Gaśnie, gdy w polu
               stoi liczba (`pustoDostepne`). */
            if (przelicz) {
                OutlineButton(
                    "PUSTO (0)",
                    modifier = Modifier.weight(1f),
                    enabled = !props.zapisywanie && props.pole.pustoDostepne,
                    tall = true,
                    onClick = onPusto,
                )
            }
            PrimaryButton(
                if (props.zapisywanie) "ZAPISUJĘ…" else "ZAPISZ",
                modifier = Modifier.weight(1.6f),
                enabled = !props.zapisywanie && props.pole.tekst.isNotBlank(),
                tall = true,
                onClick = onZapisz,
            )
        }
    }
}

@Composable
internal fun KomunikatBledu(tekst: String) {
    Row(
        modifier = Modifier.fillMaxWidth().cardSurface(borderColor = Destructive).padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(WIcons.Alert, contentDescription = null, tint = Destructive, modifier = Modifier.size(22.dp))
        Text(tekst, fontSize = 15.sp, fontWeight = FontWeight.Bold, color = Destructive)
    }
}
