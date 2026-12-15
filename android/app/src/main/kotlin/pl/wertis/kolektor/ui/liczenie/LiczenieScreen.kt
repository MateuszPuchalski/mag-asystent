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
import pl.wertis.kolektor.core.liczenie.StanRegalu
import pl.wertis.kolektor.core.liczenie.adresy
import pl.wertis.kolektor.core.liczenie.biezaca
import pl.wertis.kolektor.core.liczenie.biezacaSpozaRegalu
import pl.wertis.kolektor.core.liczenie.bladIlosci
import pl.wertis.kolektor.core.liczenie.cialoZapisu
import pl.wertis.kolektor.core.liczenie.cialoZapisuRegalu
import pl.wertis.kolektor.core.liczenie.iloscLiczenia
import pl.wertis.kolektor.core.liczenie.kodPasuje
import pl.wertis.kolektor.core.liczenie.opisLicznika
import pl.wertis.kolektor.core.liczenie.opisWyniku
import pl.wertis.kolektor.core.liczenie.ostatniWynik
import pl.wertis.kolektor.core.liczenie.pomin
import pl.wertis.kolektor.core.liczenie.potwierdz
import pl.wertis.kolektor.core.liczenie.poZapisie
import pl.wertis.kolektor.core.liczenie.pozycjaSpozaRegalu
import pl.wertis.kolektor.core.liczenie.pusty
import pl.wertis.kolektor.core.liczenie.regalZListy
import pl.wertis.kolektor.core.liczenie.spozaRegalu
import pl.wertis.kolektor.core.liczenie.wybierz
import pl.wertis.kolektor.core.liczenie.zablokowany
import pl.wertis.kolektor.core.liczenie.zawiera
import pl.wertis.kolektor.core.liczenie.zListy
import pl.wertis.kolektor.core.liczenie.znajdz
import pl.wertis.kolektor.core.net.ApiError
import pl.wertis.kolektor.core.net.PozycjaDoLiczenia
import pl.wertis.kolektor.core.net.PozycjaRegalu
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
import pl.wertis.kolektor.ui.product.ZdjecieKartoteki
import pl.wertis.kolektor.ui.product.ZdjecieSheet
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

   TRYB REGAŁU WŁĄCZA SKAN ETYKIETY REGAŁU, nie przycisk na wejściu.
   Dwa przyciski na starcie to pytanie „co chcesz robić" przy każdym
   wejściu (punkt 5). Skan niesie zamiar sam, tak jak w `ScanRouter`
   (punkt 3), i nie wymaga celowania kciukiem w rękawicy. Lista na dziś
   czeka w pamięci i wraca jednym dotknięciem.

   Po zapisie ekran sam przechodzi do następnej pozycji. Wynik zostaje
   w linii „poprzednio", bo toast znika, zanim człowiek zejdzie z drabiny
   (punkt 7). Sukces i prośba o przeliczenie mają różne dźwięki.        */

@Composable
fun LiczenieScreen(graph: AppGraph) {
    val scope = rememberCoroutineScope()
    var stan by remember { mutableStateOf(StanLiczenia()) }
    /** Tryb regału; `null` znaczy listę na dziś. Lista zostaje nietknięta obok. */
    var regal by remember { mutableStateOf<StanRegalu?>(null) }
    var ladowanie by remember { mutableStateOf(true) }
    var ladowanieRegalu by remember { mutableStateOf(false) }
    var bladListy by remember { mutableStateOf<String?>(null) }
    /** Błąd bieżącego kroku: zły skan albo odmowa zapisu. Zostaje do następnej czynności. */
    var blad by remember { mutableStateOf<String?>(null) }
    var ilosc by remember { mutableStateOf("") }
    var zapisywanie by remember { mutableStateOf(false) }
    var sprawdzanieKodu by remember { mutableStateOf(false) }
    /* Czy instalacja przyjmuje zdjęcia z kolektora. Flaga dotyczy całego
       serwera, więc wystarczy ją poznać raz. `null` = jeszcze nie wiemy,
       i wtedy „+" się nie pokazuje. */
    var mozeDodacZdjecie by remember { mutableStateOf<Boolean?>(null) }
    var zdjecieOdswiez by remember { mutableStateOf(0) }
    var zdjecieDla by remember { mutableStateOf<Triple<Long, String, String>?>(null) }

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

    /* Flaga zdjęć z karty bieżącego towaru. Z karty bierzemy WYŁĄCZNIE ją:
       karta niesie stany, a liczenie jest ślepe. Nic innego nie trafia
       do stanu ekranu. */
    val twIdBiezacy = regal?.biezaca?.twId ?: stan.biezaca?.twId
    LaunchedEffect(twIdBiezacy) {
        val id = twIdBiezacy ?: return@LaunchedEffect
        if (mozeDodacZdjecie != null) return@LaunchedEffect
        mozeDodacZdjecie = try {
            apiCall { graph.api.product(id) }.mozeDodacZdjecie
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            null
        }
    }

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

    fun przeliczNajpierw(r: StanRegalu) =
        zlySkan("Najpierw policz jeszcze raz ${r.biezaca?.symbol.orEmpty()} albo dotknij POMIŃ")

    suspend fun wczytajRegal(kod: String) {
        ladowanieRegalu = true
        try {
            regal = regalZListy(apiCall { graph.api.listaRegalu(kod) })
            graph.feedback.beep(true)
            blad = null
            ilosc = ""
        } catch (e: CancellationException) {
            throw e
        } catch (e: ApiError) {
            zlySkan(e.message ?: "Serwer nie oddał towarów regału $kod. Zeskanuj etykietę jeszcze raz")
        } catch (e: Exception) {
            zlySkan("Brak połączenia z serwerem. Zeskanuj etykietę regału jeszcze raz")
        } finally {
            ladowanieRegalu = false
        }
    }

    /**
     * Etykieta regału: wejście w tryb regału albo przejście na następny.
     * Przy prośbie o przeliczenie skan nie przełącza, patrz `LiczenieRegalu.kt`.
     */
    fun naRegal(kod: String) {
        if (zapisywanie || ladowanieRegalu) {
            graph.feedback.beep(false)
            return
        }
        regal?.let { r ->
            if (r.zablokowany) {
                przeliczNajpierw(r)
                return
            }
        }
        scope.launch { wczytajRegal(kod) }
    }

    /** Skan potwierdził towar z tego regału. */
    fun wybierzNaRegale(twId: Long) {
        val r = regal ?: return
        // ten sam towar w trakcie liczenia nic nie zmienia i nie czyści wpisanej liczby
        if (r.biezaca?.twId == twId && r.krok != KrokLiczenia.SKANUJ) {
            graph.feedback.beep(true)
            return
        }
        if (r.zablokowany) {
            przeliczNajpierw(r)
            return
        }
        regal = r.wybierz(twId)
        graph.feedback.beep(true)
        blad = null
        ilosc = ""
    }

    /**
     * Kod towaru w trybie regału. Najpierw kartoteka regału, bo to natychmiast.
     * Potem serwer: zna aliasy kodów i towary, których tu nie powinno być.
     */
    fun kodNaRegale(kod: String, reczny: Boolean) {
        val r = regal ?: return
        if (zapisywanie) {
            graph.feedback.beep(false)
            return
        }
        r.znajdz(kod)?.let {
            wybierzNaRegale(it.twId)
            return
        }
        if (sprawdzanieKodu) return
        sprawdzanieKodu = true
        scope.launch {
            try {
                val w = apiCall { graph.api.scan(kod, if (reczny) "1" else null, "liczenie") }
                // człowiek mógł w tym czasie przejść na inny regał
                val teraz = regal?.takeIf { it.kod == r.kod } ?: return@launch
                when (w) {
                    is ScanResult.Product -> {
                        mozeDodacZdjecie = w.card.mozeDodacZdjecie
                        when {
                            teraz.zawiera(w.card.id) -> wybierzNaRegale(w.card.id)
                            teraz.zablokowany -> przeliczNajpierw(teraz)
                            else -> {
                                regal = teraz.spozaRegalu(pozycjaSpozaRegalu(teraz.kod, w.card))
                                graph.feedback.beep(true)
                                blad = null
                                ilosc = ""
                            }
                        }
                    }
                    is ScanResult.Location -> naRegal(w.code)
                    is ScanResult.Search ->
                        zlySkan("Kod pasuje do kilku towarów. Zeskanuj kod kreskowy z opakowania")
                    is ScanResult.NotFound ->
                        zlySkan("Nieznany kod: ${w.code}. Zeskanuj kod kreskowy z opakowania")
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

    /**
     * Kod przy kroku SKANUJ listy. Najpierw porównanie lokalne, bo jest natychmiast.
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
                if (regal != null || stan.biezaca?.twId != p.twId || stan.krok != KrokLiczenia.SKANUJ) return@launch
                when (r) {
                    is ScanResult.Product ->
                        if (r.card.id == p.twId) {
                            potwierdzony()
                        } else {
                            zlySkan("To inny towar: ${r.card.sym}. Tu liczysz ${p.symbol}. Zeskanuj go albo dotknij POMIŃ")
                        }
                    // wpisany z ręki kod regału przełącza tak samo jak zeskanowany
                    is ScanResult.Location -> naRegal(r.code)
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
        val r = regal
        if (r != null) regal = r.pomin() else stan = stan.pomin()
        blad = null
        ilosc = ""
    }

    fun wrocDoListy() {
        if (zapisywanie) return
        regal?.let { r ->
            if (r.zablokowany) {
                przeliczNajpierw(r)
                return
            }
        }
        regal = null
        blad = null
        ilosc = ""
    }

    /** Sygnał po zapisie. Część z regału to zapis udany, nie ostrzeżenie. */
    fun sygnal(o: OstatniWynik) {
        when (o.rodzaj) {
            RodzajWyniku.ZGODNE -> {
                graph.feedback.zapis()
                graph.effects.flashSuccess(opisWyniku(o))
            }
            RodzajWyniku.ROZNICA, RodzajWyniku.CZESCIOWE -> {
                graph.feedback.zapis()
                graph.effects.toast(opisWyniku(o))
            }
            // dźwięk błędu, bo człowiek ma się zatrzymać, a nie iść dalej
            RodzajWyniku.PRZELICZ -> graph.feedback.beep(false)
        }
    }

    fun zapisz() {
        val r = regal
        val krok = r?.krok ?: stan.krok
        if (zapisywanie || krok == KrokLiczenia.SKANUJ) return
        val symbol: String
        val cialo = if (r != null) {
            val p = r.biezaca ?: return
            symbol = p.symbol
            bladIlosci(ilosc)?.let { zlySkan(it); return }
            cialoZapisuRegalu(r.kod, p, iloscLiczenia(ilosc) ?: return)
        } else {
            val p = stan.biezaca ?: return
            symbol = p.symbol
            bladIlosci(ilosc)?.let { zlySkan(it); return }
            cialoZapisu(p, iloscLiczenia(ilosc) ?: return)
        }
        zapisywanie = true
        blad = null
        scope.launch {
            try {
                val w = apiCall { graph.api.zapiszLiczenie(cialo) }
                if (r != null) {
                    // odpowiedź dla regału, z którego człowiek już zszedł, nie rusza nowego
                    regal = regal?.let { if (it.kod == r.kod) it.poZapisie(w) else it }
                } else {
                    stan = stan.poZapisie(w)
                }
                // czyste pole także przy przeliczeniu: poprzednia liczba podpowiadałaby drugą
                ilosc = ""
                sygnal(ostatniWynik(symbol, w))
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiError) {
                zlySkan(e.message ?: "Serwer nie przyjął liczby. Dotknij POMIŃ i zgłoś to biuru")
            } catch (e: Exception) {
                zlySkan("Brak połączenia z serwerem. Dotknij ZAPISZ jeszcze raz")
            } finally {
                zapisywanie = false
            }
        }
    }

    ScanHandlerEffect { scan ->
        /* Każdy skan zostaje tutaj. Oddany dalej otworzyłby kartę towaru
           ze stanem, czyli podpowiedź, której liczenie na ślepo nie zna. */
        if (zdjecieDla != null) {
            // arkusz zdjęcia na wierzchu: skan pod spodem zmieniałby niewidoczny krok
            graph.feedback.beep(false)
            return@ScanHandlerEffect true
        }
        if (scan.kind == ScanKind.LOC) {
            naRegal(scan.code)
            return@ScanHandlerEffect true
        }
        if (regal != null) {
            kodNaRegale(scan.code, reczny = false)
            return@ScanHandlerEffect true
        }
        val p = stan.biezaca ?: run {
            graph.feedback.beep(false)
            graph.effects.toast("Lista na dziś jest pusta. Zeskanuj etykietę regału, żeby policzyć regał")
            return@ScanHandlerEffect true
        }
        when {
            zapisywanie -> graph.feedback.beep(false)
            stan.krok == KrokLiczenia.SKANUJ -> sprawdzKod(scan.code, reczny = false)
            // już potwierdzony: ten sam towar nic nie zmienia, inny to pomyłka ręki
            kodPasuje(p, scan.code) -> graph.feedback.beep(true)
            else -> zlySkan("Ten kod nie należy do ${p.symbol}. Liczysz dalej ${p.symbol} albo dotknij POMIŃ")
        }
        true
    }

    val zdjecie: @Composable (Long, String, String) -> Unit = { twId, symbol, nazwa ->
        ZdjecieKartoteki(
            graph,
            twId,
            odswiez = zdjecieOdswiez,
            /* `null` chowa „+" tam, gdzie serwer zdjęć nie przyjmuje.
               Zdjęcie pomaga rozpoznać towar, zanim człowiek go zeskanuje. */
            onDodaj = if (mozeDodacZdjecie == true) ({ zdjecieDla = Triple(twId, symbol, nazwa) }) else null,
        )
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (ladowanieRegalu) LoadingRow("Wczytuję towary regału…")
        val r = regal
        if (r != null) {
            TrybRegalu(
                r = r,
                krokProps = KrokProps(ilosc, blad, zapisywanie, sprawdzanieKodu),
                zdjecie = zdjecie,
                onKod = { kodNaRegale(it, reczny = true) },
                onIlosc = {
                    ilosc = it
                    blad = null
                },
                onZapisz = ::zapisz,
                onPomin = ::pomin,
                onWroc = ::wrocDoListy,
            )
        } else {
            TrybListy(
                stan = stan,
                ladowanie = ladowanie,
                bladListy = bladListy,
                krokProps = KrokProps(ilosc, blad, zapisywanie, sprawdzanieKodu),
                zdjecie = zdjecie,
                onOdswiez = { scope.launch { wczytaj() } },
                onKod = { sprawdzKod(it, reczny = true) },
                onIlosc = {
                    ilosc = it
                    blad = null
                },
                onZapisz = ::zapisz,
                onPomin = ::pomin,
            )
        }
    }

    zdjecieDla?.let { (twId, symbol, nazwa) ->
        ZdjecieSheet(
            graph = graph,
            twId = twId,
            sym = symbol,
            nazwa = nazwa,
            onClose = { zdjecieDla = null },
            onZapisano = {
                zdjecieDla = null
                zdjecieOdswiez++
                graph.effects.toast("Zdjęcie zapisane — tutaj od razu, w kartotece po zapisie")
            },
        )
    }
}

/** Stan kroku wspólny dla obu trybów. Jedna paczka zamiast czterech parametrów w każdym wołaniu. */
private data class KrokProps(
    val ilosc: String,
    val blad: String?,
    val zapisywanie: Boolean,
    val sprawdzanie: Boolean,
)

@Composable
private fun TrybListy(
    stan: StanLiczenia,
    ladowanie: Boolean,
    bladListy: String?,
    krokProps: KrokProps,
    zdjecie: @Composable (Long, String, String) -> Unit,
    onOdswiez: () -> Unit,
    onKod: (String) -> Unit,
    onIlosc: (String) -> Unit,
    onZapisz: () -> Unit,
    onPomin: () -> Unit,
) {
    val p = stan.biezaca
    when {
        ladowanie && p == null -> LoadingRow("Wczytuję listę do liczenia…")
        bladListy != null && p == null -> {
            Text(bladListy, color = Destructive, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
            OutlineButton("SPRÓBUJ JESZCZE RAZ", modifier = Modifier.fillMaxWidth(), onClick = onOdswiez)
            PodpowiedzRegalu()
        }
        p == null -> {
            krokProps.blad?.let { KomunikatBledu(it) }
            NaDzisKoniec(stan, ladowanie, onOdswiez)
            PodpowiedzRegalu()
        }
        else -> {
            Text(
                "Zostało ${stan.kolejka.size} · policzone ${stan.policzone}",
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                color = InkSoft,
            )
            stan.ostatni?.let { LiniaPoprzednio(it) }
            Pozycja(p, zdjecie)
            when (stan.krok) {
                KrokLiczenia.SKANUJ -> KrokSkanu(p.twId, krokProps.blad, krokProps.sprawdzanie, onKod)
                KrokLiczenia.POLICZ, KrokLiczenia.PRZELICZ -> KrokIlosci(
                    twId = p.twId,
                    unit = p.unit,
                    przelicz = stan.krok == KrokLiczenia.PRZELICZ,
                    opisPrzeliczenia = "Liczba się nie zgadza. Policz od nowa, uważnie, każdy adres",
                    props = krokProps,
                    onIlosc = onIlosc,
                    onZapisz = onZapisz,
                )
            }
            OutlineButton(
                "POMIŃ — WRÓCĘ PÓŹNIEJ",
                modifier = Modifier.fillMaxWidth(),
                enabled = !krokProps.zapisywanie,
                onClick = onPomin,
            )
            PodpowiedzRegalu()
        }
    }
}

/**
 * Jedyna droga do trybu regału widoczna na ekranie listy. Zdanie, a nie
 * przycisk, bo czynnością jest skan. Stoi na dole: po półkę idzie się
 * z adresem z góry, a regał liczy się z wyboru, nie z listy.
 */
@Composable
private fun PodpowiedzRegalu() {
    Text("Liczysz cały regał? Zeskanuj jego etykietę", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = InkSoft)
}

@Composable
private fun TrybRegalu(
    r: StanRegalu,
    krokProps: KrokProps,
    zdjecie: @Composable (Long, String, String) -> Unit,
    onKod: (String) -> Unit,
    onIlosc: (String) -> Unit,
    onZapisz: () -> Unit,
    onPomin: () -> Unit,
    onWroc: () -> Unit,
) {
    /* Kod regału największy, bo to on mówi, gdzie człowiek stoi. Licznik
       obok, żeby było widać, ile jeszcze zostało bez przewijania listy. */
    Column(
        modifier = Modifier.fillMaxWidth().cardSurface().padding(horizontal = 14.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text("LICZYSZ REGAŁ", fontSize = 13.sp, fontWeight = FontWeight.ExtraBold, color = InkSoft)
        Text(r.kod, fontFamily = BarlowCond, fontWeight = FontWeight.ExtraBold, fontSize = 36.sp, lineHeight = 40.sp, color = Ink)
        Text(r.opisLicznika(), fontSize = 15.sp, fontWeight = FontWeight.Bold, color = Ink)
    }
    r.ostatni?.let { LiniaPoprzednio(it) }
    val p = r.biezaca
    if (p == null) {
        krokProps.blad?.let { KomunikatBledu(it) }
        RegalPoliczony(r)
    } else {
        PozycjaRegaluKarta(p, r.kod, r.biezacaSpozaRegalu, zdjecie)
        when (r.krok) {
            KrokLiczenia.SKANUJ -> KrokSkanu(p.twId, krokProps.blad, krokProps.sprawdzanie, onKod)
            KrokLiczenia.POLICZ, KrokLiczenia.PRZELICZ -> KrokIlosci(
                twId = p.twId,
                unit = p.unit,
                przelicz = r.krok == KrokLiczenia.PRZELICZ,
                opisPrzeliczenia = "Liczba się nie zgadza. Policz od nowa sztuki z tego regału, ${r.kod}",
                props = krokProps,
                onIlosc = onIlosc,
                onZapisz = onZapisz,
            )
        }
        OutlineButton(
            if (r.biezacaSpozaRegalu) "NIE LICZĘ TEGO TOWARU" else "POMIŃ — WRÓCĘ PÓŹNIEJ",
            modifier = Modifier.fillMaxWidth(),
            enabled = !krokProps.zapisywanie,
            onClick = onPomin,
        )
    }
    ZawartoscRegalu(r)
    OutlineButton(
        "WRÓĆ DO LISTY NA DZIŚ",
        modifier = Modifier.fillMaxWidth(),
        enabled = !krokProps.zapisywanie,
        onClick = onWroc,
    )
}

/**
 * Towar na regale. Bez adresu, bo adres stoi w nagłówku. Inne adresy
 * towaru są tu po to, żeby człowiek nie doliczył sztuk z sąsiedniego regału.
 */
@Composable
private fun PozycjaRegaluKarta(
    p: PozycjaRegalu,
    kodRegalu: String,
    spoza: Boolean,
    zdjecie: @Composable (Long, String, String) -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .cardSurface(
                background = if (spoza) AmberBg else CardWhite,
                borderColor = if (spoza) AmberLine else CardBorder,
            )
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (spoza) {
            /* Słowami, nie kolorem (punkt 7). To nie błąd: towar leży tutaj
               naprawdę, tylko kartoteka o tym nie wie. */
            Text("TOWAR SPOZA REGAŁU", fontSize = 13.sp, fontWeight = FontWeight.ExtraBold, color = AmberInk)
            Text(
                "Kartoteka nie zna go na $kodRegalu. Policz sztuki stojące tutaj, doliczę je do sumy",
                fontSize = 13.sp,
                color = Ink,
            )
        }
        TowarZeZdjeciem(p.twId, p.symbol, p.nazwa, zdjecie)
        if (p.inneAdresy.isNotEmpty()) {
            Text(
                "Stoi też na: ${p.inneAdresy.joinToString(", ")}. Tutaj policz tylko sztuki z tego regału",
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                color = AmberInk,
            )
        }
    }
}

/**
 * Lista regału pod spodem: co zostało i co policzone. Wiersze nie są
 * klikalne, bo towar wybiera skan. Dotyk ominąłby potwierdzenie, że
 * człowiek trzyma właściwy towar.
 */
@Composable
private fun ZawartoscRegalu(r: StanRegalu) {
    val zostalo = r.kolejka.filter { it.twId != r.biezaca?.twId }
    if (zostalo.isEmpty() && r.zrobione.isEmpty() && r.spoza.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text("NA TYM REGALE", fontSize = 13.sp, fontWeight = FontWeight.ExtraBold, color = InkSoft)
        zostalo.forEach { WierszRegalu("○", it, "") }
        // policzone na końcu i znakiem, nie samym kolorem (punkt 7)
        r.zrobione.forEach { WierszRegalu("✓", it, " — policzone") }
        r.spoza.forEach { WierszRegalu("✓", it, " — spoza regału, policzone") }
    }
}

@Composable
private fun WierszRegalu(znak: String, p: PozycjaRegalu, dopisek: String) {
    Text(
        "$znak ${p.symbol}${if (p.nazwa.isNotBlank()) " · ${p.nazwa}" else ""}$dopisek",
        fontSize = 14.sp,
        color = if (znak == "✓") InkMute else Ink,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
}

@Composable
private fun RegalPoliczony(r: StanRegalu) {
    Column(
        modifier = Modifier.fillMaxWidth().cardSurface().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(
            if (r.pusty) "REGAŁ BEZ TOWARU W KARTOTECE" else "✓ REGAŁ POLICZONY",
            fontFamily = BarlowCond,
            fontWeight = FontWeight.ExtraBold,
            fontSize = 28.sp,
            color = Ink,
        )
        Text("Zeskanuj etykietę następnego regału", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = Ink)
        Text("Stoi tu coś jeszcze? Zeskanuj ten towar, policzysz go jako spoza regału", fontSize = 14.sp, color = InkSoft)
    }
}

/**
 * Adres pierwszy i największy: po niego człowiek idzie (punkt 2). Symbol
 * i nazwa rozstrzygają dopiero przy półce. Zlecenie biura ma własny pasek,
 * bo zmienia znaczenie pracy: ktoś czeka na tę liczbę.
 */
@Composable
private fun Pozycja(p: PozycjaDoLiczenia, zdjecie: @Composable (Long, String, String) -> Unit) {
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
        TowarZeZdjeciem(p.twId, p.symbol, p.nazwa, zdjecie)
    }
}

/**
 * Zdjęcie obok symbolu, bo rozpoznaje się towar wzrokiem, zanim sięgnie
 * się po skaner. Slot kartoteki ma stały rozmiar, więc tekst nie skacze.
 */
@Composable
private fun TowarZeZdjeciem(twId: Long, symbol: String, nazwa: String, zdjecie: @Composable (Long, String, String) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        zdjecie(twId, symbol, nazwa)
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(symbol, fontWeight = FontWeight.Bold, fontSize = 22.sp, color = Ink)
            if (nazwa.isNotBlank()) {
                Text(nazwa, fontSize = 14.sp, color = InkSoft, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

/**
 * Krok skanu. Pole wpisu jest drogą awaryjną dla zdartej etykiety, dlatego
 * stoi niżej i nie dostaje fokusu sam: pole z fokusem ucisza skaner.
 */
@Composable
private fun KrokSkanu(twId: Long, blad: String?, sprawdzanie: Boolean, onKod: (String) -> Unit) {
    var wpis by remember(twId) { mutableStateOf("") }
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
    twId: Long,
    unit: String,
    przelicz: Boolean,
    opisPrzeliczenia: String,
    props: KrokProps,
    onIlosc: (String) -> Unit,
    onZapisz: () -> Unit,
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
        Text("✓ Towar potwierdzony. Ile jest ${jednostka(unit)}?", fontSize = 15.sp, fontWeight = FontWeight.Bold, color = Ink)
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        WertisTextField(
            value = props.ilosc,
            onValueChange = onIlosc,
            modifier = Modifier.weight(1f).focusRequester(fokus),
            placeholder = "Ilość",
            keyboardType = KeyboardType.Decimal,
            imeAction = ImeAction.Done,
            onDone = onZapisz,
        )
        Text(jednostka(unit), fontSize = 18.sp, fontWeight = FontWeight.Bold, color = InkSoft)
    }
    props.blad?.let { KomunikatBledu(it) }
    PrimaryButton(
        if (props.zapisywanie) "ZAPISUJĘ…" else "ZAPISZ",
        modifier = Modifier.fillMaxWidth(),
        enabled = !props.zapisywanie && props.ilosc.isNotBlank(),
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

/**
 * Wynik poprzedniej pozycji. Zostaje na ekranie, bo toast znika zbyt szybko.
 * Część z regału dostaje spokojną kartę z adresami: to polecenie, dokąd
 * iść dalej, a nie przypis. Bez czerwieni, bo to nie błąd.
 */
@Composable
private fun LiniaPoprzednio(o: OstatniWynik) {
    if (o.rodzaj == RodzajWyniku.CZESCIOWE && o.pozostaleAdresy.isNotEmpty()) {
        Column(
            modifier = Modifier.fillMaxWidth().cardSurface().padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text("Poprzednio: ${o.symbol}", fontSize = 13.sp, color = InkMute)
            Text(opisWyniku(o), fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Ink)
        }
        return
    }
    val opis = when (o.rodzaj) {
        RodzajWyniku.ZGODNE -> "✓ zgadza się"
        RodzajWyniku.ROZNICA -> "zapisane, różnicę sprawdzi biuro"
        RodzajWyniku.PRZELICZ -> "⟳ do przeliczenia"
        RodzajWyniku.CZESCIOWE -> "zapisane"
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
