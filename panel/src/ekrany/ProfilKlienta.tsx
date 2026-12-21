import React, { useEffect, useId, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  AlertTriangle, BellDot, CalendarClock, ChevronDown, ChevronRight, ClipboardList, ExternalLink,
  MessageSquare, PackageX, Scale, ShoppingBag, StickyNote, Truck, Undo2, UserRound, Warehouse,
} from "lucide-react";
import { adresPomylki, type Pomylka } from "../api/pomylki";
import { ZlaPaczka } from "../pomylki/ZlaPaczka";
import { useJa } from "../api/rozmowy";
import {
  useCofnijNotatkeKlienta, useKrokSprawy, useNotatkaKlienta, useNumerDosylki, useProfilKlienta,
  useNotatkaSellasist, usePrzejmijSprawe, useSellasistZamowienia, useSledzDosylke, useWznowSprawe,
  useZakonczSprawe, type DosylkaSprawy, type NoweZdarzenie, type ProfilKlienta as Profil,
  type KrokAutomatu, type RodzajSprawyKlienta, type SprawaKlienta, type ZrodloNumeruDosylki,
} from "../api/spoiwo";
import { zlote } from "../api/zwroty";
import { DrogaKlienta } from "../sprawy/DrogaKlienta";
import { PropozycjaKroku } from "../sprawy/KrokAutomatu";
import { Cofniecie, type DoCofniecia } from "../skrzynka/Cofniecie";
import { WidokHistorii } from "../skrzynka/Klient";
import { dzienZKalendarza, opisTerminu, terminyOdlozenia } from "../skrzynka/terminOdlozenia";
import { PRZEWOZNICY } from "../zwroty/Dowody";
import { etykietaKodu } from "../zwroty/Pieniadze";
import {
  Blad, Karta, LoginKlienta, Przycisk, Pusto, Skopiuj, barwaTonu, czas, dataCyfrowa, dataLokalna, dzien, dzienMiesiac, termin,
} from "../ui";

/* ── PROFIL KLIENTA ──────────────────────────────────────────────────────────
   Wszystko, co związane z klientem, w jednym widoku. Prowadzi tu szukanie
   i każda historia.

   KOLEJNOŚĆ TO KOLEJNOŚĆ PYTAŃ agenta, który otwiera profil przed odpowiedzią:
   „czy coś się pali" (sygnały), „co jest otwarte", „co kupił", „kim jest"
   (notatka, cała oś). Liczby w nagłówku odpowiadają na „jak duży to
   klient" jednym spojrzeniem.

   EKRAN JEST ODCZYTEM, poza notatką, sprawą klienta (S6) i notatką do
   Sellasist — każdy zapis idzie wyłącznie na kliknięcie, otwarcie nie mutuje
   niczego. Sprawy z kolejek załatwia się na ich ekranach; tu każdy wiersz do
   nich prowadzi.
   Sprawa klienta mieszka TUTAJ, bo jej kluczem jest login, a login ma
   dokładnie jeden ekran. */

const IKONY: Record<RodzajSprawyKlienta, React.ComponentType<{ size?: number; className?: string }>> = {
  rozmowa: MessageSquare, zwrot: Undo2, reklamacja: Scale,
};
const NAZWY: Record<RodzajSprawyKlienta, string> = {
  rozmowa: "Rozmowa", zwrot: "Zwrot", reklamacja: "Reklamacja"
};

export function ProfilKlienta() {
  const { login = "" } = useParams();
  const p = useProfilKlienta(login);
  const nawiguj = useNavigate();

  if (p.isLoading) return <Pusto waga="lista">Wczytuję profil…</Pusto>;
  if (p.error || !p.data) {
    return <Karta className="p-4"><Pusto waga="lista" ikona={UserRound}>
      {(p.error as Error | null)?.message ?? "Nie znamy klienta o takim loginie."}</Pusto></Karta>;
  }
  const d = p.data;

  /* Własny scroller — rama panelu nie przewija za ekrany. */
  return <div className="space-y-4 lg:h-full lg:overflow-y-auto">
    <Naglowek d={d} />
    {d.sygnaly.length > 0 && <Sygnaly d={d} />}
    {/* Pod sygnałami, nad kolejkami: odpowiada na „co ja z tym klientem
        robię", czyli pytanie, z którym prowadzący otwiera profil.
        KLUCZ PO LOGINIE: przejście z profilu A na zapamiętany profil B nie
        odmontowuje karty, a z nią zostawały jej stan i pasek „Cofnij".
        Cofnięcie z karty A wysłało wtedy wersję A pod adres B. */}
    <KartaSprawy key={d.login.toLowerCase()} d={d} />
    <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="space-y-4">
        <Otwarte d={d} />
        {d.pomylki && d.pomylki.length > 0 && <PomylkiKlienta pomylki={d.pomylki} />}
        <Zamowienia d={d} />
      </div>
      <div className="space-y-4">
        {/* Ten sam klucz z tego samego powodu: szkic notatki A nie ma prawa
            przejść na klienta B. */}
        <Notatka key={d.login.toLowerCase()} login={d.login} notatka={d.notatka} />
        {/* Oś w tym samym widoku co zakładka KLIENT i szuflada —
            klienta czyta się tak samo, skądkolwiek się przyszło. */}
        <Karta className="p-0">
          <WidokHistorii historia={{ login: d.login, wpisy: d.os }}
            bezProfilu onOtworzRozmowe={(r) => nawiguj(`/obsluga/skrzynka/${r}`)} />
        </Karta>
      </div>
    </div>
  </div>;
}

function Liczba({ ile, podpis }: { ile: React.ReactNode; podpis: string }) {
  return <div className="min-w-0">
    <p className="text-naglowek font-bold tabular-nums text-slate-900">{ile}</p>
    <p className="text-podpis text-slate-600">{podpis}</p>
  </div>;
}

function Naglowek({ d }: { d: Profil }) {
  const l = d.liczby;
  const ostatnie = najnowszeZamowienie(d.zamowienia ?? []);
  return <Karta className="p-4">
    <div className="flex flex-wrap items-center gap-3">
      <UserRound size={20} className="text-slate-500" />
      <LoginKlienta login={d.login} className="text-tytul font-bold text-slate-900" />
      {l.pierwszyZakup && <span className="text-sm text-slate-600">
        klient od {dzien(l.pierwszyZakup)}</span>}
    </div>
    <div className="mt-3 grid grid-cols-3 gap-4 sm:grid-cols-5">
      <Liczba ile={l.zamowien} podpis="zamówienia" />
      <Liczba ile={zlote(l.wydanoGrosze, l.waluta ?? "PLN")} podpis="zapłacone" />
      <Liczba ile={l.rozmow} podpis="rozmowy" />
      <Liczba ile={l.zwrotow} podpis="zwroty" />
      <Liczba ile={l.reklamacji} podpis="reklamacje" />
    </div>
    {ostatnie && <div className="mt-3 border-t border-slate-200 pt-3">
      <p className="mb-2 text-podpis text-slate-600">Ostatnie zamówienie</p>
      {/* Numer zamówienia stoi niżej na liście zamówień, więc pasek go nie
          powtarza. Przystanki prowadzą do kolejek, a profil do nich wraca. */}
      <DrogaKlienta plaska bezNumerow orderId={ostatnie.id} />
    </div>}
  </Karta>;
}

/**
 * Najnowsze zamówienie klienta. Kolejność listy to sprawa serwera, a pasek
 * ma pokazać zakup najświeższy, więc wybieramy po dacie. Zamówienie bez daty
 * przegrywa z każdym z datą: nie wiemy, że jest nowsze.
 */
export function najnowszeZamowienie(zamowienia: Profil["zamowienia"]): Profil["zamowienia"][number] | null {
  let wynik: Profil["zamowienia"][number] | null = null;
  for (const z of zamowienia) {
    const t = z.kupionoAt ? Date.parse(z.kupionoAt) : NaN;
    const tWyniku = wynik?.kupionoAt ? Date.parse(wynik.kupionoAt) : NaN;
    if (wynik === null || (Number.isFinite(t) && (!Number.isFinite(tWyniku) || t > tWyniku))) wynik = z;
  }
  return wynik;
}

/* Sygnały na górze, bo odpowiadają na „czy coś się pali". Czerwień WYŁĄCZNIE
   przy tonie „źle" — kolor zapalany zawsze uczy go ignorować. */
function Sygnaly({ d }: { d: Profil }) {
  return <ul className="flex flex-wrap gap-2" aria-label="Sygnały">
    {d.sygnaly.map((s, i) => {
      const klasa = `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold ${
        s.ton === "zle" ? "bg-red-50 text-ranga-zle" : "bg-slate-100 text-slate-800"}`;
      const tresc = <><AlertTriangle size={14} />{s.tekst}</>;
      return <li key={i}>{!s.cel
        ? <span className={klasa}>{tresc}</span>
        : s.cel.startsWith("/")
          ? <Link to={s.cel} className={`${klasa} hover:underline`}>{tresc}</Link>
          : <a href={s.cel} target="_blank" rel="noreferrer"
              className={`${klasa} hover:underline`}>{tresc}<ExternalLink size={12} /></a>}</li>;
    })}
  </ul>;
}

/* ── SPRAWA KLIENTA (S6) ───────────────────────────────────────────────────
   Decyzja właściciela (`docs/obsluga-klienta-calosc.md` S6). Jedna osoba
   prowadzi braki, kontakt i reklamacje. Sprawa trzyma cztery rzeczy: kto
   prowadzi, następny krok z terminem, zakończenie i przebudzenie, gdy klient
   dopisze coś nowego. Stanu kolejek nie trzyma — ten stoi kartę niżej.
   dopisze coś nowego. Stanu kolejek nie trzyma — ten stoi kartę niżej.

   ZWINIĘTA DOMYŚLNIE (dekalog p. 2). Większość klientów sprawy nie ma, więc
   karta mówi wtedy jedno zdanie. Formularz rozwija się dopiero na kliknięcie.

   KROK TO JEDYNA DROGA do założenia i wznowienia sprawy. Bez kroku sprawa się
   kończy, więc nie ma „Usuń krok" ani „Otwórz ponownie". Pomyłkę przy
   zakończeniu cofa wspólny pasek „Cofnij" (powód w `Cofniecie.tsx`). Sprawę
   zakończoną, którą klient obudził, zaczyna się nowym krokiem albo kończy
   znów jednym kliknięciem, gdy nic nie zostało do zrobienia. Dwa przyciski
   na jedno znaczenie to decyzja więcej przy każdym kliknięciu (dekalog p. 5). */

/** Lustro `LIMIT_KROKU` i `NAJDLUZSZY_KROK_DNI` z `services/prowadzenie-klienta.ts`. */
const LIMIT_KROKU = 200;
const NAJDLUZSZY_KROK_DNI = 60;
const DOBA_MS = 86_400_000;

/* Trzy kroki, które biuro nazwało jako najczęstsze. Wypełniają
   pole, nie zapisują: „dosłać" bez dopisku, CO dosłać, bywa za krótkie. */
const PODPOWIEDZI_KROKU = ["czekamy na zwrot", "dosłać", "czekamy na dostawcę"] as const;

function KartaSprawy({ d }: { d: Profil }) {
  const s = d.sprawa;
  const ja = useJa();
  const krok = useKrokSprawy(d.login);
  const zakoncz = useZakonczSprawe(d.login);
  const wznow = useWznowSprawe(d.login);
  const przejmij = usePrzejmijSprawe(d.login);
  const sledz = useSledzDosylke(d.login);
  const numer = useNumerDosylki(d.login);
  const [forma, setForma] = useState(false);
  /* Jeden błąd na kartę, nie cztery: pomyłka starej czynności nie może wisieć
     nad udaną nową, a `error` mutacji trwa aż do jej następnego wywołania. */
  const [blad, setBlad] = useState<string | null>(null);
  const [doCofniecia, setDoCofniecia] = useState<DoCofniecia | null>(null);
  /* Krok automatu wzięty do formularza. Numer wzięcia remontuje formularz,
     żeby drugie „Weź ten krok” nadpisało pole, a nie zostało za tekstem. */
  const [wziety, setWziety] = useState<{ krok: KrokAutomatu; nr: number } | null>(null);
  const pracuje = krok.isPending || zakoncz.isPending || wznow.isPending || przejmij.isPending
    || sledz.isPending || numer.isPending;
  /* Po zamknięciu formularza fokus wraca na przycisk, który go otworzył.
     Pole z fokusem znika razem z formularzem, a wtedy klawiatura lądowała
     na początku dokumentu, daleko od karty. */
  const wnetrze = useRef<HTMLDivElement>(null);
  const bylaForma = useRef(false);
  useEffect(() => {
    if (bylaForma.current && !forma) {
      wnetrze.current?.querySelector<HTMLButtonElement>("[data-otwiera-krok]")?.focus();
    }
    bylaForma.current = forma;
  }, [forma]);
  const jaId = ja.data?.user.userId ?? null;
  /* Porównanie po IDENTYFIKATORZE, nie po imieniu: dwie Ole
     w biurze to dwie osoby. Dopóki nie wiemy, kim jesteśmy, „Przejmij" się
     nie pokazuje — lepiej o klik później niż przejęcie własnej sprawy. */
  const moja = s !== null && s.prowadziId !== null && s.prowadziId === jaId;
  const cudza = s?.stan === "w_toku" && s.prowadziId !== null && jaId !== null && s.prowadziId !== jaId;
  const naBlad = (e: Error) => setBlad(e.message);
  /* Podpowiedź z powodu dosyłki mówi datę doręczenia, więc „nowe” nie
     powtarza tego samego zdania linijkę wyżej. Inne nowe zostają: podpowiedź
     nie wie, że klient w międzyczasie napisał. */
  const poDosylce = s?.stan === "w_toku" && d.podpowiedzZakonczenia && d.podpowiedzPowod === "dosylka";
  const doreczona = s?.dosylki.find((x) => x.dostarczonoAt !== null)?.dostarczonoAt ?? null;
  const nowe = s ? (poDosylce ? s.nowe.filter((n) => n.rodzaj !== "dosylka_doreczona") : s.nowe) : [];
  const propozycja = d.propozycjaDosylki ?? null;
  const automat = d.krokAutomatu ?? null;
  /* Propozycja zakończenia robi z „Zakończ sprawę” akcję główną, jak
     podpowiedź serwera. Klika dalej człowiek. */
  const automatKonczy = automat?.rodzaj === "zakoncz";
  const wezKrok = (k: KrokAutomatu) => {
    setBlad(null);
    setWziety((w) => ({ krok: k, nr: (w?.nr ?? 0) + 1 }));
    setForma(true);
  };
  const zamknijForme = () => { setForma(false); setWziety(null); };

  /* Każdy nowy zapis zdejmuje pasek „Cofnij". Jego domknięcie pamięta
     wersję z odpowiedzi zakończenia, a po kroku ta wersja jest już stara:
     „Cofnij" dałoby 409 „zmienił ktoś inny", choć zmienił sam agent. */
  const zapiszKrok = (tekst: string, kiedy: Date) => {
    setDoCofniecia(null);
    setBlad(null);
    /* Bez sprawy nie ma wersji ani odcisku: `wersja: 0` mówi serwerowi, że
       wiersza jeszcze nie ma. Odcisk jedzie pusty, bo trasa wymaga każdego
       klucza, a przy pierwszym kroku serwer go nie sprawdza (`sprawdzOdcisk`):
       sprawa, której nie było, nie potwierdza żadnego „nowego". */
    krok.mutate({ krok: tekst, krokDo: kiedy.toISOString(), wersja: s?.wersja ?? 0, odcisk: s?.odcisk ?? "" },
      { onSuccess: zamknijForme, onError: naBlad });
  };
  /* Oba zapisy dosyłki podnoszą wersję sprawy, więc zdejmują pasek „Cofnij”
     z tego samego powodu co krok. Wersja i odcisk to sprawa NARYSOWANA:
     numer wpisany nad nieświeżym stanem wraca 409, jak każdy zapis sprawy. */
  const sledzDosylke = (zwrotId: number) => {
    setDoCofniecia(null);
    setBlad(null);
    sledz.mutate({ zwrotId, wersja: s?.wersja ?? 0, odcisk: s?.odcisk ?? "" }, { onError: naBlad });
  };
  const zapiszNumer = (x: DosylkaSprawy, waybill: string, przewoznik: string, gotowe: () => void) => {
    if (!s) return;
    setDoCofniecia(null);
    setBlad(null);
    numer.mutate({ zamowienie: x.zamowienie, waybill, przewoznik, wersja: s.wersja, odcisk: s.odcisk },
      { onSuccess: gotowe, onError: naBlad });
  };
  const zakonczSprawe = (sprawa: SprawaKlienta) => {
    setDoCofniecia(null);
    setBlad(null);
    /* Ponowne zakończenie obudzonej NIE dostaje paska. Cofnięcie otworzyłoby
       sprawę z krokiem, którego termin zwykle już minął, zamiast przywrócić
       obudzoną zakończoną — serwer takiego cofnięcia odmawia. */
    const zCofnieciem = sprawa.stan === "w_toku";
    zakoncz.mutate({ wersja: sprawa.wersja, odcisk: sprawa.odcisk }, {
      /* Cofnięcie niesie wersję i odcisk z ODPOWIEDZI zakończenia, nie
         z ekranu: ekran pamięta stan sprzed zapisu, a serwer odmówiłby go
         jako nieświeżego — i „Cofnij" nie cofnęłoby niczego. */
      onSuccess: ({ sprawa: po }) => {
        if (!zCofnieciem) return;
        setDoCofniecia({ klucz: Date.now(), opis: "Sprawa zakończona", cofnij: () => {
          setBlad(null);
          wznow.mutate({ wersja: po.wersja, odcisk: po.odcisk }, { onError: naBlad });
        } });
      },
      onError: naBlad,
    });
  };

  return <Karta className="p-4" role="region" aria-label="Sprawa klienta"><div ref={wnetrze}>
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      <ClipboardList size={16} className="shrink-0 text-slate-500" />
      {!s
        ? <>
            <span className="text-slate-600">Brak sprawy klienta</span>
            {!forma && <Przycisk data-otwiera-krok className="ml-auto" onClick={() => setForma(true)}>
              Ustaw krok</Przycisk>}
          </>
        : s.stan === "w_toku"
        ? <>
            <span className="min-w-0 text-slate-800">Krok: <b className="text-slate-900">{s.krok}</b>
              {" · "}<span className="whitespace-nowrap tabular-nums">{termin(s.krokDo)}</span></span>
            {/* Czerwień WYŁĄCZNIE po terminie — ta sama zasada co przy sygnałach.
                „Dziś" to informacja, nie alarm, więc zostaje szare. */}
            {s.poTerminie
              ? <span className="rounded bg-red-50 px-1.5 py-0.5 text-xs font-bold text-ranga-zle">po terminie</span>
              : s.dzis && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-bold text-slate-800">dziś</span>}
            {(moja || s.prowadzi) && <span className="text-slate-600">
              · {moja ? "prowadzisz" : `prowadzi ${s.prowadzi}`}</span>}
          </>
        : <>
            <span className="text-slate-800">Sprawa zakończona {dzien(s.zakonczonoAt)}
              {s.zakonczyl && `, ${s.zakonczyl}`}</span>
            <span className="min-w-0 truncate text-slate-600">· ostatni krok: {s.krok}</span>
          </>}
    </div>

    {/* Dosyłka pod krokiem, bo to ona mówi, jak idzie krok dosyłki. */}
    {s && s.dosylki.length > 0 && <ul className="mt-2 space-y-1" aria-label="Dosyłki">
      {s.dosylki.map((x) => <WierszDosylki key={x.zamowienie} dosylka={x} przewoznicy={d.przewoznicy ?? []}
        pracuje={pracuje}
        onZapisz={(waybill, przewoznik, gotowe) => zapiszNumer(x, waybill, przewoznik, gotowe)} />)}
    </ul>}

    {s && <NoweOdKlienta nowe={nowe} />}

    {/* PROPOZYCJA TO DROGA ZAPASOWA. Śledzenie zakłada sama odmowa wypłaty
        na ekranie zwrotu. Tu trafia odmowa, przy której zapis u nas się nie
        udał, albo odmowa z panelu Allegro, której kod przyszedł synchronizacją.
        Pytanie, nie automat: zapis zmienia krok sprawy, a otwarcie profilu
        niczego nie zapisuje. */}
    {propozycja && <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-slate-800">
      <Truck size={14} aria-hidden="true" className="shrink-0 text-slate-500" />
      <span>Odmówiono wypłaty: „{etykietaKodu(propozycja.kod)}”. Śledzić dosyłkę?</span>
      <Przycisk disabled={pracuje} onClick={() => sledzDosylke(propozycja.zwrotId)}>Śledź dosyłkę</Przycisk>
    </div>}

    {/* Podpowiedź, nie automat: zakończenie to werdykt człowieka. Serwer liczy
        warunek (nic w kolejkach i dzień kroku nadszedł albo dosyłka doszła),
        ekran tylko pyta. Powód zmienia zdanie, bo każdy każe sprawdzić co innego. */}
    {/* Automat w cieniu: podpowiada krok, nie zapisuje go. Pod faktami
        sprawy, nad przyciskami, bo czyta się go po tym, co już wiadomo. */}
    {automat && <PropozycjaKroku krok={automat} pracuje={pracuje} onWez={() => wezKrok(automat)} />}

    {s?.stan === "w_toku" && d.podpowiedzZakonczenia && <p className="mt-2 text-sm text-slate-700">
      {poDosylce
        ? `Dosyłka doręczona${doreczona ? ` ${dzienMiesiac(doreczona)}` : ""}. Zakończ sprawę?`
        : <>Nic nie czeka w kolejkach, a termin kroku „{s.krok}” minął. Zakończ sprawę?</>}</p>}

    {s && !forma && <div className="mt-3 flex flex-wrap gap-2">
      {s.stan === "w_toku"
        ? <>
            <Przycisk data-otwiera-krok disabled={pracuje} onClick={() => setForma(true)}>Zmień krok</Przycisk>
            {/* Przy podpowiedzi zakończenie staje się akcją główną — jedna
                decyzja mniej, gdy serwer już wie, że nic nie czeka. */}
            <Przycisk wariant={d.podpowiedzZakonczenia || automatKonczy ? "glowny" : "drugi"} disabled={pracuje}
              onClick={() => zakonczSprawe(s)}>Zakończ sprawę</Przycisk>
            {cudza && <Przycisk disabled={pracuje} onClick={() => {
              setDoCofniecia(null);
              setBlad(null);
              przejmij.mutate({ wersja: s.wersja, odcisk: s.odcisk }, { onError: naBlad });
            }}>Przejmij</Przycisk>}
          </>
        : <>
            <Przycisk data-otwiera-krok disabled={pracuje} onClick={() => setForma(true)}>Ustaw krok</Przycisk>
            {/* Obudzona, a nic nie zostało do zrobienia („Zwrot dotarł" po
                zwrocie pieniędzy): jedno kliknięcie gasi obudzenie. Bez niego
                trzeba było wymyślić krok na jutro i zakończyć sprawę drugi raz,
                a wiersz stał do tego czasu na samej górze „Moje". */}
            {s.nowe.length > 0 && <Przycisk wariant={automatKonczy ? "glowny" : "drugi"} disabled={pracuje}
              onClick={() => zakonczSprawe(s)}>
              Zakończ sprawę</Przycisk>}
          </>}
    </div>}

    {forma && <FormularzKroku key={wziety?.nr ?? 0}
      poczatek={wziety ? wziety.krok.opis.slice(0, LIMIT_KROKU) : s?.krok ?? ""}
      poczatekTermin={wziety?.krok.termin ?? null} pracuje={pracuje} onZapisz={zapiszKrok}
      onAnuluj={() => { zamknijForme(); setBlad(null); }} />}

    {blad && <div className="mt-2"><Blad>{blad}</Blad></div>}

    {/* Pasek w tym samym miejscu co w skrzynce — jedno „Cofnij" w panelu,
        w jednym miejscu, żeby ręka nie uczyła się drugiego. */}
    {doCofniecia && <div className="fixed bottom-4 left-4 z-40 w-[min(23rem,calc(100vw-2rem))]">
      <Cofniecie wpis={doCofniecia} onZamknij={() => setDoCofniecia(null)} />
    </div>}
  </div></Karta>;
}

/** Lustro `LIMIT_NUMERU` z `services/dosylka.ts` — dłuższy numer serwer odrzuca. */
const LIMIT_NUMERU = 64;

/** Źródło numeru dosyłki słowami panelu — powód przy `WierszDosylki`. */
const ZRODLO_NUMERU: Record<ZrodloNumeruDosylki, string> = {
  allegro: "numer z Allegro",
  sellasist: "numer z etykiety w Sellasist",
  recznie: "numer wpisany ręcznie",
};

/** Zamówienie Allegro skrótem — ten sam zapis co przy rozmowie (`skrzynka/Os.tsx`). */
const krotkoZamowienie = (id: string) => id.slice(0, 8);

/* JEDNA DOSYŁKA, JEDNA LINIJKA. Zdanie składa serwer, to samo co
   na liście „Moje” i przy historii kolejek. Numer stoi obok z kopiowaniem, bo
   przepisany z ekranu bywa przekręcony.

   ZAMÓWIENIE I ZWROT W LINIJCE. Dosyłek w sprawie bywa kilka, a zdanie
   „Dosyłka w drodze” nie mówi, której paczki dotyczy. Ekran zwrotu prowadzi
   do tego profilu; odnośnik „zwrot” prowadzi z powrotem, bo wiązanie
   jednostronne to wiązanie, którego nie ma (`CLAUDE.md`). Dosyłka wpisana
   ręcznie, bez odmowy, zwrotu nie ma i odnośnika też nie.

   „wpisz numer” jest CICHYM odnośnikiem, nie przyciskiem. Numer ma znaleźć
   automat: w przesyłkach zamówienia w Allegro albo na etykiecie w Sellasist.
   Droga ręczna ma być pod ręką, a nie wołać przy każdej dosyłce.

   ŹRÓDŁO NUMERU STOI PRZY NUMERZE. Numer z Sellasist albo wpisany ręcznie
   może nie istnieć w Allegro, a klient widzi tylko tamten. Agent, który
   podaje numer klientowi, ma wiedzieć, skąd go ma.

   Warunku „sprawa w toku” przy numerze tu nie ma: zakończona sprawa
   przychodzi z pustą listą dosyłek (`prowadzenie-klienta.ts`). */
function WierszDosylki({ dosylka: x, przewoznicy, pracuje, onZapisz }: {
  dosylka: DosylkaSprawy;
  przewoznicy: string[];
  pracuje: boolean;
  onZapisz: (waybill: string, przewoznik: string, gotowe: () => void) => void;
}) {
  const [forma, setForma] = useState(false);
  /* Fokus wraca na odnośnik po zamknięciu — powód przy formularzu kroku. */
  const otwiera = useRef<HTMLButtonElement>(null);
  const bylaForma = useRef(false);
  useEffect(() => {
    if (bylaForma.current && !forma) otwiera.current?.focus();
    bylaForma.current = forma;
  }, [forma]);
  const krotko = krotkoZamowienie(x.zamowienie);
  /* Nazwa przycisku niesie zamówienie: przy dwóch dosyłkach czytnik ekranu
     mówił dwa razy samo „wpisz numer”, bez znaku, przy której paczce. */
  const czynnosc = x.waybill ? "popraw numer" : "wpisz numer";

  return <li>
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      <Truck size={14} aria-hidden="true" className="shrink-0 text-slate-500" />
      <span className={`font-semibold ${barwaTonu(x.ton)}`}>{x.opis}</span>
      <span className="text-xs text-slate-600" title={x.zamowienie}>zamówienie {krotko}…</span>
      {x.zwrotId !== null && <Link to={`/obsluga/zwroty/${x.zwrotId}`} aria-label={`zwrot zamówienia ${krotko}`}
        className="inline-flex items-center gap-1 text-xs text-slate-600 underline underline-offset-2 hover:text-slate-900">
        <Undo2 size={12} aria-hidden="true" />zwrot</Link>}
      {x.waybill && <span className="inline-flex items-center gap-0.5 font-mono text-xs text-slate-700">
        {x.waybill}<Skopiuj tekst={x.waybill} tytul="Kopiuj numer dosyłki" /></span>}
      {x.waybill && x.zrodlo && <span className="text-xs text-slate-600">{ZRODLO_NUMERU[x.zrodlo]}</span>}
      {!forma && <button ref={otwiera} type="button" disabled={pracuje} onClick={() => setForma(true)}
        aria-label={`${czynnosc} dosyłki zamówienia ${krotko}`}
        className="text-xs text-slate-600 underline underline-offset-2 hover:text-slate-900 disabled:opacity-50">
        {czynnosc}</button>}
    </div>
    {forma && <FormularzNumeru dosylka={x} przewoznicy={przewoznicy} pracuje={pracuje}
      onAnuluj={() => setForma(false)}
      onZapisz={(waybill, przewoznik) => onZapisz(waybill, przewoznik, () => setForma(false))} />}
  </li>;
}

/** `UNKNOWN` z Allegro nie nazywa przewoźnika — śledzenie nie ma pod czym szukać. */
const NIEZNANY_PRZEWOZNIK = "UNKNOWN";
/** Identyfikator Allegro dla przewoźnika spoza listy; takiej dosyłki serwer nie śledzi. */
const INNY_PRZEWOZNIK = "OTHER";
const znanyPrzewoznik = (p: string | null | undefined): p is string =>
  Boolean(p) && p !== NIEZNANY_PRZEWOZNIK;

/* NUMER Z SELLASIST. Przewoźnik ma gotowy wybór: dosyłka jedzie prawie
   zawsze tym samym przewoźnikiem co pierwsza paczka zamówienia, więc zwykle
   zostaje sam numer do wklejenia. Lista to przewoźnicy znani z naszej bazy —
   pole tekstowe dałoby literówkę w identyfikatorze, której śledzenie nigdy
   by nie znalazło (dekalog p. 6).

   BEZ ZNANEGO PRZEWOŹNIKA LISTA ZACZYNA OD PUSTEGO WYBORU, żeby zapis nie
   przeszedł z przewoźnikiem, którego nikt nie wybrał. „inny” stoi zawsze:
   przewoźnik spoza Allegro to prawdziwa odpowiedź, nie brak odpowiedzi. */
function FormularzNumeru({ dosylka: x, przewoznicy, pracuje, onZapisz, onAnuluj }: {
  dosylka: DosylkaSprawy;
  przewoznicy: string[];
  pracuje: boolean;
  onZapisz: (waybill: string, przewoznik: string) => void;
  onAnuluj: () => void;
}) {
  const domyslny = [x.przewoznik, x.przewoznikZamowienia].find(znanyPrzewoznik) ?? "";
  /* Przewoźnik dosyłki i pierwszej paczki stoją na liście także wtedy, gdy
     baza ich nie zna — inaczej lista po cichu podmieniłaby domyślny wybór. */
  const opcje = [...new Set([x.przewoznik, x.przewoznikZamowienia, ...przewoznicy, INNY_PRZEWOZNIK]
    .filter(znanyPrzewoznik))];
  const [waybill, setWaybill] = useState(x.waybill ?? "");
  const [przewoznik, setPrzewoznik] = useState(domyslny);
  const gotowy = waybill.trim() !== "" && przewoznik !== "" && !pracuje;

  return <form className="mt-2 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-2"
    aria-label={x.waybill ? "Popraw numer dosyłki" : "Wpisz numer dosyłki"}
    onSubmit={(e) => { e.preventDefault(); if (gotowy) onZapisz(waybill.trim(), przewoznik); }}>
    <label className="text-xs font-semibold text-slate-700">Numer dosyłki
      {/* Kursor od razu w polu: formularz otwiera się po to, żeby wkleić numer. */}
      <input autoFocus required value={waybill} maxLength={LIMIT_NUMERU} placeholder="z Sellasist"
        onChange={(e) => setWaybill(e.target.value)} className="field mt-1 w-56 font-mono text-sm" />
    </label>
    <label className="text-xs font-semibold text-slate-700">Przewoźnik
      <select value={przewoznik} onChange={(e) => setPrzewoznik(e.target.value)} className="field mt-1 w-auto text-sm">
        {domyslny === "" && <option value="">— wybierz przewoźnika —</option>}
        {opcje.map((p) => <option key={p} value={p}>
          {p === INNY_PRZEWOZNIK ? "inny (nie śledzimy)" : PRZEWOZNICY[p] ?? p}</option>)}
      </select>
    </label>
    <Przycisk type="submit" wariant="glowny" disabled={!gotowy}>Zapisz</Przycisk>
    <Przycisk type="button" onClick={onAnuluj}>Anuluj</Przycisk>
  </form>;
}

/* Powód przebudzenia słowami panelu, z odnośnikiem do źródła. Zdanie składa
   serwer, żeby „Klient napisał" znaczyło to samo w profilu i na liście „Moje". */
function NoweOdKlienta({ nowe }: { nowe: NoweZdarzenie[] }) {
  if (nowe.length === 0) return null;
  const klasa = "inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900";
  return <ul className="mt-2 space-y-1" aria-label="Nowe od klienta">
    {nowe.map((n, i) => {
      const tresc = <><BellDot size={14} className="shrink-0 text-slate-500" />{n.tekst}</>;
      return <li key={`${n.rodzaj}-${i}`}>{n.cel
        ? <Link to={n.cel} className={`${klasa} hover:underline`}>{tresc}</Link>
        : <span className={klasa}>{tresc}</span>}</li>;
    })}
  </ul>;
}

/* Granice kalendarza kroku, liczone jak na serwerze. Od jutra, bo kalendarz
   daje dzień na 8:00, a dzisiejsza ósma zwykle już minęła — serwer odrzuca
   termin w przeszłości. Sufit to sześćdziesiąt dni od TERAZ, co do
   milisekundy: przed ósmą rano 8:00 ostatniego dnia leży już za sufitem,
   więc wtedy ostatnim dniem jest dzień wcześniejszy. */
function granicaKalendarza(teraz: Date) {
  const jutro = new Date(teraz);
  jutro.setDate(jutro.getDate() + 1);
  const najwczesniej = dzienZKalendarza(dataLokalna(jutro.toISOString())) ?? jutro;
  const sufit = teraz.getTime() + NAJDLUZSZY_KROK_DNI * DOBA_MS;
  const najpozniej = dzienZKalendarza(dataLokalna(new Date(sufit).toISOString())) ?? new Date(sufit);
  if (najpozniej.getTime() > sufit) najpozniej.setDate(najpozniej.getDate() - 1);
  return {
    najwczesniej, najpozniej,
    min: dataLokalna(najwczesniej.toISOString()), max: dataLokalna(najpozniej.toISOString()),
  };
}

/* FORMULARZ KROKU. Gotowy termin ZAPISUJE od razu — wpisany krok i jedno
   kliknięcie, jak przy odłożeniu rozmowy (`terminOdlozenia.ts`, dekalog
   p. 1: wybór zamiast wpisywania). Kalendarz zostaje na resztę jako czwarta
   droga i dopiero on potrzebuje osobnego „Zapisz krok". */
function FormularzKroku({ poczatek, poczatekTermin = null, pracuje, onZapisz, onAnuluj }: {
  poczatek: string;
  /** Termin z propozycji automatu; wchodzi do kalendarza, gdy mieści się w granicach. */
  poczatekTermin?: string | null;
  pracuje: boolean;
  onZapisz: (krok: string, kiedy: Date) => void;
  onAnuluj: () => void;
}) {
  const [tekst, setTekst] = useState(poczatek);
  /* Chwila otwarcia formularza, nie każdego przerysowania: gotowe terminy
     i granice kalendarza nie mają skakać pod kursorem w trakcie pisania. */
  const [teraz] = useState(() => new Date());
  /* Dzień terminu automatu liczony w strefie przeglądarki, jak reszta
     panelu. Termin spoza granic (dziś, po terminie, za 60 dni) zostawia
     kalendarz pusty: człowiek wybiera sam, zamiast zapisać odmowę serwera. */
  const [kalendarz, setKalendarz] = useState(() => {
    if (!poczatekTermin) return "";
    const dzien = dataLokalna(poczatekTermin);
    const g0 = granicaKalendarza(teraz);
    return dzien >= g0.min && dzien <= g0.max ? dzien : "";
  });
  const pole = useRef<HTMLInputElement>(null);
  const idTerminow = useId();
  const g = granicaKalendarza(teraz);
  const krok = tekst.trim();
  const wybrany = dzienZKalendarza(kalendarz);
  const dobryDzien = wybrany !== null && wybrany.getTime() >= g.najwczesniej.getTime()
    && wybrany.getTime() <= g.najpozniej.getTime();

  return <form className="mt-3 space-y-2 border-t border-slate-100 pt-3" aria-label="Następny krok"
    onSubmit={(e) => { e.preventDefault(); if (krok && wybrany && dobryDzien && !pracuje) onZapisz(krok, wybrany); }}>
    <label className="block text-sm font-semibold text-slate-800" htmlFor="krok-sprawy">Następny krok</label>
    {/* Kursor od razu w polu: formularz otwiera się po to, żeby coś wpisać. */}
    <input id="krok-sprawy" ref={pole} autoFocus value={tekst} maxLength={LIMIT_KROKU}
      onChange={(e) => setTekst(e.target.value)} placeholder="Co ma się stać, np. czekamy na zwrot"
      className="field text-sm" />
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Podpowiedzi kroku">
      {PODPOWIEDZI_KROKU.map((p) => <button key={p} type="button"
        onClick={() => { setTekst(p); pole.current?.focus(); }}
        className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-200">
        {p}</button>)}
    </div>
    {/* Grupa nazwana tym zdaniem: czytnik ekranu mówi przy każdym przycisku,
        że on ZAPISUJE, a nie tylko wybiera datę. */}
    <p id={idTerminow} className="text-xs text-slate-600">Zapisz z terminem:</p>
    <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby={idTerminow}>
      {terminyOdlozenia(teraz).map((t) => <button key={t.etykieta} type="button"
        disabled={!krok || pracuje} onClick={() => onZapisz(krok, t.kiedy)}
        className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-1 text-xs font-bold text-slate-700 hover:bg-slate-200 disabled:opacity-50">
        <CalendarClock size={13} />{opisTerminu(t.kiedy)}
        <span className="font-normal text-slate-600">· {t.etykieta.toLowerCase()}</span>
      </button>)}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <input type="date" aria-label="Termin kroku" min={g.min} max={g.max} value={kalendarz}
        onChange={(e) => setKalendarz(e.target.value)} className="field w-auto text-sm" />
      <Przycisk type="submit" wariant="glowny" disabled={!krok || !dobryDzien || pracuje}>Zapisz krok</Przycisk>
      <Przycisk type="button" onClick={onAnuluj}>Anuluj</Przycisk>
    </div>
  </form>;
}

/* „OTWARTE W KOLEJKACH", nie „Otwarte sprawy": słowo „sprawa" na tym
   ekranie znaczy jedno — to, co ktoś prowadzi dla klienta. Wiersze tutaj to
   byty kolejek, każdy ze swoim właścicielem. */
function Otwarte({ d }: { d: Profil }) {
  return <Karta className="overflow-hidden p-0" role="region" aria-label="Otwarte w kolejkach">
    <div className="border-b border-slate-200 bg-slate-50 px-4 py-2"><b>Otwarte w kolejkach</b>
      <span className="ml-2 text-sm text-slate-600">{d.otwarte.length}</span></div>
    {d.otwarte.length === 0
      ? <p className="px-4 py-2 text-sm text-slate-500">Nic nie jest otwarte.</p>
      : <ul>{d.otwarte.map((o) => {
          const Ikona = IKONY[o.rodzaj];
          return <li key={`${o.rodzaj}-${o.id}`} className="border-t first:border-t-0">
            <Link to={o.cel} className="flex items-center gap-3 px-4 py-2 text-sm hover:bg-slate-50">
              <Ikona size={15} className="shrink-0 text-slate-500" />
              <span className="w-24 shrink-0 text-xs font-semibold text-slate-600">{NAZWY[o.rodzaj]}</span>
              <span className="min-w-0 flex-1 truncate">{o.opis}</span>
              <span className="shrink-0 text-xs font-semibold text-slate-700">{o.stan}</span>
              <ChevronRight size={15} className="shrink-0 text-slate-400" />
            </Link>
          </li>;
        })}</ul>}
  </Karta>;
}

/* POMYŁKI WYSYŁKOWE KLIENTA — wiązanie zwrotne rejestru. Rejestr prowadzi na
   profil po loginie, więc profil prowadzi do wiersza pomyłki. Sekcji nie ma,
   gdy klient nie miał pomyłek: pusta karta przy każdym kliencie byłaby tłem. */
function PomylkiKlienta({ pomylki }: { pomylki: Pomylka[] }) {
  return <Karta className="overflow-hidden p-0" role="region" aria-label="Pomyłki wysyłkowe">
    <div className="border-b border-slate-200 bg-slate-50 px-4 py-2"><b>Pomyłki wysyłkowe</b>
      <span className="ml-2 text-sm text-slate-600">{pomylki.length}</span></div>
    <ul>{pomylki.map((p) => <li key={p.id} className="border-t first:border-t-0">
      <Link to={adresPomylki(p.id, p.zgloszono)} className="flex items-center gap-3 px-4 py-2 text-sm hover:bg-slate-50">
        <PackageX size={15} className="shrink-0 text-slate-500" />
        <span className="w-24 shrink-0 tabular-nums text-slate-700">{dataCyfrowa(p.zgloszono)}</span>
        <span className="min-w-0 flex-1 truncate">{p.opis ?? "do uzupełnienia"}</span>
        <span className="shrink-0 text-xs font-semibold text-slate-700">{STAN_POMYLKI[p.stan]}</span>
        <ChevronRight size={15} className="shrink-0 text-slate-500" />
      </Link>
    </li>)}</ul>
  </Karta>;
}

const STAN_POMYLKI: Record<Pomylka["stan"], string> = {
  do_uzupelnienia: "do uzupełnienia", w_toku: "w toku", zakonczona: "zakończona",
};

/* Zamówienie rozwija się do pozycji i paczki. Zwinięte domyślnie: przy stałym
   kliencie lista ma kilkanaście zakupów, a pytanie dotyczy zwykle jednego. */
function Zamowienia({ d }: { d: Profil }) {
  const [otwarte, setOtwarte] = useState<string | null>(null);
  return <Karta className="overflow-hidden p-0" role="region" aria-label="Zamówienia">
    <div className="border-b border-slate-200 bg-slate-50 px-4 py-2"><b>Zamówienia</b>
      <span className="ml-2 text-sm text-slate-600">{d.zamowienia.length}</span></div>
    {d.zamowienia.length === 0
      ? <p className="px-4 py-2 text-sm text-slate-500">Nie kupował u nas.</p>
      : <ul>{d.zamowienia.map((z) => {
          const rozwiniete = otwarte === z.id;
          const anulowane = z.status === "CANCELLED";
          return <li key={z.id} className="border-t first:border-t-0">
            <button type="button" aria-expanded={rozwiniete}
              onClick={() => setOtwarte(rozwiniete ? null : z.id)}
              className={`flex w-full items-center gap-3 px-4 py-2 text-left text-sm hover:bg-slate-50 ${
                anulowane ? "text-slate-500" : ""}`}>
              {rozwiniete ? <ChevronDown size={15} className="shrink-0" /> : <ChevronRight size={15} className="shrink-0" />}
              <ShoppingBag size={15} className="shrink-0 text-slate-500" />
              <span className="w-32 shrink-0 whitespace-nowrap tabular-nums">{z.kupionoAt ? dzien(z.kupionoAt) : "—"}</span>
              <span className="min-w-0 flex-1 truncate">
                {z.pozycje.map((p) => p.nazwa).join(", ") || "Zamówienie bez pozycji"}</span>
              <span className="shrink-0 text-xs text-slate-600">
                {anulowane ? "anulowane" : z.przesylka ?? ""}</span>
              <span className="w-24 shrink-0 text-right font-semibold tabular-nums">
                {zlote(z.sumaGrosze, z.waluta ?? "PLN")}</span>
            </button>
            {rozwiniete && <div className="border-t border-slate-100 bg-slate-50 px-12 py-2 text-sm">
              <ul className="space-y-0.5">
                {z.pozycje.map((p, i) => <li key={i} className="flex gap-3">
                  <span className="w-10 shrink-0 tabular-nums text-slate-600">{p.ilosc}×</span>
                  <span className="min-w-0 flex-1">{p.nazwa}</span>
                  <span className="shrink-0 tabular-nums">{zlote(p.cenaGrosze, z.waluta ?? "PLN")}</span>
                </li>)}
              </ul>
              <div className="mt-1 flex flex-wrap items-center gap-3">
                {z.link && <a href={z.link} target="_blank" rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-slate-600 underline hover:text-slate-900">
                  zamówienie {z.id} w Allegro<ExternalLink size={11} /></a>}
                {/* Przy rozwiniętym zakupie, bo pomyłka dotyczy jednej paczki,
                    a numer zamówienia agent ma tu pod ręką. */}
                <ZlaPaczka login={d.login} zamowienie={z.id} konto={z.konto} />
              </div>
              <SellasistZamowienia zamowienie={z.id} rozwiniete={rozwiniete} />
            </div>}
          </li>;
        })}</ul>}
  </Karta>;
}

/* ── ZAMÓWIENIE W SELLASIST ─────────────────────────────────────────────────
   Agent odpowiada klientowi tutaj, a paczkę pakuje magazyn w Sellasist.
   Pytanie „czemu paczka jeszcze nie wyszła” miało odpowiedź tylko tam,
   a prośba do pakującego szła telefonem. Sekcja przynosi jedno i drugie.

   ODCZYT DOPIERO PO ROZWINIĘCIU. Notatki serwer czyta z Sellasist na żywo,
   a stały klient ma kilkanaście zakupów, z których pytanie dotyczy jednego.
   Bez integracji nie ma nic: pusta sekcja przy każdym zamówieniu uczyłaby
   ją pomijać, zanim integracja ruszy.

   BRAKI NA GÓRZE, bo to one zatrzymują wysyłkę (dekalog p. 2). Daty
   zebrania i pakowania stoją jednym zdaniem: po spakowaniu zebranie
   niczego już nie rozstrzyga.

   Podpis autora notatki dokłada serwer. Panel go nie dopisuje, bo dwa
   podpisy w jednej notatce pakujący czytałby jak dwie osoby. */

/** Lustro `LIMIT_NOTATKI` z `services/sellasist-notatki.ts` — dłuższą serwer odrzuca. */
const LIMIT_NOTATKI_SELLASIST = 1000;

/** Termin bywa samym dniem; dzień czytany w południe nie przeskoczy przez strefę. */
const terminSellasist = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) ? dzien(`${v}T12:00:00`) : czas(v);

function SellasistZamowienia({ zamowienie, rozwiniete }: { zamowienie: string; rozwiniete: boolean }) {
  const w = useSellasistZamowienia(zamowienie, rozwiniete);
  const dodaj = useNotatkaSellasist(zamowienie);
  const [tekst, setTekst] = useState("");
  const idPola = useId();
  if (w.isLoading) return <p className="mt-2 text-xs text-slate-600">Sprawdzam zamówienie w Sellasist…</p>;
  if (w.error) return <div className="mt-2"><Blad>{(w.error as Error).message}</Blad></div>;
  const d = w.data;
  if (!d?.wlaczony) return null;
  const z = d.zamowienie;
  const tresc = tekst.trim();
  const blad = dodaj.error as Error | null;
  const wyslij = () => {
    if (!tresc || dodaj.isPending) return;
    dodaj.mutate(tresc, { onSuccess: () => setTekst("") });
  };

  return <section aria-label="Sellasist" className="mt-2 space-y-2 border-t border-slate-200 pt-2">
    <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <Warehouse size={14} aria-hidden="true" className="shrink-0 text-slate-500" />
      <b>Sellasist</b>
      {z && <>
        <span className="text-xs text-slate-600">zamówienie {z.id}</span>
        {/* Zamówienie spoza lustra ma stan NIEZNANY. „Jeszcze nie zebrano” przy
            paczce dawno doręczonej byłoby nieprawdą, a nie brakiem danych. */}
        {z.wLustrze
          ? <span className="font-semibold">{z.status ?? "bez statusu"}</span>
          : <span className="text-slate-600">stan zamówienia jeszcze nie dotarł z Sellasist.</span>}
        {z.wLustrze && z.statusAt && <span className="text-xs text-slate-600">od {czas(z.statusAt)}</span>}
      </>}
      {/* Przy błędzie odczytu nie wiemy, czy zna — mówi o tym zdanie błędu niżej. */}
      {!z && !d.notatkiBlad && <span className="text-slate-600">nie zna tego zamówienia.</span>}
    </p>
    <Blad>{d.notatkiBlad}</Blad>
    {z && <>
      {z.wLustrze && z.braki.length > 0 && <div className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
        <p className="flex items-center gap-1.5 font-semibold">
          <AlertTriangle size={14} aria-hidden="true" className="shrink-0" />Brakuje do spakowania — paczka nie wyjdzie</p>
        <ul className="mt-1 space-y-0.5" aria-label="Braki do spakowania">
          {z.braki.map((b, i) => <li key={i} className="flex gap-3">
            <span className="min-w-0 flex-1">{b.nazwa}</span>
            <span className="shrink-0 tabular-nums">jest {b.jest} z {b.potrzeba}</span>
          </li>)}
        </ul>
      </div>}
      {z.wLustrze && <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5">
        <dt className="text-slate-600">Magazyn</dt>
        <dd>{z.spakowanoAt ? `spakowano ${czas(z.spakowanoAt)}`
          : z.zebranoAt ? `zebrano ${czas(z.zebranoAt)}, jeszcze bez etykiety` : "jeszcze nie zebrano"}</dd>
        {z.termin && <><dt className="text-slate-600">Termin wysyłki</dt><dd>{terminSellasist(z.termin)}</dd></>}
        {z.przesylki.length > 0 && <><dt className="text-slate-600">Etykiety</dt>
          <dd><ul className="space-y-0.5">{z.przesylki.map((p) => <li key={p.waybill}
            className="flex flex-wrap items-center gap-x-2">
            <span className="inline-flex items-center gap-0.5 font-mono text-xs text-slate-700">
              {p.waybill}<Skopiuj tekst={p.waybill} tytul="Kopiuj numer etykiety" /></span>
            {p.usluga && <span className="text-xs text-slate-600">{p.usluga}</span>}
            {p.utworzonoAt && <span className="text-xs text-slate-600">{czas(p.utworzonoAt)}</span>}
          </li>)}</ul></dd></>}
        {z.kopie.length > 0 && <><dt className="text-slate-600">Kopie</dt>
          <dd>{z.kopie.length} (nr {z.kopie.join(", ")}) — zwykle dosyłki</dd></>}
      </dl>}
      <div>
        <p className="text-xs font-semibold text-slate-700">Notatki w Sellasist</p>
        {d.notatki.length > 0
          ? <ul className="mt-1 space-y-1" aria-label="Notatki w Sellasist">
              {d.notatki.map((n, i) => <li key={i}>
                {n.data && <span className="mr-2 text-xs text-slate-600">{czas(n.data)}</span>}
                <span className="whitespace-pre-line">{n.tekst}</span>
              </li>)}
            </ul>
          /* Przy błędzie odczytu „brak notatek” byłby nieprawdą — zdanie błędu stoi wyżej. */
          : !d.notatkiBlad && <p className="text-xs text-slate-600">Brak notatek.</p>}
      </div>
      <form aria-label="Notatka do Sellasist" onSubmit={(e) => { e.preventDefault(); wyslij(); }}>
        <label htmlFor={idPola} className="text-xs font-semibold text-slate-700">Notatka dla magazynu</label>
        <textarea id={idPola} rows={2} value={tekst} maxLength={LIMIT_NOTATKI_SELLASIST}
          onChange={(e) => { setTekst(e.target.value); if (dodaj.isError) dodaj.reset(); }}
          placeholder="Widzi ją pakujący w Sellasist, np. dołożyć pasek do tej paczki"
          className="field mt-1 w-full resize-y text-sm" />
        <Blad>{blad?.message}</Blad>
        <Przycisk type="submit" wariant="glowny" className="mt-2" disabled={!tresc || dodaj.isPending}>
          {dodaj.isPending ? "Wysyłam…" : "Dodaj notatkę do Sellasist"}</Przycisk>
      </form>
    </>}
  </section>;
}

/* NOTATKA ZAPISUJE SIĘ NA KLIKNIĘCIE, nie przy każdym znaku: każdy zapis to
   wpis w dzienniku, a „zero zapisu przy patrzeniu" wyklucza zapis przy samym
   otwarciu. Cofnięcie przywraca jedno poprzednie brzmienie. */
function Notatka({ login, notatka }: { login: string; notatka: Profil["notatka"] }) {
  const [tresc, setTresc] = useState(notatka?.tresc ?? "");
  useEffect(() => { setTresc(notatka?.tresc ?? ""); }, [notatka?.tresc]);
  const zapisz = useNotatkaKlienta(login);
  const cofnij = useCofnijNotatkeKlienta(login);
  const zmieniona = tresc.trim() !== (notatka?.tresc ?? "");
  const blad = (zapisz.error ?? cofnij.error) as Error | null;
  return <Karta className="p-4" role="region" aria-label="Notatka o kliencie">
    <p className="mb-2 flex items-center gap-2"><StickyNote size={15} className="text-slate-500" />
      <b>Notatka o kliencie</b></p>
    <label className="sr-only" htmlFor="notatka-klienta">Notatka o kliencie</label>
    <textarea id="notatka-klienta" rows={3} value={tresc} maxLength={1000}
      onChange={(e) => setTresc(e.target.value)}
      placeholder="Co warto wiedzieć przed odpowiedzią — widzi cały zespół"
      className="field w-full resize-y text-sm" />
    <Blad>{blad?.message}</Blad>
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <Przycisk wariant="glowny" disabled={!zmieniona || zapisz.isPending}
        onClick={() => zapisz.mutate(tresc.trim() || null)}>
        {zapisz.isPending ? "ZAPISUJĘ…" : "ZAPISZ"}</Przycisk>
      {notatka?.cofalna && <Przycisk disabled={cofnij.isPending} onClick={() => cofnij.mutate()}>
        Cofnij</Przycisk>}
      {notatka && <span className="text-xs text-slate-500">{notatka.przez}, {czas(notatka.at)}</span>}
    </div>
  </Karta>;
}
