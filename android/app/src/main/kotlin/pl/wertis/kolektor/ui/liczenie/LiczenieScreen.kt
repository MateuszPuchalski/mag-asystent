package pl.wertis.kolektor.ui.liczenie

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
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
import androidx.compose.runtime.produceState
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
import pl.wertis.kolektor.core.liczenie.StanRegalu
import pl.wertis.kolektor.core.liczenie.StanTowaru
import pl.wertis.kolektor.core.liczenie.cialoCofnieciaTowaru
import pl.wertis.kolektor.core.liczenie.cialoZapisuTowaru
import pl.wertis.kolektor.core.liczenie.opisTowaru
import pl.wertis.kolektor.core.liczenie.pasuje
import pl.wertis.kolektor.core.liczenie.towarZKarty
import pl.wertis.kolektor.core.liczenie.biezaca
import pl.wertis.kolektor.core.liczenie.biezacaSpozaRegalu
import pl.wertis.kolektor.core.liczenie.bladIlosci
import pl.wertis.kolektor.core.liczenie.cialoZapisuRegalu
import pl.wertis.kolektor.core.liczenie.WyborTowaru
import pl.wertis.kolektor.core.liczenie.dokladnySymbol
import pl.wertis.kolektor.core.liczenie.opisSpozaRegalu
import pl.wertis.kolektor.core.liczenie.wyborTowarow
import pl.wertis.kolektor.core.liczenie.iloscLiczenia
import pl.wertis.kolektor.core.liczenie.maLiczbe
import pl.wertis.kolektor.core.liczenie.opisPotwierdzeniaZmiany
import pl.wertis.kolektor.core.liczenie.opisLicznika
import pl.wertis.kolektor.core.liczenie.opisWyniku
import pl.wertis.kolektor.core.liczenie.ostatniWynik
import pl.wertis.kolektor.core.liczenie.minusJeden
import pl.wertis.kolektor.core.liczenie.opisPoprzednio
import pl.wertis.kolektor.core.liczenie.opisPowrotu
import pl.wertis.kolektor.core.liczenie.poCofnieciu
import pl.wertis.kolektor.core.liczenie.cialoCofniecia
import pl.wertis.kolektor.core.liczenie.mozeCofnac
import pl.wertis.kolektor.core.liczenie.pomin
import pl.wertis.kolektor.core.liczenie.poZapisie
import pl.wertis.kolektor.core.liczenie.poZapisieWKolektorze
import pl.wertis.kolektor.core.liczenie.plusJeden
import pl.wertis.kolektor.core.liczenie.pozycjaSpozaRegalu
import pl.wertis.kolektor.core.liczenie.pusty
import pl.wertis.kolektor.core.liczenie.reakcjaNaTowar
import pl.wertis.kolektor.core.liczenie.regalZListy
import pl.wertis.kolektor.core.liczenie.spozaRegalu
import pl.wertis.kolektor.core.liczenie.wpisane
import pl.wertis.kolektor.core.liczenie.adresyNaRegale
import pl.wertis.kolektor.core.liczenie.opisZmianyAdresu
import pl.wertis.kolektor.core.liczenie.poZmianieAdresow
import pl.wertis.kolektor.core.loc.validateLoc
import pl.wertis.kolektor.core.net.LocAction
import pl.wertis.kolektor.core.liczenie.wybierz
import pl.wertis.kolektor.core.liczenie.zapisDozwolony
import pl.wertis.kolektor.core.liczenie.zawiera
import pl.wertis.kolektor.core.liczenie.znajdz
import pl.wertis.kolektor.core.net.ApiError
import pl.wertis.kolektor.core.net.PozycjaRegalu
import pl.wertis.kolektor.core.net.ProductCard
import pl.wertis.kolektor.core.net.TowarDoLiczenia
import pl.wertis.kolektor.core.net.ScanResult
import pl.wertis.kolektor.core.scan.ScanKind
import pl.wertis.kolektor.net.apiCall
import pl.wertis.kolektor.scan.ScanHandlerEffect
import pl.wertis.kolektor.ui.components.LoadingRow
import pl.wertis.kolektor.ui.components.OutlineButton
import pl.wertis.kolektor.ui.components.WIcons
import pl.wertis.kolektor.ui.components.WertisTextField
import pl.wertis.kolektor.ui.product.ZdjecieKartoteki
import pl.wertis.kolektor.ui.product.ZdjecieSheet
import pl.wertis.kolektor.ui.product.LocChoice
import pl.wertis.kolektor.ui.product.saveLocation
import pl.wertis.kolektor.ui.theme.Amber
import pl.wertis.kolektor.ui.theme.AmberBg
import pl.wertis.kolektor.ui.theme.AmberInk
import pl.wertis.kolektor.ui.theme.AmberLine
import pl.wertis.kolektor.ui.theme.BarlowCond
import pl.wertis.kolektor.ui.theme.CardBorder
import pl.wertis.kolektor.ui.theme.CardWhite
import pl.wertis.kolektor.ui.theme.Ink
import pl.wertis.kolektor.ui.theme.InkMute
import pl.wertis.kolektor.ui.theme.InkSoft
import pl.wertis.kolektor.ui.theme.cardSurface

/* ── Liczenie cykliczne: inwentaryzacja bez zatrzymania magazynu ───────────
   Hala liczy w przerwach zwykłej pracy, regał po regale.
   Przebieg idzie za ruchem człowieka (ergonomia, punkt 1):
   etykieta regału, skan towaru, liczba, zapis, następny towar.

   LICZENIE NA ŚLEPO. Ekran nigdy nie pokazuje stanu ani oczekiwanej liczby.
   Dlatego skan tutaj NIE otwiera karty towaru: karta pokazuje stan.
   Każdy skan zostaje na tym ekranie, także zły.

   ZACZYNA SIĘ OD ETYKIETY REGAŁU ALBO OD TOWARU, a nie od listy z adresami.
   Człowiek i tak stoi przy jakimś regale albo trzyma towar; lista kazała
   mu iść tam, gdzie go nie ma. Etykieta regału liczy regał, a skan towaru
   liczy ten towar ze wszystkich miejsc (`LiczenieTowaru.kt`). Etykieta
   innego regału przenosi liczenie na niego, bez trybów i przycisków
   (punkt 3), tak jak w `ScanRouter`.

   SKANER PRZED KLAWIATURĄ (punkt 5). Pole ilości pojawia się dopiero po
   skanie, który potwierdza właściwy towar. Bez tego liczba trafiłaby pod
   towar z sąsiedniej półki i nikt by tego nie zauważył.

   W KROKU LICZBY SKAN LICZY SZTUKI. Każdy kolejny skan tego samego towaru
   to +1. Reguły: `IloscSkanami.kt`. Bez sieci liczba idzie do bufora
   i ekran prowadzi dalej.

   PROŚBA O PRZELICZENIE NIE ZAMYKA EKRANU. Człowiek może przeliczyć od razu
   albo zeskanować inny towar; pozycja wraca do kolejki regału.

   Po zapisie ekran sam przechodzi do następnej pozycji. Wynik zostaje
   w linii „poprzednio", bo toast znika, zanim człowiek zejdzie z drabiny
   (punkt 7). Sukces i prośba o przeliczenie mają różne dźwięki.        */

@Composable
fun LiczenieScreen(graph: AppGraph) {
    val scope = rememberCoroutineScope()
    /** Regał, przy którym człowiek stoi; `null` do pierwszego skanu etykiety. */
    var regal by remember { mutableStateOf<StanRegalu?>(null) }
    /** Liczenie towaru bez regału; działa, póki nie ma regału. */
    var towar by remember { mutableStateOf(StanTowaru()) }
    var ladowanieRegalu by remember { mutableStateOf(false) }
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
    /** Towary pasujące do wpisanego symbolu, do wyboru dotykiem; `null` = brak listy. */
    var wybor by remember { mutableStateOf<List<WyborTowaru>?>(null) }
    /** Lista wyszła z podobieństwa, nie z dosłownego symbolu; ekran mówi to wprost. */
    var wyborPrzyblizony by remember { mutableStateOf(false) }
    /** Wpis, z którego wyszła lista przed regałem; „TO KOD REGAŁU” bierze go jako regał. */
    var wpisRegalu by remember { mutableStateOf<String?>(null) }
    /** Arkusz adresów bieżącego towaru. Skan etykiety trafia wtedy w pole nowego adresu. */
    var adresyOtwarte by remember { mutableStateOf(false) }
    var wpisAdresu by remember { mutableStateOf("") }
    /** Pole wypełnił skan, nie palce; kod z ręki zasila raport etykiet do przedruku. */
    var adresZeSkanu by remember { mutableStateOf(false) }
    var bladAdresu by remember { mutableStateOf<String?>(null) }
    var zapisAdresu by remember { mutableStateOf(false) }
    /** Lista „co już policzone”. Otwiera ją człowiek, gdy wybiera następną półkę. */
    var postepOtwarty by remember { mutableStateOf(false) }
    val locInfo by produceState(graph.locationsRepo.cached()) { value = graph.locationsRepo.get() }

    /** Nowy towar albo nowy krok: pole i ostrzeżenie o zmianie zaczynają od zera. */
    fun czyscKrok() {
        pole = PoleIlosci()
        czekaNaZmiane = null
        wpisKodu = false
        wybor = null
    }

    /* Flaga zdjęć z karty bieżącego towaru. Z karty bierzemy WYŁĄCZNIE ją:
       karta niesie stany, a liczenie jest ślepe. Nic innego nie trafia
       do stanu ekranu. */
    val twIdBiezacy = regal?.biezaca?.twId ?: towar.biezacy?.twId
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

    suspend fun wczytajRegal(kod: String) {
        ladowanieRegalu = true
        try {
            val r = regalZListy(apiCall { graph.api.listaRegalu(kod) })
            regal = r
            towar = StanTowaru()
            graph.feedback.beep(true)
            // licznik „policzone 3 z 7” bez słowa wyjaśnienia wyglądałby jak błąd ekranu
            r.opisPowrotu()?.let { graph.effects.toast(it) }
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
     * Liczba w polu też nie przepada po cichu: chroni ją ostrzeżenie.
     */
    fun naRegal(kod: String) {
        if (zapisywanie || ladowanieRegalu) {
            graph.feedback.beep(false)
            return
        }
        regal?.let { r ->
            if (r.krok != KrokLiczenia.SKANUJ && pole.maLiczbe) {
                zlySkan("W polu stoi ${pole.tekst} dla ${r.biezaca?.symbol.orEmpty()}. Zapisz albo wyczyść pole, potem zeskanuj regał")
                return
            }
        }
        towar.biezacy?.let { t ->
            if (pole.maLiczbe) {
                zlySkan("W polu stoi ${pole.tekst} dla ${t.symbol}. Zapisz albo wyczyść pole, potem zeskanuj regał")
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
     * Skan albo wybór towaru bez regału. Kartę bierzemy tylko po numer i zdjęcie,
     * a adresy i uwagi z trasy liczenia, która nie niesie stanu. Serwer sprzed
     * tej trasy odpowiada 404; wtedy adresy dają się wziąć z karty.
     */
    suspend fun towarBezRegalu(karta: ProductCard) {
        mozeDodacZdjecie = karta.mozeDodacZdjecie
        when (towar.reakcjaNaTowar(karta.id, pole, czekaNaZmiane)) {
            ReakcjaNaTowar.PLUS_JEDEN -> plusJeden()
            ReakcjaNaTowar.POTWIERDZ_ZMIANE -> {
                czekaNaZmiane = karta.id
                zlySkan(opisPotwierdzeniaZmiany(towar.biezacy?.symbol.orEmpty(), pole, karta.sym))
            }
            ReakcjaNaTowar.WYBIERZ -> {
                val t: TowarDoLiczenia = try {
                    apiCall { graph.api.towarDoLiczenia(karta.id) }
                } catch (e: ApiError) {
                    if (e.status != 404) throw e
                    towarZKarty(karta)
                }
                // człowiek mógł w tym czasie zeskanować regał
                if (regal != null) return
                towar = towar.wybierz(t)
                graph.feedback.beep(true)
                blad = null
                czyscKrok()
            }
        }
    }

    /**
     * Towar wybrany z listy. Kartę pobieramy tylko po adresy i zdjęcie:
     * stany z niej nie wychodzą poza `pozycjaSpozaRegalu`.
     */
    suspend fun wybierzTowar(t: WyborTowaru) {
        val r = regal ?: run {
            val karta = apiCall { graph.api.product(t.twId) }
            wybor = null
            towarBezRegalu(karta)
            return
        }
        r.znajdz(t.symbol)?.let {
            wybor = null
            towarNaRegale(it.twId, it.symbol, null)
            return
        }
        val karta = apiCall { graph.api.product(t.twId) }
        val teraz = regal?.takeIf { it.kod == r.kod } ?: return
        mozeDodacZdjecie = karta.mozeDodacZdjecie
        wybor = null
        towarNaRegale(karta.id, karta.sym, pozycjaSpozaRegalu(teraz.kod, karta))
    }

    /**
     * Wpisany symbol, którego skan nie rozstrzygnął: niepełny, wspólny dla kilku
     * kartotek albo cyfrowy jak EAN. Wyszukiwarka zna podobne symbole, a człowiek
     * wybiera z krótkiej listy. Jedno trafienie dosłowne wybiera samo.
     */
    suspend fun szukajSymbolu(kod: String) {
        val odp = apiCall { graph.api.search(kod) }
        val lista = wyborTowarow(odp.results)
        val dokladny = dokladnySymbol(kod, lista)
        when {
            dokladny != null -> wybierzTowar(dokladny)
            /* Po skończonym regale to samo pole przyjmuje kod następnego regału.
               Regał spoza wzorca etykiet serwer bierze za tekst, więc gdy żaden
               towar nie pasuje, wpis idzie jak dotąd: jako regał. */
            lista.isEmpty() && regal?.biezaca == null -> naRegal(kod)
            lista.isEmpty() -> zlySkan("Nie ma towaru o symbolu ani kodzie „$kod”. Sprawdź wpis")
            else -> {
                wybor = lista
                wpisRegalu = kod
                wyborPrzyblizony = odp.przyblizone
                blad = null
                graph.feedback.beep(true)
            }
        }
    }

    fun naWybor(t: WyborTowaru) {
        if (zapisywanie || sprawdzanieKodu) return
        sprawdzanieKodu = true
        scope.launch {
            try {
                wybierzTowar(t)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                zlySkan("Brak połączenia z serwerem. Dotknij towaru jeszcze raz")
            } finally {
                sprawdzanieKodu = false
            }
        }
    }

    /**
     * Kod przed regałem: etykieta regału albo towar. Bieżący towar rozpoznajemy
     * od razu, bo przy liczeniu skanami każda sztuka to skan.
     */
    fun kodBezRegalu(kod: String, reczny: Boolean) {
        if (zapisywanie) {
            graph.feedback.beep(false)
            return
        }
        if (!reczny && towar.pasuje(kod)) {
            plusJeden()
            return
        }
        if (sprawdzanieKodu) {
            graph.feedback.beep(false)
            return
        }
        sprawdzanieKodu = true
        scope.launch {
            try {
                when (val w = apiCall { graph.api.scan(kod, if (reczny) "1" else null, "liczenie") }) {
                    is ScanResult.Product -> towarBezRegalu(w.card)
                    is ScanResult.Location -> naRegal(w.code)
                    // wpis z ręki to symbol towaru bez EAN-u albo kod regału spoza wzorca
                    is ScanResult.Search, is ScanResult.NotFound -> if (reczny) {
                        szukajSymbolu(kod)
                    } else if (w is ScanResult.Search) {
                        zlySkan("Kod pasuje do kilku towarów. Zeskanuj kod kreskowy z opakowania albo wpisz symbol")
                    } else {
                        zlySkan("Nieznany kod: $kod. Zeskanuj etykietę regału albo kod kreskowy towaru")
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiError) {
                zlySkan(e.message ?: "Serwer nie rozpoznał kodu. Zeskanuj jeszcze raz")
            } catch (e: Exception) {
                zlySkan("Brak połączenia z serwerem. Zeskanuj jeszcze raz")
            } finally {
                sprawdzanieKodu = false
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
                    // wpis z ręki to zwykle symbol towaru bez EAN-u, więc szukamy go szerzej
                    is ScanResult.Search, is ScanResult.NotFound -> if (reczny) {
                        szukajSymbolu(kod)
                    } else if (w is ScanResult.Search) {
                        zlySkan("Kod pasuje do kilku towarów. Zeskanuj kod kreskowy z opakowania albo wpisz symbol")
                    } else {
                        zlySkan("Nieznany kod: $kod. Zeskanuj kod kreskowy z opakowania albo wpisz symbol")
                    }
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
        if (r == null) towar = towar.pomin() else regal = r.pomin()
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

    /** Zapis liczby towaru bez regału: cały towar, ze wszystkich miejsc. */
    fun zapiszTowar(pusto: Boolean) {
        val t = towar.biezacy ?: return
        if (zapisywanie) return
        val tekst = if (pusto) "0" else pole.tekst
        bladIlosci(tekst)?.let { zlySkan(it); return }
        val ilosc = iloscLiczenia(tekst) ?: return
        val cialo = cialoZapisuTowaru(t, ilosc)
        val liczonoAt = System.currentTimeMillis()
        zapisywanie = true
        blad = null
        scope.launch {
            try {
                when (val z = zapiszLubZbuforuj(graph, cialo, liczonoAt)) {
                    is ZapisLiczenia.Serwer -> {
                        towar = towar.poZapisie(z.wynik, ilosc)
                        sygnal(ostatniWynik(t.symbol, z.wynik))
                    }
                    ZapisLiczenia.WKolektorze -> {
                        towar = towar.poZapisieWKolektorze(t.twId)
                        sygnal(OstatniWynik(t.symbol, RodzajWyniku.W_KOLEKTORZE))
                    }
                }
                czyscKrok()
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiError) {
                zlySkan(e.message ?: "Serwer nie przyjął liczby. Dotknij NIE LICZĘ i zgłoś to biuru")
            } finally {
                zapisywanie = false
            }
        }
    }

    /** @param pusto przycisk PUSTO: zero bez klawiatury, bez czytania pola. */
    fun zapisz(pusto: Boolean = false) {
        val r = regal ?: return zapiszTowar(pusto)
        if (zapisywanie || !zapisDozwolony(r.krok, pusto)) return
        val tekst = if (pusto) "0" else pole.tekst
        bladIlosci(tekst)?.let { zlySkan(it); return }
        val ilosc = iloscLiczenia(tekst) ?: return
        val p = r.biezaca ?: return
        val twId = p.twId
        val symbol = p.symbol
        val cialo = cialoZapisuRegalu(r.kod, p, ilosc)
        val liczonoAt = System.currentTimeMillis()
        zapisywanie = true
        blad = null
        scope.launch {
            try {
                when (val z = zapiszLubZbuforuj(graph, cialo, liczonoAt)) {
                    is ZapisLiczenia.Serwer -> {
                        val w = z.wynik
                        // odpowiedź dla regału, z którego człowiek już zszedł, nie rusza nowego
                        regal = regal?.let { if (it.kod == r.kod) it.poZapisie(w, ilosc) else it }
                        sygnal(ostatniWynik(symbol, w))
                    }
                    ZapisLiczenia.WKolektorze -> {
                        /* Bez sieci człowiek idzie dalej. Liczba czeka w buforze,
                           a ekran mówi to wprost, żeby nikt nie liczył drugi raz. */
                        regal = regal?.let { if (it.kod == r.kod) it.poZapisieWKolektorze(twId) else it }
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

    /** Cofnięcie liczby towaru bez regału; ekran wraca do jego liczby. */
    fun cofnijTowar() {
        if (zapisywanie || cofanie || !towar.mozeCofnac) return
        val cialo = cialoCofnieciaTowaru(towar.doCofniecia ?: return)
        cofanie = true
        scope.launch {
            try {
                apiCall { graph.api.cofnijLiczenie(cialo) }
                if (regal == null) towar = towar.poCofnieciu()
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

    /**
     * Cofnięcie ostatniej liczby. Serwer pilnuje, że to świeże liczenie tej
     * osoby; ekran tylko wraca do pozycji w kroku liczby.
     */
    fun cofnij() {
        if (zapisywanie || cofanie) return
        val r = regal ?: return cofnijTowar()
        if (!r.mozeCofnac) return
        val cialo = r.cialoCofniecia(r.doCofniecia ?: return)
        cofanie = true
        scope.launch {
            try {
                apiCall { graph.api.cofnijLiczenie(cialo) }
                regal = regal?.let { if (it.kod == r.kod) it.poCofnieciu() else it }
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

    fun otworzAdresy() {
        wpisAdresu = ""
        adresZeSkanu = false
        bladAdresu = null
        adresyOtwarte = true
    }

    /** Zmiana adresu bieżącego towaru tą samą drogą co z karty towaru, z buforem offline. */
    fun zmienAdres(zmiana: LocChoice) {
        val twId = regal?.biezaca?.twId ?: towar.biezacy?.twId ?: return
        val choice = zmiana.copy(
            value = zmiana.value.trim().uppercase(),
            recznie = zmiana.recznie && !adresZeSkanu,
        )
        // usuwany adres już jest w kartotece, więc nie ma czego sprawdzać
        if (choice.action != LocAction.REMOVE) {
            validateLoc(choice.value, locInfo)?.let {
                graph.feedback.beep(false)
                bladAdresu = it
                return
            }
        }
        zapisAdresu = true
        scope.launch {
            try {
                saveLocation(graph, twId, choice, locInfo)
                regal = regal?.poZmianieAdresow(twId, choice.action, choice.value)
                if (regal == null) towar = towar.poZmianieAdresow(choice.action, choice.value)
                adresyOtwarte = false
                graph.effects.toast(opisZmianyAdresu(choice.action, choice.value))
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiError) {
                graph.feedback.beep(false)
                bladAdresu = e.message ?: "Serwer nie przyjął adresu"
            } catch (e: Exception) {
                graph.feedback.beep(false)
                bladAdresu = "Nie zapisałem adresu. Spróbuj jeszcze raz"
            } finally {
                zapisAdresu = false
            }
        }
    }

    ScanHandlerEffect { scan ->
        if (adresyOtwarte) {
            /* Arkusz adresów na wierzchu: etykieta to nowy adres, nie nowy regał.
               Towar pod spodem nie liczy się, póki arkusz zasłania krok. */
            if (scan.kind == ScanKind.LOC) {
                wpisAdresu = scan.code
                adresZeSkanu = true
                bladAdresu = null
                graph.feedback.beep(true)
            } else {
                graph.feedback.beep(false)
            }
            return@ScanHandlerEffect true
        }
        /* Każdy skan zostaje tutaj. Oddany dalej otworzyłby kartę towaru
           ze stanem, czyli podpowiedź, której liczenie na ślepo nie zna. */
        if (zdjecieDla != null) {
            // arkusz zdjęcia na wierzchu: skan pod spodem zmieniałby niewidoczny krok
            graph.feedback.beep(false)
            return@ScanHandlerEffect true
        }
        /* Skan przy otwartej liście to wybór: człowiek stoi już przy półce.
           Lista schodzi sama, bo zasłaniałaby krok, który ten skan otwiera. */
        postepOtwarty = false
        if (scan.kind == ScanKind.LOC) {
            naRegal(scan.code)
            return@ScanHandlerEffect true
        }
        if (regal != null) {
            kodNaRegale(scan.code, reczny = false)
            return@ScanHandlerEffect true
        }
        // bez regału skan towaru liczy ten towar ze wszystkich miejsc
        kodBezRegalu(scan.code, reczny = false)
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
        onPostep = { postepOtwarty = true },
        onMinusJeden = {
            pole = pole.minusJeden()
            blad = null
        },
    )

    /* Stały porządek: gdzie jestem, co liczę, co teraz robię,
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
                onAdresy = ::otworzAdresy,
                onKod = { kodNaRegale(it, reczny = true) },
                wybor = wybor?.let { Wybor(it, wyborPrzyblizony, ::naWybor, onZamknij = { wybor = null }) },
            )
        } else {
            val w = wybor?.let {
                Wybor(it, wyborPrzyblizony, ::naWybor, onZamknij = { wybor = null }, onRegal = {
                    wybor = null
                    wpisRegalu?.let(::naRegal)
                })
            }
            val t = towar.biezacy
            if (t != null) {
                TrybTowaru(towar, t, props, czynnosci, zdjecie, w, onAdresy = ::otworzAdresy)
            } else {
                StartLiczenia(
                    towar = towar,
                    blad = blad,
                    wpisKodu = wpisKodu,
                    onWpisKodu = { wpisKodu = !wpisKodu },
                    onKod = { kodBezRegalu(it, reczny = true) },
                    onCofnij = ::cofnijTowar,
                    cofanie = cofanie,
                    wybor = w,
                    zajety = sprawdzanieKodu,
                    onPostep = { postepOtwarty = true },
                )
            }
        }
    }

    if (adresyOtwarte) {
        val r = regal
        val p = r?.biezaca
        val t = towar.biezacy
        // towar zniknął spod arkusza (zapis, cofnięcie): arkusz nie ma już czego zmieniać
        val dane = when {
            r != null && p != null -> Triple(p.symbol, adresyNaRegale(r.kod, p, r.biezacaSpozaRegalu), r.kod)
            r == null && t != null -> Triple(t.symbol, t.adresy, null)
            else -> null
        }
        if (dane == null) {
            LaunchedEffect(Unit) { adresyOtwarte = false }
        } else {
            AdresySheet(
                symbol = dane.first,
                adresy = dane.second,
                kodRegalu = dane.third,
                wpis = wpisAdresu,
                onWpis = {
                    wpisAdresu = it
                    adresZeSkanu = false
                    bladAdresu = null
                },
                blad = bladAdresu,
                zajety = zapisAdresu,
                onWybor = ::zmienAdres,
                onClose = { adresyOtwarte = false },
            )
        }
    }

    if (postepOtwarty) PostepSheet(graph, kodPolki = regal?.kod, onClose = { postepOtwarty = false })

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

/** Czynności kroku. Jedna paczka zamiast dziewięciu parametrów. */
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
    val onPostep: () -> Unit,
)

/**
 * Ekran przed pierwszym regałem i po towarze liczonym bez regału. Jedno
 * polecenie: skan. Etykieta regału liczy regał, a kod towaru sam towar.
 * Wpis z ręki to droga dla zdartej etykiety i towaru bez EAN-u.
 */
@Composable
private fun StartLiczenia(
    towar: StanTowaru,
    blad: String?,
    wpisKodu: Boolean,
    onWpisKodu: () -> Unit,
    onKod: (String) -> Unit,
    onCofnij: () -> Unit,
    cofanie: Boolean,
    wybor: Wybor?,
    zajety: Boolean,
    onPostep: () -> Unit,
) {
    towar.ostatni?.let { LiniaPoprzednio(it, if (towar.mozeCofnac) onCofnij else null, cofanie) }
    wybor?.let { ListaWyboru(it, zajety) }
    Column(
        modifier = Modifier.fillMaxWidth().cardSurface(borderColor = Amber).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Icon(WIcons.Scan, contentDescription = null, tint = Ink, modifier = Modifier.size(32.dp))
            Text(
                if (zajety) "SPRAWDZAM KOD…" else "ZESKANUJ REGAŁ ALBO TOWAR",
                fontFamily = BarlowCond,
                fontWeight = FontWeight.ExtraBold,
                fontSize = 26.sp,
                color = Ink,
            )
        }
        Text("Regał: liczysz wszystko, co na nim stoi. Towar: liczysz jego sztuki ze wszystkich miejsc", fontSize = 14.sp, color = InkSoft)
        blad?.let { KomunikatBledu(it) }
        if (wpisKodu) PoleKodu(onKod)
    }
    PrzyciskPostepu(onPostep)
    PrzyciskWpisuRegalu(wpisKodu, onWpisKodu, "WPISZ REGAŁ LUB SYMBOL")
}

/**
 * Towar liczony bez regału. Nagłówek mówi „wszystkie miejsca”, bo tym ta
 * liczba różni się od liczby przy regale. Adresy duże, bo po to są:
 * człowiek ma je obejść, zanim wpisze sumę.
 */
@Composable
private fun TrybTowaru(
    s: StanTowaru,
    t: TowarDoLiczenia,
    props: KrokProps,
    czynnosci: Czynnosci,
    zdjecie: @Composable (Long, String, String) -> Unit,
    wybor: Wybor?,
    onAdresy: () -> Unit,
) {
    val o = opisTowaru(t)
    PasekKontekstu(
        etykieta = "LICZYSZ TOWAR",
        tytul = "WSZYSTKIE MIEJSCA",
        licznik = "bez regału · adresów nie zmienia",
        ostatni = s.ostatni,
    )
    wybor?.let { ListaWyboru(it, props.sprawdzanie) }
    Column(
        modifier = Modifier.fillMaxWidth().cardSurface().padding(horizontal = 14.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (t.zlecenie) Text("BIURO PROSI O PRZELICZENIE", fontSize = 13.sp, fontWeight = FontWeight.ExtraBold, color = AmberInk)
        TowarZeZdjeciem(t.twId, t.symbol, t.nazwa, zdjecie)
        Text(o.polecenie, fontSize = 13.sp, color = Ink)
        o.adresy?.let {
            Text("ADRESY: $it", fontFamily = BarlowCond, fontWeight = FontWeight.ExtraBold, fontSize = 22.sp, color = Ink)
        }
        // prośba biura stoi już nad symbolem, więc tu jej nie powtarzamy
        o.uwagi.drop(if (t.zlecenie) 1 else 0).forEach {
            Text(it, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = AmberInk)
        }
        // obchód po adresach to dokładnie chwila, w której wychodzi zły adres
        OutlineButton("ZMIEŃ ADRESY", modifier = Modifier.fillMaxWidth(), onClick = onAdresy)
    }
    Czynnosc(
        twId = t.twId,
        unit = t.unit,
        krok = s.krok,
        opisPrzeliczenia = "Liczba się nie zgadza. Obejdź wszystkie miejsca i policz jeszcze raz",
        props = props,
        czynnosci = czynnosci,
        onKod = {},
    )
    RzadPomocniczy("NIE LICZĘ", krokSkanu = false, zapisywanie = props.zapisywanie, czynnosci = czynnosci)
}

/**
 * Wpis z ręki przy regale: symbol towaru, EAN albo kod innego regału.
 * Symbol jest pierwszy w podpowiedzi, bo po to pole się otwiera najczęściej:
 * część towarów nie ma kodu kreskowego.
 */
@Composable
private fun PoleKodu(onKod: (String) -> Unit) {
    var wpis by remember { mutableStateOf("") }
    val fokus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { fokus.requestFocus() } }
    WertisTextField(
        value = wpis,
        onValueChange = { wpis = it },
        modifier = Modifier.fillMaxWidth().focusRequester(fokus),
        placeholder = "Symbol towaru, EAN albo kod regału",
        imeAction = ImeAction.Done,
        onDone = {
            val kod = wpis.trim()
            wpis = ""
            if (kod.isNotEmpty()) onKod(kod)
        },
    )
}

/**
 * Towary pasujące do wpisu. Wiersz jest celem dotyku na całą szerokość,
 * bo wybór z listy zastępuje tu skan. Bez stanów: liczenie zostaje ślepe.
 */
@Composable
private fun ListaWyboru(w: Wybor, zajety: Boolean) {
    Column(
        modifier = Modifier.fillMaxWidth().cardSurface(borderColor = Amber).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text("KTÓRY TOWAR?", fontFamily = BarlowCond, fontWeight = FontWeight.ExtraBold, fontSize = 24.sp, color = Ink)
        Text(
            if (w.przyblizony) {
                "Nic nie pasuje dosłownie. To podobne symbole, porównaj z etykietą na półce"
            } else {
                "Kilka towarów pasuje do wpisu. Dotknij tego, który trzymasz"
            },
            fontSize = 14.sp,
            color = InkSoft,
        )
        w.towary.forEach { t ->
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 56.dp)
                    .cardSurface()
                    .clickable(enabled = !zajety) { w.onWybierz(t) }
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.Center,
            ) {
                Text(t.symbol, fontWeight = FontWeight.Bold, fontSize = 18.sp, color = Ink)
                if (t.nazwa.isNotBlank()) {
                    Text(t.nazwa, fontSize = 13.sp, color = InkSoft, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
        OutlineButton("ŻADEN Z NICH", modifier = Modifier.fillMaxWidth(), onClick = w.onZamknij)
        w.onRegal?.let { OutlineButton("TO KOD REGAŁU", modifier = Modifier.fillMaxWidth(), onClick = it) }
    }
}

@Composable
private fun PrzyciskPostepu(onPostep: () -> Unit) {
    OutlineButton("CO JUŻ POLICZONE", leadingIcon = WIcons.Check, modifier = Modifier.fillMaxWidth(), onClick = onPostep)
}

@Composable
private fun PrzyciskWpisuRegalu(wpisKodu: Boolean, onWpisKodu: () -> Unit, tekst: String = "WPISZ KOD REGAŁU") {
    OutlineButton(
        if (wpisKodu) "SCHOWAJ WPIS" else tekst,
        modifier = Modifier.fillMaxWidth(),
        onClick = onWpisKodu,
    )
}

/**
 * Pasek „gdzie jestem": tryb, licznik i wynik poprzedniej pozycji. Bez karty,
 * bo to stan, nie polecenie. Kartę dostają tylko towar i czynność.
 */
@Composable
private fun PasekKontekstu(
    etykieta: String,
    tytul: String,
    licznik: String,
    ostatni: OstatniWynik?,
    onCofnij: (() -> Unit)? = null,
    cofanie: Boolean = false,
) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Column {
            Text(etykieta, fontSize = 13.sp, fontWeight = FontWeight.ExtraBold, color = InkSoft)
            Text(tytul, fontFamily = BarlowCond, fontWeight = FontWeight.ExtraBold, fontSize = 32.sp, lineHeight = 34.sp, color = Ink)
            Text(licznik, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = InkSoft)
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
 * WPISZ SYMBOL jest tylko w kroku skanu, bo tylko tam kod coś znaczy.
 */
@Composable
private fun RzadPomocniczy(pominTekst: String, krokSkanu: Boolean, zapisywanie: Boolean, czynnosci: Czynnosci) {
    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlineButton(pominTekst, modifier = Modifier.weight(1f), enabled = !zapisywanie, onClick = czynnosci.onPomin)
        if (krokSkanu) {
            OutlineButton(
                if (czynnosci.wpisKodu) "SCHOWAJ WPIS" else "WPISZ SYMBOL",
                modifier = Modifier.weight(1f),
                onClick = czynnosci.onWpisKodu,
            )
        }
    }
}

/** Lista towarów do wyboru po wpisanym symbolu. */
private class Wybor(
    val towary: List<WyborTowaru>,
    val przyblizony: Boolean,
    val onWybierz: (WyborTowaru) -> Unit,
    val onZamknij: () -> Unit,
    /** Przed regałem wpis bywa też kodem regału spoza wzorca etykiet. */
    val onRegal: (() -> Unit)? = null,
)

@Composable
private fun TrybRegalu(
    r: StanRegalu,
    props: KrokProps,
    czynnosci: Czynnosci,
    zdjecie: @Composable (Long, String, String) -> Unit,
    onAdresy: () -> Unit,
    onKod: (String) -> Unit,
    wybor: Wybor?,
) {
    // kod regału największy, bo to on mówi, gdzie człowiek stoi
    PasekKontekstu(
        etykieta = "LICZYSZ REGAŁ",
        tytul = r.kod,
        licznik = r.opisLicznika(),
        ostatni = r.ostatni,
        onCofnij = if (r.mozeCofnac) czynnosci.onCofnij else null,
        cofanie = czynnosci.cofanie,
    )
    // lista po wpisanym symbolu stoi nad krokiem, bo to odpowiedź na wpis, który człowiek właśnie zrobił
    wybor?.let { ListaWyboru(it, props.sprawdzanie) }
    val p = r.biezaca
    if (p == null) {
        props.blad?.let { KomunikatBledu(it) }
        RegalPoliczony(r)
        // tu człowiek wybiera następną półkę, więc tu pyta, które są już zrobione
        PrzyciskPostepu(czynnosci.onPostep)
        /* Po skończonym regale wpis przyjmuje symbol towaru i kod regału. Towar
           bez EAN-u, którego kartoteka tu nie zna, nie miałby inaczej wejścia,
           a następny regał bywa bez etykiety. */
        if (czynnosci.wpisKodu) PoleKodu(onKod)
        PrzyciskWpisuRegalu(czynnosci.wpisKodu, czynnosci.onWpisKodu, "WPISZ SYMBOL LUB REGAŁ")
    } else {
        PozycjaRegaluKarta(p, r.kod, r.biezacaSpozaRegalu, zdjecie, onAdresy)
        Czynnosc(
            twId = p.twId,
            unit = p.unit,
            krok = r.krok,
            opisPrzeliczenia = "Liczba się nie zgadza. Policz jeszcze raz tę półkę",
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
    onAdresy: () -> Unit,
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
               naprawdę, tylko kartoteka o tym nie wie. Dotychczasowe adresy
               duże, bo po to są: człowiek ma tam pójść i sprawdzić. */
            val o = opisSpozaRegalu(kodRegalu, p)
            Text("TOWAR SPOZA REGAŁU", fontSize = 13.sp, fontWeight = FontWeight.ExtraBold, color = AmberInk)
            Text(o.coZrobie, fontSize = 13.sp, color = Ink)
            o.dotychczas?.let {
                Text("DOTYCHCZAS: $it", fontFamily = BarlowCond, fontWeight = FontWeight.ExtraBold, fontSize = 22.sp, color = Ink)
            }
            Text(o.wskazowka, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = AmberInk)
        }
        if (p.przeliczTu) {
            // prośba z wcześniejszego wejścia na regał; bez tego zdania liczyłby jak zwykle, bez uwagi
            Text("LICZBA SIĘ NIE ZGADZAŁA. POLICZ JESZCZE RAZ", fontSize = 13.sp, fontWeight = FontWeight.ExtraBold, color = AmberInk)
        }
        TowarZeZdjeciem(p.twId, p.symbol, p.nazwa, zdjecie)
        if (p.wDostawie) {
            // kartony z dostawy stoją przy rampie albo w alejce; doliczone dałyby różnicę, której nie ma
            Text(
                "Część tego towaru jest w dostawie, jeszcze nierozłożona. Policz tylko sztuki stojące na regale",
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                color = AmberInk,
            )
        }
        // przy towarze spoza te same adresy stoją wyżej jako „dotychczas”
        if (p.inneAdresy.isNotEmpty() && !spoza) {
            Text(
                "Stoi też na: ${p.inneAdresy.joinToString(", ")}. Tutaj policz tylko sztuki z tego regału",
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                color = AmberInk,
            )
        }
        /* Przy półce widać, że kartoteka myli adres. Poprawka tutaj, bez karty
           towaru, bo karta pokazuje stan, a liczenie jest ślepe. */
        OutlineButton("ZMIEŃ ADRESY", modifier = Modifier.fillMaxWidth(), onClick = onAdresy)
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
        Text("Stoi tu coś jeszcze? Zeskanuj ten towar albo wpisz jego symbol. Policzony dostanie ten regał", fontSize = 14.sp, color = InkSoft)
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
 * dla towaru bez EAN-u i dla zdartej etykiety. Pokazuje się dopiero na WPISZ SYMBOL, bo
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
                placeholder = "Symbol towaru, EAN albo kod regału",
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
