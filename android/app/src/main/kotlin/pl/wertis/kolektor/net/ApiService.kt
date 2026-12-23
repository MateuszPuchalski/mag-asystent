package pl.wertis.kolektor.net

import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import pl.wertis.kolektor.core.net.AktualizacjaResponse
import pl.wertis.kolektor.core.net.KorektaBody
import pl.wertis.kolektor.core.net.KorektaResponse
import pl.wertis.kolektor.core.net.ZakonczBody
import pl.wertis.kolektor.core.net.CofniecieOdlozeniaResponse
import pl.wertis.kolektor.core.net.OtwarcieResponse
import pl.wertis.kolektor.core.net.WycofanieResponse
import pl.wertis.kolektor.core.net.ZmianaPolkiBody
import pl.wertis.kolektor.core.net.ZmianaPolkiResponse
import pl.wertis.kolektor.core.net.KoszResponse
import pl.wertis.kolektor.core.net.OtworzPrzyjecieBody
import pl.wertis.kolektor.core.net.PrzyjeciaResponse
import pl.wertis.kolektor.core.net.KoszSkan
import pl.wertis.kolektor.core.net.KoszeResponse
import pl.wertis.kolektor.core.net.OdlozKoszBody
import pl.wertis.kolektor.core.net.OdlozKoszResponse
import pl.wertis.kolektor.core.net.PominKoszBody
import pl.wertis.kolektor.core.net.LoginBody
import pl.wertis.kolektor.core.net.OdpowiedzBody
import pl.wertis.kolektor.core.net.ZakonczenieDostawy
import pl.wertis.kolektor.core.net.CreateUserBody
import pl.wertis.kolektor.core.net.CreateUserResponse
import pl.wertis.kolektor.core.net.MagazynyResponse
import pl.wertis.kolektor.core.net.WidocznoscRequest
import pl.wertis.kolektor.core.net.DeviceEventBody
import pl.wertis.kolektor.core.net.EanConflictsResponse
import pl.wertis.kolektor.core.net.HealthResponse
import pl.wertis.kolektor.core.net.HistoryResponse
import pl.wertis.kolektor.core.net.LoginResponse
import pl.wertis.kolektor.core.net.MeResponse
import pl.wertis.kolektor.core.net.LocationProductsResponse
import pl.wertis.kolektor.core.net.LocationsInfo
import pl.wertis.kolektor.core.net.MeldunekOdrzuconych
import pl.wertis.kolektor.core.net.MeldunekPrzyjety
import pl.wertis.kolektor.core.net.OkResponse
import pl.wertis.kolektor.core.net.ProblemsResponse
import pl.wertis.kolektor.core.net.PrzesylkaBody
import pl.wertis.kolektor.core.net.ProductCard
import pl.wertis.kolektor.core.net.PrzesuniecieBody
import pl.wertis.kolektor.core.net.PrzesuniecieResponse
import pl.wertis.kolektor.core.net.RaiseProblemBody
import pl.wertis.kolektor.core.net.RaiseProblemResponse
import pl.wertis.kolektor.core.net.ResolveProblemBody
import pl.wertis.kolektor.core.net.DeliveryDocumentsResponse
import pl.wertis.kolektor.core.net.DeliveryView
import pl.wertis.kolektor.core.net.OpenDeliveryResponse
import pl.wertis.kolektor.core.net.PutawayLineBody
import pl.wertis.kolektor.core.net.PutawayLineResponse
import pl.wertis.kolektor.core.net.ScanBody
import pl.wertis.kolektor.core.net.ScanResolution
import pl.wertis.kolektor.core.net.QueueIdResponse
import pl.wertis.kolektor.core.net.QueueResponse
import pl.wertis.kolektor.core.net.ScanResult
import pl.wertis.kolektor.core.net.SearchResponse
import pl.wertis.kolektor.core.net.SetEanBody
import pl.wertis.kolektor.core.net.SetLocationBody
import pl.wertis.kolektor.core.net.SetupResponse
import pl.wertis.kolektor.core.net.ZdjecieWstepneBody
import pl.wertis.kolektor.core.net.ZdjecieWstepneResponse
import pl.wertis.kolektor.core.net.ZdjecieZapisBody
import pl.wertis.kolektor.core.net.ZdjecieZapisResponse
import pl.wertis.kolektor.core.net.KartonyResponse
import pl.wertis.kolektor.core.net.AnulowanieKartonu
import pl.wertis.kolektor.core.net.DodajDoKartonuBody
import pl.wertis.kolektor.core.net.DodanieDoKartonu
import pl.wertis.kolektor.core.net.IloscKartonuBody
import pl.wertis.kolektor.core.net.ListaBezWymiarow
import pl.wertis.kolektor.core.net.PomiarBody
import pl.wertis.kolektor.core.net.WymiaryTowaru
import pl.wertis.kolektor.core.net.ZapisPomiaruResponse
import pl.wertis.kolektor.core.wymiary.WYMIARY_NA_STRONIE
import okhttp3.ResponseBody
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query
import retrofit2.http.Streaming

/* ── Klient REST — lustro web/src/lib/api.ts ────────────────────────────────
   Nagłówek x-user dokleja UserHeaderInterceptor; parametr asUser nadpisuje go
   dla operacji odtwarzanych z bufora offline (autor z chwili zbuforowania).  */

/** POST bez ciała: puste body BEZ content-type (Fastify odrzuca puste JSON). */
val EMPTY_BODY: RequestBody = ByteArray(0).toRequestBody(null)

interface ApiService {
    /**
     * @param manual `1` gdy kod wpisano z ręki, nie zeskanowano — udział wpisów
     *   ręcznych per regał to darmowy raport jakości etykiet (plan §10).
     */
    @GET("api/products/scan/{code}")
    suspend fun scan(
        @Path("code") code: String,
        @Query("manual") manual: String? = null,
        @Query("screen") screen: String? = null,
    ): ScanResult

    @GET("api/products/search")
    suspend fun search(@Query("q") q: String): SearchResponse

    @GET("api/products/{id}")
    suspend fun product(@Path("id") id: Long): ProductCard

    @GET("api/products/{id}/history")
    suspend fun history(@Path("id") id: Long): HistoryResponse

    /**
     * Zdjęcie kartoteki — BAJTY, nie JSON, i jedyna trasa w tym pliku zwracająca
     * `Response<…>`. Status musi być widoczny wołającemu: 304 znaczy „to, co
     * masz w cache, jest aktualne", a `apiCall` zamieniłoby go w wyjątek
     * dokładnie tak samo jak 500 — czyli kolektor pobierałby obraz od nowa
     * przy każdym wejściu na kartę.
     */
    @Streaming
    @GET("api/products/{id}/zdjecie")
    suspend fun zdjecie(
        @Path("id") id: Long,
        @Header("If-None-Match") etag: String? = null,
    ): Response<ResponseBody>

    /* ── Dodanie zdjęcia kartoteki (0.88.0) ─────────────────────────────────
       Dwa kroki: `wstepne` robi podgląd, `zapiszZdjecie` zatwierdza. Trzeci
       wywołanie kasuje porzucony podgląd, żeby nie czekał na wygaśnięcie. */

    @POST("api/products/{id}/zdjecie/wstepne")
    suspend fun zdjecieWstepne(
        @Path("id") id: Long,
        @Body body: ZdjecieWstepneBody,
    ): ZdjecieWstepneResponse

    @POST("api/products/{id}/zdjecie")
    suspend fun zapiszZdjecie(
        @Path("id") id: Long,
        @Body body: ZdjecieZapisBody,
    ): ZdjecieZapisResponse

    @DELETE("api/products/{id}/zdjecie/wstepne/{podgladId}")
    suspend fun porzucPodgladZdjecia(
        @Path("id") id: Long,
        @Path("podgladId") podgladId: String,
    ): OkResponse

    /** Logo dostawcy (0.56.0) — ten sam kontrakt co zdjęcie: strumień + ETag. */
    @Streaming
    @GET("api/dostawcy/{khId}/logo")
    suspend fun logoDostawcy(
        @Path("khId") khId: Long,
        @Header("If-None-Match") etag: String? = null,
    ): Response<ResponseBody>

    @POST("api/products/{id}/location")
    suspend fun setLocation(
        @Path("id") id: Long,
        @Body body: SetLocationBody,
        @Header("x-user") asUser: String? = null,
        /** Konto autora dla operacji z bufora — patrz `ApiOpSender`. */
        @Header("x-buffered-user") bufferedUser: String? = null,
    ): QueueIdResponse

    /**
     * Nadanie kodu kreskowego kartotece (0.37.0).
     *
     * BEZ BUFORA OFFLINE — świadomie, tak jak przesunięcie stanu. Bufor istnieje
     * dla pracy w rytmie przy regale, w martwych strefach Wi-Fi. Nadanie kodu
     * jest czynnością rzadką i rozstrzygającą o danych WSPÓLNYCH: pytanie „czy
     * ten kod nie należy już do innej kartoteki" musi paść, gdy człowiek jeszcze
     * stoi przy półce i może odpowiedzieć, a nie godzinę później przy
     * odbuforowaniu.
     */
    @POST("api/products/{id}/ean")
    suspend fun setEan(
        @Path("id") id: Long,
        @Body body: SetEanBody,
    ): QueueIdResponse

    /**
     * Meldunek o operacjach, których kolektor NIE ZDOŁAŁ wykonać.
     *
     * Bufor offline żyje w pliku na urządzeniu — a urządzenie zginie albo
     * zostanie zresetowane. Bez tego wywołania operacja odrzucona przez serwer
     * znikała razem z plikiem i nikt nie umiał powiedzieć magazynierowi, co się
     * stało z jego skanem.
     */
    @POST("api/events/kolektor")
    suspend fun meldujOdrzucone(@Body body: MeldunekOdrzuconych): MeldunekPrzyjety

    @GET("api/locations")
    suspend fun locations(): LocationsInfo

    @GET("api/locations/{code}/products")
    suspend fun locationProducts(@Path("code") code: String): LocationProductsResponse

    @POST("api/device/event")
    suspend fun deviceEvent(@Body body: DeviceEventBody): OkResponse

    @GET("api/queue")
    suspend fun queue(): QueueResponse

    @POST("api/queue/{id}/retry")
    suspend fun retry(@Path("id") id: Long, @Body body: RequestBody = EMPTY_BODY): OkResponse

    @POST("api/queue/{id}/cancel")
    suspend fun cancel(@Path("id") id: Long, @Body body: RequestBody = EMPTY_BODY): OkResponse

    /**
     * Przesunięcie stanu między magazynami — jedyne miejsce, w którym powstaje
     * dokument MM. Bez bufora offline: patrz `PrzesuniecieSheet`.
     */
    @POST("api/przesuniecie")
    suspend fun przesun(@Body body: PrzesuniecieBody): PrzesuniecieResponse

    /* ── Rozkładanie faktur zakupu (dokument = jednostka pracy) ────────── */

    @GET("api/delivery/documents")
    suspend fun deliveryDocuments(): DeliveryDocumentsResponse

    @POST("api/delivery/documents/{dokId}/open")
    suspend fun openDelivery(@Path("dokId") dokId: Long): OpenDeliveryResponse

    @GET("api/delivery/{id}")
    suspend fun delivery(@Path("id") id: Long): DeliveryView

    /** Skan towaru → linia / kolizja EAN / spoza dokumentu / nieznany. */
    @POST("api/delivery/{id}/scan")
    suspend fun deliveryScan(@Path("id") id: Long, @Body body: ScanBody): ScanResolution

    /** Odłożenie linii — skan lokalizacji obowiązkowy, bez MM. */
    @POST("api/delivery/{id}/lines/{lineId}/putaway")
    suspend fun deliveryPutaway(
        @Path("id") id: Long,
        @Path("lineId") lineId: Long,
        @Body body: PutawayLineBody,
        @Header("x-user") asUser: String? = null,
        /** Konto autora dla operacji z bufora — patrz `ApiOpSender`. */
        @Header("x-buffered-user") bufferedUser: String? = null,
    ): PutawayLineResponse


    /** Korekta ilości odłożonej — wartość bezwzględna, wyłącznie przed zamknięciem. */
    @POST("api/delivery/{id}/lines/{lineId}/korekta")
    suspend fun deliveryKorekta(
        @Path("id") id: Long,
        @Path("lineId") lineId: Long,
        @Body body: KorektaBody,
    ): KorektaResponse

    /* Drogi powrotu z pomyłki. Trzy z nich są BEZ CIAŁA i dlatego niosą
       `EMPTY_BODY`: pusty JSON z typem treści to `FST_ERR_CTP_EMPTY_JSON_BODY`,
       czyli gołe „Bad Request" na ekranie (reguła klienta HTTP w CLAUDE.md). */

    /** Cofnij ostatnie odłożenie pozycji; otwiera dostawę, jeśli je domknęło. */
    @POST("api/delivery/{id}/lines/{lineId}/cofnij")
    suspend fun deliveryCofnij(
        @Path("id") id: Long,
        @Path("lineId") lineId: Long,
        @Body body: RequestBody = EMPTY_BODY,
    ): CofniecieOdlozeniaResponse

    /** Przenieś adres ostatniego odłożenia na właściwą półkę. */
    @POST("api/delivery/{id}/lines/{lineId}/polka")
    suspend fun deliveryZmienPolke(
        @Path("id") id: Long,
        @Path("lineId") lineId: Long,
        @Body body: ZmianaPolkiBody,
    ): ZmianaPolkiResponse

    /** Otwórz zamkniętą dostawę z powrotem — w dniu zamknięcia. */
    @POST("api/delivery/{id}/otworz-ponownie")
    suspend fun deliveryOtworzPonownie(
        @Path("id") id: Long,
        @Body body: RequestBody = EMPTY_BODY,
    ): OtwarcieResponse

    /** Wycofaj własne, nierozstrzygnięte zgłoszenie. */
    @POST("api/problems/{id}/wycofaj")
    suspend fun wycofajZgloszenie(
        @Path("id") id: Long,
        @Body body: RequestBody = EMPTY_BODY,
    ): WycofanieResponse

    /** Odpowiedź na notatkę biura — jedyna droga zdjęcia blokady z dostawy. */
    @POST("api/delivery/notatki/{noteId}/odpowiedz")
    suspend fun deliveryOdpowiedzNotatka(
        @Path("noteId") noteId: Long,
        @Body body: OdpowiedzBody,
    ): OkResponse

    /** Co powstanie przy zakończeniu dostawy — czysty odczyt, bez zapisu. */
    @GET("api/delivery/{id}/zakonczenie")
    suspend fun deliveryZakonczenie(@Path("id") id: Long): ZakonczenieDostawy

    /** Zakończenie dostawy: braki → wyjątki „zła ilość", nietknięte → pominięte. */
    @POST("api/delivery/{id}/zakoncz")
    suspend fun deliveryZakoncz(@Path("id") id: Long, @Body body: ZakonczBody): ZakonczenieDostawy

    /* ── Faza 2: wyjątki (D8) ────────────────────────────────────────────── */

    /** Lista pytana przy starcie — wyjątek bez ekranu przestaje istnieć. */
    // ── Kosze zwrotowe (Etap 3): rozkładanie zwrotów z kosza ─────────────
    @GET("api/kosze")
    suspend fun kosze(): KoszeResponse

    @GET("api/kosze/{id}")
    suspend fun kosz(@Path("id") id: Long): KoszResponse

    @POST("api/kosze/{id}/skan")
    suspend fun koszSkan(@Path("id") id: Long, @Body body: ScanBody): KoszSkan

    @POST("api/kosze/pozycje/{id}/odloz")
    suspend fun koszOdloz(@Path("id") id: Long, @Body body: OdlozKoszBody): OdlozKoszResponse

    @POST("api/kosze/pozycje/{id}/pomin")
    suspend fun koszPomin(@Path("id") id: Long, @Body body: PominKoszBody): OdlozKoszResponse

    @POST("api/kosze/pozycje/{id}/pozniej")
    suspend fun koszPozniej(@Path("id") id: Long, @Body body: RequestBody = EMPTY_BODY): KoszResponse

    @POST("api/kosze/pozycje/{id}/cofnij")
    suspend fun koszCofnijPozycje(@Path("id") id: Long, @Body body: RequestBody = EMPTY_BODY): KoszResponse

    @POST("api/kosze/{id}/cofnij-zakonczenie")
    suspend fun koszCofnijZakonczenie(@Path("id") id: Long, @Body body: RequestBody = EMPTY_BODY): KoszResponse

    @POST("api/kosze/{id}/zakoncz")
    suspend fun koszZakoncz(@Path("id") id: Long, @Body body: RequestBody = EMPTY_BODY): KoszResponse

    /* ── KARTON: rozkładanie od zera (0.122.0) ───────────────────────────
       Tylko ZBIERANIE zawartości. Rozkładanie zatwierdzonego kartonu idzie
       trasami `api/kosze/…` wyżej — to jest ta sama praca i ten sam ekran.
       Gwiazdki w tej ścieżce NIE MA celowo: komentarze Kotlina się zagnieżdżają,
       więc `/` z gwiazdką otwiera tu kolejny poziom i zjada resztę pliku. */
    @GET("api/kartony")
    suspend fun kartony(): KartonyResponse

    @POST("api/kartony")
    suspend fun kartonNowy(@Body body: RequestBody = EMPTY_BODY): KoszResponse

    @POST("api/kartony/{id}/pozycje")
    suspend fun kartonDodaj(@Path("id") id: Long, @Body body: DodajDoKartonuBody): DodanieDoKartonu

    @POST("api/kartony/pozycje/{id}/ilosc")
    suspend fun kartonIlosc(@Path("id") id: Long, @Body body: IloscKartonuBody): OkResponse

    @DELETE("api/kartony/pozycje/{id}")
    suspend fun kartonUsun(@Path("id") id: Long): OkResponse

    @POST("api/kartony/{id}/zatwierdz")
    suspend fun kartonZatwierdz(@Path("id") id: Long, @Body body: RequestBody = EMPTY_BODY): KoszResponse

    /** Anulowanie pudła; `usuniety` mówi, czy pusty karton zniknął z bazy. */
    @POST("api/kartony/{id}/anuluj")
    suspend fun kartonAnuluj(@Path("id") id: Long, @Body body: RequestBody = EMPTY_BODY): AnulowanieKartonu

    // ── Przyjęcia na regał zwrotów: kosze z dokumentu MM (0.75.0) ─────────
    @GET("api/przyjecia")
    suspend fun przyjecia(): PrzyjeciaResponse

    /** Otwarcie kosza NUMEREM Z KARTKI — id nie ma na kartce, numer ma. */
    @POST("api/przyjecia/otworz")
    suspend fun przyjecieOtworz(@Body body: OtworzPrzyjecieBody): KoszResponse

    @POST("api/przyjecia/{dokId}/poza-aplikacja")
    suspend fun przyjeciePozaAplikacja(
        @Path("dokId") dokId: Long,
        @Body body: RequestBody = EMPTY_BODY,
    ): PrzyjeciaResponse

    @GET("api/problems/unresolved")
    suspend fun unresolvedProblems(): ProblemsResponse

    /* Druga połowa pętli (0.357.0): co biuro postanowiło z tym, co hala
       zgłosiła. Bez tego zgłoszenie po zamknięciu znikało bez słowa. */
    @GET("api/problems/rozstrzygniete")
    suspend fun rozstrzygnieteProblems(@Query("dni") dni: Int = 7): ProblemsResponse

    @POST("api/problems/{id}/resolve")
    suspend fun resolveProblem(@Path("id") id: Long, @Body body: ResolveProblemBody): OkResponse

    @POST("api/delivery/{id}/problems")
    suspend fun raiseProblem(@Path("id") id: Long, @Body body: RaiseProblemBody): RaiseProblemResponse

    /** Numer przesyłki i protokół kuriera — dotyczą paczki, nie pojedynczego towaru. */
    @POST("api/delivery/{id}/przesylka")
    suspend fun zapiszPrzesylke(@Path("id") id: Long, @Body body: PrzesylkaBody): OkResponse

    @GET("api/ean-conflicts")
    suspend fun eanConflicts(): EanConflictsResponse

    /* ── Tożsamość: login i hasło (plan §7) ────────────────────────────────
       Token sesji dokleja `IdentityHeaderInterceptor`, więc trasy poniżej go
       nie przyjmują — jedno miejsce, w którym żyje nagłówek.                */

    @POST("api/auth/login")
    suspend fun authLogin(@Body body: LoginBody): LoginResponse

    @GET("api/auth/me")
    suspend fun authMe(): MeResponse

    @POST("api/auth/logout")
    suspend fun authLogout(@Body body: RequestBody = EMPTY_BODY): OkResponse


    /* ── Zakładanie kont z kolektora ──────────────────────────────────────
       Pierwsze konto przechodzi bez sesji, ale TYLKO przy pustej bazie;
       każde następne wymaga nagłówka `x-session` biura.                    */

    @GET("api/setup")
    suspend fun setupPotrzebny(): SetupResponse

    @POST("api/users")
    suspend fun createUser(@Body body: CreateUserBody): CreateUserResponse

    /* ── Widoczność magazynów ─────────────────────────────────────────────
       Ustawienie GLOBALNE: zapis przestawia je wszystkim kolektorom naraz,
       więc wymaga konta biura. Odczyt wystarczy zwykłą sesją — lista
       magazynów firmy nie jest tajemnicą, w odróżnieniu od listy kont.     */

    /** Wersja serwera do paska na dole ekranu. Nie wymaga sesji. */
    @GET("api/health")
    suspend fun health(): HealthResponse

    /* ── Aktualizacja kolektora z serwera (0.52.0) ────────────────────────
       Obie trasy działają BEZ SESJI, bo pytanie pada przy otwarciu aplikacji
       — także wtedy, gdy nikt nie jest zalogowany. Muszą iść przez Retrofit,
       a nie przez własne wywołanie OkHttp: adres serwera podmienia dopiero
       `HostSelectionInterceptor`, a bazowy URL Retrofita jest atrapą.      */

    /** Co serwer ma do zainstalowania. `wersja: null` = nic. */
    @GET("api/aktualizacja")
    suspend fun aktualizacja(): AktualizacjaResponse

    /**
     * Sam plik APK — kilkanaście megabajtów, więc WYŁĄCZNIE strumieniem.
     *
     * `Response<…>` jak przy zdjęciu: wołający musi widzieć kod odpowiedzi,
     * a ciało czyta się kawałkami. `body().bytes()` wciągnęłoby całe APK do
     * pamięci kolektora naraz.
     */
    @Streaming
    @GET("api/aktualizacja/apk")
    suspend fun apk(): Response<ResponseBody>

    // Zadania z panelu obsługi klienta trafiają wprost na kolektor.
    @GET("api/zadania-terenowe")
    suspend fun zadaniaTerenowe(@Query("moje") moje: String = "1"): pl.wertis.kolektor.core.net.ZadaniaTerenoweResponse

    @POST("api/zadania-terenowe/{id}/wez")
    suspend fun zadanieTerenoweWez(@Path("id") id: Long, @Body body: RequestBody = EMPTY_BODY): pl.wertis.kolektor.core.net.ZadanieTerenoweResponse

    @POST("api/zadania-terenowe/{id}/wykonaj")
    suspend fun zadanieTerenoweWykonaj(@Path("id") id: Long, @Body body: pl.wertis.kolektor.core.net.WynikZadaniaBody): pl.wertis.kolektor.core.net.ZadanieTerenoweResponse

    @POST("api/zadania-terenowe/{id}/zalacznik")
    suspend fun zadanieTerenoweZalacznik(@Path("id") id: Long, @Body body: pl.wertis.kolektor.core.net.ZalacznikZadaniaBody): pl.wertis.kolektor.core.net.ZadanieTerenoweResponse

    @POST("api/zadania-terenowe/{id}/odeslij")
    suspend fun zadanieTerenoweOdeslij(@Path("id") id: Long, @Body body: pl.wertis.kolektor.core.net.OdeslijZadanieBody): pl.wertis.kolektor.core.net.ZadanieTerenoweResponse

    /* Oddanie idzie BEZ CIAŁA, więc z `EMPTY_BODY` — żądanie bez treści nie ma
       prawa deklarować typu treści (ta sama reguła co przy `wez`). */
    @POST("api/zadania-terenowe/{id}/oddaj")
    suspend fun zadanieTerenoweOddaj(@Path("id") id: Long, @Body body: RequestBody = EMPTY_BODY): pl.wertis.kolektor.core.net.ZadanieTerenoweResponse

    /* Zgłoszenie uwagi pracownika z dowolnego ekranu. Bez bufora offline:
       ciało ze zdjęciami waży megabajty, a bufor plikowy niesie meldunki.
       Arkusz trzyma tekst i zdjęcia, dopóki serwer nie przyjmie. */
    @POST("api/zgloszenia")
    suspend fun zglosUwage(@Body body: pl.wertis.kolektor.core.net.ZgloszenieBody): pl.wertis.kolektor.core.net.ZgloszenieResponse

    @GET("api/magazyny")
    suspend fun listMagazyny(): MagazynyResponse

    @POST("api/magazyny/widocznosc")
    suspend fun setWidocznoscMagazynow(@Body body: WidocznoscRequest): MagazynyResponse

    /* ── Szukanie zgubionego kolektora ────────────────────────────────────
       Oba zapisy BEZ CIAŁA, więc z `EMPTY_BODY` — żądanie bez treści nie ma
       prawa deklarować typu treści. Identyfikator urządzenia to UUID, więc
       w ścieżce jedzie bez kodowania. */
    @GET("api/kolektory")
    suspend fun kolektory(): pl.wertis.kolektor.core.net.KolektoryResponse

    @POST("api/kolektory/{deviceId}/wezwij")
    suspend fun wezwijKolektor(
        @Path("deviceId") deviceId: String,
        @Body body: RequestBody = EMPTY_BODY,
    ): pl.wertis.kolektor.core.net.WezwijResponse

    /** Koniec szukania — z listy (odwołanie) albo z samego kolektora (ZNALAZŁEM). */
    @POST("api/kolektory/{deviceId}/odwolaj")
    suspend fun zakonczSzukanie(
        @Path("deviceId") deviceId: String,
        @Body body: RequestBody = EMPTY_BODY,
    ): pl.wertis.kolektor.core.net.KoniecSzukaniaResponse

    /** Czy ktoś szuka TEGO kolektora — serwer zna go po nagłówku `x-device`. */
    @GET("api/kolektor/wezwanie")
    suspend fun mojeWezwanie(): pl.wertis.kolektor.core.net.WezwanieResponse

    /* ── Liczenie cykliczne ───────────────────────────────────────────────
       Zapis idzie najpierw wprost, bo odpowiedź decyduje, co dalej: zgadza
       się, policz jeszcze raz albo różnica dla biura. Dopiero awaria sieci
       odkłada wynik do bufora, z chwilą liczenia (`ui/liczenie/ZapisLiczenia.kt`). */
    /** Towary na regale, bez stanów. Retrofit sam koduje kod regału w ścieżce. */
    @GET("api/liczenie/regal/{kod}")
    suspend fun listaRegalu(@Path("kod") kod: String): pl.wertis.kolektor.core.net.ListaRegalu

    /** Co już policzone: regały i półki, bez ilości. Czysty odczyt. */
    @GET("api/liczenie/postep")
    suspend fun postepLiczenia(): pl.wertis.kolektor.core.net.PostepLiczenia

    /** Towar do liczenia bez regału: adresy do obejścia, bez stanu. */
    @GET("api/liczenie/towar/{twId}")
    suspend fun towarDoLiczenia(@Path("twId") twId: Long): pl.wertis.kolektor.core.net.TowarDoLiczenia

    @POST("api/liczenie")
    suspend fun zapiszLiczenie(
        @Body body: pl.wertis.kolektor.core.net.LiczenieBody,
        @Header("x-user") asUser: String? = null,
        /** Konto autora dla wyniku z bufora — patrz `ApiOpSender`. */
        @Header("x-buffered-user") bufferedUser: String? = null,
    ): pl.wertis.kolektor.core.net.WynikLiczenia

    /** Cofnięcie własnej, świeżej liczby. Bez bufora: kto cofa, ten jest w sieci teraz. */
    @POST("api/liczenie/cofnij")
    suspend fun cofnijLiczenie(
        @Body body: pl.wertis.kolektor.core.net.CofnijLiczenieBody,
    ): pl.wertis.kolektor.core.net.CofniecieLiczenia

    /** Czy policzyć towar przy okazji odłożenia na ten adres. Czysty odczyt. */
    @GET("api/liczenie/przy-okazji")
    suspend fun przyOkazji(
        @Query("twId") twId: Long,
        @Query("lokalizacja") lokalizacja: String,
    ): pl.wertis.kolektor.core.net.PrzyOkazjiOdp

    /* ── Wagi i wymiary kartotek ──────────────────────────────────────────
       Lista prosi o porządek obchodu regałów: magazynier idzie alejką,
       a nie po rankingu sprzedaży, który ma biuro.

       Zapis BEZ BUFORA OFFLINE, tak jak nadanie kodu. Pomiar jest czynnością
       rzadką, a odmowa serwera (netto ponad brutto, zła jednostka) ma paść,
       gdy towar jeszcze leży na wadze i da się go zważyć drugi raz. */
    @GET("api/wymiary/bez-wymiarow")
    suspend fun bezWymiarow(
        @Query("offset") offset: Int,
        @Query("limit") limit: Int = WYMIARY_NA_STRONIE,
        @Query("sortuj") sortuj: String = "lokalizacja",
        @Query("q") q: String = "",
        /** Początek symbolu (np. „W"); `null` nie jedzie wcale. */
        @Query("symbolOd") symbolOd: String? = null,
        /** `"1"` albo `null`; Retrofit nie wysyła parametru `null` wcale. */
        @Query("naStanie") naStanie: String? = null,
        /** Sprzedane w ostatnich 30 dniach — ta sama konwencja co wyżej. */
        @Query("sprzedane") sprzedane: String? = null,
        /** Tylko lista pilnych biura — ta sama konwencja co wyżej. */
        @Query("pilne") pilne: String? = null,
    ): ListaBezWymiarow

    @GET("api/wymiary/{twId}")
    suspend fun wymiaryTowaru(@Path("twId") twId: Long): WymiaryTowaru

    @POST("api/wymiary/{twId}")
    suspend fun zapiszPomiar(
        @Path("twId") twId: Long,
        @Body body: PomiarBody,
    ): ZapisPomiaruResponse

    /** Cofnięcie własnego pomiaru, póki czeka w kolejce; po czasie serwer odmawia 409. */
    @POST("api/wymiary/{twId}/cofnij/{queueId}")
    suspend fun cofnijPomiar(
        @Path("twId") twId: Long,
        @Path("queueId") queueId: Long,
        @Body body: RequestBody = EMPTY_BODY,
    ): OkResponse
}
