import React, { useLayoutEffect, useRef } from "react";
import {
  Coins, Flag, Gavel, MessageCircle, Package, ShoppingCart, type LucideIcon,
} from "lucide-react";
import { Link } from "react-router-dom";
import type { Reklamacja, SzczegolReklamacji } from "../api/typy";
import { zlote } from "../api/zwroty";
import { STATUS_PACZKI } from "../skrzynka/statusy";
import { adresPrzystanku, inneSprawyZakupu, KOLEJKI, type InnaSprawaZakupu } from "../sprawy/Spoiwo";
import { czas, dataCyfrowa, dniSlowo, dzienMiesiac, ile, kiedy, odmien, Skopiuj } from "../ui";
import { PRZEWOZNICY } from "../zwroty/Dowody";
import { rozstrzygniecie } from "./statusy";
import { OCZEKIWANIA, rozliczenieWerdyktu } from "./slownik";

/* ── DROGA SPRAWY W JEDNYM RZĘDZIE ───────────────────────────────────────────
   Sześć kroków od zakupu do rozliczenia, poziomo pod
   głowicą. Agent widzi jednym spojrzeniem, gdzie stoi sprawa i ile zostało
   do terminu, zamiast składać to z dat rozsianych po kolumnach.

   STAN KROKU TRZEMA CECHAMI, nie samą barwą (WCAG 1.4.1). Zrobiony ma pełne
   koło z białą ikoną, bieżący pierścień i pogrubiony napis, przyszły pusty
   okrąg. Czytnik słyszy bieżący przez `aria-current="step"`. Ikona mówi,
   CZYM jest krok, żeby oko znalazło go bez czytania nazw.

   OPŁACONY ZAKUP STOI KWOTĄ zamiast koła. O kwotę klient pyta w sporze
   najpierw, a zielona pigułka mówi naraz „zapłacił” i „ile”.

   DROGA NIESIE FAKTY ZAMÓWIENIA. Data i forma płatności, numer zamówienia,
   stan paczki i pytanie o nią stoją przy swoim kroku, w kolejności w czasie.

   PODPIS MA NAJWYŻEJ DWIE LINIE i żadna się nie łamie. Krok rośnie w szerz,
   a rząd przewija się w poziomie, bo złamany podpis rozsadza wysokość drogi.

   BRAK DANYCH TO KROK BEZ DATY. Gdy nie znamy dnia doręczenia, krok stoi bez
   daty, a nie z dniem zgadniętym z zakupu. Zmyślona data na drodze sprawy
   byłaby argumentem w rozmowie z klientem, którego nie mamy.

   WĄSKI EKRAN PRZEWIJA RZĄD W POZIOMIE. Sześć kroków po 104 px nie mieści się
   w kolumnie telefonu, a zawinięty rząd przestaje czytać się jak droga.

   INNE SPRAWY ZAKUPU STOJĄ NA DRODZE, w swoim miejscu w czasie. Pytanie
   albo zwrot tego zamówienia są częścią historii klienta, więc agent
   widzi je tam, gdzie się wydarzyły. Wiązanie po numerze zamówienia działa
   w obie strony: przystanek jest łączem do tamtej sprawy.

   PRZYSTANEK NIE JEST KROKIEM tej sprawy. Ma mniejszą kropkę z ikoną rodzaju
   w barwie łącza i nie ma stanu, bo nie mówi, ile tej reklamacji zostało.

   PASEK NIE NALEŻY DO REKLAMACJI. Czytają go też zwroty, skrzynka
   i profil klienta, więc karmi go `DaneDrogi`, a nie szczegół reklamacji.
   Szczegół reklamacji spełnia ten kształt wprost, więc ekran reklamacji nie
   pyta serwera o nic drugi raz.

   BEZ REKLAMACJI SĄ TYLKO ZAKUP I DORĘCZONO. Szare Zgłoszenie, Rozmowa,
   Decyzja i Rozliczenie obiecywałyby sprawę, której klient nie założył.
   Brak danych nie jest zerem, a pusta droga reklamacji to nie droga.

   SPRAWA EKRANU ZOSTAJE NA PASKU JAKO PRZYSTANEK „TU JESTEŚ”. Zwrot na
   ekranie zwrotu zniknąłby z historii zakupu, którą ten pasek opowiada.
   Nie jest łączem, bo agent już tam stoi, a klik odświeżałby ten sam ekran.
   Reklamacja, której kroki rysuje pasek, nie staje przystankiem w ogóle:
   stałaby na nim dwa razy. */

/** Wszystko, czego pasek potrzebuje. Szczegół reklamacji spełnia to kształtem. */
export interface DaneDrogi {
  /* Opcjonalne, bo szczegół reklamacji niesie je w `reklamacja`. */
  orderId?: string | null;
  linkZamowienia?: string | null;
  zamowienie: SzczegolReklamacji["zamowienie"];
  przesylka: SzczegolReklamacji["przesylka"];
  droga: SzczegolReklamacji["droga"];
  sprawy: SzczegolReklamacji["sprawy"];
  /** `null`: zakup bez reklamacji — pasek kończy się na doręczeniu. */
  reklamacja: Reklamacja | null;
}

/** Sprawa, na której stoi ekran — rodzaj jak w `KOLEJKI`. */
export interface BiezacaSprawa {
  rodzaj: "rozmowa" | "reklamacja" | "zwrot";
  id: number;
}

type StanKroku = "zrobiony" | "biezacy" | "przyszly";

export interface KrokDrogi {
  klucz: "zakup" | "doreczono" | "zgloszenie" | "rozmowa" | "decyzja" | "rozliczenie";
  etykieta: string;
  /** Dopisek pod nazwą; pusty, gdy nie ma czego powiedzieć bez zgadywania. */
  podpis: string;
  /** Kwota opłaconego zakupu; tylko przy płatności, którą znamy z datą. */
  kwota?: string;
  stan: StanKroku;
  /** Kiedy krok na pewno był; `null`, gdy tego nie wiemy albo krok przed nami. */
  chwila: string | null;
}

/* Werdykt z panelu liczy się od chwili, gdy mógł wyjść. `send_failed` nie
   wyszedł, więc decyzja dalej czeka. */
const WYSZEDL = new Set(["sending", "sent", "send_uncertain"]);

/** Formy płatności po polsku; nieznana zostaje surowa, bo Allegro nie zamyka listy. */
const PLATNOSCI: Record<string, string> = {
  ONLINE: "online", CASH_ON_DELIVERY: "za pobraniem", WIRE_TRANSFER: "przelew",
  SPLIT_PAYMENT: "podzielona", EXTENDED_TERM: "odroczona",
};

type Przesylka = NonNullable<SzczegolReklamacji["przesylka"]>;

const przewoznik = (p: Przesylka) => (p.przewoznik ? PRZEWOZNICY[p.przewoznik] ?? p.przewoznik : null);

/**
 * Stan paczki do klienta krótko, na jedną linię podpisu.
 *
 * Trzy braki mówią trzy różne zdania, bo każdy każe zrobić co innego:
 * „nie sprawdzono”, „Allegro nie ma numeru” i „przewoźnik milczy”.
 */
function stanPaczki(p: Przesylka): string {
  if (p.dostarczonoAt) return sklej(dzienMiesiac(p.dostarczonoAt), przewoznik(p));
  if (p.sprawdzonoAt === null) return "nie sprawdzono";
  if (p.waybill === null) return "Allegro nie ma numeru";
  if (p.status === null) return sklej("bez statusu", przewoznik(p));
  return sklej(STATUS_PACZKI[p.status] ?? `przewoźnik: ${p.status}`, przewoznik(p));
}

const sklej = (...czesci: Array<string | null | false | undefined>) =>
  czesci.filter((c): c is string => Boolean(c)).join(" · ");

/** Kroki drogi z danych sprawy — czysta funkcja, żeby test nie potrzebował DOM-u. */
export function krokiDrogi(s: DaneDrogi): KrokDrogi[] {
  const r = s.reklamacja;
  const kupiono = s.zamowienie?.kupionoAt ?? r?.kupionoAt;
  const doreczono = s.przesylka?.dostarczonoAt ?? null;
  const z = s.zamowienie;
  /* Pigułka staje tylko przy płatności z datą. Bez niej nie wiemy, czy
     zapłacił, a zielona kwota twierdziłaby, że tak. */
  const kwota = z?.platnoscAt && z.sumaGrosze != null ? zlote(z.sumaGrosze, z.waluta) : undefined;
  const platnosc = z?.platnoscTyp ? (PLATNOSCI[z.platnoscTyp] ?? z.platnoscTyp) : null;
  const zakup: KrokDrogi = { klucz: "zakup", etykieta: "Zakup", stan: "zrobiony", chwila: kupiono ?? null, kwota,
    podpis: sklej(kupiono && dzienMiesiac(kupiono), platnosc) };
  /* Zielone koło obiecuje doręczenie, więc staje dopiero z datą od
     przewoźnika. Paczka w drodze albo niesprawdzona zostaje szara. */
  const doreczonoKrok: KrokDrogi = { klucz: "doreczono", etykieta: "Doręczono",
    stan: doreczono ? "zrobiony" : "przyszly", chwila: doreczono,
    podpis: s.przesylka ? stanPaczki(s.przesylka) : "" };
  /* Bez reklamacji kroków reklamacji nie ma: szare byłyby obietnicą sprawy. */
  if (!r) return [zakup, doreczonoKrok];
  const naszWerdykt = r.werdykt !== null && WYSZEDL.has(r.werdyktStatus ?? "");
  const zAllegro = rozstrzygniecie(r.statusAllegro);
  const zapadla = naszWerdykt || zAllegro !== null;
  const odrzucona = naszWerdykt ? String(r.werdykt).startsWith("REJECTED") : zAllegro === "odrzucona";

  const poDniach = r.zgloszonoPoDniach;
  const odstep = poDniach == null ? null
    : poDniach === 0 ? "w dniu zakupu"
      : `po ${poDniach} ${odmien(poDniach, "dniu", "dniach", "dniach")}`;

  /* Werdykt z Centrum Sprzedaży nie ma u nas chwili ani autora, więc podpis
     mówi tylko, że zapadł poza panelem. */
  const decyzja = naszWerdykt
    ? sklej(r.werdyktAt && dzienMiesiac(r.werdyktAt), r.werdyktNazwa)
    : zAllegro !== null
      ? `${zAllegro} poza panelem`
      : r.poTerminie
      ? sklej(r.decyzjaDo && `termin minął ${dzienMiesiac(r.decyzjaDo)}`)
      : sklej(r.decyzjaDo && `do ${dzienMiesiac(r.decyzjaDo)}`,
          r.dniDoTerminu !== null && (r.dniDoTerminu === 0 ? "dziś" : dniSlowo(r.dniDoTerminu)));

  /* Przed werdyktem do rozliczenia jest to, czego chce klient. Kod spoza
     słownika milczy, bo surowy kod w podpisie kroku nic agentowi nie mówi. */
  const rozliczenie = odrzucona ? "bez rozliczenia"
    : naszWerdykt ? (rozliczenieWerdyktu(String(r.werdykt)) ?? "")
      : OCZEKIWANIA[r.oczekiwanie ?? ""] ?? "";

  /* Rozmowa bez jednej wiadomości nie jest krokiem, który się odbył. Stoi
     więc pusta także przed bieżącą decyzją: werdykt bywa wydany bez słowa. */
  const rozmowaBylo = r.wiadomosciIle > 0;

  return [
    zakup,
    doreczonoKrok,
    { klucz: "zgloszenie", etykieta: "Zgłoszenie", stan: "zrobiony", chwila: r.otwartoAt ?? null,
      podpis: sklej(r.otwartoAt && dzienMiesiac(r.otwartoAt), odstep) },
    /* Rozmowa trwa do ostatniej wiadomości, więc dopiero sprawa po niej
       staje za tym krokiem. */
    { klucz: "rozmowa", etykieta: "Rozmowa", stan: rozmowaBylo ? "zrobiony" : "przyszly",
      chwila: rozmowaBylo ? r.ostatniaWiadomoscAt ?? null : null,
      podpis: rozmowaBylo
        ? sklej(ile(r.wiadomosciIle, "wiadomość", "wiadomości", "wiadomości"),
            r.ostatniaWiadomoscAt && `ostatnia ${dzienMiesiac(r.ostatniaWiadomoscAt)}`)
        : "bez wiadomości" },
    { klucz: "decyzja", etykieta: "Decyzja", stan: zapadla ? "zrobiony" : "biezacy", podpis: decyzja,
      chwila: naszWerdykt ? r.werdyktAt ?? null : null },
    /* Po odrzuceniu nie ma czego rozliczać, więc żaden krok nie jest bieżący:
       sprawa skończyła się na decyzji. Końca rozliczenia panel nie zna. */
    { klucz: "rozliczenie", etykieta: "Rozliczenie", stan: zapadla && !odrzucona ? "biezacy" : "przyszly",
      podpis: rozliczenie, chwila: null },
  ];
}

export type PozycjaDrogi =
  | { typ: "krok"; krok: KrokDrogi }
  | { typ: "sprawa"; sprawa: InnaSprawaZakupu };

/**
 * Kroki tej sprawy przeplecione z innymi sprawami zakupu, po czasie.
 *
 * Przystanek mija krok tylko wtedy, gdy WIEMY, że krok był wcześniej. Krok bez
 * daty zatrzymuje go przed sobą, bo zgadnięta kolejność byłaby zmyśloną
 * historią klienta. Wyjątek: dalszy krok z datą nie późniejszą od przystanku.
 * Kroki stoją po kolei, więc wtedy wiemy, że i krok bez daty był wcześniej.
 * Sprawy o równej chwili zostają w kolejności z serwera.
 */
export function drogaZPrzystankami(kroki: KrokDrogi[], inne: InnaSprawaZakupu[]): PozycjaDrogi[] {
  const czekaja = [...inne].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const wynik: PozycjaDrogi[] = [];
  let i = 0;
  kroki.forEach((krok, k) => {
    /* Granica kroku bez daty to najwcześniejsza znana chwila kroków po nim.
       Bez żadnej granica jest w nieskończoności i krok zatrzymuje wszystko. */
    const granica = krok.chwila !== null ? Date.parse(krok.chwila)
      : Math.min(Infinity, ...kroki.slice(k + 1).flatMap((x) => (x.chwila === null ? [] : [Date.parse(x.chwila)])));
    while (i < czekaja.length && granica > Date.parse(czekaja[i].at)) wynik.push({ typ: "sprawa", sprawa: czekaja[i++] });
    wynik.push({ typ: "krok", krok });
  });
  while (i < czekaja.length) wynik.push({ typ: "sprawa", sprawa: czekaja[i++] });
  return wynik;
}

/* Barwy koła i ikony per stan. Szara ikona przyszłego kroku ma `slate-500`,
   bo `slate-400` na bieli nie przechodzi progu kontrastu. */
const KOLO: Record<StanKroku, string> = {
  zrobiony: "bg-ranga-ok text-white",
  biezacy: "border-[3px] border-ranga-uwaga bg-white text-ranga-uwaga",
  przyszly: "border-2 border-slate-300 bg-white text-slate-500",
};

const IKONA_KROKU: Record<KrokDrogi["klucz"], LucideIcon> = {
  zakup: ShoppingCart, doreczono: Package, zgloszenie: Flag,
  rozmowa: MessageCircle, decyzja: Gavel, rozliczenie: Coins,
};

const NAPIS: Record<StanKroku, string> = {
  zrobiony: "font-semibold text-wertis-ink",
  biezacy: "font-bold text-ranga-uwaga",
  przyszly: "font-medium text-slate-600",
};

/* Stan dla czytnika: koło i ikona są `aria-hidden`, więc słowo musi
   stać w tekście, inaczej niewidomy dostałby same nazwy kroków. */
const STAN_SLOWEM: Record<StanKroku, string> = {
  zrobiony: "zrobione", biezacy: "teraz", przyszly: "przed nami",
};

/**
 * Podpis w liniach. Krok bez numeru pod spodem łamie się po pierwszym członie
 * na dwie krótkie linie: zakup i tak ma dwie, więc droga nie rośnie, a sześć
 * kroków mieści się w środkowej kolumnie laptopa bez przewijania.
 */
export function liniePodpisu(k: Pick<KrokDrogi, "klucz" | "podpis">): string[] {
  if (!k.podpis) return [];
  if (k.klucz === "zakup" || k.klucz === "doreczono") return [k.podpis];
  /* Rozliczenie nie ma członów, więc łamie się na ostatnim słowie. */
  if (k.klucz === "rozliczenie") return k.podpis.split(/ (?=\S+$)/);
  /* Decyzja bez dni do terminu też nie ma członów: „termin minął 28.12”
     łamie się przed datą, a „uznana poza panelem” po pierwszym słowie. */
  if (k.klucz === "decyzja" && !k.podpis.includes(" · ")) return k.podpis.split(/ (?=\d+\.\d+$)| (?=poza panelem$)/);
  const i = k.podpis.indexOf(" · ");
  return i < 0 ? [k.podpis] : [k.podpis.slice(0, i), k.podpis.slice(i + 3)];
}

const wielka = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** Długi numer skrócony w środku: początek i koniec rozpoznaje się na oko. */
export const skrotWSrodku = (t: string) => (t.length <= 11 ? t : `${t.slice(0, 4)}…${t.slice(-4)}`);

/* Linia za pozycją zielenieje, gdy droga do niej jest przebyta: krok
   zrobiony albo przystanek po kroku zrobionym. */
const LINIA = (przebyta: boolean) => `mx-1.5 h-0.5 min-w-3 flex-1 ${przebyta ? "bg-ranga-ok" : "bg-slate-300"}`;

/* Druga linia podpisu: numer w chipie mono, bo czyta się go znak po znaku.
   Pełny numer ma czytnik i podpowiedź, a schowek kopiuje go w całości. */
export function Numer({ numer, href, nazwa, tytulKopii }: {
  numer: string; href?: string | null; nazwa: string; tytulKopii: string;
}) {
  const chip = "rounded bg-white px-1 font-mono text-xs";
  return <span className="inline-flex items-center">
    {href
      ? <a href={href} target="_blank" rel="noopener noreferrer" title={numer}
          className={`${chip} text-sky-700 underline underline-offset-2 hover:text-sky-900`}>
          <span aria-hidden="true">{skrotWSrodku(numer)}</span>
          <span className="sr-only">{nazwa} {numer}, otwiera się w Allegro</span></a>
      : <span title={numer} className={`${chip} text-slate-700`}>
          <span aria-hidden="true">{skrotWSrodku(numer)}</span>
          <span className="sr-only">{nazwa} {numer}</span></span>}
    <Skopiuj tekst={numer} tytul={tytulKopii} />
  </span>;
}

/** Pytanie o paczkę wyłącznie kliknięciem: patrzenie na drogę nie pyta Allegro. */
export interface PytanieOPaczke {
  onSprawdzPrzesylke?: () => void;
  sprawdzaPrzesylke?: boolean;
  bladPrzesylki?: string;
}

function SprawdzPaczke({ p, onSprawdzPrzesylke, sprawdzaPrzesylke = false }: PytanieOPaczke & { p: Przesylka }) {
  if (!onSprawdzPrzesylke) return null;
  return <button type="button" disabled={sprawdzaPrzesylke} onClick={onSprawdzPrzesylke}
    title={p.sprawdzonoAt ? `Pytaliśmy Allegro ${czas(p.sprawdzonoAt)}, ${kiedy(p.sprawdzonoAt)}` : undefined}
    className="min-h-6 font-semibold text-slate-700 underline underline-offset-2 disabled:opacity-50">
    {sprawdzaPrzesylke ? "pytam…" : "sprawdź"}</button>;
}

/** Druga linia kroku: to, czego nie da się powiedzieć samym tekstem. */
function Dopisek({ k, dane, pytanie, bezNumerow, bezPrzesylki }: {
  k: KrokDrogi; dane: DaneDrogi; pytanie: PytanieOPaczke; bezNumerow: boolean; bezPrzesylki: boolean;
}) {
  const p = dane.przesylka;
  /* Ekran, który sam pokazuje numer zamówienia i przesyłki, wyłącza oba
     dopiski: fakt stoi raz. */
  if (bezNumerow) return null;
  const orderId = dane.orderId ?? dane.reklamacja?.orderId ?? null;
  if (k.klucz === "zakup" && orderId) {
    return <Numer numer={orderId} href={dane.linkZamowienia ?? dane.reklamacja?.linkZamowienia}
      nazwa="Zamówienie" tytulKopii="Kopiuj numer zamówienia" />;
  }
  if (k.klucz !== "doreczono" || !p || bezPrzesylki) return null;
  /* Błąd pytania zastępuje drugą linię, żeby podpis nie urósł do trzech. */
  if (pytanie.bladPrzesylki) {
    return <span className="inline-flex items-center gap-1">
      <span className="text-ranga-zle">{pytanie.bladPrzesylki}</span>
      <SprawdzPaczke p={p} {...pytanie} /></span>;
  }
  if (p.waybill === null) return <SprawdzPaczke p={p} {...pytanie} />;
  return <span className="inline-flex items-center gap-1">
    <Numer numer={p.waybill} nazwa="Przesyłka" tytulKopii="Kopiuj numer przesyłki" />
    <SprawdzPaczke p={p} {...pytanie} /></span>;
}

/** Inna sprawa tego zakupu na drodze — łącze, nie krok tej reklamacji. */
function Przystanek({ sprawa, ostatni, przebyta, tutaj }: {
  sprawa: InnaSprawaZakupu; ostatni: boolean; przebyta: boolean; tutaj: boolean;
}) {
  const { nazwa, cel, ikona: Ikona } = KOLEJKI[sprawa.rodzaj];
  if (tutaj) {
    /* Sprawa ekranu: kropka z pierścieniem jak bieżący krok, napis pogrubiony
       i słowo dla czytnika. Barwa sama nie niosłaby stanu (WCAG 1.4.1). */
    return <li data-przystanek={sprawa.rodzaj} data-tutaj="tak" aria-current="location"
      className="flex min-w-[88px] flex-[1_0_88px] flex-col gap-1.5">
      <span className="flex h-6 items-center" aria-hidden="true">
        <span className="flex h-6 w-6 flex-none items-center justify-center">
          <span className="flex h-5 w-5 items-center justify-center rounded-full border-[3px] border-ranga-uwaga bg-white text-ranga-uwaga">
            <Ikona size={9} strokeWidth={2.75} /></span>
        </span>
        {!ostatni && <span className={LINIA(przebyta)} />}
      </span>
      <span className="flex flex-col whitespace-nowrap pr-2">
        <span className="text-sm font-bold text-ranga-uwaga">{wielka(nazwa)}
          <span className="sr-only"> z {dataCyfrowa(sprawa.at)}, ta sprawa</span></span>
        <span className="text-xs text-slate-600">{dzienMiesiac(sprawa.at)} · tu jesteś</span>
      </span>
    </li>;
  }
  /* Nazwa łącza mówi rok i cel kliku: obok kroków bez roku czytnik
     nie ma skąd wziąć, którego roku jest data ani dokąd prowadzi łącze.
     Stan, numer, temat i prowadzący stoją w niej i w podpowiedzi, bo na
     wąskim przystanku mieści się tylko data i jedno słowo stanu. */
  const opis = opisPrzystanku(sprawa, nazwa, cel);
  const stan = stanPrzystanku(sprawa);
  return <li data-przystanek={sprawa.rodzaj} className="flex min-w-[88px] flex-[1_0_88px] flex-col">
    <Link to={adresPrzystanku(sprawa.rodzaj, sprawa.id, sprawa.at)} aria-label={opis} title={opis}
      className="flex flex-col gap-1.5 rounded text-sky-700 hover:text-sky-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700">
      <span className="flex h-6 items-center" aria-hidden="true">
        {/* Koło o połowę mniejsze od kroku i w barwie łącza: to odnośnik
            do innej sprawy, nie etap tej reklamacji. */}
        <span className="flex h-6 w-6 flex-none items-center justify-center">
          <span className="flex h-4 w-4 items-center justify-center rounded-full border-[1.5px] border-current bg-white">
            <Ikona size={9} strokeWidth={2.75} /></span>
        </span>
        {!ostatni && <span className={LINIA(przebyta)} />}
      </span>
      <span className="flex flex-col whitespace-nowrap pr-2">
        <span className="text-sm font-semibold underline underline-offset-2">{wielka(nazwa)}</span>
        <span className="text-xs text-slate-600">{dzienMiesiac(sprawa.at)}</span>
        {/* Stan SŁOWEM pod datą, nie samą barwą ani samą nazwą łącza (WCAG 1.4.1).
            Zwrot i rozmowa nie mają wiersza stanu, więc zostają same z datą:
            zgadnięte „otwarta" byłoby nieprawdą o sprawie zamkniętej. */}
        {stan && <span className={`text-xs ${stan.pilne ? "font-semibold text-ranga-zle" : "text-slate-600"}`}>
          {stan.slowo}</span>}
      </span>
    </Link>
  </li>;
}

/**
 * Stan sprawy na przystanku jednym słowem; `null`, gdy go nie znamy.
 * Termin biegnie tylko otwartej sprawie, a przeterminowany jest pilniejszy
 * od przyszłego, więc oba są czerwone, ale mówią co innego.
 */
function stanPrzystanku(s: InnaSprawaZakupu): { slowo: string; pilne: boolean } | null {
  if (s.otwarta === undefined) return null;
  if (!s.otwarta) return { slowo: "zamknięta", pilne: false };
  if (!s.decyzjaDo) return { slowo: "otwarta", pilne: false };
  return Date.parse(s.decyzjaDo) < Date.now()
    ? { slowo: "po terminie", pilne: true }
    : { slowo: `do ${dzienMiesiac(s.decyzjaDo)}`, pilne: true };
}

/** Nazwa łącza przystanku: rodzaj, data, numer albo temat, stan, prowadzący i cel. */
export function opisPrzystanku(s: InnaSprawaZakupu, nazwa: string, cel: string): string {
  const co = s.numer ? ` ${s.numer}`
    : s.opis ? (s.rodzaj === "zwrot" ? ` nr ${s.opis}` : `: ${s.opis}`) : "";
  const stan = s.otwarta === false ? ", zamknięta"
    : s.otwarta === true && s.decyzjaDo
      ? (Date.parse(s.decyzjaDo) < Date.now() ? `, po terminie ${czas(s.decyzjaDo)}` : `, termin ${czas(s.decyzjaDo)}`)
      : s.otwarta === true ? ", otwarta" : "";
  const prowadzi = s.prowadzi ? `, prowadzi ${s.prowadzi}` : "";
  return `${wielka(nazwa)} z ${dataCyfrowa(s.at)}${co}${stan}${prowadzi} — otwórz ${cel}`;
}

export function DrogaSprawy({ dane, biezaca, bezNumerow = false, bezPrzesylki = false, plaska = false, ...pytanie }:
  { dane: DaneDrogi; biezaca?: BiezacaSprawa; bezNumerow?: boolean;
    /** Ekran sam pokazuje numer listu (i pytanie o paczkę), a numer zamówienia zostawia pasku. */
    bezPrzesylki?: boolean;
    /** Wariant bez własnej kreski i tła — dla karty, która ma już swoje. */
    plaska?: boolean } & PytanieOPaczke) {
  const r = dane.reklamacja;
  /* Reklamacja z krokami pasku nie jest przystankiem, bo stałaby dwa razy. */
  const inne = inneSprawyZakupu(dane.droga, dane.sprawy, r ? { rodzaj: "reklamacja", id: r.id } : null);
  const pozycje = drogaZPrzystankami(krokiDrogi(dane), inne);
  /* Stan ostatniego kroku przed pozycją — przystanek nie ma własnego. */
  let poprzedni: StanKroku | null = null;
  /* BIEŻĄCY KROK W KADRZE OD RAZU. Sześć kroków bywa szersze od kolumny,
     a obecny stoi blisko końca, więc bez tego agent widział historię, a nie to,
     na co sprawa czeka. Przesuwa się sam rząd (`scrollLeft`), bo
     `scrollIntoView` przewijałby też stronę. */
  const rzad = useRef<HTMLOListElement>(null);
  const biezacyKrok = pozycje.findIndex((p) => p.typ === "krok" && p.krok.stan === "biezacy");
  useLayoutEffect(() => {
    const ol = rzad.current;
    const li = ol?.children[biezacyKrok];
    if (!ol || !li) return;
    const wystaje = li.getBoundingClientRect().right - ol.getBoundingClientRect().right;
    if (wystaje > 0) ol.scrollLeft += wystaje + 20;
  }, [biezacyKrok, pozycje.length]);
  return <ol ref={rzad} aria-label="Droga sprawy"
    className={`flex list-none overflow-x-auto ${plaska ? "pb-1" : "border-t border-slate-200 pb-4 pl-5 pr-1 pt-3.5"}`}>
    {pozycje.map((p, i) => {
      const ostatni = i === pozycje.length - 1;
      if (p.typ === "sprawa") {
        return <Przystanek key={`${p.sprawa.rodzaj}-${p.sprawa.id}`} sprawa={p.sprawa} ostatni={ostatni}
          przebyta={poprzedni === "zrobiony"}
          tutaj={biezaca?.rodzaj === p.sprawa.rodzaj && biezaca.id === p.sprawa.id} />;
      }
      const k = p.krok;
      poprzedni = k.stan;
      const Ikona = IKONA_KROKU[k.klucz];
      const dopisek = <Dopisek k={k} dane={dane} pytanie={pytanie} bezNumerow={bezNumerow}
        bezPrzesylki={bezPrzesylki} />;
      return <li key={k.klucz} data-stan={k.stan} aria-current={k.stan === "biezacy" ? "step" : undefined}
        className="flex min-w-[58px] flex-[1_0_auto] flex-col gap-1.5">
        <span className="flex h-6 items-center" aria-hidden="true">
          {k.kwota
            ? <span className="flex h-6 flex-none items-center rounded-full bg-ranga-ok px-2 text-xs font-bold tabular-nums text-white">
                {k.kwota}</span>
            : <span className={`flex h-6 w-6 flex-none items-center justify-center rounded-full ${KOLO[k.stan]}`}>
                <Ikona size={13} strokeWidth={2.5} /></span>}
          {!ostatni && <span className={LINIA(k.stan === "zrobiony")} />}
        </span>
        <span className={`flex flex-col whitespace-nowrap ${ostatni ? "" : "pr-1"}`}>
          {/* Kroki reklamacji nie są przystankami (reklamacja stoi na pasku
              krokami, żeby nie dublować), więc z innego ekranu to jedyna
              droga do niej: łączem jest „Zgłoszenie”, jeden cel i jedna nazwa
              dla czytnika. Na ekranie samej reklamacji łącza nie ma. */}
          {k.klucz === "zgloszenie" && r && !(biezaca?.rodzaj === "reklamacja" && biezaca.id === r.id)
            ? <Link to={`${KOLEJKI.reklamacja.sciezka}/${r.id}`}
                aria-label={`Zgłoszenie${r.otwartoAt ? ` z ${dataCyfrowa(r.otwartoAt)}` : ""}, ${STAN_SLOWEM[k.stan]} — otwórz ${KOLEJKI.reklamacja.cel}`}
                title={`Otwórz ${KOLEJKI.reklamacja.cel}`}
                className="rounded text-sm font-semibold text-sky-700 underline underline-offset-2 hover:text-sky-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700">
                {k.etykieta}</Link>
            : <span className={`text-sm ${NAPIS[k.stan]}`}>
                {k.etykieta}<span className="sr-only">{k.kwota ? ` opłacony: ${k.kwota}` : ""}, {STAN_SLOWEM[k.stan]}</span></span>}
          {liniePodpisu(k).map((l) => <span key={l} className="text-xs text-slate-600">{l}</span>)}
          <span className="text-xs text-slate-600 empty:hidden">{dopisek}</span>
        </span>
      </li>;
    })}
  </ol>;
}
