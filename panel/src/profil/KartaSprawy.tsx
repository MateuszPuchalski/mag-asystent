import React, { useState, useRef, useEffect } from "react";
import {
  type ProfilKlienta as Profil, useKrokSprawy, useZakonczSprawe, useWznowSprawe,
  usePrzejmijSprawe, useSledzDosylke, useNumerDosylki, type KrokAutomatu,
  type DosylkaSprawy, type SprawaKlienta, type NoweZdarzenie,
} from "../api/spoiwo";
import { useJa } from "../api/rozmowy";
import { type DoCofniecia, Cofniecie } from "../skrzynka/Cofniecie";
import { Karta, Przycisk, termin, dzien, dzienMiesiac, Blad } from "../ui";
import { ClipboardList, Truck, BellDot } from "lucide-react";
import { WierszDosylki } from "./Dosylki";
import { etykietaKodu } from "../zwroty/Pieniadze";
import { PropozycjaKroku } from "../sprawy/KrokAutomatu";
import { FormularzKroku, LIMIT_KROKU } from "./KrokSprawy";
import { Link } from "react-router-dom";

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

export function KartaSprawy({ d }: { d: Profil }) {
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
                trzeba było wymyślić krok na jutro i zakończyć sprawę drugi raz. */}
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

/* Powód przebudzenia słowami panelu, z odnośnikiem do źródła. Zdanie składa
   serwer, żeby „Klient napisał" znaczyło to samo wszędzie, gdzie stoi. */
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
