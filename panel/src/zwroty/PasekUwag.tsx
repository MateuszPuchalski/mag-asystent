import React, { useState } from "react";
import type { RozjazdZwrotu } from "../api/zwroty";
import type { BilansKartotek, StanZwrotow } from "../api/typy";

/* ── Paski nad kolejką zwrotów ───────────────────────────────────────────────
   Kartoteki, rozjazdy i niekompletna kolejka. Każdy milczy, gdy nie ma nic
   do powiedzenia, i żaden niczego nie zapisuje.                              */

/* Krótkie etykiety do LICZNIKA. Pełne zdania pisze serwer i stoją przy
   pozycji (`Dowody`); tutaj muszą się zmieścić w jednym pasku, więc panel ma
   własne, skrócone. To jedyne miejsce, gdzie kod powodu zamienia się na tekst
   po naszej stronie — i dlatego nieznany kod pokazuje się SUROWY zamiast
   zniknąć. Licznik, który cicho gubi część liczb, jest gorszy od jego braku. */
const POWODY_SKROT: Record<string, string> = {
  /* DWA RÓŻNE CZEKANIA. „Czeka na automat" znaczy, że sygnatura
     trafia w jedną kartotekę — takiej pozycji nikt nie musi klikać, wiąże ją
     przebieg po synchronizacji. Liczba, która nie spada, mówi więc o USTERCE,
     nie o pracy do zrobienia. */
  do_zwiazania: "czeka na automat",
  do_zatwierdzenia: "czeka na zatwierdzenie",
  brak_zamowienia_w_zwrocie: "zwrot bez zamówienia",
  zamowienie_niepobrane: "zamówienie niepobrane",
  oferty_nie_ma_w_zamowieniu: "oferty nie ma w zamówieniu",
  oferta_bez_sku: "oferta bez SKU",
  sku_nie_trafia: "SKU nie trafia w kartotekę",
  symbol_zdublowany: "symbol zdublowany",
};

/* Statusy synchronizacji po polsku. Słownik z §7 mówi je po angielsku, bo
   dzieli je ze skrzynką — a pasek czyta człowiek przy biurku. */
const STANY_SYNCHRONIZACJI: Record<StanZwrotow["status"], string> = {
  current: "działa",
  delayed: "opóźniona",
  rate_limited: "wstrzymana limitem Allegro",
  authentication_error: "odmowa logowania do Allegro",
  failed: "nie działa",
};

/** Nazwa rodzaju po ludzku — w zdaniu zbiorczym, nie w wierszu. */
export const NAZWA_ROZJAZDU: Record<string, string> = {
  /* TERMIN OBSŁUGI, nie ustawowy — siedem dni od doręczenia, regulamin Allegro. */
  zwrot_po_terminie: "po terminie obsługi (7 dni od doręczenia)",
  zwrot_bez_przelewu: "bez śladu po przelewie",
  kosz_czeka_na_korekte: "koszyk czeka na korektę",
  kosz_bez_powrotu: "kosz bez powrotu z regału",
  /* Allegro oddało pieniądze, a u nas nie ma korekty albo oceny. */
  zwrot_rozliczony_bez_korekty: "rozliczony w Allegro bez korekty",
};

/* Rodzaje, które dotyczą ZWROTU — ich klucz to numer zwrotu, więc zawężają
   listę. Pozostałe mówią o koszach i prowadzą do ekranu koszy. */
const ROZJAZDY_ZWROTOW = new Set(["zwrot_po_terminie", "zwrot_bez_przelewu", "zwrot_rozliczony_bez_korekty"]);

/**
 * Rozjazdy rekoncyliacji, które dotyczą zwrotów.
 *
 * Cztery kontrole: termin, zwrot bez śladu po przelewie, koszyk czekający
 * na korektę i kosz bez powrotu z regału. Stoją tu, bo obsługa klienta
 * pracuje na tym ekranie.
 *
 * MILCZY PRZY ZERZE. Pas szarości z napisem „wszystko w porządku" uczy
 * przewijać wzrokiem to miejsce — a wtedy nie zauważa się go w dniu, w którym
 * naprawdę coś mówi. Ta sama zasada co w `services/reconcile.ts`: zerowy wynik
 * to zero raportu.
 */
function PasekRozjazdow({ rozjazdy, filtr, onFiltr }: {
  rozjazdy: RozjazdZwrotu[];
  /** Rodzaj, po którym lista jest teraz zawężona. */
  filtr?: string | null;
  onFiltr?: (rodzaj: string | null) => void;
}) {
  /* ZWINIĘTY DOMYŚLNIE. Na żywej bazie wierszy bywa kilkaset, a rozwinięty
     pasek zjada cały ekran i zasłania kolejkę.

     Czterysta wierszy to nie informacja, tylko szum. Dekalog p. 2: pokazuj to,
     co rozstrzyga bieżącą czynność — a tu rozstrzyga LICZBA i RODZAJ, nie
     czterysta razy to samo zdanie. Klucze zostają o jedno kliknięcie dalej. */
  const [rozwiniete, setRozwiniete] = useState(false);
  if (!rozjazdy.length) return null;

  const wgRodzaju = new Map<string, number>();
  for (const r of rozjazdy) wgRodzaju.set(r.rodzaj, (wgRodzaju.get(r.rodzaj) ?? 0) + 1);

  return <section aria-label="Rozjazdy zwrotów"
    className="shrink-0 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2">
    {/* ── GRUPA ZAWĘŻA LISTĘ ──────────────────────────────────────────────
        Liczba bez drogi do spraw kazałaby rozwijać setki numerów i szukać ich
        w kolejce ręką. Kliknięcie zostawia na liście tylko te
        zwroty, ze wszystkich kubełków; grupy koszy prowadzą do koszy. */}
    <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1">
      <span className="text-xs font-bold uppercase text-amber-900">
        Do sprawdzenia ({rozjazdy.length})
      </span>
      {[...wgRodzaju].map(([rodzaj, ile]) => {
        const tresc = <><b className="font-semibold tabular-nums">{ile}</b>{" "}
          {NAZWA_ROZJAZDU[rodzaj] ?? rodzaj}</>;
        const klasa = "rounded px-1 text-sm text-amber-900 underline-offset-2 hover:underline";
        if (ROZJAZDY_ZWROTOW.has(rodzaj) && onFiltr) {
          return <button key={rodzaj} type="button" aria-pressed={filtr === rodzaj}
            title="Pokaż na liście tylko te zwroty"
            onClick={() => onFiltr(filtr === rodzaj ? null : rodzaj)}
            className={`${klasa} ${filtr === rodzaj ? "bg-amber-200 font-semibold" : ""}`}>{tresc}</button>;
        }
        return rodzaj.startsWith("kosz_")
          ? <a key={rodzaj} href="/obsluga/zwroty/kosze" title="Otwórz kosze" className={klasa}>{tresc}</a>
          : <span key={rodzaj} className="text-sm text-amber-900">{tresc}</span>;
      })}
      <button type="button" onClick={() => setRozwiniete((r) => !r)}
        className="ml-auto text-xs text-amber-900 underline">
        {rozwiniete ? "zwiń" : "pokaż numery"}
      </button>
    </div>
    {/* Rozwinięta lista ma WŁASNY scroller i sufit wysokości. Bez niego
        czterysta wierszy znowu wypchnęłoby kolejkę poza okno — tym razem
        na życzenie, ale z tym samym skutkiem. */}
    {rozwiniete && <ul className="mt-1 max-h-48 space-y-0.5 overflow-y-auto text-sm text-amber-900">
      {rozjazdy.map((r) => <li key={`${r.rodzaj}:${r.klucz}`}>
        <b className="font-semibold">{r.klucz}</b> · {r.opis}
      </li>)}
    </ul>}
  </section>;
}

/**
 * Ile pozycji czeka na kartotekę i DLACZEGO.
 *
 * Bez tych liczb nie da się odpowiedzieć na pytanie właściciela — czy problem
 * jest w kodzie, czy w danych Allegro. Jedna pozycja bez kartoteki to zwykle
 * brak SKU u sprzedawcy; czterdzieści z tym samym powodem to usterka.
 *
 * Stany końcowe do licznika nie wchodzą (liczy je `bilansKartotek`): zamknięty
 * zwrot nie jest pracą do zrobienia i zawyżałby liczbę, która ma mówić „ile
 * jeszcze przede mną".
 */
function PasekKartotek({ bilans, stan }: { bilans: BilansKartotek; stan?: StanZwrotow }) {
  if (!bilans.bez) return null;
  const powody = Object.entries(bilans.powody).sort((a, b) => b[1] - a[1]);
  /* Zdanie o synchronizacji pada TYLKO przy pozycjach czekających na automat
     i tylko wtedy, gdy synchronizacja naprawdę stoi. Wiązanie jedzie jej
     taktem, więc to jest pierwsze miejsce do sprawdzenia — a zdanie
     wypisywane zawsze przestaje być czytane po tygodniu. */
  const automat = bilans.powody.do_zwiazania ?? 0;
  const stoi = stan && stan.status !== "current";
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1 shrink-0 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
    <b>Bez kartoteki: {bilans.bez} z {bilans.wszystkie} pozycji w pracy</b>
    {powody.map(([kod, ile]) => <span key={kod} className="text-amber-800">
      {POWODY_SKROT[kod] ?? kod} <b className="tabular-nums">{ile}</b>
    </span>)}
    {automat > 0 && stoi && <span className="w-full text-amber-800">
      Wiązanie idzie taktem synchronizacji, a ta stoi ({STANY_SYNCHRONIZACJI[stan!.status]}
      {stan!.kodOstatniegoBledu ? `, kod ${stan!.kodOstatniegoBledu}` : ""}).
      Dopóki nie ruszy, te pozycje same się nie powiążą.
    </span>}
  </div>;
}

/**
 * Ile zwrotów NIE WESZŁO do tej kolejki.
 *
 * Synchronizacja chodzi z bezpiecznikiem dziesięciu stron. Kolejka ustawia
 * się według terminu, więc brakujące wiersze są w większości tymi najbardziej
 * spóźnionymi — czyli dokładnie tymi, dla których ten ekran istnieje.
 *
 * Zero i `null` MILCZĄ. Zero znaczy „lista skończyła się sama", `null` — że
 * Allegro nie podało liczby; o żadnym z tych stanów pasek nie ma co powiedzieć,
 * a pasek stojący nad kolejką zawsze przestaje być czytany po tygodniu.
 */
export function PasekOgona({ stan }: { stan: StanZwrotow }) {
  if (!stan.pozostaloDoPobrania) return null;
  return <div className="shrink-0 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">
    <b>Ta kolejka nie jest kompletna: {stan.pozostaloDoPobrania} zwrotów czeka
      po stronie Allegro.</b>{" "}
    Ostatni przebieg stanął na bezpieczniku stron. Dociągną się kolejnymi
    przebiegami — ale dopóki liczba tu stoi, najstarszych zwrotów może w tej
    liście nie być.
  </div>;
}

/**
 * Kartoteki i rozjazdy ZWINIĘTE W JEDEN WIERSZ.
 *
 * W codziennej pracy pasy mówią to samo co wczoraj — dekalog p. 2: na ekranie
 * to, co rozstrzyga bieżącą czynność. Liczby zostają widoczne, zdania są
 * o jedno kliknięcie dalej.
 *
 * SAMO SIĘ OTWIERA, gdy stoi synchronizacja przy pozycjach czekających na
 * automat. To jedyne zdanie tych pasów, które wymaga działania dziś, a nie
 * kiedyś — schowane kazałoby zatwierdzać ręką to, co naprawia jedna rzecz.
 * Czerwony pasek niekompletnej kolejki stoi osobno i nie chowa się nigdy.
 */
export function PasekUwag({ bilans, stan, rozjazdy, filtr = null, onFiltr }: {
  bilans?: BilansKartotek; stan?: StanZwrotow; rozjazdy: RozjazdZwrotu[];
  filtr?: string | null; onFiltr?: (rodzaj: string | null) => void;
}) {
  const [rozwiniete, setRozwiniete] = useState(false);
  const bez = bilans?.bez ?? 0;
  if (!bez && !rozjazdy.length) return null;
  const alarm = Boolean(stan && stan.status !== "current" && (bilans?.powody.do_zwiazania ?? 0) > 0);
  /* Otwarty filtr trzyma pasek otwarty: zwinięty chowałby przycisk, którym
     się go zdejmuje. */
  const otwarte = rozwiniete || alarm || filtr !== null;
  return <section aria-label="Uwagi do kolejki" className="shrink-0 space-y-1">
    <button type="button" onClick={() => setRozwiniete((r) => !r)}
      className="flex w-full flex-wrap items-center gap-x-3 rounded-lg border border-amber-200
        bg-amber-50 px-3 py-1 text-left text-xs text-amber-900">
      {bez > 0 && <span>Bez kartoteki <b className="tabular-nums">{bez}</b></span>}
      {rozjazdy.length > 0 && <span>Do sprawdzenia <b className="tabular-nums">{rozjazdy.length}</b></span>}
      <span className="ml-auto underline">{otwarte ? "zwiń szczegóły" : "pokaż szczegóły"}</span>
    </button>
    {otwarte && <>
      {bilans && <PasekKartotek bilans={bilans} stan={stan} />}
      <PasekRozjazdow rozjazdy={rozjazdy} filtr={filtr} onFiltr={onFiltr} />
    </>}
  </section>;
}
