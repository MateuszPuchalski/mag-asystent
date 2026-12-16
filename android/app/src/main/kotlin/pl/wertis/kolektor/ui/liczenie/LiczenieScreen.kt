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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import pl.wertis.kolektor.AppGraph
import pl.wertis.kolektor.core.liczenie.KrokLiczenia
import pl.wertis.kolektor.core.liczenie.PoleIlosci
import pl.wertis.kolektor.core.liczenie.ReakcjaNaTowar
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
import pl.wertis.kolektor.core.liczenie.maLiczbe
import pl.wertis.kolektor.core.liczenie.opisPotwierdzeniaZmiany
import pl.wertis.kolektor.core.liczenie.opisLicznika
import pl.wertis.kolektor.core.liczenie.opisWyniku
import pl.wertis.kolektor.core.liczenie.ostatniWynik
import pl.wertis.kolektor.core.liczenie.minusJeden
import pl.wertis.kolektor.core.liczenie.opisPoprzednio
import pl.wertis.kolektor.core.liczenie.poCofnieciu
import pl.wertis.kolektor.core.liczenie.cialoCofniecia
import pl.wertis.kolektor.core.liczenie.mozeCofnac
import pl.wertis.kolektor.core.liczenie.pomin
import pl.wertis.kolektor.core.liczenie.potwierdz
import pl.wertis.kolektor.core.liczenie.poZapisie
import pl.wertis.kolektor.core.liczenie.poZapisieWKolektorze
import pl.wertis.kolektor.core.liczenie.plusJeden
import pl.wertis.kolektor.core.liczenie.pozycjaSpozaRegalu
import pl.wertis.kolektor.core.liczenie.pusty
import pl.wertis.kolektor.core.liczenie.reakcjaNaTowar
import pl.wertis.kolektor.core.liczenie.regalZListy
import pl.wertis.kolektor.core.liczenie.spozaRegalu
import pl.wertis.kolektor.core.liczenie.wpisane
import pl.wertis.kolektor.core.liczenie.wybierz
import pl.wertis.kolektor.core.liczenie.zablokowany
import pl.wertis.kolektor.core.liczenie.zapisDozwolony
import pl.wertis.kolektor.core.liczenie.zawiera
import pl.wertis.kolektor.core.liczenie.zListy
import pl.wertis.kolektor.core.liczenie.znajdz
import pl.wertis.kolektor.core.net.ApiError
import pl.wertis.kolektor.core.net.PozycjaDoLiczenia
import pl.wertis.kolektor.core.net.PozycjaRegalu
import pl.wertis.kolektor.core.net.ScanResult
import pl.wertis.kolektor.core.scan.ScanKind
import pl.wertis.kolektor.net.apiCall
import pl.wertis.kolektor.scan.ScanHandlerEffect
import pl.wertis.kolektor.ui.components.LoadingRow
import pl.wertis.kolektor.ui.components.OutlineButton
import pl.wertis.kolektor.ui.components.PrimaryButton
import pl.wertis.kolektor.ui.components.WIcons
import pl.wertis.kolektor.ui.components.WertisTextField
import pl.wertis.kolektor.ui.product.ZdjecieKartoteki
import pl.wertis.kolektor.ui.product.ZdjecieSheet
import pl.wertis.kolektor.ui.theme.Amber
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

   W KROKU LICZBY SKAN LICZY SZTUKI. Każdy kolejny skan tego samego towaru
   to +1, a PUSTO zapisuje zero bez klawiatury. Reguły: `IloscSkanami.kt`.
   Bez sieci liczba idzie do bufora i ekran prowadzi dalej.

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
    var pole by remember { mutableStateOf(PoleIlosci()) }
    /** Inny towar, o który regał już raz ostrzegł; jego drugi skan przełącza. */
    var czekaNaZmiane by remember { mutableStateOf<Long?>(null) }
    var zapisywanie by remember { mutableStateOf(false) }
    var sprawdzanieKodu by remember { mutableStateOf(false) }
    /* Czy instalacja przyjmuje zdjęcia z kolektora. Flaga dotyczy całego
       serwera, więc wystarczy ją poznać raz. `null` = jeszcze nie wiemy,
       i wtedy „+" się nie pokazuje. */
    var mozeDodacZdjecie by remember { mutableStateOf<Boolean?>(null) }
    var zdjecieOdswiez by remember { mutableStateOf(0) }
    var zdjecieDla by remember { mutableStateOf<Triple<Long, String, String>?>(null) }
    var cofanie by remember { mutableStateOf(false) }
    /** Pole kodu z ręki. Schowane, bo to droga awaryjna, a pole z fokusem ucisza skaner. */
    var wpisKodu by remember { mutableStateOf(false) }

    /** Nowy towar albo nowy krok: pole i ostrzeżenie o zmianie zaczynają od zera. */
    fun czyscKrok() {
        pole = PoleIlosci()
        czekaNaZmiane = null
        wpisKodu = false
    }

    suspend fun wczytaj() {
        ladowanie = true
        try {
            stan = stan.zListy(apiCall { graph.api.listaDoLiczenia() }.pozycje)
            bladListy = null
            blad = null
            czyscKrok()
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
        czyscKrok()
        stan = stan.potwierdz()
    }

    /** Skan tego samego towaru w kroku liczby: jedna sztuka więcej, z krótkim sygnałem. */
    fun plusJeden() {
        val nowe = pole.plusJeden()
        if (nowe == pole) {
            zlySkan("To już górna granica liczby. Wpisz ilość z klawiatury")
            return
        }
        pole = nowe
        blad = null
        czekaNaZmiane = null
        graph.feedback.beep(true)
    }

    fun przeliczNajpierw(r: StanRegalu) =
        zlySkan("Najpierw policz jeszcze raz ${r.biezaca?.symbol.orEmpty()} albo dotknij POMIŃ")

    suspend fun wczytajRegal(kod: String) {
        ladowanieRegalu = true
        try {
            regal = regalZListy(apiCall { graph.api.listaRegalu(kod) })
            graph.feedback.beep(true)
            blad = null
            czyscKrok()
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
     * Liczba w polu też nie przepada po cichu: chroni ją ostrzeżenie.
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
            if (r.krok != KrokLiczenia.SKANUJ && pole.maLiczbe) {
                zlySkan("W polu stoi ${pole.tekst} dla ${r.biezaca?.symbol.orEmpty()}. Zapisz albo wyczyść pole, potem zeskanuj regał")
                return
            }
        }
        scope.launch { wczytajRegal(kod) }
    }

    /**
     * Skan rozpoznał towar `twId` przy regale. Decyzję podejmuje
     * `reakcjaNaTowar` w `:core`; tu zostaje tylko jej wykonanie.
     * `spoza` niesie kartę dla towaru, którego regał nie zna.
     */
    fun towarNaRegale(twId: Long, symbol: String, spoza: PozycjaRegalu?) {
        val r = regal ?: return
        when (r.reakcjaNaTowar(twId, pole, czekaNaZmiane)) {
            ReakcjaNaTowar.PLUS_JEDEN -> plusJeden()
            ReakcjaNaTowar.ZABLOKOWANY -> przeliczNajpierw(r)
            ReakcjaNaTowar.POTWIERDZ_ZMIANE -> {
                czekaNaZmiane = twId
                zlySkan(opisPotwierdzeniaZmiany(r.biezaca?.symbol.orEmpty(), pole, symbol))
            }
            ReakcjaNaTowar.WYBIERZ -> {
                regal = if (r.zawiera(twId) || spoza == null) r.wybierz(twId) else r.spozaRegalu(spoza)
                graph.feedback.beep(true)
                blad = null
                czyscKrok()
            }
        }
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
            towarNaRegale(it.twId, it.symbol, null)
            return
        }
        if (sprawdzanieKodu) {
            // skan połknięty w trakcie sprawdzania musi być słyszalny, bo przy liczeniu skanami to zgubiona sztuka
            graph.feedback.beep(false)
            return
        }
        sprawdzanieKodu = true
        scope.launch {
            try {
                val w = apiCall { graph.api.scan(kod, if (reczny) "1" else null, "liczenie") }
                // człowiek mógł w tym czasie przejść na inny regał
                val teraz = regal?.takeIf { it.kod == r.kod } ?: return@launch
                when (w) {
                    is ScanResult.Product -> {
                        mozeDodacZdjecie = w.card.mozeDodacZdjecie
                        towarNaRegale(w.card.id, w.card.sym, pozycjaSpozaRegalu(teraz.kod, w.card))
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
     * Kod przy pozycji listy. Najpierw porównanie lokalne, bo jest natychmiast.
     * Dopiero gdy nie pasuje, pytamy serwer: zna aliasy kodów, których
     * pozycja listy nie niesie.
     *
     * W kroku SKANUJ skan potwierdza towar. W kroku liczby ten sam towar
     * dodaje sztukę, a inny jest pomyłką ręki i niczego nie zmienia.
     */
    fun sprawdzKod(kod: String, reczny: Boolean) {
        val p = stan.biezaca ?: return
        val wKrokuIlosci = stan.krok != KrokLiczenia.SKANUJ
        if (kodPasuje(p, kod)) {
            if (wKrokuIlosci) plusJeden() else potwierdzony()
            return
        }
        if (sprawdzanieKodu) {
            graph.feedback.beep(false)
            return
        }
        sprawdzanieKodu = true
        val krokPrzed = stan.krok
        scope.launch {
            try {
                val r = apiCall { graph.api.scan(kod, if (reczny) "1" else null, "liczenie") }
                // człowiek mógł w tym czasie pominąć pozycję albo ją zapisać
                if (regal != null || stan.biezaca?.twId != p.twId || stan.krok != krokPrzed) return@launch
                when (r) {
                    is ScanResult.Product ->
                        when {
                            r.card.id != p.twId && wKrokuIlosci ->
                                zlySkan("To inny towar: ${r.card.sym}. Liczba ${p.symbol} się nie zmieniła. Liczysz dalej albo dotknij POMIŃ")
                            r.card.id != p.twId ->
                                zlySkan("To inny towar: ${r.card.sym}. Tu liczysz ${p.symbol}. Zeskanuj go albo dotknij POMIŃ")
                            wKrokuIlosci -> plusJeden()
                            else -> potwierdzony()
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
        czyscKrok()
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
        czyscKrok()
    }

    /** Sygnał po zapisie. Część z regału i bufor to zapis udany, nie ostrzeżenie. */
    fun sygnal(o: OstatniWynik) {
        when (o.rodzaj) {
            RodzajWyniku.ZGODNE -> {
                graph.feedback.zapis()
                graph.effects.flashSuccess(opisWyniku(o))
            }
            RodzajWyniku.ROZNICA, RodzajWyniku.CZESCIOWE, RodzajWyniku.W_KOLEKTORZE -> {
                graph.feedback.zapis()
                graph.effects.toast(opisWyniku(o))
            }
            // dźwięk błędu, bo człowiek ma się zatrzymać, a nie iść dalej
            RodzajWyniku.PRZELICZ -> graph.feedback.beep(false)
        }
    }

    /** @param pusto przycisk PUSTO: zero bez klawiatury, bez czytania pola. */
    fun zapisz(pusto: Boolean = false) {
        val r = regal
        val krok = r?.krok ?: stan.krok
        if (zapisywanie || !zapisDozwolony(krok, pusto)) return
        val tekst = if (pusto) "0" else pole.tekst
        bladIlosci(tekst)?.let { zlySkan(it); return }
        val ilosc = iloscLiczenia(tekst) ?: return
        val twId: Long
        val symbol: String
        val cialo = if (r != null) {
            val p = r.biezaca ?: return
            twId = p.twId
            symbol = p.symbol
            cialoZapisuRegalu(r.kod, p, ilosc)
        } else {
            val p = stan.biezaca ?: return
            twId = p.twId
            symbol = p.symbol
            cialoZapisu(p, ilosc)
        }
        val liczonoAt = System.currentTimeMillis()
        zapisywanie = true
        blad = null
        scope.launch {
            try {
                when (val z = zapiszLubZbuforuj(graph, cialo, liczonoAt)) {
                    is ZapisLiczenia.Serwer -> {
                        val w = z.wynik
                        if (r != null) {
                            // odpowiedź dla regału, z którego człowiek już zszedł, nie rusza nowego
                            regal = regal?.let { if (it.kod == r.kod) it.poZapisie(w, ilosc) else it }
                        } else {
                            stan = stan.poZapisie(w, ilosc)
                        }
                        sygnal(ostatniWynik(symbol, w))
                    }
                    ZapisLiczenia.WKolektorze -> {
                        /* Bez sieci człowiek idzie dalej. Liczba czeka w buforze,
                           a ekran mówi to wprost, żeby nikt nie liczył drugi raz. */
                        if (r != null) {
                            regal = regal?.let { if (it.kod == r.kod) it.poZapisieWKolektorze(twId) else it }
                        } else {
                            stan = stan.poZapisieWKolektorze(twId)
                        }
                        sygnal(OstatniWynik(symbol, RodzajWyniku.W_KOLEKTORZE))
                    }
                }
                // czyste pole także przy przeliczeniu: poprzednia liczba podpowiadałaby drugą
                czyscKrok()
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiError) {
                zlySkan(e.message ?: "Serwer nie przyjął liczby. Dotknij POMIŃ i zgłoś to biuru")
            } finally {
                zapisywanie = false
            }
        }
    }

    /**
     * Cofnięcie ostatniej liczby. Serwer pilnuje, że to świeże liczenie tej
     * osoby; ekran tylko wraca do pozycji w kroku liczby.
     */
    fun cofnij() {
        if (zapisywanie || cofanie) return
        val r = regal
        val cialo = if (r != null) {
            if (!r.mozeCofnac) return
            r.cialoCofniecia(r.doCofniecia ?: return)
        } else {
            if (!stan.mozeCofnac) return
            cialoCofniecia(stan.doCofniecia ?: return)
        }
        cofanie = true
        scope.launch {
            try {
                apiCall { graph.api.cofnijLiczenie(cialo) }
                if (r != null) {
                    regal = regal?.let { if (it.kod == r.kod) it.poCofnieciu() else it }
                } else {
                    stan = stan.poCofnieciu()
                }
                graph.feedback.beep(true)
                blad = null
                czyscKrok()
                graph.effects.toast("Cofnięte. Wpisz właściwą liczbę")
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiError) {
                zlySkan(e.message ?: "Serwer nie cofnął liczby. Powiedz biuru, że liczba jest zła")
            } catch (e: Exception) {
                zlySkan("Brak sieci, nie cofnę liczby. Spróbuj, gdy wróci zasięg")
            } finally {
                cofanie = false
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
        if (stan.biezaca == null) {
            graph.feedback.beep(false)
            graph.effects.toast("Lista na dziś jest pusta. Zeskanuj etykietę regału, żeby policzyć regał")
            return@ScanHandlerEffect true
        }
        if (zapisywanie) graph.feedback.beep(false) else sprawdzKod(scan.code, reczny = false)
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

    val onIlosc: (String) -> Unit = {
        pole = pole.wpisane(it)
        blad = null
        czekaNaZmiane = null
    }

    val props = KrokProps(pole, blad, zapisywanie, sprawdzanieKodu)
    val czynnosci = Czynnosci(
        wpisKodu = wpisKodu,
        onWpisKodu = { wpisKodu = !wpisKodu },
        onIlosc = onIlosc,
        onZapisz = { zapisz() },
        onPusto = { zapisz(pusto = true) },
        onPomin = ::pomin,
        onCofnij = ::cofnij,
        cofanie = cofanie,
        onMinusJeden = {
            pole = pole.minusJeden()
            blad = null
        },
    )

    /* Ten sam porządek w obu trybach: gdzie jestem, co liczę, co teraz robię,
       a na dole to, czego zwykle się nie dotyka. Jedna wyróżniona karta,
       czyli czynność, żeby wzrok wracał w jedno miejsce (punkt 6). */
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
                props = props,
                czynnosci = czynnosci,
                zdjecie = zdjecie,
                onKod = { kodNaRegale(it, reczny = true) },
                onWroc = ::wrocDoListy,
            )
        } else {
            TrybListy(
                stan = stan,
                ladowanie = ladowanie,
                bladListy = bladListy,
                props = props,
                czynnosci = czynnosci,
                zdjecie = zdjecie,
                onOdswiez = { scope.launch { wczytaj() } },
                onKod = { sprawdzKod(it, reczny = true) },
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

/** Czynności kroku, wspólne dla listy i regału. Jedna paczka zamiast sześciu parametrów. */
private class Czynnosci(
    val wpisKodu: Boolean,
    val onWpisKodu: () -> Unit,
    val onIlosc: (String) -> Unit,
    val onZapisz: () -> Unit,
    val onPusto: () -> Unit,
    val onPomin: () -> Unit,
    val onCofnij: () -> Unit,
    val cofanie: Boolean,
    val onMinusJeden: () -> Unit,
)

@Composable
private fun TrybListy(
    stan: StanLiczenia,
    ladowanie: Boolean,
    bladListy: String?,
    props: KrokProps,
    czynnosci: Czynnosci,
    zdjecie: @Composable (Long, String, String) -> Unit,
    onOdswiez: () -> Unit,
    onKod: (String) -> Unit,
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
            props.blad?.let { KomunikatBledu(it) }
            NaDzisKoniec(stan, ladowanie, onOdswiez)
            PodpowiedzRegalu()
        }
        else -> {
            PasekKontekstu(
                etykieta = null,
                tytul = null,
                licznik = "Lista na dziś · zostało ${stan.kolejka.size} · policzone ${stan.policzone}",
                ostatni = stan.ostatni,
                onCofnij = if (stan.mozeCofnac) czynnosci.onCofnij else null,
                cofanie = czynnosci.cofanie,
            )
            Pozycja(p, zdjecie)
            Czynnosc(
                twId = p.twId,
                unit = p.unit,
                krok = stan.krok,
                opisPrzeliczenia = "Liczba się nie zgadza. Policz od nowa, uważnie, każdy adres",
                props = props,
                czynnosci = czynnosci,
                onKod = onKod,
            )
            RzadPomocniczy("POMIŃ", stan.krok == KrokLiczenia.SKANUJ, props.zapisywanie, czynnosci)
            /* Podpowiedź uczy raz: do pierwszego zapisu w tej sesji ekranu.
               Potem byłaby tylko kolejnym wierszem do przeczytania. */
            if (stan.policzone == 0) PodpowiedzRegalu()
        }
    }
}

/**
 * Jedyna droga do trybu regału widoczna na ekranie listy. Zdanie, a nie
 * przycisk, bo czynnością jest skan. Stoi na dole i przygaszone: po półkę
 * idzie się z adresem z góry, a regał liczy się z wyboru, nie z listy.
 */
@Composable
private fun PodpowiedzRegalu() {
    Text("Liczysz cały regał? Zeskanuj jego etykietę", fontSize = 14.sp, color = InkMute)
}

/**
 * Pasek „gdzie jestem": tryb, licznik i wynik poprzedniej pozycji. Bez karty,
 * bo to stan, nie polecenie. Kartę dostają tylko towar i czynność.
 * `akcja` stoi po prawej, gdzie kciuk sięga bez przekładania kolektora.
 */
@Composable
private fun PasekKontekstu(
    etykieta: String?,
    tytul: String?,
    licznik: String,
    ostatni: OstatniWynik?,
    onCofnij: (() -> Unit)? = null,
    cofanie: Boolean = false,
    akcja: (@Composable () -> Unit)? = null,
) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Column(modifier = Modifier.weight(1f)) {
                etykieta?.let { Text(it, fontSize = 13.sp, fontWeight = FontWeight.ExtraBold, color = InkSoft) }
                tytul?.let {
                    Text(it, fontFamily = BarlowCond, fontWeight = FontWeight.ExtraBold, fontSize = 32.sp, lineHeight = 34.sp, color = Ink)
                }
                Text(licznik, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = InkSoft)
            }
            akcja?.invoke()
        }
        ostatni?.let { LiniaPoprzednio(it, onCofnij, cofanie) }
    }
}

/** Jedyna wyróżniona karta ekranu: skan albo liczba, zależnie od kroku. */
@Composable
private fun Czynnosc(
    twId: Long,
    unit: String,
    krok: KrokLiczenia,
    opisPrzeliczenia: String,
    props: KrokProps,
    czynnosci: Czynnosci,
    onKod: (String) -> Unit,
) {
    when (krok) {
        KrokLiczenia.SKANUJ -> KrokSkanu(twId, props, czynnosci, onKod)
        KrokLiczenia.POLICZ, KrokLiczenia.PRZELICZ -> KrokIlosci(
            twId = twId,
            unit = unit,
            przelicz = krok == KrokLiczenia.PRZELICZ,
            opisPrzeliczenia = opisPrzeliczenia,
            props = props,
            onIlosc = czynnosci.onIlosc,
            onZapisz = czynnosci.onZapisz,
            onPusto = czynnosci.onPusto,
            onMinusJeden = czynnosci.onMinusJeden,
        )
    }
}

/**
 * Rząd rzadkich czynności pod kartą czynności. Jednakowe, obrysowane
 * przyciski w jednym rzędzie, żeby żaden nie udawał głównego.
 * WPISZ KOD jest tylko w kroku skanu, bo tylko tam kod coś znaczy.
 */
@Composable
private fun RzadPomocniczy(pominTekst: String, krokSkanu: Boolean, zapisywanie: Boolean, czynnosci: Czynnosci) {
    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlineButton(pominTekst, modifier = Modifier.weight(1f), enabled = !zapisywanie, onClick = czynnosci.onPomin)
        if (krokSkanu) {
            OutlineButton(
                if (czynnosci.wpisKodu) "SCHOWAJ WPIS" else "WPISZ KOD",
                modifier = Modifier.weight(1f),
                onClick = czynnosci.onWpisKodu,
            )
        }
    }
}

@Composable
private fun TrybRegalu(
    r: StanRegalu,
    props: KrokProps,
    czynnosci: Czynnosci,
    zdjecie: @Composable (Long, String, String) -> Unit,
    onKod: (String) -> Unit,
    onWroc: () -> Unit,
) {
    /* Kod regału największy, bo to on mówi, gdzie człowiek stoi. Wyjście
       do listy siedzi obok niego, a nie pod spisem regału, gdzie trzeba
       było przewijać. */
    PasekKontekstu(
        etykieta = "LICZYSZ REGAŁ",
        tytul = r.kod,
        licznik = r.opisLicznika(),
        ostatni = r.ostatni,
        onCofnij = if (r.mozeCofnac) czynnosci.onCofnij else null,
        cofanie = czynnosci.cofanie,
        akcja = {
            OutlineButton("LISTA NA DZIŚ", enabled = !props.zapisywanie, onClick = onWroc)
        },
    )
    val p = r.biezaca
    if (p == null) {
        props.blad?.let { KomunikatBledu(it) }
        RegalPoliczony(r)
    } else {
        PozycjaRegaluKarta(p, r.kod, r.biezacaSpozaRegalu, zdjecie)
        Czynnosc(
            twId = p.twId,
            unit = p.unit,
            krok = r.krok,
            opisPrzeliczenia = "Liczba się nie zgadza. Policz od nowa sztuki z tego regału, ${r.kod}",
            props = props,
            czynnosci = czynnosci,
            onKod = onKod,
        )
        RzadPomocniczy(
            if (r.biezacaSpozaRegalu) "NIE LICZĘ" else "POMIŃ",
            r.krok == KrokLiczenia.SKANUJ,
            props.zapisywanie,
            czynnosci,
        )
    }
    ZawartoscRegalu(r)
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
 * Krok skanu: wyróżniona karta z poleceniem skanu i odpowiedzią „nie ma”. Pole wpisu to droga
 * awaryjna dla zdartej etykiety. Pokazuje się dopiero na WPISZ KOD, bo
 * pole z fokusem ucisza skaner, a stale widoczne kusi, by pisać zamiast skanować.
 */
@Composable
private fun KrokSkanu(twId: Long, props: KrokProps, czynnosci: Czynnosci, onKod: (String) -> Unit) {
    val wpisKodu = czynnosci.wpisKodu
    var wpis by remember(twId) { mutableStateOf("") }
    val fokus = remember { FocusRequester() }
    LaunchedEffect(wpisKodu) { if (wpisKodu) runCatching { fokus.requestFocus() } }
    Column(
        modifier = Modifier.fillMaxWidth().cardSurface(borderColor = Amber).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Icon(WIcons.Scan, contentDescription = null, tint = Ink, modifier = Modifier.size(32.dp))
            Text(
                if (props.sprawdzanie) "SPRAWDZAM KOD…" else "ZESKANUJ TOWAR",
                fontFamily = BarlowCond,
                fontWeight = FontWeight.ExtraBold,
                fontSize = 26.sp,
                color = Ink,
            )
        }
        props.blad?.let { KomunikatBledu(it) }
        /* Pusta półka to odpowiedź na ten krok, nie wyjątek. Towaru, którego
           nie ma, nie da się zeskanować, więc zero wchodzi bez skanu. */
        OutlineButton(
            if (props.zapisywanie) "ZAPISUJĘ…" else "TOWARU TU NIE MA (0)",
            modifier = Modifier.fillMaxWidth(),
            enabled = !props.zapisywanie,
            tall = true,
            onClick = czynnosci.onPusto,
        )
        if (wpisKodu) {
            WertisTextField(
                value = wpis,
                onValueChange = { wpis = it },
                modifier = Modifier.fillMaxWidth().focusRequester(fokus),
                placeholder = "Kod albo symbol z etykiety",
                imeAction = ImeAction.Done,
                onDone = {
                    val kod = wpis.trim()
                    wpis = ""
                    if (kod.isNotEmpty()) onKod(kod)
                },
            )
        }
    }
}

/**
 * Wynik poprzedniej pozycji z zapisaną liczbą. Zostaje na ekranie, bo toast
 * znika zbyt szybko, a literówkę po „Gotowe" widać dopiero tutaj. Obok stoi
 * COFNIJ, póki serwer pozwala cofnąć. Część z regału dostaje spokojną kartę
 * z adresami: to polecenie, dokąd iść dalej. Bez czerwieni, bo to nie błąd.
 */
@Composable
private fun LiniaPoprzednio(o: OstatniWynik, onCofnij: (() -> Unit)? = null, cofanie: Boolean = false) {
    val czesc = o.rodzaj == RodzajWyniku.CZESCIOWE && o.pozostaleAdresy.isNotEmpty()
    Row(
        modifier = if (czesc) Modifier.fillMaxWidth().cardSurface().padding(12.dp) else Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(opisPoprzednio(o), fontSize = 13.sp, color = InkMute)
            if (czesc) Text(opisWyniku(o), fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Ink)
        }
        if (onCofnij != null) {
            OutlineButton(if (cofanie) "COFAM…" else "COFNIJ", enabled = !cofanie, onClick = onCofnij)
        }
    }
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
