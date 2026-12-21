import React from "react";
import { useReklamacje } from "../api/reklamacje";
import { Kafle } from "../reklamacje/Kafle";
import { Blad, Karta } from "../ui";
import type { KrokiAutomatuWCieniu, KryteriumAutomatu, PrzypomnieniaWCieniu, ZgodnoscAutomatu, ZgodnoscWiazan } from "../api/typy";
import { RODZAJ_PRZYPOMNIENIA } from "../reklamacje/PrzypomnieniaAutomatu";
import { RODZAJ_KROKU } from "../sprawy/KrokAutomatu";
import { POWOD_WIAZANIA } from "../skrzynka/BrakZakupu";

const KRYTERIUM: Record<KryteriumAutomatu, string> = {
  pomylka: "Nasza pomyłka w wysyłce",
  transport: "Szkoda w transporcie",
  niska_kwota: "Niska kwota",
  znana_wada: "Znana wada towaru",
};

/* ── Automat w cieniu ────────────────────────────────────────────────────────
   Automat wejdzie na żywo dopiero po tych liczbach (decyzja właściciela).
   Wiersz to kryterium, a najważniejsza kolumna to „odrzucone”: tyle razy
   automat uznałby sprawę, którą biuro odrzuciło. Liczby zawsze z liczbą spraw,
   bo odsetek z trzech spraw nic nie mówi. Brak danych to kreska. */
function AutomatWCieniu({ wiersze }: { wiersze?: ZgodnoscAutomatu[] }) {
  return <section aria-label="Automat w cieniu" className="flex flex-col gap-1">
    <h3 className="text-sm font-bold text-slate-900">Werdykt automatu w cieniu, 30 dni</h3>
    {!wiersze ? <p className="text-sm text-slate-600">—</p>
      : wiersze.length === 0 ? <p className="text-sm text-slate-600">Jeszcze żadnego werdyktu do porównania.</p>
      : <table className="text-sm">
          <thead><tr className="text-left text-slate-600">
            <th className="pr-3 font-semibold">Automat</th><th className="pr-3 font-semibold">Spraw</th>
            <th className="pr-3 font-semibold">Zgodnie</th><th className="pr-3 font-semibold">Uznane inaczej</th>
            <th className="font-semibold">Odrzucone</th></tr></thead>
          <tbody>{wiersze.map((w) => <tr key={w.kryterium ?? "czlowiek"} className="tabular-nums">
            <td className="pr-3">{w.kryterium ? KRYTERIUM[w.kryterium] : "Do człowieka"}</td>
            <td className="pr-3">{w.spraw}</td><td className="pr-3">{w.zgodnych}</td>
            <td className="pr-3">{w.uznanychInaczej}</td><td>{w.odrzuconych}</td></tr>)}</tbody>
        </table>}
  </section>;
}

/* ── Przypomnienia automatu w cieniu ─────────────────────────────────────────
   Ile odpowiedzi biura z 30 dni padło, gdy automat miał przypomnienie do
   klienta. Wysoka liczba przy rodzaju mówi, że agent pisał to samo ręcznie,
   więc automat mógłby wysyłać sam. Brak danych to kreska, nie zero. */
function PrzypomnieniaCien({ wiersze }: { wiersze?: PrzypomnieniaWCieniu[] }) {
  return <section aria-label="Przypomnienia automatu w cieniu" className="flex flex-col gap-1">
    <h3 className="text-sm font-bold text-slate-900">Przypomnienia automatu w cieniu, 30 dni</h3>
    {!wiersze ? <p className="text-sm text-slate-600">—</p>
      : wiersze.length === 0 ? <p className="text-sm text-slate-600">Jeszcze żadnego przypomnienia do porównania.</p>
      : <table className="text-sm">
          <thead><tr className="text-left text-slate-600">
            <th className="pr-3 font-semibold">Przypomnienie</th>
            <th className="font-semibold">Odpowiedzi biura, gdy automat by przypomniał</th></tr></thead>
          <tbody>{wiersze.map((w) => <tr key={w.rodzaj} className="tabular-nums">
            <td className="pr-3">{RODZAJ_PRZYPOMNIENIA[w.rodzaj] ?? w.rodzaj}</td>
            <td>{w.stalo}</td></tr>)}</tbody>
        </table>}
  </section>;
}

/* ── Następny krok automatu w cieniu ─────────────────────────────────────────
   Ruchy biura przy sprawie klienta z 30 dni, gdy automat miał propozycję
   kroku. „Zakończył człowiek” i „termin zgodny” mówią, czy automat trafiał,
   zanim dostanie krok na żywo. Liczby zawsze z liczbą ruchów, bo odsetek
   z trzech ruchów nic nie mówi. Brak danych to kreska, nie zero. */
function KrokiCien({ wiersze }: { wiersze?: KrokiAutomatuWCieniu[] }) {
  return <section aria-label="Następny krok automatu w cieniu" className="flex flex-col gap-1">
    <h3 className="text-sm font-bold text-slate-900">Następny krok automatu w cieniu, 30 dni</h3>
    {!wiersze ? <p className="text-sm text-slate-600">—</p>
      : wiersze.length === 0 ? <p className="text-sm text-slate-600">Jeszcze żadnego kroku do porównania.</p>
      : <table className="text-sm">
          <thead><tr className="text-left text-slate-600">
            <th className="pr-3 font-semibold">Krok automatu</th><th className="pr-3 font-semibold">Ruchów biura</th>
            <th className="pr-3 font-semibold">Zakończył człowiek</th>
            <th className="font-semibold">Termin zgodny</th></tr></thead>
          <tbody>{wiersze.map((w) => <tr key={w.rodzaj} className="tabular-nums">
            <td className="pr-3">{RODZAJ_KROKU[w.rodzaj] ?? w.rodzaj}</td>
            <td className="pr-3">{w.ruchow}</td><td className="pr-3">{w.zakonczylCzlowiek}</td>
            <td>{w.terminZgodny}</td></tr>)}</tbody>
        </table>}
  </section>;
}

/* ── Zamówienie rozmowy według automatu, w cieniu ────────────────────────────
   Wskazania zamówienia przez biuro z 30 dni wobec propozycji automatu.
   „Inne” to sprawy, w których automat związałby z niewłaściwym zakupem,
   więc ta kolumna decyduje o wiązaniu na żywo. „Automat milczał” to praca,
   której reguły nie przejmą. Brak danych to kreska, nie zero. */
function WiazaniaCien({ dane }: { dane?: ZgodnoscWiazan }) {
  return <section aria-label="Zamówienie rozmowy według automatu" className="flex flex-col gap-1">
    <h3 className="text-sm font-bold text-slate-900">Zamówienie rozmowy według automatu, 30 dni</h3>
    {!dane ? <p className="text-sm text-slate-600">—</p>
      : dane.zPropozycja + dane.bezPropozycji === 0
        ? <p className="text-sm text-slate-600">Jeszcze żadnego wskazania do porównania.</p>
      : <>
          <table className="text-sm">
            <thead><tr className="text-left text-slate-600">
              <th className="pr-3 font-semibold">Powód automatu</th><th className="pr-3 font-semibold">Wskazań</th>
              <th className="pr-3 font-semibold">Zgodnie</th><th className="font-semibold">Inne</th></tr></thead>
            <tbody>{dane.naPowod.map((w) => <tr key={w.powod} className="tabular-nums">
              <td className="pr-3">{POWOD_WIAZANIA[w.powod] ?? w.powod}</td>
              <td className="pr-3">{w.wskazan}</td><td className="pr-3">{w.zgodnych}</td>
              <td>{w.wskazan - w.zgodnych}</td></tr>)}</tbody>
          </table>
          <p className="text-sm text-slate-600 tabular-nums">Automat milczał przy {dane.bezPropozycji} wskazaniach.</p>
        </>}
  </section>;
}

/* ── Reklamacje w liczbach ───────────────────────────────────────────────────
   Trend tygodnia i średni czas do werdyktu odpowiadają na „jak idzie”, a nie
   na „co teraz zrobić”, więc stoją w Analizie, a nie nad kolejką. Kolejka
   wybiera widok jednym rzędem kubełków.

   Czyta tę samą kolejkę co ekran reklamacji (jedno GET, ten sam klucz
   TanStacka), bo statystyki jadą razem z nią. Osobnej trasy na cztery
   liczby nie ma. */
export function ReklamacjeWLiczbach() {
  const { data, error } = useReklamacje();
  return <Karta className="flex flex-col gap-3 p-4">
    <h2 className="text-naglowek font-bold text-slate-900">Reklamacje w liczbach</h2>
    {/* Przy awarii kafle mówią „—”, a zdanie pod nimi mówi dlaczego. */}
    <Kafle statystyki={data?.statystyki} />
    <AutomatWCieniu wiersze={data?.automat} />
    <PrzypomnieniaCien wiersze={data?.przypomnienia} />
    <KrokiCien wiersze={data?.krokiAutomatu} />
    <WiazaniaCien dane={data?.wiazaniaAutomatu} />
    <Blad>{error && !data ? (error as Error).message : ""}</Blad>
  </Karta>;
}
