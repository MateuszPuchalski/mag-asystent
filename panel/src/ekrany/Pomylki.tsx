import React, { useState, useEffect } from "react";
import { type FiltrPomylek, type Pomylka, usePomylki } from "../api/pomylki";
import { useSearchParams } from "react-router-dom";
import { PRAWIDLOWY_MIESIAC, biezacyMiesiac, przesunMiesiac } from "../pomylki/miesiac";
import { FiltrSegmentowy, miesiacSlownie, Przycisk, Blad, Pusto, Karta } from "../ui";
import { ChevronLeft, ChevronRight, ReceiptText, PackageX } from "lucide-react";
import { NowyParagon } from "../pomylki/NowyParagon";
import { Podsumowanie } from "../pomylki/Podsumowanie";
import { ZlapanePrzyPakowaniu } from "../pomylki/ZlapanePrzyPakowaniu";
import { KOLUMNY, Wiersz } from "../pomylki/Wiersz";

/* ── POMYŁKI WYSYŁKOWE ───────────────────────────────────────────────────────
   Rejestr złych paczek, który biuro prowadziło w arkuszu: data, klient, co
   pomylono, kto zbierał, kto pakował, kto winny i czy sprawa domknięta.

   AGENT WPISUJE TYLKO TO, CZEGO SYSTEM NIE WIE. Klienta, zamówienie i datę
   daje kolejka, z której pomyłka się założyła. Nowy towar, powrót paczki
   i odmowę wypłaty znają zwroty i dosyłki, więc stoją jako fakt „z Allegro"
   i nie dają się edytować. Zostaje: co zamówił, co dostał, kto zbierał i kto
   pakował. Typowa pomyłka to trzy kliknięcia i dwa słowa.

   UZUPEŁNIANIE W MIEJSCU, BEZ OKNA. Wiersz rozwija się pod sobą, bo agent
   uzupełnia kilka pomyłek pod rząd i okno kazałoby za każdym razem szukać
   wiersza od nowa. Każdy klik zapisuje się od razu, a pole tekstowe przy
   wyjściu z pola albo Enterze.

   TABELA POKAZUJE TYLKO TO, PO CZYM SIĘ SZUKA: dzień, klient, co pomylono,
   osoby i stan. Nowy towar, powrót i odmowa stoją w rozwiniętym wierszu, bo
   w tabeli były głównie kreskami i spychały resztę w bok.

   WIERSZ NIE ZNIKA SPOD RĘKI. Zapis często przenosi pomyłkę poza bieżący
   filtr, np. z „Do uzupełnienia" do „W toku". Rozwinięty wiersz zostaje
   wtedy na swoim miejscu z dopiskiem i schodzi z listy dopiero po zwinięciu.

   OTWARCIE NICZEGO NIE ZAPISUJE, także wejście z adresu `?id=`. Pilnuje
   `Pomylki.zapis.test.tsx`. */

const FILTRY: Array<[FiltrPomylek, string]> = [
  ["do_uzupelnienia", "Do uzupełnienia"], ["w_toku", "W toku"],
  ["zakonczone", "Zakończone"], ["wszystkie", "Wszystkie"],
];

/** Czy pomyłka w tym stanie stoi w tym filtrze — ta sama reguła, którą liczy serwer. */
const pasuje = (f: FiltrPomylek, s: Pomylka["stan"]) =>
  f === "wszystkie" || (f === "zakonczone" ? s === "zakonczona" : s === f);

export function Pomylki() {
  const [parametry, ustawParametry] = useSearchParams();
  const idZAdresu = Number(parametry.get("id")) || null;
  const miesiacZAdresu = parametry.get("miesiac");
  /* Wejście z „Zła paczka" albo z profilu: pomyłka ma być widoczna od razu,
     więc filtr staje na „Wszystkie", a miesiąc przychodzi w adresie. */
  const [filtr, setFiltr] = useState<FiltrPomylek>(idZAdresu ? "wszystkie" : "do_uzupelnienia");
  const [miesiac, setMiesiac] = useState(
    miesiacZAdresu && PRAWIDLOWY_MIESIAC.test(miesiacZAdresu) ? miesiacZAdresu : biezacyMiesiac());
  const [rozwiniety, setRozwiniety] = useState<number | null>(idZAdresu);
  const [przypiety, setPrzypiety] = useState<{ p: Pomylka; miejsce: number } | null>(null);
  const [paragon, setParagon] = useState(false);

  /* Drugi link z `?id=` przy otwartym ekranie (np. z profilu w drugiej karcie
     tej samej sesji routera) też ma rozwinąć swój wiersz. */
  useEffect(() => {
    if (!idZAdresu) return;
    setRozwiniety(idZAdresu);
    setFiltr("wszystkie");
    if (miesiacZAdresu && PRAWIDLOWY_MIESIAC.test(miesiacZAdresu)) setMiesiac(miesiacZAdresu);
  }, [idZAdresu, miesiacZAdresu]);

  const lista = usePomylki(filtr, miesiac);
  const pomylki = lista.data?.pomylki ?? [];
  const miejsce = rozwiniety === null ? -1 : pomylki.findIndex((p) => p.id === rozwiniety);

  /* Ostatni znany kształt rozwiniętego wiersza i jego miejsce na liście —
     z tego wiersz staje, gdy zapis wyprowadzi go poza filtr. */
  useEffect(() => {
    if (miejsce >= 0) setPrzypiety({ p: pomylki[miejsce], miejsce });
  }, [lista.data, miejsce]);

  const zostaje = miejsce < 0 && przypiety !== null && przypiety.p.id === rozwiniety;
  const wiersze = zostaje
    ? [...pomylki.slice(0, przypiety!.miejsce), przypiety!.p, ...pomylki.slice(przypiety!.miejsce)]
    : pomylki;

  const zwin = () => {
    setRozwiniety(null);
    setPrzypiety(null);
    if (parametry.has("id")) ustawParametry({}, { replace: true });
  };
  const przelacz = (id: number) => {
    if (rozwiniety === id) return zwin();
    setRozwiniety(id);
    setPrzypiety(null);
  };
  const zmienSito = (f: FiltrPomylek) => { zwin(); setFiltr(f); };
  const zmienMiesiac = (m: string) => { zwin(); setMiesiac(m); };

  /* Licznik tylko przy danych. Przy awarii „0" znaczyłoby „nic nie czeka". */
  const doUzupelnienia = lista.data?.doUzupelnienia;
  const nieMa = !lista.isLoading && !lista.error && rozwiniety !== null && miejsce < 0 && !zostaje;

  return <div className="space-y-4 lg:h-full lg:overflow-y-auto">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex gap-1">
          <FiltrSegmentowy<FiltrPomylek> wybrany={filtr} onWybierz={zmienSito}
            pozycje={FILTRY.map(([klucz, etykieta]) => ({
              klucz, etykieta, ...(klucz === "do_uzupelnienia" && doUzupelnienia !== undefined ? { ile: doUzupelnienia } : {}),
            }))} />
        </div>
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => zmienMiesiac(przesunMiesiac(miesiac, -1))}
            aria-label="Poprzedni miesiąc" title="Poprzedni miesiąc"
            className="grid h-8 w-8 place-items-center rounded-lg hover:bg-slate-100"><ChevronLeft size={16} /></button>
          <span className="min-w-36 text-center text-sm font-semibold" aria-live="polite">{miesiacSlownie(miesiac)}</span>
          <button type="button" onClick={() => zmienMiesiac(przesunMiesiac(miesiac, 1))}
            disabled={miesiac >= biezacyMiesiac()}
            aria-label="Następny miesiąc" title="Następny miesiąc"
            className="grid h-8 w-8 place-items-center rounded-lg hover:bg-slate-100 disabled:opacity-40"><ChevronRight size={16} /></button>
        </div>
      </div>
      {/* Paragon to jedyna pomyłka bez zamówienia, więc jedyna z pustym
          formularzem. Resztę zakłada „Zła paczka" w zwrocie, rozmowie
          i profilu albo sama odmowa wypłaty. */}
      <Przycisk onClick={() => setParagon((o) => !o)} aria-expanded={paragon}>
        <ReceiptText size={16} />Paragon</Przycisk>
    </div>

    {paragon && <NowyParagon zamknij={() => setParagon(false)} onZalozono={(p) => {
      setParagon(false);
      setMiesiac(p.zgloszono.slice(0, 7));
      setRozwiniety(p.id);
      setPrzypiety({ p, miejsce: 0 });
    }} />}

    {lista.data && <Podsumowanie d={lista.data.podsumowanie} onMiesiac={zmienMiesiac} />}
    <ZlapanePrzyPakowaniu />

    {lista.error && !lista.data
      ? <Blad>{(lista.error as Error).message}</Blad>
      : lista.isLoading
      ? <Pusto waga="lista">Wczytuję pomyłki…</Pusto>
      : wiersze.length === 0
      ? <Karta><Pusto ikona={PackageX}>
          {filtr === "do_uzupelnienia" ? "Nic nie czeka na uzupełnienie w tym miesiącu" : "Brak pomyłek w tym widoku"}</Pusto></Karta>
      : <Karta className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <caption className="sr-only">Pomyłki wysyłkowe, {miesiacSlownie(miesiac)}</caption>
            <thead className="bg-slate-50 text-left text-podpis text-slate-600">
              <tr>
                {KOLUMNY.map((n) =>
                  <th key={n} scope="col" className="whitespace-nowrap px-3 py-2 font-semibold">{n}</th>)}
              </tr>
            </thead>
            <tbody>
              {wiersze.map((p) => <Wiersz key={p.id} p={p} rozwiniety={rozwiniety === p.id}
                pozaFiltrem={rozwiniety === p.id && !pasuje(filtr, p.stan)
                  ? FILTRY.find(([k]) => k === filtr)?.[1] ?? null : null}
                osobyReczne={lista.data?.osobyReczne ?? []}
                onPrzelacz={() => przelacz(p.id)} onUsunieto={zwin}
                onZapisano={(nowa) => setPrzypiety((s) => ({ p: nowa, miejsce: s?.miejsce ?? 0 }))} />)}
            </tbody>
          </table>
        </Karta>}
    {nieMa && <p role="status" className="text-sm text-slate-600">
      Pomyłki nr {rozwiniety} nie ma w zestawieniu za {miesiacSlownie(miesiac)}.</p>}
  </div>;
}
