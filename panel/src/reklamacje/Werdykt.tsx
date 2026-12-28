import React, { useEffect, useId, useRef, useState } from "react";
import { AlertTriangle, Check, Clock, X } from "lucide-react";
import type {
  PropozycjaAutomatu, Reklamacja, WiadomoscReklamacji, Werdykt as KodWerdyktu,
} from "../api/typy";
import { czas, dniSlowo, dzien, dzienMiesiac, Skopiuj } from "../ui";
import { zlote } from "../api/zwroty";
import { STATUS_ALLEGRO, rozstrzygniecie, znanyStatus } from "./statusy";
import { LIMIT_ZNAKOW } from "./Edytor";
import { DlugaTresc, scisle, zawieraOpis } from "./tresc";
import { rozliczenieWerdyktu, UZNANIE_ZYCZENIA, wiadomoscUznania, zyczenieKlienta } from "./slownik";

/* ── KARTA „DECYZJA” ─────────────────────────────────────────────────────────
   Pierwszy element prawej kolumny i jedyne miejsce nieodwracalnego kroku.
   Karta rysuje się sama, z ramą, bo ekran stawia ją bez opakowania.

   KARTA NIESIE TO, OD CZEGO ZALEŻY DECYZJA: termin, życzenie klienta i ile
   zapłacił. Rozmowa odjeżdża w górę, a te trzy fakty mają stać przy
   przyciskach.

   ZWINIĘTA TO DWA PRZYCISKI W BARWACH GAŁĘZI. Zieleń uznania i czerwień
   odmowy niosą znaczenie razem z ikoną i słowem (WCAG 1.4.1). Bursztyn tu
   nie wraca: w panelu znaczy „to idzie teraz do klienta” i należy do
   wysyłki odpowiedzi w czacie, dwie kolumny dalej.

   ROZWINIĘTA POKAZUJE WYBRANĄ GAŁĄŹ, nie wszystkie jedenaście wartości
   Allegro. Agent wybrał już uznanie albo odmowę, a druga połowa listy
   spychała wysyłkę pod krawędź ekranu. Drugą gałąź otwiera jedno łącze.
   Gdy werdykt wynika z życzenia klienta albo z propozycji automatu, stoi
   gotowy w jednym wierszu z „Zmień”, a lista czeka zwinięta.

   DWIE DECYZJE, POTEM DWA TEKSTY. Rodzaj werdyktu i los towaru stoją razem
   u góry, a wiadomości pod nimi. Teksty wynikają z decyzji, więc agent
   czyta je na końcu, tuż przed zgodą.

   UZNANIE DOSTAJE GOTOWĄ WIADOMOŚĆ, bo jej treść wynika z werdyktu. Tekst
   idzie za wyborem i kwotą, dopóki agent go nie ruszy. Odmowa zostaje pusta:
   uzasadnienie zależy od sprawy (`wiadomoscUznania`).

   ZGODA ZOSTAJE, decyzją właściciela. Allegro
   drugiego werdyktu nie przyjmie, więc zamiast cofnięcia jest kliknięcie
   w zdanie „Allegro dostanie: …”. Zmiana werdyktu, kwoty albo towaru zdejmuje
   ptaszek, bo zgoda dotyczy konkretnej decyzji, a nie formularza.

   TOWAR: JAWNY WYBÓR BEZ DOMYŚLNEGO, a nie pole wyboru. Pole
   wyboru ma tylko dwa stany, więc „nie odhaczone” czytałoby się jak „towar
   zostaje”, choć agent o towarze nie pomyślał. Obie odpowiedzi kosztują:
   jedna oddaje sztukę, druga każe klientowi pakować paczkę. Stanowisko
   wychodzi osobną wiadomością typu Allegro, więc niesie własną treść.

   PO WERDYKCIE KARTA MÓWI, CO WYSZŁO I CO Z TEGO WIADOMO. Ponowienie dostaje
   wyłącznie `send_failed`: przy niepewnym losie drugi strzał mógłby być
   drugim werdyktem. Werdykt z Centrum Sprzedaży nie udaje naszego.        */

/** Od ilu znaków przed sufitem licznik w ogóle się pokazuje — jak w edytorze. */
const PROG_LICZNIKA = 500;

/** „12,50" albo „12.50" → grosze; śmieci dają `null`, a nie zero. */
export function naGrosze(tekst: string): number | null {
  const t = tekst.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

export type DecyzjaOTowarze = "wymagany" | "niewymagany";

export interface ZadanieWerdyktu {
  werdykt: KodWerdyktu;
  wiadomosc: string;
  kwotaGrosze: number | null;
  /** Stanowisko o towarze — tylko przy uznaniu, gdy los towaru nie zapadł. */
  towar?: { decyzja: DecyzjaOTowarze; tresc: string };
}

/* Kolejność i krótkie nazwy dla biura. Pełne zdania serwera
   (`werdyktNazwa`) zostają dla stanu po werdykcie, który pisze serwer. */
const UZNAJE: Array<[KodWerdyktu, string]> = [
  ["ACCEPTED_REPAIR", "Naprawa"],
  ["ACCEPTED_EXCHANGE", "Wymiana na nowy"],
  ["ACCEPTED_REFUND", "Zwrot pieniędzy"],
  ["ACCEPTED_PARTIAL_REFUND", "Częściowy zwrot pieniędzy"],
];
const ODRZUCAM: Array<[KodWerdyktu, string]> = [
  ["REJECTED_ADDITIONAL_REQUIREMENTS_NOT_COMPLETED", "Klient nie uzupełnił wymagań"],
  ["REJECTED_PRODUCT_NOT_RETURNED", "Towar do nas nie wrócił"],
  ["REJECTED_PRODUCT_DAMAGED_BY_USER", "Uszkodzenie z winy kupującego"],
  ["REJECTED_PRODUCT_CONFORMS_TO_CONTRACT", "Towar zgodny z umową"],
  ["REJECTED_MINOR_DEFECT", "Wada nieistotna"],
  ["REJECTED_OTHER", "Inny powód"],
  ["REJECTED_CLAIM_WITHDRAWN_BY_BUYER", "Klient wycofał reklamację"],
];
const KROTKO = Object.fromEntries([...UZNAJE, ...ODRZUCAM]) as Record<KodWerdyktu, string>;

/** Zdania startowe stanowiska o towarze — do edycji, nie do wysłania w ciemno. */
const ZDANIE_O_TOWARZE = {
  wymagany: "Prosimy o odesłanie reklamowanego towaru na adres sklepu. Po otrzymaniu paczki zrealizujemy uznaną reklamację.",
  niewymagany: "Towaru nie trzeba odsyłać. Uznaną reklamację zrealizujemy bez zwrotu przesyłki.",
} as const;

/** Jak wybór o towarze brzmi w podsumowaniu i w podpisie pola. */
const TOWAR_SLOWEM: Record<DecyzjaOTowarze, string> = {
  wymagany: "do odesłania", niewymagany: "zostaje u klienta",
};

/** Kwota w wiadomości do klienta: „15,00 zł”, bo kod waluty to język panelu. */
const kwotaDlaKlienta = (grosze: number, waluta: string) =>
  (waluta === "PLN" ? `${naPole(grosze)} zł` : zlote(grosze, waluta));

/** Grosze → zapis pola kwoty: „15,00”. */
const naPole = (grosze: number) => (grosze / 100).toFixed(2).replace(".", ",");

const uznanie = (kod: string | null) => (kod ?? "").startsWith("ACCEPTED");

/* Barwy gałęzi: tło, pismo i przycisk. Tokeny rangi, nie hexy. */
const TON = {
  ok: { tlo: "bg-emerald-50", pismo: "text-ranga-ok", przycisk: "bg-ranga-ok text-white", radio: "accent-ranga-ok" },
  zle: { tlo: "bg-red-50", pismo: "text-ranga-zle", przycisk: "bg-ranga-zle text-white", radio: "accent-ranga-zle" },
} as const;

/** Ile klient zapłacił za reklamowany towar; `null`, gdy nie wiemy. */
function ileZaplacil(r: Reklamacja): number | null {
  return r.kwotaZrodlo === "paragon" && r.kwotaGrosze != null ? r.kwotaGrosze
    : r.cenaParagonuGrosze != null && r.ilosc != null ? r.cenaParagonuGrosze * r.ilosc : null;
}

/** Czego klient chce i ile zapłacił; bez obu faktów wiersza nie ma. */
function Zyczenie({ r }: { r: Reklamacja }) {
  const chce = zyczenieKlienta(r);
  const zaplacil = ileZaplacil(r);
  if (!chce && zaplacil === null) return null;
  return <p className="text-sm text-slate-700">
    {chce && <b className="text-slate-900">{chce}</b>}
    {chce && zaplacil !== null && " · "}
    {zaplacil !== null && `${chce ? "zapłacił" : "Klient zapłacił"} ${zlote(zaplacil, r.waluta)}`}
  </p>;
}

/** Termin decyzji przy tytule karty; barwy te same co na wierszu kolejki. */
function Termin({ r }: { r: Reklamacja }) {
  if (!r.decyzjaDo || r.dniDoTerminu === null || r.poTerminie) return null;
  const dni = r.dniDoTerminu;
  const ton = dni <= 0 ? "bg-red-50 text-ranga-zle"
    : dni <= 3 ? "bg-orange-50 text-ranga-uwaga" : "bg-slate-100 text-ranga-nic";
  return <span className={`shrink-0 rounded-full px-2.5 text-xs font-bold leading-6 ${ton}`}>
    do {dzienMiesiac(r.decyzjaDo)} · {dni <= 0 ? "dziś" : dniSlowo(dni)}</span>;
}

/** Rama karty — ta sama we wszystkich stanach, bo ekran nie dokłada własnej. */
function Karta({ etykieta, obrys = "", obok, reklamacja, children }: {
  etykieta: string; obrys?: string; obok?: React.ReactNode; reklamacja: Reklamacja; children: React.ReactNode;
}) {
  const id = useId();
  return <section aria-labelledby={id} className={`card flex flex-col gap-2.5 px-5 py-4 ${obrys}`}>
    <div className="flex items-center justify-between gap-3">
      <h2 id={id} className="text-naglowek font-bold">{etykieta}</h2>{obok}</div>
    <Zyczenie r={reklamacja} />
    {children}
  </section>;
}

/** Kto i kiedy wysłał — bez rodzaju gramatycznego, bo panel nie zna płci osoby. */
function ktoKiedy(r: Reklamacja): string {
  return [r.werdyktAt && `wysłano ${czas(r.werdyktAt)}`, r.werdyktPrzez].filter(Boolean).join(" · ");
}

/** Nazwa wysłanego werdyktu z kwotą i towarem — jedno zdanie, jak w podsumowaniu formularza. */
function nazwaWyslanego(r: Reklamacja): string {
  const nazwa = r.werdyktNazwa ?? KROTKO[r.werdykt as KodWerdyktu] ?? String(r.werdykt);
  const kwota = r.werdyktKwotaGrosze !== null ? ` ${zlote(r.werdyktKwotaGrosze, r.waluta)}` : "";
  const towar = r.zwrotTowaru ? `, towar ${TOWAR_SLOWEM[r.zwrotTowaru]}` : "";
  return `${nazwa}${kwota}${towar}`;
}

export function Werdykt({
  reklamacja: r, czat = [], trwa, blad, bladTowaru = "", onWerdykt, onSprawdz, sprawdza = false, automat,
  onNastepna,
}: {
  reklamacja: Reklamacja;
  /** Werdykt automatu w trybie cienia. Podpowiada, nigdy nie wysyła. */
  automat?: PropozycjaAutomatu;
  /** Rozmowa sprawy — tylko po to, żeby nie powtarzać wiadomości werdyktu,
      którą Allegro oddało w rozmowie. Bez niej karta pokazuje ją jak dotąd. */
  czat?: WiadomoscReklamacji[];
  trwa: boolean;
  /** Zdanie z serwera pod formularzem: konflikt, sufit kwoty, odmowa Allegro. */
  blad: string;
  /* Krok „towar do odesłania?” po werdykcie zszedł z ekranu decyzją
     właściciela. Zostaje samo zdanie błędu, bo stanowisko, które nie wyszło,
     agent pisze w czacie. */
  bladTowaru?: string;
  onWerdykt: (z: ZadanieWerdyktu) => void;
  /** „Sprawdź w Allegro teraz” przy niepewnym losie; bez obsługi przycisku nie ma. */
  onSprawdz?: () => void;
  sprawdza?: boolean;
  /** Przejście do następnej sprawy z listy po wysłanym werdykcie. */
  onNastepna?: () => void;
}) {
  const [galaz, setGalaz] = useState<"uznaje" | "odrzucam" | null>(null);
  const [kod, setKod] = useState<KodWerdyktu | null>(null);
  /* Lista rodzajów zwija się tylko przy werdykcie gotowym na starcie. Wybrany
     z listy jej nie zwija, bo strzałka klawiatury zaznacza po drodze każdy. */
  const [lista, setLista] = useState(true);
  const [kwota, setKwota] = useState("");
  const [wiadomosc, setWiadomosc] = useState("");
  const [zgoda, setZgoda] = useState(false);
  const [towar, setTowar] = useState<DecyzjaOTowarze | null>(null);
  const [trescTowaru, setTrescTowaru] = useState("");
  const grupa = useId();
  const formularz = useRef<HTMLFormElement | null>(null);
  /* Po zwinięciu fokus wraca na przycisk, z którego agent przyszedł. Inaczej
     ląduje na `body` i klawiatura zaczyna stronę od początku. */
  const powrot = useRef<"uznaje" | "odrzucam" | null>(null);
  const przyciski = useRef<Record<string, HTMLButtonElement | null>>({});

  /* Formularz czyści się przy ZMIANIE SPRAWY — inaczej werdykt pisany do
     jednej reklamacji wyjechałby do drugiej po strzałce w kolejce. */
  useEffect(() => {
    setGalaz(null); setKod(null); setZgoda(false); setKwota(""); setWiadomosc("");
    setTowar(null); setTrescTowaru("");
  }, [r.id]);

  /* Fokus idzie za kliknięciem: po rozwinięciu na wybraną wartość albo na
     pierwszą pozycję gałęzi, po zwinięciu z powrotem na przycisk. */
  useEffect(() => {
    if (galaz !== null) {
      const f = formularz.current;
      const rodzaje = f ? [...f.querySelectorAll<HTMLInputElement>(`input[name="${grupa}"]`)] : [];
      /* Przy gotowym werdykcie listy nie ma, więc fokus idzie do pierwszego
         pytania, które zostało: kwoty, towaru albo wiadomości. */
      const cel = rodzaje.find((p) => p.checked) ?? rodzaje[0]
        ?? f?.querySelector<HTMLElement>("input:not([type=checkbox]), textarea");
      cel?.focus();
    } else if (powrot.current) {
      przyciski.current[powrot.current]?.focus();
      powrot.current = null;
    }
  }, [galaz, grupa, lista]);

  /* Wybór towaru otwiera drugą wiadomość do klienta. Przyklejona stopka
     zgody zasłoniłaby ją, a zgoda obejmuje obie, więc pole wchodzi w kadr. */
  const poleTowaru = useRef<HTMLLabelElement | null>(null);
  useEffect(() => { if (towar !== null) poleTowaru.current?.scrollIntoView?.({ block: "nearest" }); }, [towar]);

  const status = r.werdyktStatus;
  const wydany = status === "sent" || status === "send_uncertain" || status === "sending";
  const uAllegro = rozstrzygniecie(r.statusAllegro);
  /* Równość po ściśnięciu łapie krótkie zdania, zawarcie — nasze zdanie
     wklejone przez Allegro w dłuższą wiadomość (próg dubla z `tresc.tsx`). */
  const wiadomoscWerdyktu = r.werdyktWiadomosc ?? "";
  const wRozmowie = wiadomoscWerdyktu !== "" && czat.some((w) => w.autorRola === "SELLER"
    && (scisle(w.tresc) === scisle(wiadomoscWerdyktu) || zawieraOpis(w.tresc, wiadomoscWerdyktu)));

  const gotowaWiadomosc = (k: KodWerdyktu | null, pole: string) => {
    const g = naGrosze(pole);
    return wiadomoscUznania(k, r.numer ?? r.externalId, g !== null && g > 0 ? kwotaDlaKlienta(g, r.waluta) : null);
  };
  /* Gotowy tekst idzie za werdyktem i kwotą tylko wtedy, gdy agent go nie
     ruszył. Poprawiony zostaje, bo to już słowa agenta. */
  const zmien = (k: KodWerdyktu | null, pole: string) => {
    if (wiadomosc === "" || wiadomosc === gotowaWiadomosc(kod, kwota)) setWiadomosc(gotowaWiadomosc(k, pole));
    setKod(k); setKwota(pole); setZgoda(false);
  };

  const otworz = (g: "uznaje" | "odrzucam",
    start?: { kod: KodWerdyktu | null; wiadomosc: string; kwota: number | null }) => {
    powrot.current = g;
    setGalaz(g);
    const nowyKod = start ? start.kod : g === "uznaje" ? UZNANIE_ZYCZENIA[r.oczekiwanie ?? ""] ?? null : null;
    const nowaKwota = start?.kwota != null ? naPole(start.kwota) : "";
    setKod(nowyKod);
    setLista(nowyKod === null);
    setWiadomosc(start?.wiadomosc || gotowaWiadomosc(nowyKod, nowaKwota));
    setKwota(nowaKwota);
    setZgoda(false);
    setTowar(null); setTrescTowaru("");
  };

  /* ── Po werdykcie: nasz w drodze, wysłany, niepewny albo z Centrum ─────── */
  if (wydany || (uAllegro && status !== "send_failed")) {
    if (!r.werdykt) {
      /* Rozstrzygnięcie poza panelem: bez „kto i kiedy”, bo panel tego nie wie. */
      const slowo = znanyStatus(r.statusAllegro) ? STATUS_ALLEGRO[r.statusAllegro].slowo : "Rozstrzygnięta poza panelem";
      return <Karta etykieta="Decyzja" reklamacja={r}>
        <p className={`font-semibold ${uAllegro === "odrzucona" ? "text-ranga-zle" : "text-ranga-ok"}`}>{slowo}</p>
      </Karta>;
    }
    const ton = TON[uznanie(r.werdykt) ? "ok" : "zle"];
    const niepewny = status === "send_uncertain";
    const naglowek = niepewny
      ? <p className="flex items-center gap-2 font-bold text-ranga-uwaga">
          <AlertTriangle size={20} aria-hidden="true" className="flex-none" />Nie wiemy, czy Allegro przyjęło werdykt</p>
      : status === "sending"
        ? <p className="flex items-center gap-2 font-bold text-slate-700">
            <Clock size={20} aria-hidden="true" className="flex-none" />Werdykt jest w drodze do Allegro</p>
        : <p className={`flex items-center gap-2 font-bold ${ton.pismo}`}>
            <Check size={20} aria-hidden="true" className="flex-none" />
            {uAllegro ? "Allegro przyjęło werdykt" : "Werdykt wysłany do Allegro"}</p>;
    return <Karta etykieta="Decyzja" reklamacja={r}>
      {naglowek}
      <div className={`rounded-lg px-3 py-2.5 text-sm ${niepewny ? "bg-orange-50 text-ranga-uwaga" : `${ton.tlo} ${ton.pismo}`}`}>
        <b>{nazwaWyslanego(r)}</b>
        {ktoKiedy(r) && <><br />{ktoKiedy(r)}</>}
      </div>
      {niepewny
        ? <p className="text-sm text-slate-600">
            Połączenie zerwało się po wysłaniu. Nie wysyłaj werdyktu drugi raz. Sprawdzimy stan w Allegro.</p>
        : status === "sent" && !uAllegro && <p className="text-sm text-slate-600">
            Czekamy, aż Allegro potwierdzi. Nie wysyłaj werdyktu drugi raz.</p>}
      {niepewny && onSprawdz && <button type="button" onClick={onSprawdz} disabled={sprawdza}
        className="h-11 rounded-lg border border-wertis-ink bg-white font-bold disabled:opacity-60">
        {sprawdza ? "Sprawdzam…" : "Sprawdź w Allegro teraz"}</button>}
      {/* ── WIADOMOŚĆ WERDYKTU RAZ I KRÓTKO ────────────────────────────────
          Zwija się do czterech linii, bo długa zjadałaby kolumnę. Gdy Allegro
          oddało ją w rozmowie jako naszą wiadomość, tu już jej nie ma. */}
      {r.werdyktWiadomosc && !wRozmowie && <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <DlugaTresc key={r.id} tekst={r.werdyktWiadomosc} className="text-sm text-slate-800" etykieta="Pokaż całą" />
        </div>
        <Skopiuj tekst={r.werdyktWiadomosc} tytul="Kopiuj wiadomość werdyktu" />
      </div>}
      {bladTowaru && <p className="text-sm font-semibold text-ranga-zle">
        {bladTowaru}. Napisz klientowi w czacie, co z towarem.</p>}
      {/* Przy niepewnym losie i błędzie o towarze sprawa jeszcze czeka na
          agenta, więc nie zachęcamy do przejścia dalej. */}
      {onNastepna && status === "sent" && !bladTowaru && <button type="button" onClick={onNastepna}
        className="btn-secondary h-11">Następna sprawa</button>}
    </Karta>;
  }

  const nieudany = status === "send_failed";

  /* ── Zwinięta: dwa przyciski, po terminie albo po nieudanej próbie ──────── */
  if (galaz === null) {
    const duzy = (g: "uznaje" | "odrzucam", napis: string, start?: Parameters<typeof otworz>[1]) =>
      <button type="button" disabled={trwa} onClick={() => otworz(g, start)}
        ref={(el) => { przyciski.current[g] = el; }}
        className={`flex min-h-12 min-w-[7.5rem] flex-auto items-center justify-center gap-2 rounded-lg px-3 py-1.5 font-bold disabled:opacity-60 ${
          TON[g === "uznaje" ? "ok" : "zle"].przycisk}`}>
        {g === "uznaje" ? <Check size={18} strokeWidth={2.4} aria-hidden="true" />
          : <X size={18} strokeWidth={2.4} aria-hidden="true" />}
        {napis}</button>;

    if (nieudany) {
      const g = uznanie(r.werdykt) ? "uznaje" : "odrzucam";
      return <Karta etykieta="Decyzja" reklamacja={r}>
        <p className="font-bold text-ranga-zle">Werdykt nie przeszedł</p>
        <div className="rounded-lg bg-red-50 px-3 py-2.5 text-sm text-ranga-zle">
          <b>{nazwaWyslanego(r)}</b><br />{r.werdyktBlad ?? "Allegro odmówiło"}</div>
        <p className="text-sm text-slate-600">Werdyktu nie ma w Allegro, więc termin dalej biegnie.</p>
        <button type="button" disabled={trwa} ref={(el) => { przyciski.current[g] = el; }}
          onClick={() => otworz(g, {
            kod: r.werdykt as KodWerdyktu, wiadomosc: r.werdyktWiadomosc ?? "", kwota: r.werdyktKwotaGrosze,
          })}
          className="h-11 rounded-lg border border-wertis-ink bg-white font-bold disabled:opacity-60">
          Spróbuj jeszcze raz</button>
      </Karta>;
    }

    if (r.poTerminie) {
      /* Czternaście dni milczenia uznaje reklamację z mocy prawa tylko przy
         rękojmi. Przy gwarancji i przy nieznanym tytule tego nie obiecujemy,
         więc zostają oba przyciski. */
      const rekojmia = r.prawo === "COMPLAINT";
      const zyczenie = UZNANIE_ZYCZENIA[r.oczekiwanie ?? ""];
      return <Karta etykieta="Decyzja" reklamacja={r} obrys="border-2 border-ranga-zle">
        <p className="flex items-center gap-2 font-bold text-ranga-zle">
          <Clock size={20} aria-hidden="true" className="flex-none" />
          {r.decyzjaDo ? `Termin minął ${dzien(r.decyzjaDo)}` : "Termin decyzji minął"}</p>
        {rekojmia
          ? <>
              <p className="text-sm text-slate-600">
                Bez odpowiedzi w 14 dni reklamację uważa się za uznaną. Zostaje już tylko ją rozliczyć.</p>
              {duzy("uznaje", zyczenie ? `Uznaj — ${KROTKO[zyczenie].toLowerCase()}` : "Uznaj reklamację…")}
            </>
          : <div className="flex flex-wrap gap-2.5">{duzy("uznaje", "Uznaj…")}{duzy("odrzucam", "Odrzuć…")}</div>}
      </Karta>;
    }

    /* ── AUTOMAT W CIENIU ──────────────────────────────────────────────────
       Decyzja właściciela: automat najpierw tylko proponuje uznanie, a werdykt
       wysyła człowiek. Propozycja otwiera formularz z wybranym werdyktem,
       ale zgoda i wiadomość dalej należą do człowieka. Odmowy automat nie
       proponuje nigdy, więc przycisk odrzucenia zostaje bez zmian. */
    const propozycja = automat?.werdykt ? automat : null;
    return <Karta etykieta="Decyzja" reklamacja={r} obok={<Termin r={r} />}>
      {/* Przy propozycji automatu uznanie ma cały wiersz, a bez niej oba
          przyciski stoją obok siebie, żaden nie jest faworytem. */}
      <div className={propozycja ? "flex flex-col gap-2.5" : "flex flex-wrap gap-2.5"}>
      {propozycja
        ? duzy("uznaje", `Uznaj — ${rozliczenieWerdyktu(propozycja.werdykt) ?? "reklamację"}…`,
            { kod: propozycja.werdykt as KodWerdyktu, wiadomosc: "", kwota: propozycja.kwotaGrosze })
        : duzy("uznaje", "Uznaj…")}
      {duzy("odrzucam", "Odrzuć…")}
      </div>
      {/* Automat pod przyciskami i drobno: to podpowiedź, a nie krok. */}
      {automat && <p className="text-xs text-slate-600">
        <b>{propozycja ? `Automat uznałby: ${KROTKO[propozycja.werdykt as KodWerdyktu].toLowerCase()}` : "Automat: do człowieka"}</b>
        {" "}· {automat.powod}</p>}
    </Karta>;
  }

  /* ── Rozwinięta: formularz werdyktu ──────────────────────────────────────── */
  const zatwierdz = uznanie(kod);
  const ton = kod === null ? null : TON[zatwierdz ? "ok" : "zle"];
  const czesciowy = kod === "ACCEPTED_PARTIAL_REFUND";
  const grosze = naGrosze(kwota);
  const znakow = wiadomosc.length;
  const zaDlugo = znakow > LIMIT_ZNAKOW;
  /* O towarze pytamy tylko przy uznaniu i tylko wtedy, gdy jego los jeszcze
     nie zapadł — ani u nas, ani w Centrum Sprzedaży. Drugie stanowisko po
     pierwszym byłoby sprzecznością. Przy rozmowie zamkniętej przez Allegro
     stanowisko nie wyjdzie, więc zamiast wyboru stoi zdanie. */
  const towarDoUstalenia = zatwierdz && r.zwrotTowaru === null && r.zwrotWymagany === null;
  const pytajOTowar = towarDoUstalenia && r.czatAktywny !== false;
  const towarGotowy = !pytajOTowar
    || (towar !== null && Boolean(trescTowaru.trim()) && trescTowaru.trim().length <= LIMIT_ZNAKOW);
  /* Martwy przycisk mówi, na co czeka. Kolejność jak na formularzu, więc
     zdanie prowadzi z góry na dół. */
  const brakuje = kod === null ? "Wybierz werdykt."
    : czesciowy && !(grosze !== null && grosze > 0) ? "Wpisz kwotę zwrotu."
      : pytajOTowar && towar === null ? "Wybierz, co z towarem."
        : !wiadomosc.trim() ? "Napisz wiadomość do klienta."
          : zaDlugo ? "Skróć wiadomość do klienta."
            : !towarGotowy ? "Popraw wiadomość o towarze."
              : !zgoda ? "Zaznacz potwierdzenie." : null;
  const gotowe = brakuje === null;

  /* Podsumowanie bierze nazwę i kwotę ZE STANU FORMULARZA, więc zmiana listy
     przepisuje je natychmiast. Kwota wchodzi, dopiero gdy jest prawidłowa. */
  const podsumowanie = kod === null ? null
    : `${zatwierdz ? "Uznana" : "Odrzucona"} — ${KROTKO[kod].toLowerCase()}`
      + (czesciowy && grosze !== null && grosze > 0 ? ` ${zlote(grosze, r.waluta)}` : "")
      + (pytajOTowar && towar !== null ? `, towar ${TOWAR_SLOWEM[towar]}` : "");

  const wybierz = (k: KodWerdyktu) => { if (k !== kod) zmien(k, kwota); };
  /* Klik w wybór, który już jest wciśnięty, niczego nie zmienia — inaczej
     upewnienie się kasowałoby poprawioną wiadomość i zgodę. */
  const wybierzTowar = (d: DecyzjaOTowarze) => {
    if (d === towar) return;
    setTowar(d); setTrescTowaru(ZDANIE_O_TOWARZE[d]); setZgoda(false);
  };
  const zwin = () => setGalaz(null);

  const pozycja = ([k, napis]: [KodWerdyktu, string], t: (typeof TON)["ok" | "zle"]) =>
    <label key={k} className={`flex min-h-9 cursor-pointer items-center gap-3 rounded-lg px-2.5 ${
      kod === k ? `${t.tlo} font-semibold` : "bg-white"}`}>
      <input type="radio" name={grupa} value={k} checked={kod === k} onChange={() => wybierz(k)}
        className={`h-5 w-5 flex-none ${t.radio}`} />
      <span>{napis}</span>
    </label>;
  const tonGalezi = TON[galaz === "uznaje" ? "ok" : "zle"];

  return <form ref={formularz} aria-label="Werdykt" onSubmit={(e) => e.preventDefault()}
    className="card flex flex-col gap-3.5 px-5 py-4">
    <div className="flex items-center justify-between">
      <h2 className="text-naglowek font-bold">Werdykt</h2>
      <div className="flex items-center gap-3">
      <button type="button" onClick={() => otworz(galaz === "uznaje" ? "odrzucam" : "uznaje")}
        className="min-h-6 text-sm font-semibold text-slate-700 underline underline-offset-2">
        {galaz === "uznaje" ? "Zmień na odrzucenie" : "Zmień na uznanie"}</button>
      <button type="button" onClick={zwin} aria-label="Anuluj" title="Zwiń bez wysyłania"
        className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white">
        <X size={16} strokeWidth={2.2} aria-hidden="true" /></button>
      </div>
    </div>
    <Zyczenie r={r} />

    {!lista && kod !== null
      ? <div className={`flex min-h-11 items-center gap-2 rounded-lg px-3 py-1.5 ${tonGalezi.tlo}`}>
          {galaz === "uznaje"
            ? <Check size={18} strokeWidth={2.4} aria-hidden="true" className={`flex-none ${tonGalezi.pismo}`} />
            : <X size={18} strokeWidth={2.4} aria-hidden="true" className={`flex-none ${tonGalezi.pismo}`} />}
          <b className={`min-w-0 flex-1 ${tonGalezi.pismo}`}>{KROTKO[kod]}</b>
          <button type="button" onClick={() => setLista(true)} aria-label="Zmień rodzaj werdyktu"
            className="min-h-6 text-sm font-semibold text-slate-700 underline underline-offset-2">Zmień</button>
        </div>
      : <fieldset className="flex flex-col gap-0.5">
          <legend className={`pb-1.5 text-xs font-bold uppercase tracking-wide ${tonGalezi.pismo}`}>
            {galaz === "uznaje" ? "Uznaję" : "Odrzucam, bo"}</legend>
          {(galaz === "uznaje" ? UZNAJE : ODRZUCAM).map((p) => pozycja(p, tonGalezi))}
        </fieldset>}

    {czesciowy && <label className="flex flex-col gap-1 pl-8 text-sm text-slate-600">
      Kwota zwrotu
      <span className="flex h-11 items-center rounded-lg border border-slate-300 bg-white px-3">
        {/* Podpowiedź, nie wartość domyślna: kwotę wpisuje agent (decyzja
            właściciela), a serwer pilnuje sufitu i mówi, skąd go wziął. */}
        <input inputMode="decimal" aria-label="Kwota zwrotu" value={kwota} placeholder="np. 40,00"
          onChange={(e) => zmien(kod, e.target.value)}
          className="min-w-0 flex-1 border-0 bg-transparent tabular-nums text-wertis-ink outline-none" />
        <span>{r.waluta === "PLN" ? "zł" : r.waluta}</span>
      </span>
    </label>}
    {/* Kwota klienta wchodzi do pola kliknięciem, nie sama: ile oddać,
        rozstrzyga agent. */}
    {czesciowy && r.oczekiwanie === "PARTIAL_REFUND" && r.oczekiwanaKwotaGrosze !== null
      && grosze !== r.oczekiwanaKwotaGrosze && <button type="button"
        onClick={() => zmien(kod, naPole(r.oczekiwanaKwotaGrosze!))}
        className="-mt-2 ml-8 min-h-6 self-start text-sm font-semibold text-slate-700 underline underline-offset-2">
        Wpisz {zlote(r.oczekiwanaKwotaGrosze, r.waluta)}, o które prosi klient</button>}

    {towarDoUstalenia && !pytajOTowar && <p className="text-sm text-slate-600">
      <b>Towar:</b> Allegro zamknęło rozmowę, więc osobnej wiadomości o towarze nie wyślemy.
      Napisz kupującemu w wiadomości werdyktu, czy odsyła towar.</p>}
    {/* Dwa przyciski obok siebie, bo to jedno krótkie pytanie. Wybrany ma
        ciemne tło z białym pismem, więc widać go też bez barwy. */}
    {pytajOTowar && <fieldset>
      <legend className="pb-1.5 text-sm font-semibold text-slate-900">Co z towarem?</legend>
      <div className="grid grid-cols-2 gap-2">
        {([["wymagany", "Do odesłania"], ["niewymagany", "Zostaje u klienta"]] as const).map(([d, napis]) =>
          <label key={d} className={`relative flex min-h-11 cursor-pointer items-center justify-center rounded-lg border px-1.5 text-center text-sm font-semibold has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-sky-700 ${
            towar === d ? "border-wertis-ink bg-wertis-ink text-white" : "border-slate-300 bg-white text-slate-900 hover:bg-slate-50"}`}>
            <input type="radio" name={`${grupa}-towar`} checked={towar === d} onChange={() => wybierzTowar(d)}
              className="sr-only" />
            {napis}</label>)}
      </div>
    </fieldset>}

    <label className="flex flex-col gap-1 text-sm text-slate-600">
      Wiadomość do klienta (wymagana)
      <textarea rows={3} className="field resize-y text-tresc text-wertis-ink xl:scroll-mb-[16rem]" value={wiadomosc}
        onChange={(e) => setWiadomosc(e.target.value)} />
      {/* Licznik tylko przy limicie — „0 znaków” pod każdym werdyktem niczego nie rozstrzygał. */}
      {znakow > LIMIT_ZNAKOW - PROG_LICZNIKA && <span className={`text-xs font-semibold tabular-nums ${
        zaDlugo ? "text-ranga-zle" : "text-ranga-uwaga"}`}>
        {znakow} / {LIMIT_ZNAKOW}{zaDlugo ? ` — o ${znakow - LIMIT_ZNAKOW} za dużo` : ""}</span>}
    </label>
    {pytajOTowar && towar !== null && <label ref={poleTowaru}
      className="flex flex-col gap-1 text-sm text-slate-600 xl:scroll-mb-[16rem]">
      Wiadomość o towarze — {TOWAR_SLOWEM[towar]}
      <textarea rows={4} className="field resize-y text-sm text-wertis-ink xl:scroll-mb-[16rem]" value={trescTowaru}
        onChange={(e) => setTrescTowaru(e.target.value)} />
    </label>}

    {/* ── ZGODA TO KLIKNIĘCIE W PODSUMOWANIE ──────────────────────────────
        Pole stoi w ramce „Allegro dostanie”, a całe zdanie jest jego
        etykietą. Agent potwierdza to, co czyta, a nie ogólne „na pewno?”. */}
    {/* Zgoda i wysyłka stoją przy dolnej krawędzi kolumny, gdy formularz jest
        dłuższy od ekranu. Agent widzi, co wyśle, bez przewijania. */}
    <div className="flex flex-col gap-2.5 bg-white xl:sticky xl:bottom-0 xl:-mx-5 xl:-mb-4 xl:rounded-b-xl xl:px-5 xl:pb-3 xl:pt-2">
    <label className={`flex items-start gap-2.5 rounded-lg px-3 py-2.5 ${
      ton ? `${ton.tlo} ${ton.pismo} cursor-pointer` : "bg-slate-100 text-slate-700"}`}>
      <input type="checkbox" checked={zgoda} disabled={kod === null}
        onChange={(e) => setZgoda(e.target.checked)} className="mt-0.5 h-5 w-5 flex-none" />
      <span className="flex flex-col gap-0.5">
        <span className="text-xs font-bold uppercase tracking-wide">Allegro dostanie</span>
        <b>{podsumowanie ?? "Wybierz werdykt z listy"}</b>
        {kod !== null && <span className="text-xs">
          Potwierdzam werdykt i {pytajOTowar && towar !== null ? "obie wiadomości" : "wiadomość"}.</span>}
      </span>
    </label>

    <button type="button" disabled={trwa || !gotowe}
      onClick={() => kod !== null && onWerdykt({
        werdykt: kod, wiadomosc: wiadomosc.trim(), kwotaGrosze: czesciowy ? grosze : null,
        ...(pytajOTowar && towar !== null ? { towar: { decyzja: towar, tresc: trescTowaru.trim() } } : {}),
      })}
      className={`h-12 rounded-lg font-bold disabled:opacity-60 ${ton ? ton.przycisk : "bg-slate-200 text-slate-700"}`}>
      {trwa ? "Wysyłam…" : kod === null ? "Wyślij do Allegro"
        : zatwierdz ? "Uznaj i wyślij do Allegro" : "Odrzuć i wyślij do Allegro"}</button>
    <span className="text-center text-xs text-slate-600">{brakuje && <b>{brakuje} </b>}Werdyktu nie cofniesz.</span>
    {blad && <p className="text-sm font-semibold text-ranga-zle">{blad}</p>}
    </div>
  </form>;
}
