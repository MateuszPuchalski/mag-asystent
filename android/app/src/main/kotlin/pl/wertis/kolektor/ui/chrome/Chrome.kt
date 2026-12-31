package pl.wertis.kolektor.ui.chrome

import pl.wertis.kolektor.core.text.odmiana
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import pl.wertis.kolektor.core.nav.SCREEN_TITLES
import pl.wertis.kolektor.core.nav.Screen
import pl.wertis.kolektor.core.net.QueueSummary
import pl.wertis.kolektor.core.session.userInitials
import pl.wertis.kolektor.ui.components.MinTap
import pl.wertis.kolektor.ui.components.WIcons
import pl.wertis.kolektor.ui.theme.Amber
import pl.wertis.kolektor.ui.theme.AmberBg
import pl.wertis.kolektor.ui.theme.AmberBgSoft
import pl.wertis.kolektor.ui.theme.AmberInk
import pl.wertis.kolektor.ui.theme.InkMute
import pl.wertis.kolektor.ui.theme.BarlowCond
import pl.wertis.kolektor.ui.theme.CardWhite
import pl.wertis.kolektor.ui.theme.Destructive
import pl.wertis.kolektor.ui.theme.Ink
import pl.wertis.kolektor.ui.theme.InkSoft
import pl.wertis.kolektor.ui.theme.PillRest
import pl.wertis.kolektor.ui.theme.ShadowInk
import pl.wertis.kolektor.ui.theme.SuccessNaCiemnym

/* ── Pasek górny: logo · tytuł · awatar · pastylka Sfery ──────────────────────
   WSTECZ STĄD ZNIKŁO. Siedziało w lewym górnym rogu, czyli w miejscu, którego
   kciuk nie dosięga na żadnym sposobie trzymania kolektora — a to najczęściej
   naciskany przycisk w całej aplikacji. Przeniesione na dolny pasek (`TabBar`),
   po prawej, bo tak trzyma się sprzęt na tej hali.

   Górny pasek zostaje przy rzeczach, po które sięga się rzadko i świadomie:
   ustawienia, kolejka Sfery i zgłoszenie uwagi.

   ZGŁOŚ UWAGĘ stoi tutaj, bo ten pasek widać z każdego ekranu po zalogowaniu.
   Dolny pasek jest terenem kciuka i szóstej zakładki nie zniesie. Gest albo
   klawisz skanera odpadły: uwaga ma być do znalezienia bez instrukcji.

   Ikona zabiera tytułowi 48 dp, więc długi tytuł kończy się wielokropkiem.
   Tytuł się czyta, ikonę się trafia, a ucięty cel dotyku byłby gorszy.        */

@Composable
fun TopBar(
    screen: Screen,
    user: String,
    /** Serwer potwierdził, że NIE jest produkcją — patrz `AppRoot`. */
    dev: Boolean = false,
    summary: QueueSummary?,
    onOpenQueue: () -> Unit,
    onOpenSettings: () -> Unit,
    onZglos: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(Ink)
            .height(52.dp)
            .padding(horizontal = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            "WERTIS",
            color = Amber,
            fontFamily = BarlowCond,
            fontWeight = FontWeight.ExtraBold,
            fontSize = 18.sp,
            modifier = Modifier.padding(horizontal = 10.dp),
        )
        /* Pastylka DEV (0.69.0) — na pasku widocznym z KAŻDEGO ekranu.
           Urządzenie testowe wskazane na serwer dev różni się od produkcyjnego
           wyłącznie adresem w ustawieniach, których nikt nie ogląda w pracy.
           Bez tego znacznika ktoś kiedyś rozłoży prawdziwą dostawę na danych
           demo — i wyjdzie to dopiero przy palecie, której system nie widzi. */
        if (dev) {
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(50))
                    .background(Destructive)
                    .padding(horizontal = 9.dp, vertical = 4.dp),
            ) {
                Text(
                    "DEV",
                    color = CardWhite,
                    fontFamily = BarlowCond,
                    fontWeight = FontWeight.ExtraBold,
                    fontSize = 13.sp,
                )
            }
            Box(Modifier.size(6.dp))
        }
        Text(
            SCREEN_TITLES[screen] ?: "",
            color = CardWhite,
            fontFamily = BarlowCond,
            fontWeight = FontWeight.SemiBold,
            fontSize = 16.sp,
            textAlign = TextAlign.Center,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        Box(
            modifier = Modifier
                .size(MinTap)
                .clip(CircleShape)
                .clickable(onClick = onZglos),
            contentAlignment = Alignment.Center,
        ) {
            Icon(WIcons.Uwaga, contentDescription = "Zgłoś uwagę", tint = Amber, modifier = Modifier.size(24.dp))
        }
        /* Awatar (inicjały) → ustawienia. KÓŁKO ZOSTAJE 40 dp, CEL DOTYKU MA 48:
           rozmiar widoczny i rozmiar klikalny to dwie różne rzeczy, a pasek ma
           62 dp wysokości, więc pionowo to nic nie kosztuje. Patrz
           `docs/ergonomia-magazynu.md` §4. */
        Box(
            modifier = Modifier
                .size(MinTap)
                .clip(CircleShape)
                .clickable(onClick = onOpenSettings),
            contentAlignment = Alignment.Center,
        ) {
            Box(
                modifier = Modifier.size(40.dp).clip(CircleShape).background(Amber),
                contentAlignment = Alignment.Center,
            ) {
                Text(userInitials(user), color = Ink, fontWeight = FontWeight.Bold, fontSize = 15.sp)
            }
        }
        Box(Modifier.size(8.dp))
        SferaPill(summary, onClick = onOpenQueue)
        Box(Modifier.size(2.dp))
    }
}

/* ── Pastylka statusu Sfery: czerwona (błędy) > amber (kolejka) > zielona ── */

@Composable
fun SferaPill(summary: QueueSummary?, onClick: () -> Unit) {
    val errors = summary?.error ?: 0
    val pending = summary?.pending ?: 0

    val bg: Color; val fg: Color; val label: String; val icon: ImageVector?
    when {
        errors > 0 -> { bg = Destructive; fg = CardWhite; label = "$errors ${odmiana(errors, "błąd", "błędy", "błędów")}"; icon = WIcons.Alert }
        pending > 0 -> { bg = Amber; fg = Ink; label = "$pending w kolejce"; icon = WIcons.Clock }
        // spoczynek: uniesiona grafitowa powierzchnia z obrysem — nie grafit-na-grafit
        else -> { bg = PillRest; fg = CardWhite; label = "Sfera"; icon = null }
    }
    val resting = errors == 0 && pending == 0

    val pulse = rememberInfiniteTransition(label = "pill")
    val alpha by pulse.animateFloat(
        initialValue = 1f,
        targetValue = if (errors > 0) 0.55f else 1f,
        animationSpec = infiniteRepeatable(tween(700, easing = LinearEasing), RepeatMode.Reverse),
        label = "pillAlpha",
    )
    val shape = RoundedCornerShape(50)

    Row(
        modifier = Modifier
            .alpha(alpha)
            .shadow(3.dp, shape, clip = false, ambientColor = ShadowInk, spotColor = ShadowInk)
            .clip(shape)
            .background(bg)
            .then(if (resting) Modifier.border(1.dp, Color.White.copy(alpha = 0.18f), shape) else Modifier)
            /* Po pastylce sięga ręka wtedy, gdy zrobi się czerwona — a wtedy
               chybienie kosztuje drugi ruch. Wysokość bierze z MinTap, nie
               z własnej liczby. */
            .heightIn(min = MinTap)
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (icon != null) {
            Icon(icon, contentDescription = null, tint = fg, modifier = Modifier.size(15.dp))
        } else {
            Box(
                Modifier
                    .size(8.dp)
                    .clip(CircleShape)
                    .background(SuccessNaCiemnym)
                    .border(3.dp, SuccessNaCiemnym.copy(alpha = 0.25f), CircleShape),
            )
        }
        Text(label, color = fg, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
    }
}

/* ── Dolny pasek: SKAN · DOSTAWY · ZWROTY · KARTON · WYMIARY · WSTECZ ────────
   WSTECZ stoi PO PRAWEJ, bo kolektor trzyma się w prawej dłoni i tam ląduje
   kciuk. Wcześniej był w lewym górnym rogu — najdalszym punkcie ekranu od
   kciuka przy dowolnym chwycie.

   MIEJSCE NA WSTECZ JEST ZAREZERWOWANE ZAWSZE, także gdy nie ma dokąd wracać.
   Inaczej zakładki przeskakiwałyby w bok przy każdym wejściu w podekran,
   a trafia się je z pamięci, nie wzrokiem — przesuwający się cel to
   wciśnięcie sąsiada.

   ZWROTY doszły jako trzecia zakładka w 0.75.0. Wcześniej kosze mieszkały
   w DOSTAWACH, bo „to też rozkładanie" — ale magazynier szukał ich pod cudzą
   nazwą, a rozkładanie zwrotów urosło do codziennej roboty z własnym
   dokumentem z Subiekta.

   KARTON doszedł czwarty (0.122.0) tym samym argumentem. Pudło z towarem źle
   zebranym nie ma dokumentu ani zwrotu, więc pod ZWROTAMI byłoby wpisem, do
   którego nic nie pasuje.

   WYMIARY doszły piąte, na życzenie właściciela: z ekranu głównego wejście
   było przyciskiem pod wyszukiwarką, czyli w miejscu, gdzie nikt nie szuka
   trybu pracy. Lista do zmierzenia to praca seryjna z własnym obchodem
   regałów, więc należy do trybów, a nie do skrótów ekranu SKAN.

   RACHUNEK SZEROKOŚCI przy 360 dp: 360 − 76 (WSTECZ) = 284 dp na pięć
   zakładek, czyli około 56 dp każda. Cel dotyku: 56 × 62 dp, powyżej MinTap
   w obu osiach. Pastylka ikony ma 23 + 2 × 16 = 55 dp, więc mieści się
   na styk. Najdłuższe napisy to DOSTAWY i WYMIARY, po siedem liter — w
   BarlowCond 12,5 sp około 50 dp. Szóstej zakładki ten pasek nie zniesie:
   następny tryb musi zastąpić któryś z obecnych albo zmienić układ paska.   */

/** Szerokość slotu WSTECZ — stała, bo rezerwacja miejsca jest tu całym sensem. */
private val BackSlot = 76.dp

@Composable
fun TabBar(
    screen: Screen,
    hasBack: Boolean,
    onHome: () -> Unit,
    onPutaway: () -> Unit,
    onZwroty: () -> Unit,
    onKarton: () -> Unit,
    onWymiary: () -> Unit,
    onBack: () -> Unit,
) {
    val putawayActive = screen == Screen.DELIVERY_DOCS || screen == Screen.DELIVERY_LINES
    val zwrotyActive = screen == Screen.PRZYJECIA || screen == Screen.KOSZ_LINES
    val kartonActive = screen == Screen.KARTONY || screen == Screen.KARTON
    /* Liczony przez NEGACJĘ, więc każdy nowy tryb trzeba tu dopisać — inaczej
       zapala się razem ze SKANEM i świecą dwie zakładki naraz. */
    val wymiaryActive = screen == Screen.DO_ZMIERZENIA
    val homeActive = !putawayActive && !zwrotyActive && !kartonActive && !wymiaryActive &&
        screen != Screen.QUEUE

    Row(
        modifier = Modifier
            .shadow(8.dp, clip = false, ambientColor = ShadowInk, spotColor = ShadowInk)
            .fillMaxWidth()
            .background(CardWhite)
            .height(62.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        TabItem("SKAN", WIcons.Scan, homeActive, Modifier.weight(1f), onHome)
        TabItem("DOSTAWY", WIcons.Box, putawayActive, Modifier.weight(1f), onPutaway)
        TabItem("ZWROTY", WIcons.Box, zwrotyActive, Modifier.weight(1f), onZwroty)
        TabItem("KARTON", WIcons.Karton, kartonActive, Modifier.weight(1f), onKarton)
        TabItem("WYMIARY", WIcons.Ruler, wymiaryActive, Modifier.weight(1f), onWymiary)
        if (hasBack) {
            BackTab(Modifier.width(BackSlot), onBack)
        } else {
            // pusty slot tej samej szerokości — patrz komentarz wyżej
            Box(Modifier.width(BackSlot))
        }
    }
}

/**
 * WSTECZ — wizualnie odrębny od zakładek, bo robi co innego.
 *
 * Zakładki PRZEŁĄCZAJĄ tryb pracy i mają stan „aktywny"; WSTECZ cofa o krok
 * i stanu nie ma. Gdyby wyglądał jak kolejna zakładka, człowiek szukałby
 * w nim kolejnego trybu.
 */
@Composable
private fun BackTab(modifier: Modifier, onClick: () -> Unit) {
    Column(
        modifier = modifier
            .fillMaxHeight()
            .clickable(onClick = onClick)
            .padding(vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Box(
            modifier = Modifier
                .clip(RoundedCornerShape(50))
                .background(Ink)
                .padding(horizontal = 14.dp, vertical = 4.dp),
            contentAlignment = Alignment.Center,
        ) {
            Icon(WIcons.Back, contentDescription = "Wstecz", tint = Amber, modifier = Modifier.size(22.dp))
        }
        Text(
            "WSTECZ",
            fontFamily = BarlowCond,
            fontWeight = FontWeight.SemiBold,
            fontSize = 11.5.sp,
            letterSpacing = 0.4.sp,
            color = InkSoft,
            modifier = Modifier.padding(top = 3.dp),
        )
    }
}

@Composable
private fun TabItem(label: String, icon: ImageVector, active: Boolean, modifier: Modifier, onClick: () -> Unit) {
    Column(
        modifier = modifier
            .clickable(onClick = onClick)
            .padding(vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        Icon(
            icon,
            contentDescription = label,
            tint = if (active) AmberInk else InkSoft,
            modifier = Modifier
                .then(
                    if (active) {
                        Modifier
                            .clip(RoundedCornerShape(50))
                            .background(AmberBg)
                            .padding(horizontal = 16.dp, vertical = 3.dp)
                    } else {
                        Modifier.padding(horizontal = 16.dp, vertical = 3.dp)
                    },
                )
                .size(23.dp),
        )
        Text(
            label,
            fontFamily = BarlowCond,
            fontWeight = if (active) FontWeight.ExtraBold else FontWeight.SemiBold,
            fontSize = 12.5.sp,
            // bez rozstrzelenia: pogrubione DOSTAWY nachodziły na ZWROTY obok
            letterSpacing = 0.sp,
            color = if (active) AmberInk else InkSoft,
            /* Przy pięciu zakładkach napis stoi na granicy szerokości. Drugi
               wiersz podniósłby pasek i przesunął cele pod kciukiem. */
            maxLines = 1,
            softWrap = false,
        )
    }
}

/* separator górnej/dolnej krawędzi */

/* ── Pasek wersji ───────────────────────────────────────────────────────────
   POD paskiem zakładek, nie w nim. Dolne 62 dp to teren kciuka: SKAN,
   DOSTAWY i WSTECZ zeszły tam właśnie po to, żeby dało się je trafić bez
   patrzenia. Napis wciśnięty między nie odebrałby im pola dotyku, a przy
   okazji przesunął cele — czyli zepsułby dokładnie to, co tamta zmiana
   naprawiała.

   Wersja serwera stoi obok wersji aplikacji, bo pytanie po każdej
   aktualizacji brzmi „czy kolektor ma już nowy build". `git pull` przestawia
   serwer od razu, APK czeka na rozesłanie przez MDM — i to rozjazd, nie
   awaria, więc ma być widoczny, a nie alarmujący.                           */

/**
 * @param onDotkniecie od 0.52.0 pasek DAJE COŚ ZROBIĆ. Wcześniej mówił „wersje
 *   różne" i na tym kończył — informacja o problemie bez ani jednej drogi
 *   wyjścia. Teraz dotknięcie pyta serwer, czy ma nowy APK.
 */
@Composable
fun WersjaBar(wersjaAplikacji: String, wersjaSerwera: String?, onDotkniecie: (() -> Unit)? = null) {
    val rozjazd = wersjaSerwera != null && wersjaSerwera.isNotBlank() && wersjaSerwera != wersjaAplikacji
    val opis = when {
        wersjaSerwera.isNullOrBlank() -> "WERTIS $wersjaAplikacji · serwer: brak połączenia"
        rozjazd -> "WERTIS $wersjaAplikacji · serwer $wersjaSerwera — wersje różne"
        else -> "WERTIS $wersjaAplikacji"
    }
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .background(if (rozjazd) AmberBgSoft else CardWhite)
            .then(if (onDotkniecie != null) Modifier.clickable(onClick = onDotkniecie) else Modifier)
            .padding(vertical = 3.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            opis,
            fontSize = 11.sp,
            letterSpacing = 0.4.sp,
            color = if (rozjazd) AmberInk else InkMute,
        )
    }
}
