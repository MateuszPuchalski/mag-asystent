import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { nowyKlientZapytan } from "./api/klient-zapytan";
import { ClipboardCheck, ClipboardList, ImagePlus, Inbox, ListChecks, PackageX, PanelLeftClose, PanelLeftOpen, Ruler, ShieldQuestion, Truck, Undo2 } from "lucide-react";
import logoBiale from "./assets/wertis-logo-biale.png";
import { SESJA_WYGASLA, token, wyczyscToken } from "./api/klient";
import { useJa, useWzmianki } from "./api/rozmowy";
import { BrakDostepu } from "./ekrany/BrakDostepu";
import { EtykietaInstancji } from "./stan/Instancja";
import { PlakietkaSpoznien } from "./stan/Spoznione";
import { useDoDecyzji } from "./api/decyzje";
import { Logowanie } from "./ekrany/Logowanie";
import { Skrzynka } from "./ekrany/Skrzynka";
import { Zwroty } from "./ekrany/Zwroty";
import { Reklamacje } from "./ekrany/Reklamacje";
import { Zadania } from "./ekrany/Zadania";
import { Pomylki } from "./ekrany/Pomylki";
import { useLicznikPomylek } from "./api/pomylki";
import { useZdjeciaWylaczone } from "./api/zdjecia";
import { SzukajIKlawisze } from "./nawigacja/Klawisze";
import { WskaznikSynchronizacji } from "./nawigacja/Synchronizacja";
import { ukrytePaska } from "./nawigacja/wierszPaska";
import { PasekPolaczenia } from "./nawigacja/Polaczenie";
import { USTAWIENIA, Wiecej } from "./nawigacja/Wiecej";
import { ZGLOSZENIA } from "./nawigacja/Wiecej";
import { PrzyciskZgloszenia } from "./zgloszenia/OknoZgloszenia";
import { Zgloszenia } from "./ekrany/Zgloszenia";
import { useZwinietyPasek } from "./nawigacja/ZwinietyPasek";
import { Ustawienia } from "./ekrany/Ustawienia";
import { DoDecyzji } from "./ekrany/DoDecyzji";
import { ProfilKlienta } from "./ekrany/ProfilKlienta";
import { Dostawy } from "./ekrany/Dostawy";
import { Kosze } from "./ekrany/Kosze";
import { Dziennik } from "./ekrany/Dziennik";
import { Analiza } from "./ekrany/Analiza";
import { Stan } from "./ekrany/Stan";
import { Zdjecia } from "./ekrany/Zdjecia";
import { Wymiary } from "./ekrany/Wymiary";
import { Inwentaryzacja } from "./ekrany/Inwentaryzacja";
import { Protokol } from "./druk/Protokol";
import "./index.css";
import { CoNowego } from "./coNowego/CoNowego";
import { SzufladaTowaru } from "./towar/Szuflada";
import { AlarmDostaw } from "./dostawy/AlarmDostaw";
import { AlarmInnyTowar } from "./zwroty/AlarmInnyTowar";

/* Jeden cache zapytań na cały panel — budowa i powody w `api/klient-zapytan.ts`. */
const klient = nowyKlientZapytan();

/* `korzen` znaczy „to jest strona domowa panelu" i tylko ona dopasowuje się
   po równości.

   `kreska` stawia przed zakładką cienką kreskę: oddziela pracę na sprawach
   od magazynu. */
const ZAKLADKI = [
  /* DO DECYZJI JEST DOMEM PANELU — cel biura z §7 w jednym widoku:
     wszystko, co czeka na rozstrzygnięcie biura, z magazynu i z obsługi naraz.
     Zadania mają własny adres na końcu rzędu: to praca zlecana hali,
     a nie to, od czego biuro zaczyna dzień. */
  /* „DO ZROBIENIA" OD 23 WRZEŚNIA 2026: „Moje" i „Wzmianki" przestały być
     osobnymi zakładkami i stoją sekcjami na tym ekranie — trzy zakładki
     odpowiadały na jedno pytanie. Powód przy `ekrany/DoDecyzji.tsx`. */
  { do: "/obsluga/", etykieta: "Do zrobienia", ikona: <ListChecks size={16} />, korzen: true, kreska: false },
  { do: "/obsluga/skrzynka", etykieta: "Skrzynka", ikona: <Inbox size={16} />, korzen: false, kreska: false },
  { do: "/obsluga/zwroty", etykieta: "Zwroty", ikona: <Undo2 size={16} />, korzen: false, kreska: false },
  { do: "/obsluga/reklamacje", etykieta: "Reklamacje", ikona: <ShieldQuestion size={16} />, korzen: false, kreska: false },
  /* POMYŁKI OBOK KOLEJEK KLIENTA: zła paczka przychodzi zwrotem, rozmową
     albo reklamacją i tam się ją rozpoznaje. Rejestr uzupełnia się codziennie,
     więc stoi w zakładkach pracy, a nie w menu „Więcej". */
  { do: "/obsluga/pomylki", etykieta: "Pomyłki", ikona: <PackageX size={16} />, korzen: false, kreska: false },
  { do: "/obsluga/zadania", etykieta: "Zadania", ikona: <ClipboardList size={16} />, korzen: false, kreska: false },
  /* DOSTAWY ZAKŁADKĄ, nie w menu „Więcej". Przyjęcie dostawy to praca
     dzienna, a menu jest na rzeczy otwierane kilka razy w miesiącu.
     KOSZY TU NIE MA — decyzją właściciela mieszkają w zakładce
     Zwroty, bo są dalszym ciągiem zwrotu. Powód przy `zwroty/Przelacznik.tsx`. */
  { do: "/obsluga/dostawy", etykieta: "Dostawy", ikona: <Truck size={16} />, korzen: false, kreska: true },
  /* ZDJĘCIA OBOK DOSTAW: to też praca na kartotece Subiekta, nie na sprawie
     klienta. Biuro robi je seriami, więc stoją w pracy, a nie w menu „Więcej”. */
  { do: "/obsluga/zdjecia", etykieta: "Zdjęcia", ikona: <ImagePlus size={16} />, korzen: false, kreska: false },
  /* WYMIARY OBOK ZDJĘĆ: ta sama praca seryjna na brakach kartoteki Subiekta. */
  { do: "/obsluga/wymiary", etykieta: "Wymiary", ikona: <Ruler size={16} />, korzen: false, kreska: false },
  /* INWENTARYZACJA ZA WYMIARAMI: też praca na kartotece, a różnice z liczenia
     rozlicza się codziennie. Powód własnej zakładki przy `ekrany/Inwentaryzacja.tsx`. */
  { do: "/obsluga/inwentaryzacja", etykieta: "Inwentaryzacja", ikona: <ClipboardCheck size={16} />, korzen: false, kreska: false },
];

/* Licznik nieodhaczonych wzmianek stoi przy ZAKŁADCE, a nie na jej ekranie:
   prośba kolegi ma być widoczna z każdego widoku panelu. Wzmianka, o której
   wie tylko własny ekran, dociera wtedy, gdy ktoś na niego wejdzie — czyli
   dokładnie wtedy, gdy nie jest już potrzebna. */
function Licznik({ liczba, opis }: { liczba: number; opis: string }) {
  if (!liczba) return null;
  return <span className="ml-0.5 rounded-full bg-wertis-amber px-1.5 text-podpis font-bold text-wertis-ink"
    aria-label={opis}>{liczba}</span>;
}

/* Ta sama zasada co przy wzmiankach: sprawa czekająca na biuro ma być widoczna
   z każdego ekranu, a nie dopiero po wejściu na „Do zrobienia".

   JEDEN LICZNIK NA DWA ŹRÓDŁA. Wzmianki nie mają własnej zakładki, a prośba
   kolegi ma być widoczna z każdego ekranu, więc dochodzi do licznika
   decyzji. „Moje" licznika nie ma, bo sprawa prowadzona to nie sprawa
   czekająca. */
function LicznikDoZrobienia() {
  const decyzje = useDoDecyzji().data?.liczniki.wszystko ?? 0;
  const wzmianki = useWzmianki().data?.nowe ?? 0;
  return <Licznik liczba={decyzje + wzmianki}
    opis={`do zrobienia: ${decyzje} do decyzji, ${wzmianki} wzmianek`} />;
}

/* Pomyłka założona sama przy odmowie wypłaty czeka na imiona z hali.
   Licznik przy zakładce mówi o niej z każdego ekranu, jak przy decyzjach. */
function LicznikPomylek() {
  const ile = useLicznikPomylek().data?.doUzupelnienia ?? 0;
  return <Licznik liczba={ile} opis={`pomyłki do uzupełnienia: ${ile}`} />;
}

function PasekBoczny({ wyloguj }: { wyloguj: () => void }) {
  const { pathname } = useLocation();
  const [zwiniety, przelaczZwiniecie] = useZwinietyPasek();
  const ja = useJa().data?.user.name;
  /* Zakładka Zdjęcia znika, gdy ta instalacja ich nie dodaje: ekran kończył się
     tam pustą kartą z jednym zdaniem. Dopóki odpowiedź nie przyszła, zakładka
     stoi, a trasa zostaje pod bezpośrednim linkiem. */
  const zdjeciaWylaczone = useZdjeciaWylaczone();
  /* Zwinięty pasek i okno węższe niż 1280 px wyglądają tak samo: same ikony
     i liczniki. Klasy wąskiego okna stoją więc obok klas zwinięcia, a nie
     zamiast nich — ręczny wybór nie może przegrać z szerokością okna.
     Klasy są pisane w całości, bo Tailwind nie widzi tych, które sklejamy. */
  /* ── MENU PO LEWEJ, NIE NA GÓRZE ──────────────────────────────────────────
     Zakładki stoją pionowo, bo dziesięć nazw w poziomym rzędzie wymagało
     ~1280 px, a laptop obok Subiekta ma 1180. Pion zabiera szerokość, której
     kolejki i tak nie wykorzystują, a oddaje pracy całą wysokość okna.

     Na dole stoją rzeczy, które rzadko się klika albo tylko się czyta:
     szukanie, zgłoszenie uwagi, stan synchronizacji i menu „Więcej". Rozwinięty
     pasek podpisuje je słowami, bo cztery ikony bez podpisu każą zgadywać,
     która co robi; zwinięty zostaje przy samych ikonach. Pod spodem stoi
     imię zalogowanego, żeby było widać, na czyim koncie się pracuje.
     Menu otwiera się w górę, bo pod nim nie ma już miejsca na ekranie.

     Pasek można zwinąć do ikon przyciskiem na dole (`useZwinietyPasek`).
     Poniżej 1280 px zwija się sam, a przycisk znika: przy 1180 px (laptop
     obok Subiekta) rozwinięty pasek zabierałby pracy 144 px, a to ona jest
     treścią ekranu. Nazwa zakładki zostaje dla czytnika
     ekranu i w dymku (`sr-only`).

     Przewija się tylko lista zakładek. Dolny blok nie może mieć `overflow`,
     bo przycięłoby okienko „Więcej", które wystaje poza pasek.

     Ramka okna jest `overflow-hidden`: to, co wyjdzie poza kadr, nie ma paska
     przewijania i przestaje istnieć dla myszy. Dlatego każdy element paska
     musi mieścić się w jego szerokości albo zawijać się w niej. */
  return <aside aria-label="Menu panelu" data-zwiniety={zwiniety}
    className={`sticky top-0 z-20 flex shrink-0 flex-col gap-3 self-start border-r border-slate-200 bg-wertis-ink p-2 text-white lg:static lg:self-stretch ${
      zwiniety ? "w-20" : "w-56 max-[1279px]:w-20"}`}>
    {/* BIAŁE LOGO NA GRAFITOWYM PASKU. Znak w barwach marki ma grafitowe litery
        i na tym tle znikał, więc stał na białej tabliczce. Wersja dla ciemnego
        tła z księgi znaku nie potrzebuje tabliczki. W wąskim pasku logo nie ma
        gdzie się zmieścić, więc ustępuje miejsca zakładkom. */}
    <img src={logoBiale} alt="WERTIS — sklep z częściami"
      className={`mx-auto block h-12 w-auto ${ukrytePaska(zwiniety)}`} />
    {/* Nazwa „Praca" odróżnia ten blok od menu „Więcej" dla czytnika ekranu. */}
    <nav id="pasek-zakladki" aria-label="Praca" className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
      {ZAKLADKI.filter((z) => !(zdjeciaWylaczone && z.do === "/obsluga/zdjecia")).map((z) => {
        const aktywna = z.korzen ? pathname === z.do : pathname.startsWith(z.do);
        return <React.Fragment key={z.do}>
          {z.kreska && <span aria-hidden="true" className="mx-1 my-1 h-px bg-white/15" />}
          <Link to={z.do}
            /* Zaznaczenie zakładki jest barwą marki: na ciemnym pasku nie ma
               ostrzeżeń, z którymi bursztyn mógłby się pomylić.

               bursztyn: zakładka na ciemnym tle jest marką */
            aria-current={aktywna ? "page" : undefined} title={z.etykieta}
            className={`flex min-h-10 items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold ${
              zwiniety ? "flex-wrap justify-center px-1.5"
                : "max-[1279px]:flex-wrap max-[1279px]:justify-center max-[1279px]:px-1.5"} ${
              aktywna ? "bg-wertis-amber text-wertis-ink" : "text-slate-300 hover:bg-white/10"}`}>
            {z.ikona}<span className={zwiniety ? "sr-only" : "max-[1279px]:sr-only"}>{z.etykieta}</span>
            {z.do === "/obsluga/" && <LicznikDoZrobienia />}
            {z.do === "/obsluga/pomylki" && <LicznikPomylek />}</Link>
        </React.Fragment>;
      })}
    </nav>
    {/* Plakietka spóźnień stoi OBOK wskaźnika, a nie w nim: wskaźnik mówi,
        czy system działa, plakietka — że praca idzie wolniej niż zwykle.
        Powód w `stan/Spoznione.tsx`. Etykieta instancji odpowiada na to samo
        pytanie „na co patrzę". Wszystkie trzy pojawiają się rzadko, więc ich
        miejsca nie rezerwujemy. */}
    <div className="flex flex-col gap-2">
      <EtykietaInstancji />
      <PlakietkaSpoznien />
      <WskaznikSynchronizacji zwiniety={zwiniety} />
      {/* Szukanie przed menu: pytanie „gdzie to jest" pada, zanim wiadomo,
          do której zakładki iść. Zgłoszenie uwagi stoi w dolnym bloku, bo ma
          być na każdym ekranie, a pracą nie jest.

          Wiersze, nie rząd ikon: rozwinięty pasek ma 208 px wewnątrz, więc trzy
          podpisane wiersze mieszczą się jeden pod drugim, a w zwiniętym pasku
          80 px i tak wypadałaby jedna ikona na wiersz. Dolny blok nie ma
          `overflow`, bo przycięłoby okienko „Więcej". */}
      <div className="flex flex-col gap-1">
        <SzukajIKlawisze zwiniety={zwiniety} />
        <PrzyciskZgloszenia zwiniety={zwiniety} />
        <Wiecej wyloguj={wyloguj} zwiniety={zwiniety} />
      </div>
      {/* Przycisk zwinięcia stoi na końcu, z dala od zakładek: pomyłka
          w kliku w zakładkę nie może zwijać paska. Imię stoi obok niego
          i znika razem z podpisami, bo w pasku ikon nie ma na nie miejsca. */}
      <div className={`flex items-center gap-2 ${zwiniety ? "justify-center"
        : "justify-between max-[1279px]:justify-center"}`}>
        {ja && <span title={`Zalogowano: ${ja}`}
          className={`min-w-0 truncate px-1 text-xs text-slate-300 ${ukrytePaska(zwiniety)}`}>
          {ja}</span>}
        <button type="button" onClick={przelaczZwiniecie} aria-expanded={!zwiniety} aria-controls="pasek-zakladki"
          aria-label={zwiniety ? "Rozwiń menu" : "Zwiń menu"} title={zwiniety ? "Rozwiń menu" : "Zwiń menu"}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/10 text-slate-300 hover:bg-white/15 max-[1279px]:hidden">
          {zwiniety ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
        </button>
      </div>
    </div>
  </aside>;
}

function App() {
  const [zalogowany, setZalogowany] = useState(Boolean(token()));
  const wyloguj = () => { wyczyscToken(); klient.clear(); setZalogowany(false); };
  /* Sesja wygasła w trakcie pracy → formularz logowania, nie puste kolumny. */
  useEffect(() => {
    const naWygasniecie = () => { wyczyscToken(); klient.clear(); setZalogowany(false); };
    window.addEventListener(SESJA_WYGASLA, naWygasniecie);
    return () => window.removeEventListener(SESJA_WYGASLA, naWygasniecie);
  }, []);
  if (!zalogowany) return <Logowanie zalogowano={() => setZalogowany(true)} />;
  /* Druk protokołu rysuje się POZA ramą: to kartka do wydruku, nie ekran
     pracy, więc bez nagłówka i zakładek. */
  return <BramkaRoli wyloguj={wyloguj}>
    <Routes>
      <Route path="/obsluga/druk/protokol/:dokId" element={<Protokol />} />
      <Route path="*" element={<Rama wyloguj={wyloguj} />} />
    </Routes>
  </BramkaRoli>;
}

/* Magazynier dostaje zdanie zamiast pustych kolumn. Dopóki rola
   nie przyjdzie, rama rysuje się normalnie — każda trasa i tak pyta serwer
   o uprawnienia, więc krótka chwila przed odpowiedzią niczego nie odsłania. */
function BramkaRoli({ wyloguj, children }: { wyloguj: () => void; children: React.ReactNode }) {
  const ja = useJa();
  const u = ja.data?.user;
  if (u && u.role === "magazynier") return <BrakDostepu login={u.name} rola={u.role} wyloguj={wyloguj} />;
  return <>{children}</>;
}

function Rama({ wyloguj }: { wyloguj: () => void }) {
  /* ── Rama trzyma OKNO ──────────────────────────────────────────────────────
     Przewijają się kolumny u siebie, nie dokument: inaczej żeby zobaczyć dół
     dowodów przy zwrocie, operator zjeżdżałby z oczu kolejce i paskowi
     decyzji.

     `<main>` jest `overflow-hidden`, nie `overflow-y-auto`: ekran, który sam
     zarządza swoimi scrollerami, nie ma dostać drugiego, zewnętrznego. Dwa
     paski przewijania jeden w drugim byłyby gorsze niż jeden.
     Ceną jest to, że KAŻDY ekran ma mieć własny scroller.

     Blokada zaczyna się dopiero od `lg`. Niżej grid i tak jest jednokolumnowy,
     a trzy scrollery po dwieście pikseli czytałoby się gorzej niż przewijaną
     stronę; widok wąski jest osobnym ekranem (projekt §10.5), nie tym samym
     w miniaturze. Pasek boczny zostaje `sticky` właśnie dla tego widoku — od `lg`
     w górę nic pod nim nie przewija strony, więc `sticky` jest tam bezczynne.

     `lg:` w tym pliku znaczy zawsze i tylko WYSOKOŚĆ. Cała mechanika flexa
     stoi bezwarunkowo, bo bez związanej wysokości jest bezczynna: `flex-1`
     rozciąga do treści, a `overflow-hidden` nie ma czego przycinać.

     Wysokość bierze `rama-okna` z `index.css`, nie żadna jednostka okna
     (`h-dvh`, `h-screen`); powód stoi przy tej klasie. `lg:min-h-0` kasuje
     `min-h-screen`, które zostaje dla widoku wąskiego. */
  /* Szuflada towaru obejmuje całą ramę: przycisk towaru stoi na
     dziewięciu ekranach, a szuflada ma otwierać się nad każdym z nich. */
  return <SzufladaTowaru><div className="rama-okna flex min-h-screen lg:min-h-0 lg:overflow-hidden">
    <PasekBoczny wyloguj={wyloguj} />
    {/* Prawa kolumna trzyma pasy nad pracą i samą pracę. `min-w-0` pozwala jej
        się zwęzić, zamiast wypychać stronę w bok przy dużym powiększeniu. */}
    <div className="flex min-w-0 flex-1 flex-col lg:min-h-0">
    {/* „Nowe w panelu" stoi nad pracą, tylko przy pierwszym wejściu po
        wydaniu. Powód w `coNowego/CoNowego.tsx`.
        Pasek braku połączenia stoi NAD nim: awaria jest ważniejsza niż nowość. */}
    <PasekPolaczenia />
    {/* Problem zgłoszony z hali stoi nad pracą na każdym ekranie,
        bo kierowca czeka teraz. Powód w `dostawy/alarm.ts`. */}
    <AlarmDostaw />
    {/* Klient wskazał powód „inny towar" — zarzut wobec nas. Powód w
        `zwroty/powodInnyTowar.ts`. */}
    <AlarmInnyTowar />
    <CoNowego />
    {/* BEZ `max-w` i bez `mx-auto`: ogranicznik szerokości oddawałby
        szerokiemu monitorowi setki pikseli na marginesy, a kolumny stałyby
        wąskie. Czytelność linijki tekstu pilnuje próg przy samych
        wypowiedziach (`Os.tsx`), bo tylko tam jest czego pilnować. */}
    <main className="w-full p-5 lg:min-h-0 lg:flex-1 lg:overflow-hidden">
      <Routes>
        <Route path="/obsluga/" element={<DoDecyzji />} />
        <Route path="/obsluga/zadania" element={<Zadania />} />
        {/* Pomyłka nie ma własnej ścieżki: `?id=` rozwija jej wiersz na
            liście, bo uzupełnia się ją w miejscu, obok sąsiednich. */}
        <Route path="/obsluga/pomylki" element={<Pomylki />} />
        {/* Dostawa ma własny adres po numerze dokumentu z Subiekta — powód
            przy nagłówku `ekrany/Dostawy.tsx`. */}
        <Route path="/obsluga/dostawy" element={<Dostawy />} />
        <Route path="/obsluga/dostawy/:id" element={<Dostawy />} />
        <Route path="/obsluga/zdjecia" element={<Zdjecia />} />
        <Route path="/obsluga/wymiary" element={<Wymiary />} />
        <Route path="/obsluga/inwentaryzacja" element={<Inwentaryzacja />} />
        {/* Rozmowa ma własny adres, więc odświeżenie strony jej nie gubi,
            a link do sprawy da się wkleić koledze. */}
        <Route path="/obsluga/skrzynka" element={<Skrzynka />} />
        <Route path="/obsluga/skrzynka/:id" element={<Skrzynka />} />
        {/* Zwrot ma własny adres z tego samego powodu co rozmowa: odświeżenie
            go nie gubi, a link do sprawy da się wkleić koledze. */}
        <Route path="/obsluga/zwroty" element={<Zwroty />} />
        <Route path="/obsluga/zwroty/:id" element={<Zwroty />} />
        {/* Kosze pod adresem zwrotów, bo mieszkają w ich zakładce.
            Człon stały `kosze` wygrywa z `:id` — router ocenia dopasowanie
            dokładniejsze wyżej, więc numer zwrotu nie połknie koszy. */}
        <Route path="/obsluga/zwroty/kosze" element={<Kosze />} />
        <Route path="/obsluga/zwroty/kosze/:id" element={<Kosze />} />
        {/* Reklamacja ma własny adres z tego samego powodu co zwrot i rozmowa:
            odświeżenie jej nie gubi, a link do sprawy da się wkleić koledze. */}
        <Route path="/obsluga/reklamacje" element={<Reklamacje />} />
        <Route path="/obsluga/reklamacje/:id" element={<Reklamacje />} />
        <Route path="/obsluga/stan" element={<Stan />} />
        <Route path="/obsluga/dziennik" element={<Dziennik />} />
        <Route path="/obsluga/analiza" element={<Analiza />} />
        {/* „Moje" i „Wzmianki" są sekcjami ekranu startowego. Adres zapamiętany
            w przeglądarce trafia tam, zamiast w pusty ekran. */}
        <Route path="/obsluga/moje" element={<Navigate to="/obsluga/" replace />} />
        <Route path="/obsluga/wzmianki" element={<Navigate to="/obsluga/" replace />} />
        {/* Profil klienta ma adres po loginie: link da się wkleić koledze,
            a szukanie i każda historia prowadzą tu wprost. */}
        <Route path="/obsluga/klient/:login" element={<ProfilKlienta />} />
        {/* Ustawienia mają własny adres jak każdy ekran: link da się wkleić
            koledze, a odświeżenie strony nie wyrzuca z powrotem do Zadań. */}
        <Route path={USTAWIENIA} element={<Ustawienia />} />
        {/* Zgłoszenia pracowników czyta tylko właściciel; ekran sam mówi
            innym rolom, że listy nie zobaczą. */}
        <Route path={ZGLOSZENIA} element={<Zgloszenia />} />
        <Route path="*" element={<Navigate to="/obsluga/" replace />} />
      </Routes>
    </main>
    </div>
  </div></SzufladaTowaru>;
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={klient}>
      <BrowserRouter><App /></BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);
