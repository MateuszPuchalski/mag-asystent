package pl.wertis.kolektor.ui

import pl.wertis.kolektor.ui.chrome.LocalKomunikat
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.CompositionLocalProvider
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import pl.wertis.kolektor.AppGraph
import pl.wertis.kolektor.BuildConfig
import pl.wertis.kolektor.net.apiCall
import pl.wertis.kolektor.core.nav.Screen
import pl.wertis.kolektor.core.session.SessionState
import pl.wertis.kolektor.core.session.osoba
import pl.wertis.kolektor.core.zgloszenie.ekranZgloszenia
import pl.wertis.kolektor.scan.ScannerBus
import androidx.compose.runtime.LaunchedEffect
import pl.wertis.kolektor.ui.kolektory.KolektoryScreen
import pl.wertis.kolektor.ui.kolektory.WezwanieOverlay
import pl.wertis.kolektor.ui.chrome.BateriaBanner
import pl.wertis.kolektor.ui.chrome.OfflineBanner
import pl.wertis.kolektor.ui.chrome.SerwerBanner
import pl.wertis.kolektor.ui.chrome.SuccessOverlay
import pl.wertis.kolektor.ui.chrome.TabBar
import pl.wertis.kolektor.ui.chrome.ToastOverlay
import pl.wertis.kolektor.ui.chrome.TopBar
import pl.wertis.kolektor.ui.chrome.WersjaBar
import pl.wertis.kolektor.ui.update.AktualizacjaSheet
import pl.wertis.kolektor.ui.zgloszenie.ZgloszenieSheet
import pl.wertis.kolektor.ui.home.HomeScreen
import pl.wertis.kolektor.ui.location.LocationScreen
import pl.wertis.kolektor.ui.product.ProductScreen
import pl.wertis.kolektor.ui.delivery.DeliveryDocumentsScreen
import pl.wertis.kolektor.ui.delivery.DeliveryLinesScreen
import pl.wertis.kolektor.ui.karton.KartonScreen
import pl.wertis.kolektor.ui.karton.KartonyScreen
import pl.wertis.kolektor.ui.kosze.KoszScreen
import pl.wertis.kolektor.ui.zwroty.PrzyjeciaScreen
import pl.wertis.kolektor.ui.problems.ProblemsBanner
import pl.wertis.kolektor.ui.problems.ProblemsScreen
import pl.wertis.kolektor.ui.queue.QueueScreen
import pl.wertis.kolektor.ui.scanloc.ScanLocScreen
import pl.wertis.kolektor.ui.settings.PolaczenieScreen
import pl.wertis.kolektor.ui.settings.SettingsScreen
import pl.wertis.kolektor.ui.tasks.FieldTasksScreen
import pl.wertis.kolektor.ui.tasks.FieldTasksBanner
import pl.wertis.kolektor.ui.wymiary.DoZmierzeniaScreen
import pl.wertis.kolektor.ui.liczenie.LiczenieScreen
import pl.wertis.kolektor.ui.scan.globalScan
import pl.wertis.kolektor.ui.setup.SetupScreen
import pl.wertis.kolektor.ui.splash.SplashScreen

/** Lista i ekran jej wiersza — powrót z wiersza wraca w to samo miejsce listy. */
private val WIERSZ_LISTY = mapOf(
    Screen.DELIVERY_DOCS to Screen.DELIVERY_LINES,
    Screen.PRZYJECIA to Screen.KOSZ_LINES,
    Screen.KARTONY to Screen.KARTON,
)

@Composable
fun AppRoot(graph: AppGraph) {
    val screen by graph.nav.screen.collectAsStateWithLifecycle()
    val stan by graph.session.state.collectAsStateWithLifecycle()
    val queue by graph.queueRepo.queue.collectAsStateWithLifecycle()
    val toastMsg by graph.effects.toastMsg.collectAsStateWithLifecycle()
    val success by graph.effects.success.collectAsStateWithLifecycle()
    val offlineCount by graph.offlineQueue.count.collectAsStateWithLifecycle()
    val serwerMilczy by graph.queueRepo.serwerMilczy.collectAsStateWithLifecycle()
    val online by graph.connectivity.online.collectAsStateWithLifecycle()
    val niskaBateria by graph.batteryAssist.niska.collectAsStateWithLifecycle()

    /* Raz na proces: kolektor ze ściszonym dźwiękiem daje tylko wibrację,
       a w rękawicy na wózku bywa jej za mało. Powiedziane przy starcie,
       nie przy każdym beepie — ściszenie bywa świadome (narada, telefon). */
    LaunchedEffect(Unit) {
        if (graph.feedback.scichniety()) {
            graph.effects.toast("Kolektor jest ściszony — sygnały skanera będą tylko wibracją")
        }
    }
    val problems by graph.problemsRepo.problems.collectAsStateWithLifecycle()
    val ustawienia by graph.settings.settings.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    /* Ekran, z którego otwarto zgłoszenie uwagi; `null` = arkusz zamknięty.
       Zapamiętany w chwili dotknięcia, bo skan pod arkuszem nie ma prawa
       zmienić, czego zgłoszenie dotyczy. */
    var zgloszenieZ by remember { mutableStateOf<String?>(null) }

    // Globalny fallback skanów — łapie to, czego OTWARTY EKRAN nie przechwycił.
    // Kolejność jest tu całą regułą kontekstu: karta towaru bierze skan półki
    // dla siebie, a dopiero skan z ekranu, który się nim nie zainteresował,
    // trafia tutaj. Wszystko idzie przez `/scan/:code`, także kod rozpoznany
    // lokalnie jako lokalizacja — właścicielem reguły jest serwer.
    DisposableEffect(graph) {
        ScannerBus.setFallback { scan ->
            scope.launch { globalScan(graph, scan.code) }
            true
        }
        onDispose { ScannerBus.setFallback(null) }
    }

    /* Wersja serwera — raz na start aplikacji i po każdej zmianie adresu.
       Nie w pętli: numer zmienia się przy restarcie usługi, nie co sekundę,
       a pasek na dole ekranu nie jest powodem do ruchu w sieci. */
    val zdrowieSerwera by produceState<pl.wertis.kolektor.core.net.HealthResponse?>(
        null,
        ustawienia.serverUrl,
    ) {
        value = try {
            apiCall { graph.api.health() }
        } catch (_: Exception) {
            null
        }
    }
    val wersjaSerwera = zdrowieSerwera?.wersja
    /* Etykieta instancji (0.69.0). `null` z sieci znaczy „nie wiem" i wtedy
       pastylki NIE ma — pokazana na oślep przy martwym Wi-Fi wołałaby „dev"
       o produkcji. Rysuje się wyłącznie z potwierdzonej odpowiedzi serwera. */
    val srodowiskoDev = zdrowieSerwera?.srodowisko?.let { it != "produkcja" } == true

    /* Pytanie o nowy APK — PRZED wszystkimi wcześniejszymi wyjściami z tej
       funkcji, więc pada także wtedy, gdy nikt nie jest zalogowany.

       Ekran startowy sam by nie wystarczył: przy żywej sesji Splash schodzi
       z drogi od razu (`SplashScreen` woła `nav.start()`), a sesje nie wygasają
       od 0.20.0 — czyli karta na splashu byłaby niewidoczna dokładnie dla tych,
       którzy pracują na kolektorze codziennie.

       Rytm ten sam co przy wersji serwera: raz na start procesu i po zmianie
       adresu. Aktualizacja pojawia się przy restarcie usługi, nie co sekundę. */
    LaunchedEffect(ustawienia.serverUrl) { graph.aktualizacja.sprawdz() }

    BackHandler(enabled = screen != Screen.SPLASH && screen != Screen.HOME) {
        graph.nav.goBack()
    }

    // Kreator kont MUSI wyprzedzać bramkę sesji: przy pustej instalacji sesji
    // jeszcze nie ma i nie ma jak jej zdobyć, dopóki nie powstanie pierwsze konto.
    if (screen == Screen.SETUP) {
        SetupScreen(graph)
        return
    }
    if (screen == Screen.SPLASH || stan is SessionState.Brak) {
        /* Pasek wersji także TUTAJ, i to nie dla porządku: ekran startowy jest
           miejscem, w którym najczęściej pyta się „co ten kolektor ma w środku"
           — przy „nie widzę serwera" i przy pierwszym uruchomieniu. */
        Column(Modifier.fillMaxSize()) {
            Box(Modifier.weight(1f)) { SplashScreen(graph) }
            WersjaBar(BuildConfig.VERSION_NAME, wersjaSerwera) {
                scope.launch { graph.aktualizacja.sprawdz() }
            }
        }
        // arkusz NA POZIOMIE EKRANU, nie w środku cudzego bloku (patrz 0.44.1)
        AktualizacjaSheet(graph)
        return
    }

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        TopBar(
            screen = screen,
            user = stan.osoba ?: "?",
            dev = srodowiskoDev,
            summary = queue?.summary,
            onOpenQueue = { graph.nav.openQueue() },
            onOpenSettings = { graph.nav.openSettings() },
            onZglos = { zgloszenieZ = ekranZgloszenia(screen) },
        )
        /* Tylko przy działającej sieci: bez niej to urządzenie jest odcięte,
           nie serwer — i wtedy mówi bufor offline, nie ten baner. */
        SerwerBanner(serwerMilczy && online)
        BateriaBanner(niskaBateria)
        OfflineBanner(offlineCount) {
            scope.launch { graph.offlineQueue.flush() }
        }
        // wyjątki wiszą przed oczami, dopóki ktoś ich nie zamknie (D8)
        if (screen != Screen.PROBLEMS) {
            ProblemsBanner(problems.size) { graph.nav.openProblems() }
        }
        if (screen != Screen.FIELD_TASKS) {
            FieldTasksBanner(graph) { graph.nav.openFieldTasks() }
        }
        /* Lista pamięta wpisany filtr i przewinięcie TYLKO na czas wejścia
           w jej wiersz. Bez tego powrót z dostawy zaczynał listę od góry i od
           nowa. Wyjście gdzie indziej czyści pamięć, bo stary filtr chowałby
           dostawę komuś, kto wraca po godzinie. */
        val pamiecList = rememberSaveableStateHolder()
        LaunchedEffect(screen) {
            WIERSZ_LISTY.forEach { (lista, wiersz) ->
                if (screen != lista && screen != wiersz) pamiecList.removeState(lista.name)
            }
        }
        CompositionLocalProvider(LocalKomunikat provides toastMsg) {
        Box(Modifier.weight(1f).fillMaxSize()) {
            when (screen) {
                Screen.HOME -> HomeScreen(graph)
                Screen.PRODUCT -> ProductScreen(graph)
                Screen.SCAN_LOC -> ScanLocScreen(graph)
                Screen.QUEUE -> QueueScreen(graph)
                Screen.DELIVERY_DOCS -> pamiecList.SaveableStateProvider(screen.name) { DeliveryDocumentsScreen(graph) }
                Screen.DELIVERY_LINES -> DeliveryLinesScreen(graph)
                Screen.PRZYJECIA -> pamiecList.SaveableStateProvider(screen.name) { PrzyjeciaScreen(graph) }
                Screen.KOSZ_LINES -> KoszScreen(graph)
                Screen.KARTONY -> pamiecList.SaveableStateProvider(screen.name) { KartonyScreen(graph) }
                Screen.KARTON -> KartonScreen(graph)
                Screen.LOCATION -> LocationScreen(graph)
                Screen.SETTINGS -> SettingsScreen(graph)
                Screen.POLACZENIE -> PolaczenieScreen(graph)
                Screen.KOLEKTORY -> KolektoryScreen(graph)
                Screen.PROBLEMS -> ProblemsScreen(graph)
                Screen.FIELD_TASKS -> FieldTasksScreen(graph)
                Screen.DO_ZMIERZENIA -> DoZmierzeniaScreen(graph)
                Screen.LICZENIE -> LiczenieScreen(graph)
                Screen.SPLASH -> {}
                Screen.SETUP -> {}
            }
            ToastOverlay(toastMsg)
            SuccessOverlay(success)
        }
        }
        // WSTECZ zeszło tu z lewego górnego rogu — kciuk go tam nie dosięgał
        TabBar(
            screen = screen,
            hasBack = graph.nav.backTargetOf(screen) != null,
            onHome = { graph.nav.go(Screen.HOME) },
            onPutaway = { graph.nav.go(Screen.DELIVERY_DOCS) },
            onZwroty = { graph.nav.go(Screen.PRZYJECIA) },
            onKarton = { graph.nav.go(Screen.KARTONY) },
            onWymiary = { graph.nav.openDoZmierzenia() },
            onBack = { graph.nav.goBack() },
        )
        WersjaBar(BuildConfig.VERSION_NAME, wersjaSerwera) {
            scope.launch { graph.aktualizacja.sprawdz() }
        }
    }
    AktualizacjaSheet(graph)
    zgloszenieZ?.let { ekran ->
        ZgloszenieSheet(graph, ekran, onClose = { zgloszenieZ = null })
    }
    // OSTATNIA, czyli nad wszystkim — także nad arkuszem aktualizacji
    WezwanieOverlay(graph)
}
