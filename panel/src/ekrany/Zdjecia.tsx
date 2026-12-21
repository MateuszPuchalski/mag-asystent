import { useEffect, useState } from "react";
import { FolderInput, ImageOff, ImagePlus, ScanSearch, Store } from "lucide-react";
import {
  NA_STRONIE, useBezZdjecia, type PozycjaBezZdjecia, type SortBezZdjecia,
} from "../api/zdjecia";
import { BladListy, Filtr, StronyListy, WierszBraku, usePracaSeryjna } from "../towar/pracaSeryjna";
import { Karta, Pole, Pusto, ile } from "../ui";
import { Edytor } from "../zdjecia/Edytor";
import { ImportZFolderu } from "../zdjecia/ImportZFolderu";
import { ImportZAllegro } from "../zdjecia/ImportZAllegro";
import { NiewyrazneZAllegro } from "../zdjecia/NiewyrazneZAllegro";

/* ── ZDJĘCIA: TOWARY BEZ ZDJĘCIA ───────────────────────────────────────────
   Praca seryjna przy biurku: kartoteki Subiekta bez obrazu, jedna po drugiej.
   Lewa kolumna to lista, prawa to edytor wybranego towaru. Chodzenie po
   liście i przejście do następnego towaru: `towar/pracaSeryjna.tsx`. */

const SORTOWANIA: Array<{ wartosc: SortBezZdjecia; etykieta: string }> = [
  { wartosc: "sprzedaz", etykieta: "Najczęściej sprzedawane (30 dni)" },
  { wartosc: "stan", etykieta: "Największy stan" },
  { wartosc: "symbol", etykieta: "Symbol" },
  { wartosc: "nazwa", etykieta: "Nazwa" },
  { wartosc: "najnowsze", etykieta: "Najnowsze kartoteki" },
];

export function Zdjecia() {
  const [fraza, setFraza] = useState("");
  /* Szukanie liczy serwer — ćwierć sekundy przerwy, jak w koszach i dostawach. */
  const [q, setQ] = useState("");
  const [offset, setOffset] = useState(0);
  /* Domyślnie najczęściej sprzedawane: zdjęcie chodliwego towaru pracuje
     na każdej ofercie, a leżącego — na żadnej. */
  const [sortuj, setSortuj] = useState<SortBezZdjecia>("sprzedaz");
  const [naStanie, setNaStanie] = useState(false);
  const [sprzedane, setSprzedane] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => { setQ(fraza.trim()); setOffset(0); }, 250);
    return () => clearTimeout(t);
  }, [fraza]);
  const lista = useBezZdjecia(q, offset, sortuj, naStanie, sprzedane);
  const [importuje, setImportuje] = useState(false);
  const [zAllegro, setZAllegro] = useState(false);
  const [niewyrazne, setNiewyrazne] = useState(false);

  const pozycje = lista.data?.pozycje ?? [];
  const praca = usePracaSeryjna(pozycje);
  const { wybrany, ostatni } = praca;

  if (lista.data && !lista.data.wlaczone) {
    return <Karta className="flex lg:h-full">
      <Pusto ikona={ImageOff}>{lista.data.powod ?? "Dodawanie zdjęć jest w tej instalacji wyłączone."}</Pusto>
    </Karta>;
  }

  const razem = lista.data?.razem;
  const lewa = lista.isLoading ? <Pusto waga="lista">Wczytuję towary bez zdjęcia…</Pusto>
    /* Błąd bez danych zamiast „wszystko ma zdjęcie” — awaria to nie koniec pracy. */
    : lista.error && !lista.data ? <BladListy lista={lista} />
    : pozycje.length === 0 ? <Pusto waga="lista">{q ? "Nic nie pasuje do szukania."
        : sprzedane ? "Każdy towar sprzedany w 30 dni ma zdjęcie."
        : naStanie ? "Każdy towar na stanie ma zdjęcie." : "Każdy towar ma zdjęcie."}</Pusto>
    : <ul className="divide-y divide-slate-100">
        {pozycje.map((p) => <WierszBraku key={p.twId} p={p} wybrany={wybrany?.twId === p.twId}
          wKolejce={praca.wKolejce(p)} czeka="Zdjęcie tego towaru czeka w kolejce do Subiekta"
          onWybierz={() => praca.wybierz(p)}>
          {p.ean && <span className="font-mono text-podpis text-slate-500">{p.ean}</span>}
        </WierszBraku>)}
      </ul>;

  return <div className="flex flex-col gap-4 lg:h-full lg:min-h-0">
    {importuje && <ImportZFolderu onZamknij={() => setImportuje(false)} />}
    {zAllegro && <ImportZAllegro onZamknij={() => setZAllegro(false)} />}
    {niewyrazne && <NiewyrazneZAllegro onZamknij={() => setNiewyrazne(false)} />}
    <div className="grid gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[23rem_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] 2xl:grid-cols-[25rem_minmax(0,1fr)]">
      <Karta className="flex min-h-0 flex-col overflow-hidden">
        <div className="shrink-0 p-2">
          <Pole value={fraza} onChange={(e) => setFraza(e.target.value)}
            placeholder="Symbol, nazwa albo EAN" aria-label="Szukaj towaru bez zdjęcia" />
          {/* Zmiana porządku albo filtra wraca na pierwszą stronę: dalsza strona
              innego porządku to przypadkowy wycinek listy. */}
          <label className="mt-2 flex items-center gap-2 text-sm text-slate-700">Kolejność
            <select className="field min-w-0 flex-1" value={sortuj}
              onChange={(e) => { setSortuj(e.target.value as SortBezZdjecia); setOffset(0); }}>
              {SORTOWANIA.map((s) => <option key={s.wartosc} value={s.wartosc}>{s.etykieta}</option>)}
            </select>
          </label>
          <div className="mt-1 flex flex-wrap items-center gap-x-4">
            <Filtr wlaczony={sprzedane} onZmien={(w) => { setSprzedane(w); setOffset(0); }}>Sprzedane w 30 dni</Filtr>
            <Filtr wlaczony={naStanie} onZmien={(w) => { setNaStanie(w); setOffset(0); }}>Tylko na stanie</Filtr>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 border-y border-slate-200 bg-slate-50 px-3 py-1">
          <span className="text-xs font-semibold text-slate-600">
            {razem === undefined ? "Towary bez zdjęcia" : `${ile(razem, "towar", "towary", "towarów")} bez zdjęcia`}</span>
          {/* Import seryjny stoi przy liście, bo zdejmuje z niej setki wierszy naraz.
              Oferty Allegro obok folderu: to dwa źródła tej samej pracy. */}
          <div className="flex flex-wrap gap-1">
          <button type="button" onClick={() => setImportuje(true)}
            className="inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-xs font-semibold text-slate-700 hover:bg-slate-200">
            <FolderInput size={14} aria-hidden="true" />Import z folderu</button>
          <button type="button" onClick={() => setZAllegro(true)}
            className="inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-xs font-semibold text-slate-700 hover:bg-slate-200">
            <Store size={14} aria-hidden="true" />Z ofert Allegro</button>
          {/* Obok, bo to to samo źródło: oferta poprawia też zdjęcie, które już jest. */}
          <button type="button" onClick={() => setNiewyrazne(true)}
            className="inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-xs font-semibold text-slate-700 hover:bg-slate-200">
            <ScanSearch size={14} aria-hidden="true" />Popraw niewyraźne</button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{lewa}</div>
        {lista.data && <BladListy lista={lista} />}
        <StronyListy offset={offset} naStronie={NA_STRONIE} razem={razem} onZmien={setOffset} />
      </Karta>
      <Karta className="flex min-h-0 flex-col overflow-hidden">
        {ostatni && <p role="status" className="shrink-0 border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-900">{ostatni}</p>}
        {wybrany
          /* Klucz po towarze: nowy towar to świeży edytor, a stary porzuca swój podgląd. */
          ? <Edytor key={wybrany.twId} towar={wybrany} onPomin={praca.pomin(wybrany)}
              onZapisano={(w) => praca.zapisano(wybrany, w.wSubiekcie
                ? `Zapisano zdjęcie ${wybrany.symbol}. Do Subiekta trafi z kolejki za chwilę.`
                : `Zapisano zdjęcie ${wybrany.symbol} w WERTIS. Ta instalacja nie wysyła zdjęć do Subiekta.`)} />
          : <Pusto ikona={ImagePlus}>{pozycje.length ? "Wybierz towar z listy." : "Nie ma towaru do zdjęcia."}</Pusto>}
      </Karta>
    </div>
  </div>;
}
