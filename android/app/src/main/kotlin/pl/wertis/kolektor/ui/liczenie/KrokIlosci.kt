package pl.wertis.kolektor.ui.liczenie

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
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
import pl.wertis.kolektor.ui.theme.AmberBg
import pl.wertis.kolektor.ui.theme.AmberInk
import pl.wertis.kolektor.ui.theme.BarlowCond
import pl.wertis.kolektor.ui.theme.Destructive
import pl.wertis.kolektor.ui.theme.Ink
import pl.wertis.kolektor.ui.theme.InkMute
import pl.wertis.kolektor.ui.theme.InkSoft
import pl.wertis.kolektor.ui.theme.cardSurface

/* ── Krok liczby, wspólny dla listy, regału i liczenia przy okazji ─────────
   Trzy drogi do jednej liczby, od najtańszej w rękawicy:
   PUSTO jednym dotknięciem, skan za skanem po sztuce, klawiatura.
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
    naglowek: String = "✓ Towar potwierdzony. Ile jest ${jednostka(unit)}?",
) {
    val fokus = remember { FocusRequester() }
    LaunchedEffect(twId, przelicz) { runCatching { fokus.requestFocus() } }
    if (przelicz) {
        /* Słowami i znakiem, nie samym kolorem (punkt 7). Bez liczby
           z pierwszego liczenia: druga ma być od nowa, nie poprawką. */
        Column(
            modifier = Modifier.fillMaxWidth().cardSurface(background = AmberBg, borderColor = AmberInk).padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text("⟳ POLICZ JESZCZE RAZ", fontFamily = BarlowCond, fontWeight = FontWeight.ExtraBold, fontSize = 24.sp, color = AmberInk)
            Text(opisPrzeliczenia, fontSize = 14.sp, color = Ink)
        }
    } else {
        Text(naglowek, fontSize = 15.sp, fontWeight = FontWeight.Bold, color = Ink)
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        WertisTextField(
            value = props.pole.tekst,
            onValueChange = onIlosc,
            modifier = Modifier.weight(1f).focusRequester(fokus),
            placeholder = "Ilość",
            keyboardType = KeyboardType.Decimal,
            imeAction = ImeAction.Done,
            onDone = onZapisz,
        )
        Text(jednostka(unit), fontSize = 18.sp, fontWeight = FontWeight.Bold, color = InkSoft)
    }
    /* Licznik skanów słowami: człowiek ma słyszeć sygnał, ale też móc
       sprawdzić wzrokiem, ile sztuk zliczył skaner, a ile wpisał palcem. */
    Text(
        if (props.pole.zeSkanow > 0) "Ze skanów: ${props.pole.zeSkanow}. Każdy skan tego towaru to +1" else "Każdy skan tego towaru to +1",
        fontSize = 13.sp,
        color = InkMute,
    )
    props.blad?.let { KomunikatBledu(it) }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        /* PUSTO obok ZAPISZ, nie w menu: pusta półka to częsty wynik,
           a zero z klawiatury to trzy sięgnięcia. Węższe od ZAPISZ, bo
           rzadsze. Gaśnie, gdy w polu stoi liczba (`pustoDostepne`). */
        OutlineButton(
            "PUSTO (0)",
            modifier = Modifier.weight(1f),
            enabled = !props.zapisywanie && props.pole.pustoDostepne,
            tall = true,
            onClick = onPusto,
        )
        PrimaryButton(
            if (props.zapisywanie) "ZAPISUJĘ…" else "ZAPISZ",
            modifier = Modifier.weight(1.6f),
            enabled = !props.zapisywanie && props.pole.tekst.isNotBlank(),
            tall = true,
            onClick = onZapisz,
        )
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
