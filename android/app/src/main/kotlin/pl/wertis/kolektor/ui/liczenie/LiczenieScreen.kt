package pl.wertis.kolektor.ui.liczenie

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import pl.wertis.kolektor.AppGraph
import pl.wertis.kolektor.core.liczenie.KrokLiczenia
import pl.wertis.kolektor.core.liczenie.OstatniWynik
import pl.wertis.kolektor.core.liczenie.RodzajWyniku
import pl.wertis.kolektor.core.liczenie.StanLiczenia
import pl.wertis.kolektor.core.liczenie.adresy
import pl.wertis.kolektor.core.liczenie.biezaca
import pl.wertis.kolektor.core.liczenie.bladIlosci
import pl.wertis.kolektor.core.liczenie.cialoZapisu
import pl.wertis.kolektor.core.liczenie.iloscLiczenia
import pl.wertis.kolektor.core.liczenie.kodPasuje
import pl.wertis.kolektor.core.liczenie.pomin
import pl.wertis.kolektor.core.liczenie.potwierdz
import pl.wertis.kolektor.core.liczenie.poZapisie
import pl.wertis.kolektor.core.liczenie.rodzajWyniku
import pl.wertis.kolektor.core.liczenie.zListy
import pl.wertis.kolektor.core.net.ApiError
import pl.wertis.kolektor.core.net.PozycjaDoLiczenia
import pl.wertis.kolektor.core.net.ScanResult
import pl.wertis.kolektor.core.scan.ScanKind
import pl.wertis.kolektor.core.text.jednostka
import pl.wertis.kolektor.net.apiCall
import pl.wertis.kolektor.scan.ScanHandlerEffect
import pl.wertis.kolektor.ui.components.LoadingRow
import pl.wertis.kolektor.ui.components.OutlineButton
import pl.wertis.kolektor.ui.components.PrimaryButton
import pl.wertis.kolektor.ui.components.WIcons
import pl.wertis.kolektor.ui.components.WertisTextField
import pl.wertis.kolektor.ui.theme.AmberBg
import pl.wertis.kolektor.ui.theme.AmberInk
import pl.wertis.kolektor.ui.theme.AmberLine
import pl.wertis.kolektor.ui.theme.BarlowCond
import pl.wertis.kolektor.ui.theme.CardBorder
import pl.wertis.kolektor.ui.theme.CardWhite
import pl.wertis.kolektor.ui.theme.Destructive
import pl.wertis.kolektor.ui.theme.Ink
import pl.wertis.kolektor.ui.theme.InkMute
import pl.wertis.kolektor.ui.theme.InkSoft
import pl.wertis.kolektor.ui.theme.cardSurface

/* ── Liczenie cykliczne: inwentaryzacja bez zatrzymania magazynu ───────────
   Hala liczy kilkanaście towarów dziennie, w przerwach zwykłej pracy.
   Przebieg jednej pozycji idzie za ruchem człowieka (ergonomia, punkt 1):
   adres, skan towaru, liczba, zapis, następna pozycja.

   LICZENIE NA ŚLEPO. Ekran nigdy nie pokazuje stanu ani oczekiwanej liczby.
   Dlatego skan tutaj NIE otwiera karty towaru: karta pokazuje stan.
   Każdy skan zostaje na tym ekranie, także zły.

   SKANER PRZED KLAWIATURĄ (punkt 5). Pole ilości pojawia się dopiero po
   skanie, który potwierdza właściwy towar. Bez tego liczba trafiłaby pod
   towar z sąsiedniej półki i nikt by tego nie zauważył.

   Po zapisie ekran sam przechodzi do następnej pozycji. Wynik zostaje
   w linii „poprzednio", bo toast znika, zanim człowiek zejdzie z drabiny
   (punkt 7). Sukces i prośba o przeliczenie mają różne dźwięki.        */

@Composable
fun LiczenieScreen(graph: AppGraph) {
    val scope = rememberCoroutineScope()
    var stan by remember { mutableStateOf(StanLiczenia()) }
    var ladowanie by remember { mutableStateOf(true) }
    var bladListy by remember { mutableStateOf<String?>(null) }
    /** Błąd bieżącego kroku: zły skan albo odmowa zapisu. Zostaje do następnej czynności. */
    var blad by remember { mutableStateOf<String?>(null) }
    var ilosc by remember { mutableStateOf("") }
    var zapisywanie by remember { mutableStateOf(false) }
    var sprawdzanieKodu by remember { mutableStateOf(false) }

    suspend fun wczytaj() {
        ladowanie = true
        try {
            stan = stan.zListy(apiCall { graph.api.listaDoLiczenia() }.pozycje)
            bladListy = null
            blad = null
            ilosc = ""
        } catch (e: CancellationException) {
            throw e
        } catch (e: ApiError) {
            bladListy = e.message ?: "Serwer nie oddał listy do liczenia"
        } catch (e: Exception) {
            bladListy = "Brak połączenia z serwerem. Dotknij SPRÓBUJ JESZCZE RAZ"
        } finally {
            ladowanie = false
        }
    }

    LaunchedEffect(Unit) { wczytaj() }

    fun zlySkan(tekst: String) {
        graph.feedback.beep(false)
        blad = tekst
    }

    fun potwierdzony() {
        graph.feedback.beep(true)
        blad = null
        ilosc = ""
        stan = stan.potwierdz()
    }

    /**
     * Kod przy kroku SKANUJ. Najpierw porównanie lokalne, bo jest natychmiast.
     * Dopiero gdy nie pasuje, pytamy serwer: zna aliasy kodów, których
     * pozycja listy nie niesie.
     */
    fun sprawdzKod(kod: String, reczny: Boolean) {
        val p = stan.biezaca ?: return
        if (kodPasuje(p, kod)) {
            potwierdzony()
            return
        }
        if (sprawdzanieKodu) return
        sprawdzanieKodu = true
        scope.launch {
            try {
                val r = apiCall { graph.api.scan(kod, if (reczny) "1" else null, "liczenie") }
                // człowiek mógł w tym czasie pominąć pozycję
                if (stan.biezaca?.twId != p.twId || stan.krok != KrokLiczenia.SKANUJ) return@launch
                when (r) {
                    is ScanResult.Product ->
                        if (r.card.id == p.twId) {
                            potwierdzony()
                        } else {
                            zlySkan("To inny towar: ${r.card.sym}. Tu liczysz ${p.symbol}. Zeskanuj go albo dotknij POMIŃ")
                        }
                    is ScanResult.Location ->
                        zlySkan("To etykieta regału. Zeskanuj kod na towarze ${p.symbol}")
                    is ScanResult.Search ->
                        zlySkan("Kod pasuje do kilku towarów. Zeskanuj kod kreskowy z opakowania")
                    is ScanResult.NotFound ->
                        zlySkan("Nieznany kod: ${r.code}. Zeskanuj kod na towarze ${p.symbol}")
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                zlySkan("Brak połączenia z serwerem. Zeskanuj towar jeszcze raz")
            } finally {
                sprawdzanieKodu = false
            }
        }
    }

    fun pomin() {
        if (zapisywanie) return
        stan = stan.pomin()
        blad = null
        ilosc = ""
    }

    fun zapisz() {
        val p = stan.biezaca ?: return
        if (zapisywanie || stan.krok == KrokLiczenia.SKANUJ) return
        bladIlosci(ilosc)?.let {
            graph.feedback.beep(false)
            blad = it
            return
        }
        val liczba = iloscLiczenia(ilosc) ?: return
        zapisywanie = true
        blad = null
        scope.launch {
            try {
                val w = apiCall { graph.api.zapiszLiczenie(cialoZapisu(p, liczba)) }
                stan = stan.poZapisie(w)
                // czyste pole także przy przeliczeniu: poprzednia liczba podpowiadałaby drugą
                ilosc = ""
                when (rodzajWyniku(w)) {
                    RodzajWyniku.ZGODNE -> {
                        graph.feedback.zapis()
                        graph.effects.flashSuccess("Zgadza się")
                    }
                    RodzajWyniku.ROZNICA -> {
                        graph.feedback.zapis()
                        graph.effects.toast("Zapisane, różnicę sprawdzi biuro")
                    }
                    // dźwięk błędu, bo człowiek ma się zatrzymać, a nie iść dalej
                    RodzajWyniku.PRZELICZ -> graph.feedback.beep(false)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiError) {
                graph.feedback.beep(false)
                blad = e.message ?: "Serwer nie przyjął liczby. Dotknij POMIŃ i zgłoś to biuru"
            } catch (e: Exception) {
                graph.feedback.beep(false)
                blad = "Brak połączenia z serwerem. Dotknij ZAPISZ jeszcze raz"
            } finally {
                zapisywanie = false
            }
        }
    }

    ScanHandlerEffect { scan ->
        /* Każdy skan zostaje tutaj. Oddany dalej otworzyłby kartę towaru
           ze stanem, czyli podpowiedź, której liczenie na ślepo nie zna. */
        val p = stan.biezaca ?: run {
            graph.feedback.beep(false)
            graph.effects.toast("Lista na dziś jest pusta. Dotknij ODŚWIEŻ LISTĘ")
            return@ScanHandlerEffect true
        }
        when {
            zapisywanie -> graph.feedback.beep(false)
            scan.kind == ScanKind.LOC ->
                zlySkan("To etykieta regału. Zeskanuj kod na towarze ${p.symbol}")
            stan.krok == KrokLiczenia.SKANUJ -> sprawdzKod(scan.code, reczny = false)
            // już potwierdzony: ten sam towar nic nie zmienia, inny to pomyłka ręki
            kodPasuje(p, scan.code) -> graph.feedback.beep(true)
            else -> zlySkan("Ten kod nie należy do ${p.symbol}. Liczysz dalej ${p.symbol} albo dotknij POMIŃ")
        }
        true
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        val p = stan.biezaca
        when {
            ladowanie && p == null -> LoadingRow("Wczytuję listę do liczenia…")
            bladListy != null && p == null -> {
                Text(bladListy.orEmpty(), color = Destructive, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                OutlineButton("SPRÓBUJ JESZCZE RAZ", modifier = Modifier.fillMaxWidth()) {
                    scope.launch { wczytaj() }
                }
            }
            p == null -> NaDzisKoniec(stan, ladowanie) { scope.launch { wczytaj() } }
            else -> {
                Text(
                    "Zostało ${stan.kolejka.size} · policzone ${stan.policzone}",
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = InkSoft,
                )
                stan.ostatni?.let { LiniaPoprzednio(it) }
                Pozycja(p)
                when (stan.krok) {
                    KrokLiczenia.SKANUJ -> KrokSkanu(p, blad, sprawdzanieKodu) { sprawdzKod(it, reczny = true) }
                    KrokLiczenia.POLICZ, KrokLiczenia.PRZELICZ -> KrokIlosci(
                        p = p,
                        przelicz = stan.krok == KrokLiczenia.PRZELICZ,
                        ilosc = ilosc,
                        blad = blad,
                        zapisywanie = zapisywanie,
                        onIlosc = {
                            ilosc = it
                            blad = null
                        },
                        onZapisz = ::zapisz,
                    )
                }
                OutlineButton(
                    "POMIŃ — WRÓCĘ PÓŹNIEJ",
                    modifier = Modifier.fillMaxWidth(),
                    enabled = !zapisywanie,
                    onClick = ::pomin,
                )
            }
        }
    }
}

/**
 * Adres pierwszy i największy: po niego człowiek idzie (punkt 2). Symbol
 * i nazwa rozstrzygają dopiero przy półce. Zlecenie biura ma własny pasek,
 * bo zmienia znaczenie pracy: ktoś czeka na tę liczbę.
 */
@Composable
private fun Pozycja(p: PozycjaDoLiczenia) {
    val lista = adresy(p)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .cardSurface(
                background = if (p.zadanieId != null) AmberBg else CardWhite,
                borderColor = if (p.zadanieId != null) AmberLine else CardBorder,
            )
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (p.zadanieId != null) {
            Text("BIURO PROSI O PRZELICZENIE", fontSize = 13.sp, fontWeight = FontWeight.ExtraBold, color = AmberInk)
        }
        Text(
            if (lista.isEmpty()) "BEZ ADRESU" else lista.joinToString("  ·  "),
            fontFamily = BarlowCond,
            fontWeight = FontWeight.ExtraBold,
            fontSize = 36.sp,
            lineHeight = 40.sp,
            color = Ink,
        )
        /* Serwer porównuje liczbę z całym stanem na MAG, więc liczy się
           każdy adres. Bez tego zdania druga półka wyszłaby jako brak. */
        if (lista.size > 1) {
            Text("Policz sztuki ze wszystkich adresów razem", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = AmberInk)
        }
        if (lista.isEmpty()) {
            Text("Towar nie ma adresu w kartotece. Szukaj po symbolu", fontSize = 13.sp, color = InkSoft)
        }
        Text(p.symbol, fontWeight = FontWeight.Bold, fontSize = 22.sp, color = Ink)
        if (p.nazwa.isNotBlank()) {
            Text(p.nazwa, fontSize = 14.sp, color = InkSoft, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
    }
}

/**
 * Krok skanu. Pole wpisu jest drogą awaryjną dla zdartej etykiety, dlatego
 * stoi niżej i nie dostaje fokusu sam: pole z fokusem ucisza skaner.
 */
@Composable
private fun KrokSkanu(p: PozycjaDoLiczenia, blad: String?, sprawdzanie: Boolean, onKod: (String) -> Unit) {
    var wpis by remember(p.twId) { mutableStateOf("") }
    Row(
        modifier = Modifier.fillMaxWidth().cardSurface().padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Icon(WIcons.Scan, contentDescription = null, tint = Ink, modifier = Modifier.size(32.dp))
        Column {
            Text(
                if (sprawdzanie) "SPRAWDZAM KOD…" else "ZESKANUJ TOWAR",
                fontFamily = BarlowCond,
                fontWeight = FontWeight.ExtraBold,
                fontSize = 22.sp,
                color = Ink,
            )
            Text("Skan potwierdza, że liczysz właściwy towar", fontSize = 12.sp, color = InkMute)
        }
    }
    blad?.let { KomunikatBledu(it) }
    WertisTextField(
        value = wpis,
        onValueChange = { wpis = it },
        placeholder = "Kod nieczytelny? Wpisz symbol",
        imeAction = ImeAction.Done,
        onDone = {
            val kod = wpis.trim()
            wpis = ""
            if (kod.isNotEmpty()) onKod(kod)
        },
    )
}

/**
 * Krok liczby. Pole dostaje fokus samo, z klawiaturą numeryczną, bo po
 * skanie nie ma już innej czynności. „Gotowe" na klawiaturze zapisuje tak
 * samo jak przycisk: jedno sięgnięcie mniej przy każdej pozycji.
 */
@Composable
private fun KrokIlosci(
    p: PozycjaDoLiczenia,
    przelicz: Boolean,
    ilosc: String,
    blad: String?,
    zapisywanie: Boolean,
    onIlosc: (String) -> Unit,
    onZapisz: () -> Unit,
) {
    val fokus = remember { FocusRequester() }
    LaunchedEffect(p.twId, przelicz) { runCatching { fokus.requestFocus() } }
    if (przelicz) {
        /* Słowami i znakiem, nie samym kolorem (punkt 7). Bez liczby
           z pierwszego liczenia: druga ma być od nowa, nie poprawką. */
        Column(
            modifier = Modifier.fillMaxWidth().cardSurface(background = AmberBg, borderColor = AmberInk).padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text("⟳ POLICZ JESZCZE RAZ", fontFamily = BarlowCond, fontWeight = FontWeight.ExtraBold, fontSize = 24.sp, color = AmberInk)
            Text("Liczba się nie zgadza. Policz od nowa, uważnie, każdy adres", fontSize = 14.sp, color = Ink)
        }
    } else {
        Text("✓ Towar potwierdzony. Ile jest ${jednostka(p.unit)}?", fontSize = 15.sp, fontWeight = FontWeight.Bold, color = Ink)
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        WertisTextField(
            value = ilosc,
            onValueChange = onIlosc,
            modifier = Modifier.weight(1f).focusRequester(fokus),
            placeholder = "Ilość",
            keyboardType = KeyboardType.Decimal,
            imeAction = ImeAction.Done,
            onDone = onZapisz,
        )
        Text(jednostka(p.unit), fontSize = 18.sp, fontWeight = FontWeight.Bold, color = InkSoft)
    }
    blad?.let { KomunikatBledu(it) }
    PrimaryButton(
        if (zapisywanie) "ZAPISUJĘ…" else "ZAPISZ",
        modifier = Modifier.fillMaxWidth(),
        enabled = !zapisywanie && ilosc.isNotBlank(),
        tall = true,
        onClick = onZapisz,
    )
}

@Composable
private fun KomunikatBledu(tekst: String) {
    Row(
        modifier = Modifier.fillMaxWidth().cardSurface(borderColor = Destructive).padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(WIcons.Alert, contentDescription = null, tint = Destructive, modifier = Modifier.size(22.dp))
        Text(tekst, fontSize = 15.sp, fontWeight = FontWeight.Bold, color = Destructive)
    }
}

/** Wynik poprzedniej pozycji. Zostaje na ekranie, bo toast znika zbyt szybko. */
@Composable
private fun LiniaPoprzednio(o: OstatniWynik) {
    val opis = when (o.rodzaj) {
        RodzajWyniku.ZGODNE -> "✓ zgadza się"
        RodzajWyniku.ROZNICA -> "zapisane, różnicę sprawdzi biuro"
        RodzajWyniku.PRZELICZ -> "⟳ do przeliczenia"
    }
    Text("Poprzednio: ${o.symbol} — $opis", fontSize = 13.sp, color = InkMute)
}

@Composable
private fun NaDzisKoniec(stan: StanLiczenia, ladowanie: Boolean, onOdswiez: () -> Unit) {
    stan.ostatni?.let { LiniaPoprzednio(it) }
    Column(
        modifier = Modifier.fillMaxWidth().cardSurface().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text("NA DZIŚ KONIEC", fontFamily = BarlowCond, fontWeight = FontWeight.ExtraBold, fontSize = 28.sp, color = Ink)
        Text(
            if (stan.policzone > 0) "Policzone na tym kolektorze: ${stan.policzone}" else "Lista do liczenia jest pusta",
            fontSize = 14.sp,
            color = InkSoft,
        )
    }
    PrimaryButton(
        if (ladowanie) "WCZYTUJĘ…" else "ODŚWIEŻ LISTĘ",
        modifier = Modifier.fillMaxWidth(),
        enabled = !ladowanie,
        tall = true,
        onClick = onOdswiez,
    )
}
