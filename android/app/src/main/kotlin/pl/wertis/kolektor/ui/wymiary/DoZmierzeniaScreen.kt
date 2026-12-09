package pl.wertis.kolektor.ui.wymiary

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextAlign
import pl.wertis.kolektor.ui.theme.BorderCol
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import pl.wertis.kolektor.AppGraph
import pl.wertis.kolektor.core.net.ApiError
import pl.wertis.kolektor.core.net.PozycjaBezWymiarow
import pl.wertis.kolektor.core.net.ScanResult
import pl.wertis.kolektor.core.net.TowarDoPomiaru
import pl.wertis.kolektor.core.scan.ScanKind
import pl.wertis.kolektor.core.wymiary.FiltrWymiarow
import pl.wertis.kolektor.core.wymiary.MAKS_ZNAKOW_SYMBOLU
import pl.wertis.kolektor.core.wymiary.PorzadekWymiarow
import pl.wertis.kolektor.core.wymiary.braki
import pl.wertis.kolektor.core.wymiary.poczatekSymbolu
import pl.wertis.kolektor.core.wymiary.pokazPilne
import pl.wertis.kolektor.core.wymiary.liczbyWiersza
import pl.wertis.kolektor.core.wymiary.pokazLiczby
import pl.wertis.kolektor.core.wymiary.naglowekListy
import pl.wertis.kolektor.core.wymiary.trescPustejListy
import pl.wertis.kolektor.core.wymiary.zapytanie
import pl.wertis.kolektor.core.wymiary.zmianaFiltra
import pl.wertis.kolektor.core.wymiary.dolaczStrone
import pl.wertis.kolektor.core.wymiary.etykietaPilnych
import pl.wertis.kolektor.core.wymiary.doPomiaru
import pl.wertis.kolektor.core.wymiary.indeksRegalu
import pl.wertis.kolektor.core.wymiary.jestWiecej
import pl.wertis.kolektor.core.wymiary.nastepnyWolny
import pl.wertis.kolektor.core.wymiary.poczatekStrony
import pl.wertis.kolektor.core.wymiary.wolny
import pl.wertis.kolektor.core.wymiary.wygladaNaKod
import pl.wertis.kolektor.net.apiCall
import pl.wertis.kolektor.scan.ScanHandlerEffect
import pl.wertis.kolektor.ui.components.MinTap
import pl.wertis.kolektor.ui.components.OutlineButton
import pl.wertis.kolektor.ui.components.WertisTextField
import pl.wertis.kolektor.ui.theme.AmberBg
import pl.wertis.kolektor.ui.theme.AmberInk
import pl.wertis.kolektor.ui.theme.AmberLine
import pl.wertis.kolektor.ui.theme.BarlowCond
import pl.wertis.kolektor.ui.theme.CardBorder
import pl.wertis.kolektor.ui.theme.CardWhite
import pl.wertis.kolektor.ui.theme.Ink
import pl.wertis.kolektor.ui.theme.InkMute
import pl.wertis.kolektor.ui.theme.InkSoft
import pl.wertis.kolektor.ui.theme.Paper
import pl.wertis.kolektor.ui.theme.cardSurface

/* ── Do zmierzenia: towary bez wagi albo wymiaru ────────────────────────────
   Praca seryjna z wagą i miarką, w kolejności OBCHODU regałów. Biuro sortuje
   tę samą listę po sprzedaży, bo siedzi przy biurku. Magazynier idzie alejką,
   więc lista idzie za alejką (ergonomia, punkt 1 i 9).

   W wierszu najpierw ADRES, dużo większy od reszty: po niego człowiek idzie.
   Symbol, nazwa i to, czego brakuje, są drugorzędne (punkt 2).

   PORZĄDEK I FILTRY stoją nad listą jako chipy, nie lista rozwijana: jedno
   dotknięcie zamiast dwóch i cel na rękawicę. Domyślny zostaje obchód
   regałów. Inne porządki dopisują w wierszu sprzedaż i stan, bo to one
   tłumaczą, dlaczego towar stoi wysoko. Wybór żyje w `AppNavState`, więc
   przetrwa zajrzenie do innej zakładki.

   Skan na tym ekranie:
     kod towaru  → formularz pomiaru tego towaru,
     kod regału  → wskazanie pierwszego wolnego towaru z tego regału.
   Nic tu nie pisze do kartoteki skanem — zapis idzie wyłącznie przyciskiem
   w formularzu, po wpisaniu liczb.

   PO ZAPISIE LISTA WRACA I WSKAZUJE NASTĘPNY WOLNY TOWAR, zamiast otwierać
   jego formularz sama. Dotknięć jest tyle samo: następny formularz otwiera
   skan towaru, który i tak bierze się do ręki, żeby go zważyć. Za to skan
   POTWIERDZA, co leży na wadze. Formularz otwarty sam z siebie czekałby na
   towar, którego człowiek mógł nie znaleźć albo zdjąć z innej półki, a liczby
   trafiłyby wtedy do cudzej kartoteki bez śladu (punkt 3, granica reguły). */

@Composable
fun DoZmierzeniaScreen(graph: AppGraph) {
    val scope = rememberCoroutineScope()
    val listState = rememberLazyListState()

    var pozycje by remember { mutableStateOf<List<PozycjaBezWymiarow>>(emptyList()) }
    var razem by remember { mutableStateOf(0) }
    /** Niezmierzone z listy pilnych biura — od niego zależy, czy przycisk „PILNE" stoi. */
    var pilneRazem by remember { mutableStateOf(0) }
    /** Przesunięcie następnej strony: suma wierszy oddanych przez serwer. */
    var offset by remember { mutableStateOf(0) }
    /** `null` = jeszcze nie wiem, czy funkcja działa. */
    var wlaczone by remember { mutableStateOf<Boolean?>(null) }
    var powod by remember { mutableStateOf<String?>(null) }
    var bladListy by remember { mutableStateOf<String?>(null) }
    var ladowanie by remember { mutableStateOf(true) } // pierwsza klatka to jeszcze nie pusta lista
    /** Numer ostatniego żądania listy. Tylko ono może zmienić ekran. */
    var ostatnieZadanie by remember { mutableStateOf(0) }
    /** Wczytanie w drodze — następne je anuluje. */
    var wDrodze by remember { mutableStateOf<Job?>(null) }
    /** Ostatni pomiar, który da się jeszcze cofnąć — źródło paska „COFNIJ". */
    var doCofniecia by remember { mutableStateOf<DoCofniecia?>(null) }
    var cofanie by remember { mutableStateOf(false) }
    /** Zapisane z tego kolektora — lista serwera dowie się o nich przy przeładowaniu. */
    var zapisane by remember { mutableStateOf(setOf<Long>()) }
    /** Wiersz wskazany: następny do zmierzenia albo trafiony skanem regału. */
    var wskazany by remember { mutableStateOf<Long?>(null) }
    var formularz by remember { mutableStateOf<TowarDoPomiaru?>(null) }
    var filtr by remember { mutableStateOf(graph.nav.filtrWymiarow) }

    /** `true`, gdy na ekran weszła strona z TEGO żądania. */
    suspend fun wczytaj(od: Int): Boolean {
        val f = filtr
        // dalsza strona zaczyna się wcześniej, bo zmierzone zniknęły z listy serwera
        val start = if (od == 0) 0 else poczatekStrony(od, pozycje, zapisane)
        val z = f.zapytanie(start)
        val numer = ++ostatnieZadanie
        ladowanie = true
        try {
            val strona = apiCall {
                graph.api.bezWymiarow(
                    offset = z.offset,
                    sortuj = z.sortuj,
                    naStanie = z.naStanie,
                    sprzedane = z.sprzedane,
                    symbolOd = z.symbolOd,
                    pilne = z.pilne,
                )
            }
            /* Odpowiedź pod wybór, który człowiek już zmienił, wkleiłaby
               stary porządek pod nowy chip. Nowe żądanie jest już w drodze. */
            if (numer != ostatnieZadanie) return false
            wlaczone = strona.wlaczone
            powod = strona.powod
            razem = strona.razem
            pilneRazem = strona.pilneRazem
            pozycje = if (od == 0) strona.pozycje else dolaczStrone(pozycje, strona.pozycje)
            offset = start + strona.pozycje.size
            bladListy = null
            return true
        } catch (e: CancellationException) {
            throw e // anulowane to nie „brak połączenia"
        } catch (e: ApiError) {
            /* Błąd porzuconego wyboru nie opisuje listy, która jest na ekranie. */
            if (numer == ostatnieZadanie) bladListy = e.message ?: "Serwer nie oddał listy"
        } catch (e: Exception) {
            if (numer == ostatnieZadanie) bladListy = "Brak połączenia z serwerem"
        } finally {
            // starsze żądanie nie gasi „Wczytuję…” nowszemu, które jeszcze biegnie
            if (numer == ostatnieZadanie) ladowanie = false
        }
        return false
    }

    /* Porzucone żądanie wraca nawet po minucie, gdy człowiek mierzy już z innej
       listy. Nie może mu wtedy przestawić wskazanego wiersza ani przewinąć. */
    suspend fun przeladuj(): Boolean {
        zapisane = emptySet()
        val weszla = wczytaj(0)
        if (weszla) wskazany = nastepnyWolny(pozycje, null, zapisane)?.twId
        return weszla
    }

    /* Porzucone wczytanie trzeba ANULOWAĆ, nie tylko pominąć. OkHttp puszcza
       naraz pięć żądań do jednego serwera. Kilka dotknięć chipów przy wolnej
       liście zajęłoby wszystkie, a skan i zapis pomiaru czekałyby w kolejce. */
    fun wczytajZamiast(blok: suspend () -> Unit) {
        wDrodze?.cancel()
        wDrodze = scope.launch { blok() }
    }

    LaunchedEffect(Unit) { wczytajZamiast { przeladuj() } }

    /** Nowy porządek albo filtr: lista od zera, stara znika od razu. */
    fun zmienFiltr(nowy: FiltrWymiarow) {
        zmianaFiltra(filtr, nowy) ?: return
        filtr = nowy
        graph.nav.filtrWymiarow = nowy
        pozycje = emptyList()
        razem = 0
        offset = 0
        wskazany = null
        bladListy = null
        wczytajZamiast {
            if (przeladuj()) listState.scrollToItem(0)
        }
    }

    /* Wskazany wiersz ma być WIDOCZNY. Podświetlenie poza ekranem jest pamięcią
       urządzenia, której człowiek nie widzi (ergonomia, punkt 2). Indeks +2
       za nagłówkiem i rzędem filtrów. */
    LaunchedEffect(wskazany) {
        val i = pozycje.indexOfFirst { it.twId == wskazany }
        if (i >= 0) listState.animateScrollToItem(i + 2)
    }

    fun otworz(twId: Long) {
        val wiersz = pozycje.find { it.twId == twId }
        if (wiersz != null) {
            if (!wolny(wiersz, zapisane)) {
                graph.feedback.beep(false)
                graph.effects.toast("Pomiar tego towaru czeka w kolejce do Subiekta")
                return
            }
            graph.feedback.beep(true)
            wskazany = twId
            formularz = wiersz.doPomiaru()
            return
        }
        /* Towaru nie ma na wczytanej liście: dalsza strona albo kartoteka,
           która ma już wszystko, a ktoś chce poprawić złą wartość. */
        scope.launch {
            try {
                val w = apiCall { graph.api.wymiaryTowaru(twId) }
                val towar = w.towar
                when {
                    !w.wlaczone || towar == null -> {
                        graph.feedback.beep(false)
                        graph.effects.toast(w.powod ?: "Pomiar wag i wymiarów jest wyłączony")
                    }
                    w.oczekuje || twId in zapisane -> {
                        graph.feedback.beep(false)
                        graph.effects.toast("Pomiar tego towaru czeka w kolejce do Subiekta")
                    }
                    else -> {
                        graph.feedback.beep(true)
                        formularz = towar
                    }
                }
            } catch (e: ApiError) {
                graph.feedback.beep(false)
                graph.effects.toast(if (e.status == 404) "Tego towaru nie ma w Subiekcie" else e.message ?: "Błąd serwera")
            } catch (e: Exception) {
                graph.feedback.beep(false)
                graph.effects.toast("Błąd połączenia z serwerem")
            }
        }
    }

    fun pokazRegal(kod: String) {
        val i = indeksRegalu(pozycje, kod, zapisane)
        if (i < 0) {
            graph.feedback.beep(false)
            graph.effects.toast("Regał $kod: nic do zmierzenia na wczytanej liście")
            return
        }
        graph.feedback.beep(true)
        wskazany = pozycje[i].twId
    }

    /** Kod towaru → formularz; ta sama trasa skanu co reszta kolektora, bo serwer zna aliasy kodów. */
    fun skanujKod(kod: String) {
        scope.launch {
            try {
                when (val r = apiCall { graph.api.scan(kod, null, "wymiary") }) {
                    is ScanResult.Product -> {
                        graph.cards.putCard(r.card)
                        otworz(r.card.id)
                    }
                    is ScanResult.Location -> pokazRegal(r.code)
                    is ScanResult.Search -> {
                        graph.feedback.beep(false)
                        graph.effects.toast("Kod pasuje do kilku towarów — zeskanuj kod kreskowy")
                    }
                    is ScanResult.NotFound -> {
                        graph.feedback.beep(false)
                        graph.effects.toast("Nieznany kod kreskowy: ${r.code}")
                    }
                }
            } catch (e: Exception) {
                graph.feedback.beep(false)
                graph.effects.toast("Błąd połączenia z serwerem")
            }
        }
    }

    ScanHandlerEffect { scan ->
        /* Przy otwartym formularzu skan NIE przełącza towaru: wpisane liczby
           przepadłyby bez słowa. Bierzemy go jednak dla siebie, bo oddany
           dalej otworzyłby kartę towaru spod formularza. */
        if (formularz != null) {
            graph.feedback.beep(false)
            graph.effects.toast("Najpierw zapisz albo anuluj bieżący pomiar")
            return@ScanHandlerEffect true
        }
        if (scan.kind == ScanKind.LOC) {
            pokazRegal(scan.code)
            return@ScanHandlerEffect true
        }
        skanujKod(scan.code)
        true
    }

    if (wlaczone == false) {
        /* Funkcja wyłączona to stan, nie awaria: serwer mówi zdaniem, czego
           brakuje (np. pól własnych w Subiekcie). Pusta lista udawałaby, że
           wszystko jest zmierzone. */
        Column(Modifier.fillMaxSize().padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Pomiar wag i wymiarów jest wyłączony", fontWeight = FontWeight.Bold, fontSize = 17.sp, color = Ink)
            powod?.let { Text(it, fontSize = 14.sp, color = InkSoft) }
        }
        return
    }

    /* Pasek znika razem z oknem cofnięcia: przycisk, który może już tylko
       odmówić, obiecywałby coś, czego nie ma. */
    LaunchedEffect(doCofniecia) {
        val d = doCofniecia ?: return@LaunchedEffect
        delay(d.sekund * 1000L)
        doCofniecia = null
    }

    fun cofnij(d: DoCofniecia) {
        if (cofanie) return
        cofanie = true
        scope.launch {
            try {
                apiCall { graph.api.cofnijPomiar(d.twId, d.queueId) }
                zapisane = zapisane - d.twId
                // lista przeładowana po zapisie zna ten towar jako „w kolejce"
                pozycje = pozycje.map { if (it.twId == d.twId) it.copy(oczekuje = false) else it }
                wskazany = d.twId
                // nowszy pomiar mógł w tym czasie zająć pasek — jego nie ruszamy
                if (doCofniecia?.queueId == d.queueId) doCofniecia = null
                graph.queueRepo.refreshNow()
                graph.feedback.beep(true)
                graph.effects.toast("Cofnięte — do Subiekta nic nie poszło")
            } catch (e: ApiError) {
                graph.feedback.beep(false)
                graph.effects.toast(e.message ?: "Serwer nie cofnął pomiaru")
                if (e.status == 409 && doCofniecia?.queueId == d.queueId) doCofniecia = null
            } catch (e: Exception) {
                graph.feedback.beep(false)
                // odpowiedź mogła zginąć po cofnięciu, więc nie wiemy, jak jest
                graph.effects.toast("Brak połączenia — dotknij COFNIJ jeszcze raz")
            } finally {
                cofanie = false
            }
        }
    }

    Column(Modifier.fillMaxSize()) {
    /* Nad listą, poza przewijaniem: po zapisie lista jedzie do następnego
       towaru, a droga powrotna ma zostać w tym samym miejscu. */
    doCofniecia?.let { d ->
        PasekCofnijPomiar(d.opis, zajety = cofanie, modifier = Modifier.padding(start = 12.dp, end = 12.dp, top = 12.dp)) {
            cofnij(d)
        }
    }
    LazyColumn(
        state = listState,
        modifier = Modifier.fillMaxWidth().weight(1f),
        contentPadding = PaddingValues(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item(key = "naglowek") {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                val grupa = poczatekSymbolu(filtr.symbolOd)
                // filtr symbolu w liczniku: „37" bez grupy brzmiałoby jak cała kartoteka
                Text(
                    naglowekListy(razem, grupa, znane = pozycje.isNotEmpty() || (!ladowanie && bladListy == null)),
                    fontSize = 20.sp,
                    fontWeight = FontWeight.Bold,
                    color = Ink,
                )
                Text("Skan towaru otwiera pomiar.", fontSize = 12.sp, color = InkMute)
                bladListy?.let { Text(it, fontSize = 12.sp, color = AmberInk, fontWeight = FontWeight.SemiBold) }
            }
        }
        item(key = "filtry") { FiltryListy(filtr, pilneRazem, ::zmienFiltr, ::skanujKod) }
        if (pozycje.isEmpty()) {
            item(key = "pusto") {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        trescPustejListy(filtr, ladowanie, nieUdane = bladListy != null),
                        color = InkMute,
                        modifier = Modifier.fillMaxWidth().cardSurface().padding(16.dp),
                    )
                    if (bladListy != null && !ladowanie) {
                        OutlineButton("SPRÓBUJ JESZCZE RAZ", modifier = Modifier.fillMaxWidth()) {
                            wczytajZamiast { przeladuj() }
                        }
                    }
                }
            }
        }
        val liczby = filtr.pokazLiczby()
        items(pozycje, key = { it.twId }) { p ->
            WierszDoZmierzenia(
                p = p,
                wolny = wolny(p, zapisane),
                wskazany = p.twId == wskazany,
                liczby = if (liczby) liczbyWiersza(p) else null,
            ) { otworz(p.twId) }
        }
        if (jestWiecej(offset, razem)) {
            item(key = "wiecej") {
                OutlineButton(
                    if (ladowanie) "WCZYTUJĘ…" else "WIĘCEJ",
                    modifier = Modifier.fillMaxWidth(),
                    enabled = !ladowanie,
                ) { wczytajZamiast { wczytaj(offset) } }
            }
        }
    }
    }

    formularz?.let { towar ->
        PomiarSheet(
            graph = graph,
            towar = towar,
            onClose = { formularz = null },
            onPrzyjety = { r ->
                // starszy serwer nie wstrzymuje zapisu i nie ma czego obiecywać
                doCofniecia = if (r.cofnijDoSekund > 0) {
                    DoCofniecia(towar.twId, r.queueId, r.opis, r.cofnijDoSekund)
                } else {
                    null
                }
            },
            onZapisano = {
                zapisane = zapisane + towar.twId
                formularz = null
                val dalej = nastepnyWolny(pozycje, towar.twId, zapisane)
                if (dalej != null || !jestWiecej(offset, razem)) {
                    wskazany = dalej?.twId
                } else {
                    // koniec wczytanej listy — następny towar leży na dalszej stronie
                    wczytajZamiast {
                        if (wczytaj(offset)) wskazany = nastepnyWolny(pozycje, towar.twId, zapisane)?.twId
                    }
                }
            },
            onWylaczone = {
                formularz = null
                wczytajZamiast { przeladuj() }
            },
        )
    }
}

/** Co pokazuje pasek i czym go cofnąć. */
private data class DoCofniecia(val twId: Long, val queueId: Long, val opis: String, val sekund: Int)

/**
 * Pasek po zapisie: CO zapisano i COFNIJ. Napis niesie symbol i wartości, bo
 * pomyłkę rozpoznaje się po nich: zły towar albo zła liczba. Cel 48 dp daje
 * `OutlineButton`.
 */
@Composable
private fun PasekCofnijPomiar(opis: String, zajety: Boolean, modifier: Modifier = Modifier, onCofnij: () -> Unit) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .cardSurface()
            .padding(start = 12.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Column(Modifier.weight(1f)) {
            Text("ZAPISANO", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = InkSoft)
            Text(
                opis,
                fontFamily = BarlowCond,
                fontWeight = FontWeight.Bold,
                fontSize = 17.sp,
                color = Ink,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        OutlineButton("COFNIJ", enabled = !zajety, onClick = onCofnij)
    }
}

/**
 * Wiersz listy. Zajęty (pomiar w kolejce) jest wyszarzony i nie reaguje na
 * dotyk: drugi pomiar przed zapisem pierwszego byłby wyścigiem o jedno pole.
 * Wskazany ma bursztynowe tło — „tu idziesz teraz".
 */
@Composable
private fun WierszDoZmierzenia(
    p: PozycjaBezWymiarow,
    wolny: Boolean,
    wskazany: Boolean,
    /** „sprzedano X · stan Y", gdy to one ustalają porządek; `null` = bez. */
    liczby: String?,
    onClick: () -> Unit,
) {
    val tlo = when {
        !wolny -> Paper
        wskazany -> AmberBg
        else -> CardWhite
    }
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .cardSurface(background = tlo, borderColor = if (wskazany && wolny) AmberLine else CardBorder)
            .heightIn(min = MinTap)
            .clickable(enabled = wolny, onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(
            p.lokalizacja?.takeIf { it.isNotBlank() } ?: "BEZ ADRESU",
            fontFamily = BarlowCond,
            fontWeight = FontWeight.ExtraBold,
            fontSize = 24.sp,
            color = if (wolny) Ink else InkMute,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Text(
            p.symbol,
            fontWeight = FontWeight.Bold,
            fontSize = 14.sp,
            color = if (wolny) Ink else InkMute,
        )
        liczby?.let { Text(it, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = if (wolny) InkSoft else InkMute) }
        if (p.nazwa.isNotBlank()) {
            Text(
                p.nazwa,
                fontSize = 12.sp,
                color = if (wolny) InkSoft else InkMute,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Text(
            if (wolny) "brak: ${braki(p.doPomiaru())}" else "w kolejce",
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (wolny) AmberInk else InkMute,
        )
    }
}

/**
 * Porządek (cztery chipy w rzędzie), dwa przełączniki filtrów i pole
 * początku symbolu pod spodem.
 *
 * Przy 360 dp chip porządku ma około 79 dp szerokości, przełącznik około
 * 165 dp — oba wyżej niż MinTap. Wybrany ma obrys i znacznik ✓, nie tylko
 * kolor: na słońcu przy bramie bursztyn od bieli bywa nie do odróżnienia
 * (ergonomia, punkt 7).
 */
@Composable
private fun FiltryListy(
    filtr: FiltrWymiarow,
    pilneRazem: Int,
    onZmiana: (FiltrWymiarow) -> Unit,
    onKod: (String) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        /* Pilne na samej górze i na całą szerokość: to praca, o którą biuro
           prosi teraz, a nie jeszcze jeden sposób oglądania listy. */
        if (pokazPilne(filtr, pilneRazem)) {
            ChipWyboru(etykietaPilnych(pilneRazem), filtr.pilne, Modifier.fillMaxWidth()) {
                onZmiana(filtr.copy(pilne = !filtr.pilne))
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            PorzadekWymiarow.entries.forEach { p ->
                ChipWyboru(p.etykieta, filtr.porzadek == p, Modifier.weight(1f)) {
                    onZmiana(filtr.copy(porzadek = p))
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            ChipWyboru("NA STANIE", filtr.naStanie, Modifier.weight(1f)) {
                onZmiana(filtr.copy(naStanie = !filtr.naStanie))
            }
            ChipWyboru("SPRZEDANE 30 DNI", filtr.sprzedane, Modifier.weight(1f)) {
                onZmiana(filtr.copy(sprzedane = !filtr.sprzedane))
            }
        }
        FiltrSymbolu(filtr.symbolOd, onKod) { onZmiana(filtr.copy(symbolOd = it)) }
    }
}

/**
 * Początek symbolu, np. „W": cała grupa towarów do zmierzenia jednym
 * przejściem. Lista zmienia się na „Szukaj" z klawiatury, nie przy każdej
 * literze. Inaczej „WA" przeładowałoby listę dwa razy, a pierwsza odpowiedź
 * przewinęłaby ekran spod palca. Włączony filtr ma obok cel „WSZYSTKIE",
 * bo kasowanie liter w rękawicy to kilka trafień zamiast jednego.
 */
@Composable
private fun FiltrSymbolu(zastosowany: String, onKod: (String) -> Unit, onZmiana: (String) -> Unit) {
    var wpis by remember(zastosowany) { mutableStateOf(zastosowany) }
    val aktywny = poczatekSymbolu(zastosowany).isNotEmpty()
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        WertisTextField(
            value = wpis,
            onValueChange = { wpis = it.take(MAKS_ZNAKOW_SYMBOLU) },
            modifier = Modifier.weight(1f),
            placeholder = "Symbol zaczyna się od…",
            imeAction = ImeAction.Search,
            /* Pole z fokusem ucisza skaner, więc skan EAN-u ląduje tutaj.
               Taki wpis idzie jak skan, do pomiaru, a pole wraca do filtra. */
            onDone = {
                if (wygladaNaKod(wpis)) {
                    val kod = wpis.trim()
                    wpis = zastosowany
                    onKod(kod)
                } else {
                    onZmiana(poczatekSymbolu(wpis))
                }
            },
        )
        if (aktywny) {
            ChipWyboru("WSZYSTKIE", false, Modifier) {
                wpis = ""
                onZmiana("")
            }
        }
    }
}

@Composable
private fun ChipWyboru(tekst: String, wybrany: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val ksztalt = RoundedCornerShape(10.dp)
    Row(
        modifier = modifier
            .clip(ksztalt)
            .background(if (wybrany) AmberBg else CardWhite)
            .border(if (wybrany) 2.dp else 1.dp, if (wybrany) AmberInk else BorderCol, ksztalt)
            .heightIn(min = MinTap)
            .clickable(onClick = onClick)
            .padding(horizontal = 6.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            if (wybrany) "✓ $tekst" else tekst,
            fontFamily = BarlowCond,
            fontWeight = if (wybrany) FontWeight.ExtraBold else FontWeight.SemiBold,
            // 13 sp: „✓ SPRZEDAŻ" ma się zmieścić w chipie ~79 dp przy 360 dp
            fontSize = 13.sp,
            color = if (wybrany) AmberInk else InkSoft,
            textAlign = TextAlign.Center,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}
