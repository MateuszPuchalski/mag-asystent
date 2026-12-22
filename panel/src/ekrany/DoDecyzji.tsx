import React, { useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle, Barcode, ChevronRight, CircleCheck, Inbox, ListChecks, MessageSquareReply,
  FlaskConical, Package, PackageSearch, PlugZap, ShieldQuestion, Truck, Undo2,
  ClipboardList, PackageX, ExternalLink, CalendarClock,
} from "lucide-react";
import {
  useDoDecyzji, useKlientPowiadomiony, useTerminy, type AkcjaDecyzji, type Obszar, type PozycjaDecyzji, type ZrodloDecyzji,
} from "../api/decyzje";
import { useSledzDosylkeZwrotu } from "../api/zwroty";
import type { DosylkaZalozona, SprawaZTerminem } from "../api/typy";
import { Blad, FiltrSegmentowy, Karta, NaglowekSekcji, Przycisk, Pusto, czas, kiedy, wiek } from "../ui";

/* ── DO DECYZJI — ekran startowy biura ─────────────────────────────────────
   Cel biura z `docs/obsluga-klienta.md` §7: rozstrzyga to, czego hala nie
   rozstrzygnie sama. Ten ekran jest tym celem w jednym widoku — dlatego
   stoi pod `/obsluga/`, a Zadania pod `/obsluga/zadania`.

   WIERSZ PROWADZI TAM, GDZIE SPRAWĘ SIĘ ROZSTRZYGA. Tu nie ma przycisków
   decyzji: wyjątek dostawy rozstrzyga się przy fakturze i jej zdjęciach,
   reklamację przy czacie z kupującym. Przycisk „uznaj" na tej liście
   kazałby decydować bez dowodów — a to jest dokładnie to, czego biuro
   robić nie powinno.

   DWA WYJĄTKI, decyzją właściciela. Pierwszy:
   „Śledź dosyłkę” przy odmowie złożonej w panelu Allegro. Decyzja już zapadła —
   biuro odmówiło kodem „Wysłaliśmy nowy towar” — a przycisk ją rejestruje
   w sprawie klienta. Dowodów do tego nie trzeba, a wiersz prowadzący na
   zwrot kosztowałby drugie kliknięcie za nic. Jeden skutek nie jest samą
   rejestracją: krok „dosłać” zastępuje krok ustawiony ręką, więc ekran
   mówi, co zastąpił.

   Drugi: „Klient powiadomiony” przy braku z kompletacji. List do klienta
   biuro pisze w Allegro, bo WERTIS nie zakłada tam wątku. Przycisk rejestruje
   list i stawia krok w sprawie klienta: czekamy na jego wybór. Sam status go
   nie zastąpi, bo zamówienie czeka w statusie braku na odpowiedź klienta. */

const IKONY: Record<ZrodloDecyzji, React.ComponentType<{ size?: number; className?: string }>> = {
  dostawy: Truck, odpowiedzi: MessageSquareReply, kosze: Package, zapisy: AlertTriangle,
  kody: Barcode, allegro: PlugZap, reklamacje: ShieldQuestion, zwroty: Undo2,
  skrzynka: Inbox, sonda: FlaskConical,
  /* Zadanie odesłane przez halę — `odeslaneZadania` w `do-decyzji.ts`. */
  zadania: ClipboardList,
  dosylki: PackageSearch,
  braki: PackageX,
  /* Lustro Sellasist, które stoi przy ustawionym statusie braku. */
  sellasist: PlugZap,
};

const NAZWY: Record<ZrodloDecyzji, string> = {
  dostawy: "Dostawy", odpowiedzi: "Odpowiedź z hali", kosze: "Kosze", zapisy: "Zapis do Subiekta",
  kody: "Kody kreskowe", allegro: "Konto Allegro", reklamacje: "Reklamacje", zwroty: "Zwroty",
  skrzynka: "Skrzynka", sonda: "Test na żywo", zadania: "Zadanie hali",
  dosylki: "Dosyłka", braki: "Brak z kompletacji", sellasist: "Sellasist",
};

/* Podpowiedź pod nagłówkiem grupy, raz na grupę jak pytanie. Przy braku
   z kompletacji drogi są trzy, a wybiera człowiek, bo o tym, co nieistotne,
   mówi cel zakupu klienta. Przycisków na trzy drogi tu nie ma: każdą
   załatwia się w Allegro, a lista ma tylko przypomnieć, z czego wybierać. */
const PODPOWIEDZI: Partial<Record<ZrodloDecyzji, string>> = {
  braki: "Do wyboru: anulować zamówienie, zapytać o wysyłkę niepełnej paczki albo wysłać bez nieistotnego "
    + "towaru i zwrócić za niego pieniądze.",
};

type Filtr = "wszystko" | Obszar;

function Wiek({ p }: { p: PozycjaDecyzji }) {
  if (!p.od) return p.pilne
    ? <span className="shrink-0 rounded bg-red-100 px-2 py-0.5 text-xs font-bold text-ranga-zle">pilne</span>
    : null;
  const ms = Math.max(0, Date.now() - Date.parse(p.od));
  /* Młodsze niż doba w GODZINACH, jak „9 godz." w skrzynce. Minuty w pastylce
     wieku nie zmieniają decyzji, a „22 g 27 min" czyta się wolniej niż „22 godz.".
     Pod godziną i od doby zostaje `wiek()`: tam minuty albo dni niosą informację,
     a sama funkcja ma osiem innych wołających (alarm synchronizacji liczy minuty). */
  const godzin = Math.floor(ms / 3_600_000);
  const napis = godzin >= 1 && godzin < 24 ? `${godzin} godz.` : wiek(ms);
  /* Czerwień TYLKO przy pilnym — kolor zapalany zawsze uczy go ignorować. */
  return <span className={`shrink-0 rounded px-2 py-0.5 text-xs font-semibold tabular-nums ${
    p.pilne ? "bg-red-100 text-ranga-zle" : "bg-slate-100 text-slate-600"}`}
    title={p.pilne ? "Termin minął albo mija" : "Od kiedy czeka"}>{napis}</span>;
}

/* ── PYTANIE RAZ, SPRAWY POD NIM ───────────────────────────────────────
   Decyzja właściciela. Pytanie stoi raz, w nagłówku grupy, a wiersz niesie
   tylko sprawę i jej wiek — powtarzane w każdym wierszu byłoby szumem.

   PANEL NICZEGO NIE SORTUJE. Grupy stają tam, gdzie serwer postawił
   pierwszą sprawę z danym pytaniem, a w grupie zostaje kolejność serwera.
   Dwie reguły sortowania rozjechałyby się, więc tu jest tylko podział
   listy serwera. Ceną jest to, że młodsza sprawa znanego pytania staje nad
   starszą sprawą innego. Biuro i tak rozstrzyga pytanie naraz dla całej
   grupy. */
export function grupujPoPytaniu(pozycje: PozycjaDecyzji[]): PozycjaDecyzji[][] {
  const grupy = new Map<string, PozycjaDecyzji[]>();
  for (const p of pozycje) {
    const klucz = `${p.zrodlo}\n${p.pytanie}`;
    const g = grupy.get(klucz);
    if (g) g.push(p); else grupy.set(klucz, [p]);
  }
  return [...grupy.values()];
}

function Grupa({ pozycje, onZalozona }: { pozycje: PozycjaDecyzji[]; onZalozona: (w: DosylkaZalozona) => void }) {
  const [pierwsza] = pozycje;
  const Ikona = IKONY[pierwsza!.zrodlo];
  const podpowiedz = PODPOWIEDZI[pierwsza!.zrodlo];
  return <li className="border-t border-slate-200 first:border-t-0">
    <h4 className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pb-1 pt-4">
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-600">
        <Ikona size={16} /></span>
      <b className="font-semibold">{pierwsza!.pytanie}</b>
      <span className="text-sm text-slate-600">{NAZWY[pierwsza!.zrodlo]} · {pozycje.length}</span>
    </h4>
    {podpowiedz && <p className="pb-1 pl-14 pr-4 text-xs text-slate-600">{podpowiedz}</p>}
    <ul className="pb-2.5">{pozycje.map((p) => <Wiersz key={p.klucz} p={p} onZalozona={onZalozona} />)}</ul>
  </li>;
}

/** Druga linijka wiersza, poza odnośnikiem: nazwa odnośnika i tak jej nie niesie. */
function Szczegol({ tekst }: { tekst: string }) {
  return <p className="pb-1.5 pl-14 pr-4 text-xs text-slate-600">{tekst}</p>;
}

function Wiersz({ p, onZalozona }: { p: PozycjaDecyzji; onZalozona: (w: DosylkaZalozona) => void }) {
  if (p.akcja?.rodzaj === "brak_powiadomiony") return <WierszBraku p={p} akcja={p.akcja} onZalozona={onZalozona} />;
  /* Wcięcie pod tekstem pytania, nie pod ikoną: oko zjeżdża z pytania
     prosto na sprawy, które ono obejmuje. */
  const tresc = <>
    <span className="min-w-0 flex-1 truncate text-sm">{p.co}</span>
    <Wiek p={p} />
  </>;
  if (p.akcja?.rodzaj === "sledz_dosylke") {
    return <WierszDosylki p={p} zwrotId={p.akcja.zwrotId} tresc={tresc} onZalozona={onZalozona} />;
  }
  /* Nazwa odnośnika niesie też pytanie: czytnik ekranu dostaje wiersz
     bez nagłówka grupy, a „FZ 802 · 2 wyjątki" samo nie mówi, co zrobić. */
  return <li>
    <Link to={p.cel.panel} aria-label={`${p.pytanie} — ${p.co}`}
      className="flex items-center gap-3 py-2 pl-14 pr-4 hover:bg-slate-50">{tresc}
      <ChevronRight size={16} className="shrink-0 text-slate-500" aria-hidden /></Link>
    {p.szczegol && <Szczegol tekst={p.szczegol} />}
  </li>;
}

/**
 * Wiersz odmowy z panelu Allegro z przyciskiem „Śledź dosyłkę”.
 *
 * Przycisk stoi OBOK odnośnika, nie w nim: przycisk w `<a>` to niepoprawny
 * HTML, a kliknięcie łapałyby oba. Wiersz dalej prowadzi na zwrot — kto chce
 * spojrzeć na dowody przed kliknięciem, ma je o jedno kliknięcie dalej.
 * Po sukcesie wiersz schodzi sam, bo serwer liczy listę od nowa. Wynik
 * oddaje więc wyżej, zanim zniknie — zdanie o zastąpionym kroku musi go
 * przeżyć.
 */
function WierszDosylki({ p, zwrotId, tresc, onZalozona }: {
  p: PozycjaDecyzji; zwrotId: number; tresc: React.ReactNode; onZalozona: (w: DosylkaZalozona) => void;
}) {
  const sledz = useSledzDosylkeZwrotu();
  return <li>
    <div className="flex items-center gap-2 pr-4 hover:bg-slate-50">
      <Link to={p.cel.panel} aria-label={`${p.pytanie} — ${p.co}`}
        className="flex min-w-0 flex-1 items-center gap-3 py-1.5 pl-14">{tresc}</Link>
      <Przycisk className="shrink-0 text-xs" disabled={sledz.isPending} aria-busy={sledz.isPending}
        aria-label={`Śledź dosyłkę — ${p.co}`}
        onClick={() => sledz.mutate({ id: zwrotId }, { onSuccess: onZalozona })}>
        {sledz.isPending ? "Zakładam…" : "Śledź dosyłkę"}</Przycisk>
    </div>
    {p.szczegol && <Szczegol tekst={p.szczegol} />}
    {sledz.error && <p role="alert" className="pb-2 pl-14 pr-4 text-xs font-semibold text-ranga-zle">
      Śledzenia dosyłki nie założono — {(sledz.error as Error).message}</p>}
  </li>;
}

/**
 * Wiersz braku z kompletacji: profil klienta, zamówienie w Allegro i „Klient powiadomiony”.
 *
 * Kolejność idzie za pracą agenta. Profil mówi, kim jest klient, Allegro to
 * miejsce listu, a przycisk zamyka wiersz po wysłaniu. Przycisk stoi obok
 * odnośnika z tego samego powodu co przy dosyłce.
 *
 * Opis braku się nie ucina. Nazwa brakującego towaru rozstrzyga, którą drogę
 * wybrać, a ucięta kazałaby otworzyć profil tylko po to, żeby ją doczytać.
 */
function WierszBraku({ p, akcja, onZalozona }: {
  p: PozycjaDecyzji; akcja: Extract<AkcjaDecyzji, { rodzaj: "brak_powiadomiony" }>;
  onZalozona: (w: DosylkaZalozona) => void;
}) {
  const powiadom = useKlientPowiadomiony();
  return <li>
    <div className="flex items-center gap-3 pr-4 hover:bg-slate-50">
      <Link to={p.cel.panel} aria-label={`${p.pytanie} — ${p.co}`}
        className="flex min-w-0 flex-1 items-center gap-3 py-1.5 pl-14">
        <span className="min-w-0 flex-1 text-sm">{p.co}</span>
        <Wiek p={p} />
      </Link>
      {/* Bez adresu w konfiguracji odnośnika nie ma wcale. Martwy odnośnik
          kazałby szukać zamówienia w Allegro ręcznie, a wyglądałby na gotowy. */}
      {akcja.allegro && <a href={akcja.allegro} target="_blank" rel="noopener noreferrer"
        aria-label={`Zamówienie w Allegro — ${p.co}`}
        className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900">
        Zamówienie w Allegro<ExternalLink size={12} aria-hidden /></a>}
      <Przycisk className="shrink-0 text-xs" disabled={powiadom.isPending} aria-busy={powiadom.isPending}
        aria-label={`Klient powiadomiony — ${p.co}`}
        onClick={() => powiadom.mutate({ zamowienieId: akcja.zamowienieId, statusAt: akcja.statusAt },
          { onSuccess: onZalozona })}>
        {powiadom.isPending ? "Zapisuję…" : "Klient powiadomiony"}</Przycisk>
    </div>
    {p.szczegol && <Szczegol tekst={p.szczegol} />}
    {powiadom.error && <p role="alert" className="pb-2 pl-14 pr-4 text-xs font-semibold text-ranga-zle">
      Powiadomienia nie zapisano — {(powiadom.error as Error).message}</p>}
  </li>;
}

/* ── TERMINY ─────────────────────────────────────────────────────────────
   Sprawy z terminem dziś albo po terminie, dla całego biura naraz. Termin,
   którego nikt nie widzi, mija po cichu, a osobnego ekranu „Moje” już nie
   ma. Stoją nad decyzjami, bo termin nie czeka, a decyzja czeka.

   PUSTA LISTA NIE RYSUJE NIC. „Brak terminów” stałby codziennie i oko
   nauczyłoby się go omijać. Błąd zapytania rysuje się jednak zawsze: brak
   danych to nie „nic nie mija”.

   Kolejność i granica „po terminie” są serwera, jak przy decyzjach. */
const KOLEJKI: Record<SprawaZTerminem["kolejka"], string> = {
  klient: "Sprawa klienta", reklamacja: "Reklamacja",
};

function Termin({ s }: { s: SprawaZTerminem }) {
  /* Czerwień tylko po terminie, jak w pastylce wieku. Słowo stoi obok
     barwy, bo samej barwy czytnik ekranu nie przeczyta. */
  return <span className={`shrink-0 rounded px-2 py-0.5 text-xs font-semibold tabular-nums ${
    s.poTerminie ? "bg-red-100 text-ranga-zle" : "bg-slate-100 text-slate-600"}`}
    title={czas(s.terminDo)}>
    {s.poTerminie ? `po terminie · ${kiedy(s.terminDo)}` : `dziś ${kiedy(s.terminDo)}`}</span>;
}

function Terminy() {
  const dane = useTerminy();
  const sprawy = dane.data?.sprawy ?? [];
  if (dane.error && !dane.data) {
    return <Karta className="overflow-hidden p-0" role="region" aria-label="Terminy">
      <Blad>Terminów nie wczytano — {(dane.error as Error).message}</Blad>
    </Karta>;
  }
  if (sprawy.length === 0) return null;
  return <Karta className="overflow-hidden p-0" role="region" aria-label="Terminy">
    <div className="border-b border-slate-200 px-4 py-2.5">
      <NaglowekSekcji jako="h3" ikona={<CalendarClock size={14} />}>
        Terminy · {sprawy.length}</NaglowekSekcji>
    </div>
    <ul className="py-1.5">{sprawy.map((s) => <li key={`${s.kolejka}:${s.id}`}>
      <Link to={s.cel} className="flex items-center gap-3 px-4 py-1.5 hover:bg-slate-50">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{s.opis}</span>
          <span className="block text-xs text-slate-600">
            {KOLEJKI[s.kolejka]} · {s.prowadzi ? `prowadzi ${s.prowadzi}` : "nikt nie prowadzi"}</span>
        </span>
        <Termin s={s} />
        <ChevronRight size={18} className="shrink-0 text-slate-600" aria-hidden />
      </Link>
    </li>)}</ul>
  </Karta>;
}

/* ── JEDNA LISTA „DO ZROBIENIA" ─────────────────────────────────────────────
   Ekran odpowiada na jedno pytanie: co czeka na biuro. Spraw prowadzonych
   i wzmianek tu nie ma, bo pracę na sprawach prowadzi agent, a człowiek
   rozstrzyga to, czego agent rozstrzygnąć nie może. Wyjątkiem są terminy
   dziś i po terminie: tych agent nie przesunie za człowieka.

   TO JEST ODCZYT, nie kolejna kolejka. Wiersz prowadzi na ekran, gdzie
   sprawę się załatwia; wspólnego statusu nie ma. */
export function DoDecyzji() {
  const dane = useDoDecyzji();
  const [filtr, setFiltr] = useState<Filtr>("wszystko");
  /* Kroki zastąpione kliknięciem „Śledź dosyłkę”. Sprawa klienta
     mogła mieć krok, który ktoś ustawił sam — np. „Oddzwonić w sprawie
     faktury” — a dosyłka go zastępuje. Wiersz znika po kliknięciu, więc bez
     tego zdania stary krok przepadłby po cichu: dziennik niesie tylko jego
     długość. To samo zdanie stoi na ekranie zwrotu przy odmowie z WERTIS. */
  const [zastapione, setZastapione] = useState<DosylkaZalozona[]>([]);
  const poZalozeniu = (w: DosylkaZalozona) => {
    if (w.zastapil) setZastapione((z) => [...z, w]);
  };
  /* Źródło spoza słownika (dawne „dyskusje") nie ma ikony ani nazwy grupy,
     więc je pomijamy zamiast wywracać listę na brakującej ikonie. */
  const pozycje = (dane.data?.pozycje ?? [])
    .filter((p) => Object.hasOwn(NAZWY, p.zrodlo))
    .filter((p) => filtr === "wszystko" || p.obszar === filtr);
  const l = dane.data?.liczniki;

  /* Własny scroller — jak w Zadaniach; rama panelu nie przewija za ekrany.

     BEZ TYTUŁU „Do zrobienia", bo powtarzałby podświetloną zakładkę tuż
     nad nim. Nagłówek sekcji bierze `NaglowekSekcji` i licznik po kropce,
     jak „Zawartość · 4" w koszu. */
  return <div className="space-y-4 lg:h-full lg:overflow-y-auto">
    <Terminy />
    <Karta className="overflow-hidden p-0" role="region" aria-label="Do decyzji biura">
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 px-4 py-2.5">
        <NaglowekSekcji jako="h3" ikona={<ListChecks size={14} />} className="mr-auto">
          Do decyzji biura{l ? ` · ${l.wszystko}` : ""}</NaglowekSekcji>
        {/* „Wszystko" bez licznika: tę samą liczbę niesie już
            nagłówek, a dwie kopie jednego faktu to jedna za dużo. */}
        <FiltrSegmentowy<Filtr> wybrany={filtr} onWybierz={setFiltr} pozycje={[
          { klucz: "wszystko", etykieta: "Wszystko" },
          { klucz: "magazyn", etykieta: "Magazyn", ile: l?.magazyn },
          { klucz: "obsluga", etykieta: "Obsługa klienta", ile: l?.obsluga },
        ]} />
      </div>
      <Blad>{(dane.error as Error | null)?.message}</Blad>
      {dane.isLoading
        ? <Pusto waga="lista">Wczytuję…</Pusto>
        : pozycje.length === 0
          ? <p className="flex items-center gap-2 px-4 py-2 text-sm text-slate-500">
              <CircleCheck size={16} />Nic nie czeka na biuro.</p>
          : <ul>{grupujPoPytaniu(pozycje).map((g) =>
              <Grupa key={g[0]!.klucz} pozycje={g} onZalozona={poZalozeniu} />)}</ul>}
      {zastapione.map((w, i) => <p key={i} role="status"
        className="flex flex-wrap items-center gap-x-2 border-t border-slate-200 px-4 py-2 text-xs text-slate-600">
        <span>Krok sprawy klienta {w.login}: „{w.krok}” zamiast „{w.zastapil}”</span>
        <Link to={`/obsluga/klient/${encodeURIComponent(w.login)}`}
          className="text-sky-700 underline underline-offset-2 hover:text-sky-900">profil klienta</Link>
      </p>)}
    </Karta>
  </div>;
}
