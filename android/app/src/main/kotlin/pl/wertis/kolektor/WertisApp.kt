package pl.wertis.kolektor

import android.app.Application
import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import pl.wertis.kolektor.core.cache.CardsRepository
import pl.wertis.kolektor.core.net.DeviceEventBody
import pl.wertis.kolektor.data.AktualizacjaRepository
import pl.wertis.kolektor.data.TelemetryRepository
import pl.wertis.kolektor.data.WezwanieRepository
import pl.wertis.kolektor.data.LocationsRepository
import pl.wertis.kolektor.data.MagazynyRepository
import pl.wertis.kolektor.data.ProblemsRepository
import pl.wertis.kolektor.data.QueueRepository
import pl.wertis.kolektor.core.net.DziennikCiszy
import pl.wertis.kolektor.core.net.LicznikCzasow
import pl.wertis.kolektor.data.wyslijPrzerwy
import pl.wertis.kolektor.data.RecentStore
import pl.wertis.kolektor.data.SessionRepository
import pl.wertis.kolektor.data.SetupRepository
import pl.wertis.kolektor.data.SettingsRepository
import pl.wertis.kolektor.data.LogoRepository
import pl.wertis.kolektor.data.ZdjeciaRepository
import pl.wertis.kolektor.device.BatteryAssist
import pl.wertis.kolektor.device.ConnectivityMonitor
import pl.wertis.kolektor.device.Feedback
import pl.wertis.kolektor.device.MotionMonitor
import pl.wertis.kolektor.device.Syrena
import pl.wertis.kolektor.nav.AppNavState
import pl.wertis.kolektor.net.ApiClient
import pl.wertis.kolektor.net.ApiService
import pl.wertis.kolektor.offline.ApiOpReporter
import pl.wertis.kolektor.offline.ApiOpSender
import pl.wertis.kolektor.offline.FileOpStorage
import pl.wertis.kolektor.offline.wireOfflineFlush
import pl.wertis.kolektor.core.offline.OfflineQueue
import pl.wertis.kolektor.scan.ScannerManager
import pl.wertis.kolektor.ui.chrome.UiEffects
import pl.wertis.kolektor.ui.delivery.zapomnijLogo
import pl.wertis.kolektor.ui.product.zapomnijMiniature

/* ── Kompozycja aplikacji — ręczny service locator (bez DI frameworka) ──────
   ~10 singletonów budowanych w jednym miejscu i podawanych ekranom wprost,
   jako `graph: AppGraph`. Koin ani Hilt nie kupiłyby tu niczego poza
   adnotacjami: graf jest płaski, powstaje raz i nie ma wariantów do podmiany.

   VIEWMODELI NIE MA — i to jest dług, nie wzorzec. Do teraz stało tu zdanie
   o „viewModelFactory helper", którego w repo nigdy nie było: komentarz opisał
   architekturę, której nikt nie napisał, i przetrwał w tej roli kilkadziesiąt
   wydań. Stan ekranu siedzi w `remember` wewnątrz composable'ów, więc reguła,
   która tam zabłądzi, jest niesprawdzalna NIGDZIE — `:app` nie ma testów i nie
   kompiluje się poza CI.

   Granica jest więc inna niż zwykle i obowiązuje przy każdym nowym ekranie:
   reguła, która zasługuje na test, wraca do `:core` jako czysta funkcja. Tak
   stoją `LineDisplay`, `SkanKosza`, `NadanieEan`, `IloscOdlozenia`
   i `PamiecRozjazdu` — ekran zostaje z rysowaniem i stanem, nie z decyzjami. */

class AppGraph(context: Context) {
    val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    val settings = SettingsRepository(context)
    val recent = RecentStore(context)

    /* Tożsamość rozstrzyga serwer na podstawie skanu badge'a (plan §7).
       Repozytorium powstaje PRZED klientem HTTP, bo klient musi umieć doczytać
       z niego token; `api` jedzie w drugą stronę jako lambda.

       TYPY SĄ TU JAWNE I MUSZĄ TAKIE ZOSTAĆ. Zależność jest cykliczna
       (session → api → apiClient → session) i wykonanie rozplątuje ją leniwie,
       ale WNIOSKOWANIE typów tego nie potrafi: kompilator kończy na
       „Type checking has run into a recursive problem". Adnotacja przecina
       cykl, bo typ `api` jest znany bez zaglądania do `apiClient`. */
    val session: SessionRepository = SessionRepository({ api }, appScope, context)

    /* Czasy odpowiedzi per ekran i trasa (0.482.0). Licznik powstaje PRZED
       klientem HTTP, bo klient do niego pisze; wysyłkę prowadzi telemetria. */
    val czasy = LicznikCzasow()

    val apiClient: ApiClient = ApiClient(
        currentUser = { session.currentUser },
        sessionToken = { session.token },
        deviceId = settings.deviceId,
        initialBaseUrl = settings.current.serverUrl,
        cacheDir = context.cacheDir,
        czasy = czasy,
        // `nav` powstaje niżej; żądanie sprzed jego narodzin dostaje „?"
        ekran = { runCatching { nav.screen.value.name }.getOrNull() ?: "?" },
    )
    val api: ApiService get() = apiClient.service

    val connectivity = ConnectivityMonitor(context)
    /* Ostatnie znane odpowiedzi odczytów — ekran rysuje je od razu, a jego
       zwykłe odpytywanie dociąga świeże. Tylko pamięć, czyszczone przy
       zmianie serwera. */
    val cards = CardsRepository()
    /* Przerwa w łączności jedzie do dziennika serwera PO swoim końcu (0.326.0).
       Wysyłka stoi tutaj, a nie w repozytorium kolejki, bo składa się z rzeczy
       rozrzuconych po grafie: adresu serwera z ustawień, drogi sieciowej
       z monitora i przełącznika, którym da się to wyłączyć. Kolejka ma wiedzieć
       tylko tyle, że przerwa się właśnie domknęła. */
    /* Dziennik powstaje TUTAJ, a nie w środku repozytorium kolejki: czyta go
       ekran diagnostyki, a wysyłka niżej musi mieć go pod ręką bez sięgania
       do repozytorium, które właśnie się buduje. */
    val dziennikCiszy = DziennikCiszy()
    val queueRepo = QueueRepository(
        api, appScope, dziennikCiszy,
        poPrzerwie = {
            if (settings.current.logSieci) {
                appScope.launch {
                    wyslijPrzerwy(
                        dziennikCiszy, api,
                        connectivity.opisDrogi(), settings.current.serverUrl,
                    )
                }
            }
        },
    )
    val locationsRepo = LocationsRepository(context, api)
    val magazynyRepo = MagazynyRepository(context, api)
    val problemsRepo = ProblemsRepository(api, appScope)
    val zdjeciaRepo = ZdjeciaRepository(context, api, appScope, poZmianie = ::zapomnijMiniature)
    val logoRepo = LogoRepository(context, api, appScope, poZmianie = ::zapomnijLogo)
    /* Bierze `apiClient`, a nie `api`: pobranie APK musi iść tą samą drogą co
       reszta wywołań, żeby złapać podmianę adresu serwera z ustawień. */
    val aktualizacja = AktualizacjaRepository(context, apiClient)

    val effects = UiEffects(appScope)
    val nav = AppNavState(recent)
    val feedback = Feedback(context)

    val offlineQueue = OfflineQueue(
        storage = FileOpStorage(context),
        sender = ApiOpSender(api),
        isOnline = { connectivity.isOnline },
        onRejected = { _, msg -> effects.toast("Operacja z bufora odrzucona: $msg") },
        /* Toast znika razem z ekranem, a urządzenie potrafi zginąć — dlatego
           odrzucona operacja idzie TAKŻE na serwer, do śladu, który przeżyje
           kolektor. */
        reporter = ApiOpReporter(api),
    )

    /* Kreator kont — jedyna droga do założenia pierwszego konta bez terminala. */
    val setup = SetupRepository({ api }, session)

    val telemetry = TelemetryRepository(api, appScope)

    /* Szukanie zgubionego kolektora. Pyta z sesji, bo lista `BEZ_SESJI` na
       serwerze jest zamknięta — wylogowany kolektor nie zadzwoni i panel
       mówi to wprost przy jego wierszu. */
    val wezwanie = WezwanieRepository(
        api, appScope, Syrena(context),
        zalogowany = { session.token != null },
        deviceId = settings.deviceId,
    )

    val scanner = ScannerManager(context)

    val motion = MotionMonitor(
        context,
        dropLogEnabled = { settings.current.dropLog },
        onDrop = { fallMs ->
            appScope.launch {
                runCatching { api.deviceEvent(DeviceEventBody(type = "device_drop", magnitude = fallMs.toDouble())) }
            }
        },
    )

    val batteryAssist = BatteryAssist(
        context,
        enabled = { settings.current.batteryAssist },
        onLowBattery = { pct ->
            appScope.launch {
                offlineQueue.flush() // wypchnij bufor, zanim bateria padnie / hot-swap
                // sygnał czuty w kieszeni — toast nie dociera do człowieka na drabinie
                feedback.alarmBaterii()
                effects.toast("Niska bateria ($pct%) — wymień na zapasową")
                runCatching { api.deviceEvent(DeviceEventBody(type = "battery_low", level = pct.toDouble())) }
            }
        },
    )

    init {
        /* Przeskok między punktami dostępowymi w hali zostawia w puli OkHttp
           gniazda do poprzedniego AP — z pozoru żywe, w praktyce nieme.
           Bez tego magazynier ratował się rozłączeniem i połączeniem Wi-Fi. */
        connectivity.onZmianaSieci = { apiClient.zerwijPolaczenia() }
        wireOfflineFlush(context, offlineQueue, connectivity, appScope)
        // nierozwiązane wyjątki od razu przy starcie (D8) — inaczej nikt ich nie ruszy
        problemsRepo.refresh()
        // reguła rozpoznawania kodu lokalizacji należy do serwera; do czasu jej
        // pobrania skaner pracuje ostrożnie (tylko prefiks LOC:), więc pierwszy
        // skan po starcie nie może na nią czekać
        appScope.launch { locationsRepo.get() }
        // blokada jest stanem serwera — pytamy o nią przy starcie, a nie
        // liczymy drugiego zegara po stronie kolektora
        session.refresh()
        // ślad po pobieraniu przerwanym w poprzednim uruchomieniu
        aktualizacja.sprzatnij()
        // w zasięgu aplikacji, nie ekranu — powód w `WezwanieRepository`
        wezwanie.start()
        telemetry.wysylajCzasy(czasy)
        // zmiana adresu serwera w Ustawieniach działa od ręki
        appScope.launch {
            settings.settings.collect { apiClient.setBaseUrl(it.serverUrl) }
        }
    }
}

class WertisApp : Application() {
    lateinit var graph: AppGraph
        private set

    override fun onCreate() {
        super.onCreate()
        graph = AppGraph(this)
    }
}

val Context.appGraph: AppGraph get() = (applicationContext as WertisApp).graph
