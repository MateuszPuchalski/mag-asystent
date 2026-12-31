package pl.wertis.kolektor.ui.product

import pl.wertis.kolektor.ui.components.OutlineButton
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.foundation.layout.heightIn
import androidx.compose.ui.draw.rotate
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import pl.wertis.kolektor.core.net.ProductCard
import pl.wertis.kolektor.core.net.WDostawie
import pl.wertis.kolektor.core.product.liniaWDostawie
import pl.wertis.kolektor.core.product.liniaZamowione
import pl.wertis.kolektor.core.product.liniaZlotaStrefa
import pl.wertis.kolektor.core.text.formatQty
import pl.wertis.kolektor.core.text.jednostka
import pl.wertis.kolektor.ui.components.WIcons
import pl.wertis.kolektor.ui.components.MinTap
import pl.wertis.kolektor.ui.theme.AmberBgSoft
import pl.wertis.kolektor.ui.theme.AmberInk
import pl.wertis.kolektor.ui.theme.AmberLine
import pl.wertis.kolektor.ui.theme.BarlowCond
import pl.wertis.kolektor.ui.theme.Ink
import pl.wertis.kolektor.ui.theme.InkMute
import pl.wertis.kolektor.ui.theme.InkSoft
import pl.wertis.kolektor.ui.theme.cardSurface

/* ── Nagłówek karty towaru i karta faktów ───────────────────────────────────
   Codzienne pytanie brzmi „ile jest i gdzie leży". Odpowiedź na oba mieści się
   w jednej karcie: liczba dostępna po lewej, adres pickingowy po prawej.
   Dawne dwa kafle (MAG i MGP) zajmowały pół ekranu na to samo, a MGP i tak
   jest dopowiedzeniem — dlatego zeszło do podlinijki.                        */

/**
 * @param adres pastylka adresu pickingowego (albo pusty stan) — rysuje ją
 *   `ProductScreen`, bo tylko on wie, co zrobić z dotknięciem.
 * @param zdjecie miniatura kartoteki — jak wyżej: `ProductScreen` wie, skąd
 *   wziąć bajty i co zrobić z dotknięciem, nagłówek wie tylko, GDZIE ją
 *   narysować.
 */
@Composable
fun ProductHero(
    p: ProductCard,
    onPrzesunZMgp: (() -> Unit)? = null,
    /** Otwarcie arkusza nadania kodu kreskowego (0.37.0). */
    onEan: () -> Unit = {},
    zdjecie: @Composable () -> Unit = {},
    adres: @Composable () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .cardSurface()
            .padding(start = 12.dp, end = 12.dp, top = 14.dp, bottom = 12.dp),
    ) {
        /* Zdjęcie idzie OBOK tożsamości, nie pod nią: odpowiada na pytanie
           zerowe („czy to na pewno TO"), zadawane zanim ktokolwiek spojrzy na
           stan. Rząd z symbolem ma na nie zapas wysokości, a dolny — ten
           z liczbą 44 sp i pastylką adresu — nie ma i nie wolno go ścieśniać. */
        Row(verticalAlignment = Alignment.Top) {
            Column(Modifier.weight(1f)) {
                /* Symbol stoi PIERWSZY i największy. To jedyny identyfikator,
                   którym magazynier posługuje się przy regale: nazwy się
                   powtarzają („nóż kosiarki" ma kilkanaście kartotek), a EAN-u
                   nie da się przeczytać z ręki. Nazwa jest potwierdzeniem, że
                   to ten towar — nie sposobem na jego znalezienie. */
                Text(
                    p.sym,
                    fontFamily = BarlowCond,
                    fontWeight = FontWeight.ExtraBold,
                    fontSize = 30.sp,
                    lineHeight = 32.sp,
                    color = Ink,
                )
                Text(
                    p.name,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    lineHeight = 17.sp,
                    color = InkSoft,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(top = 1.dp),
                )
                /* Linia EAN-u jest KLIKALNA (0.37.0). Kartoteka bez kodu ma tu
                   myślnik, a myślnik był dotąd końcem drogi: magazynier trzymał
                   karton z kodem i nie miał gdzie go wpisać. Cel dotyku 48 dp,
                   bo klika się w rękawicach.

                   Jednostka STĄD WYSZŁA (0.51.0). Stała tu obok wielkiej liczby
                   dostępnych, która i tak podpisuje się „szt dostępne" — więc
                   mówiła to samo dwa razy, w linii mającej jedno zadanie: podać
                   kod albo drogę do jego nadania. */
                Text(
                    if (p.ean.isEmpty()) "EAN —  ✎ NADAJ KOD" else "EAN ${p.ean}",
                    fontSize = 13.sp,
                    color = if (p.ean.isEmpty()) AmberInk else InkMute,
                    fontWeight = if (p.ean.isEmpty()) FontWeight.Bold else FontWeight.Normal,
                    modifier = Modifier
                        .padding(top = 2.dp)
                        .heightIn(min = 48.dp)
                        .clickable(onClick = onEan)
                        .wrapContentHeight(),
                )
            }
            zdjecie()
        }
        Row(
            modifier = Modifier.fillMaxWidth().padding(top = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            /* Podpis NAD liczbą, nie obok: pastylka adresu zostawia tej kolumnie
               około 130 dp, a liczba czterocyfrowa z podpisem w jednym rzędzie
               łamała go na pojedyncze litery. */
            Column(Modifier.weight(1f)) {
                Text("DOSTĘPNE", fontSize = 12.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.8.sp, color = InkSoft)
                Row(verticalAlignment = Alignment.Bottom) {
                    /* Bez zawijania i z wielokropkiem: ucięta liczba wygląda
                       jak prawdziwa, więc 200 czytałoby się jako 20. */
                    Text(
                        formatQty(p.mag.avail),
                        fontFamily = BarlowCond,
                        fontWeight = FontWeight.ExtraBold,
                        fontSize = 44.sp,
                        lineHeight = 44.sp,
                        color = Ink,
                        maxLines = 1,
                        softWrap = false,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    Text(
                        jednostka(p.unit),
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = InkSoft,
                        maxLines = 1,
                        softWrap = false,
                        modifier = Modifier.padding(start = 5.dp, bottom = 7.dp),
                    )
                }
            }
            adres()
        }
        /* Rezerwacja i stan łączny na CAŁĄ szerokość karty. Odpowiadają na
           pytanie zadawane dopiero wtedy, gdy duża liczba nie zgadza się
           z półką, więc są drugorzędne, ale mają być czytelne. */
        Text(
            "zarezerwowane ${formatQty(p.mag.rez)} · razem ${formatQty(p.mag.stan)}",
            fontSize = 13.sp,
            color = InkSoft,
            modifier = Modifier.padding(top = 4.dp),
        )
        /* MGP osobno, bo jako jedyne z tej trójki oznacza CZYNNOŚĆ: towar leży
           w przyjęciach, idź po niego. Wiersz stoi tylko przy niezerowym
           stanie, więc nie kosztuje wysokości na co dzień. */
        if (p.mgp.stan > 0) {
            val napis = "W PRZYJĘCIACH (MGP): ${formatQty(p.mgp.stan)}"
            if (onPrzesunZMgp == null) {
                Text(napis, fontSize = 13.sp, fontWeight = FontWeight.Bold, color = AmberInk, modifier = Modifier.padding(top = 4.dp))
            } else {
                OutlineButton("$napis — PRZESUŃ", modifier = Modifier.fillMaxWidth().padding(top = 8.dp), onClick = onPrzesunZMgp)
            }
        }
    }
}

/**
 * Karta faktów — po jednej linii na fakt.
 *
 * Od 0.50.0 bywa tu też linia przeslotowania („Zbierany 12×/dzień — przenieś
 * do strefy złotej") — jedyna, która prosi o decyzję, więc stoi pierwsza.
 *
 * Dwie rzeczy, które kafel stanu przemilcza. „W dostawie" mówi: jest u nas,
 * poszukaj w przyjęciach — przy dostawie krajowej towar figuruje na MAG od
 * zaksięgowania dokumentu, więc liczba nad tą kartą nie odróżnia „leży
 * w regale" od „stoi na palecie". „Zamówione" mówi: nie ma i trzeba poczekać.
 *
 * Obie linie stoją na jednej powierzchni, a rozróżnia je tusz i ikona:
 * bursztyn przy dostawie (jest co zrobić), szarość przy zamówieniu (nie ma).
 *
 * KLIKALNA JEST JEDNA LINIA, NIE KARTA (0.71.0). Do tej wersji nie klikało się
 * tu nic, z zapisanym powodem: wejście w dokument z karty otwierałoby
 * rozkładanie jako skutek uboczny zwykłego zaglądania. Powód był dobry, ale
 * dotyczył CAŁEJ powierzchni — dotknięcie gdziekolwiek na karcie faktów jest
 * przypadkiem, a dotknięcie wiersza „W dostawie" z szewronem po prawej jest
 * zamiarem. Zamiar zostawiamy, przypadek nadal nie istnieje: linia zamówienia
 * i linia przeslotowania klikalne NIE są, bo nie ma dokąd nimi pójść.
 */
@Composable
fun FaktyCard(p: ProductCard, onDostawa: ((WDostawie) -> Unit)? = null) {
    if (p.wDostawie.isEmpty() && p.zamowione.isEmpty() && p.zlotaStrefa == null) return
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .cardSurface(background = AmberBgSoft, borderColor = AmberLine)
            .padding(horizontal = 10.dp, vertical = 9.dp),
        verticalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        /* Przeslotowanie idzie PIERWSZE: dostawy i zamówienia opisują stan,
           a ta linia jako jedyna prosi o decyzję. Rysuje ją serwer — pole jest
           obecne tylko, gdy towar rotuje szybko I stoi poza strefą złotą. */
        p.zlotaStrefa?.let { z ->
            FaktLinia(WIcons.Pin, AmberInk, liniaZlotaStrefa(z), FontWeight.SemiBold)
        }
        p.wDostawie.forEach { d ->
            FaktLinia(
                WIcons.Clock,
                AmberInk,
                liniaWDostawie(d, p.unit),
                FontWeight.SemiBold,
                onTap = onDostawa?.let { { it(d) } },
            )
        }
        p.zamowione.forEach { z ->
            FaktLinia(WIcons.Box, InkSoft, liniaZamowione(z, p.unit), FontWeight.Medium)
        }
        /* Jedno zdanie na całą kartę, nie dopisek przy każdej linii: powód jest
           wspólny (serwer nie umiał odjąć odebranej części), a powtórzony przy
           każdym wierszu zamienia się w szum, który przestaje się czytać. */
        if (p.zamowione.any { it.szacunek }) {
            Text(
                "Ilości zamówień są górnym oszacowaniem — serwer nie odjął tego, co już przyjechało.",
                fontSize = 13.sp,
                color = InkMute,
            )
        }
    }
}

/**
 * Jedna linia faktu.
 *
 * `maxLines = 2` i NIGDY ellipsis: koniec linii niesie status („pominięte przy
 * rozkładaniu", „dokument w buforze"), czyli tę część, dla której linia
 * istnieje. Ucięta mówiłaby, że towar czeka w przyjęciach, przemilczając, że
 * ktoś już się o niego potknął.
 */
@Composable
private fun FaktLinia(
    ikona: ImageVector,
    tint: Color,
    tekst: String,
    waga: FontWeight,
    /** `null` = linia jest samym faktem; niepusty robi z niej wejście. */
    onTap: (() -> Unit)? = null,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            /* Cel dotyku 48 dp obowiązuje TAKŻE tutaj — reguła całej aplikacji,
               kupiona pracą w rękawicy. Linia faktu jest niższa, więc wysokość
               dokłada `heightIn`, a nie powiększona czcionka. */
            .let { if (onTap != null) it.heightIn(min = MinTap).clickable(onClick = onTap) else it },
        verticalAlignment = if (onTap != null) Alignment.CenterVertically else Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(7.dp),
    ) {
        Icon(ikona, null, tint = tint, modifier = Modifier.size(15.dp).padding(top = 1.dp))
        Text(
            tekst,
            fontSize = 14.sp,
            fontWeight = waga,
            color = tint,
            lineHeight = 18.sp,
            maxLines = 2,
            modifier = if (onTap != null) Modifier.weight(1f) else Modifier,
        )
        /* Szewron jest tu jedyną różnicą widoczną z odległości ręki — bez
           niego linia klikalna i nieklikalna wyglądają identycznie, a wtedy
           nikt nie wie, że jest w co dotknąć. */
        if (onTap != null) {
            // ten sam szewron co w sekcjach zwijanych, obrócony w prawo:
            // „tu się wchodzi" — dokładnie jak przy `CollapsibleSection`
            Icon(WIcons.Chevron, null, tint = tint, modifier = Modifier.size(16.dp).rotate(-90f))
        }
    }
}
