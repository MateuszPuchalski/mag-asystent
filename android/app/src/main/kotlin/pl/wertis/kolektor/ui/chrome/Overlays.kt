package pl.wertis.kolektor.ui.chrome

import androidx.compose.runtime.compositionLocalOf
import pl.wertis.kolektor.core.text.odmiana
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import pl.wertis.kolektor.ui.theme.Amber
import pl.wertis.kolektor.ui.theme.BarlowCond
import pl.wertis.kolektor.ui.theme.AmberBg
import pl.wertis.kolektor.ui.theme.AmberInk
import pl.wertis.kolektor.ui.theme.CardWhite
import pl.wertis.kolektor.ui.theme.Ink
import pl.wertis.kolektor.ui.theme.Success

/* ── Nakładki: toast (2.6 s) · plakietka sukcesu (1.5 s) ───────────────────
   Czasy pilnuje UiEffects.                                                   */

@Composable
fun BoxScope.ToastOverlay(msg: String?) {
    if (msg == null) return
    Box(
        modifier = Modifier
            .align(Alignment.BottomCenter)
            .padding(horizontal = 16.dp, vertical = 24.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(Ink)
            .padding(horizontal = 16.dp, vertical = 10.dp),
    ) {
        Text(msg, color = CardWhite, fontSize = 14.sp, textAlign = TextAlign.Center)
    }
}

/** Bieżący toast dla arkuszy — podaje go `AppRoot`. */
val LocalKomunikat = compositionLocalOf<String?> { null }

/**
 * Toast powtórzony WEWNĄTRZ arkusza.
 *
 * Arkusz jest osobnym oknem nad ekranem, więc zwykły toast rysuje się pod nim.
 * Odmowa zapisu znikała wtedy bez śladu, a człowiek widział tylko przycisk,
 * który nic nie zrobił. Stoi na górze arkusza: ten rośnie w górę i przyciski
 * na dole zostają pod kciukiem.
 */
@Composable
fun KomunikatWArkuszu() {
    val tresc = LocalKomunikat.current ?: return
    Text(
        tresc,
        color = CardWhite,
        fontSize = 15.sp,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = 14.dp, end = 14.dp, bottom = 10.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(Ink)
            .padding(horizontal = 14.dp, vertical = 10.dp),
    )
}

@Composable
fun BoxScope.SuccessOverlay(msg: String?) {
    if (msg == null) return
    Column(
        modifier = Modifier
            .align(Alignment.Center)
            .clip(RoundedCornerShape(16.dp))
            .background(Success)
            .padding(horizontal = 28.dp, vertical = 20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text("✓", color = CardWhite, fontSize = 34.sp, fontWeight = FontWeight.Bold)
        Text(msg, color = CardWhite, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
    }
}

/**
 * Serwer nie odpowiada przy DZIAŁAJĄCEJ sieci.
 *
 * To inny stan niż offline i inny baner: offline mówi o TYM urządzeniu
 * i o zapisach czekających w buforze; ten mówi, że liczby na ekranie
 * przestały się odświeżać, choć nic na to nie wygląda — pastylka i karty
 * świadomie trzymają ostatni znany stan. Bez przycisku: pętla kolejki
 * i tak ponawia co 1,5 s, a baner gaśnie sam przy pierwszej odpowiedzi.
 */
@Composable
fun SerwerBanner(widoczny: Boolean) {
    if (!widoczny) return
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(Ink)
            .padding(horizontal = 12.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            "Serwer nie odpowiada — dane na ekranie mogą być nieaktualne",
            color = CardWhite,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.weight(1f),
        )
    }
}

/**
 * Niska bateria — pasek trwały, nie toast. Ostrzeżenie jednorazowe (2,6 s)
 * nie dociera do człowieka na drabinie ani do nikogo, kto akurat nie patrzy;
 * pasek wisi do wymiany baterii i gaśnie sam po powrocie powyżej progu.
 */
@Composable
fun BateriaBanner(widoczny: Boolean) {
    if (!widoczny) return
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(AmberBg)
            .padding(horizontal = 12.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            "Niska bateria — wymień na zapasową",
            color = AmberInk,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.weight(1f),
        )
    }
}

@Composable
fun OfflineBanner(count: Int, onFlush: () -> Unit) {
    if (count == 0) return
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(AmberBg)
            .padding(horizontal = 12.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            "$count ${odmiana(count, "operacja czeka", "operacje czekają", "operacji czeka")} na sieć",
            color = AmberInk,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.weight(1f),
        )
        Text(
            "WYŚLIJ TERAZ",
            color = AmberInk,
            fontSize = 13.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier
                .clip(RoundedCornerShape(8.dp))
                .clickable(onClick = onFlush)
                // 48 dp na wysokość — jedyny przycisk banera musi trafiać się
                // kciukiem w rękawicy, pasek i tak ma swój padding pionowy
                .padding(horizontal = 12.dp, vertical = 14.dp),
        )
    }
}
