import React, { useEffect, useId, useRef, useState } from "react";
import { Ruler } from "lucide-react";
import {
  NA_STRONIE, poczatekSymbolu, rozpoznajSymbole, useBezWymiarow, useListaPilnych, useZapiszPilne, useZapiszPomiar,
  type PozycjaBezWymiarow, type Pomiar, type SortWymiarow,
} from "../api/wymiary";
import { Blad, Karta, Pole, Przycisk, Pusto, ile } from "../ui";
import { useOkno } from "../nawigacja/fokus";
import { BladListy, Filtr, StronyListy, WierszBraku, usePracaSeryjna } from "../towar/pracaSeryjna";

/* ── WYMIARY: TOWARY BEZ WAGI ALBO WYMIARÓW ──────────────────────────────────
   Praca seryjna przy wadze i miarce: kartoteki Subiekta, którym brakuje wagi
   brutto, netto albo choć jednego wymiaru, jedna po drugiej. Lewa kolumna to lista, prawa
   to formularz pomiaru. Po zapisie ekran sam przechodzi do następnego towaru
   i stawia kursor w pierwszym polu (ergonomia, punkt 1).

   Pole zostawione puste nie jedzie do Subiekta. To, co kartoteka już ma,
   stoi pod polem jako „w Subiekcie", więc człowiek mierzy tylko braki,
   a wpisaniem liczby poprawia wartość złą.

   Skan kodu w polu szukania, który trafi w jeden towar, od razu go wybiera:
   ręka z czytnikiem nie musi sięgać po mysz (punkt 5). */

const SORTOWANIA: Array<{ wartosc: SortWymiarow; etykieta: string }> = [
  { wartosc: "sprzedaz", etykieta: "Najczęściej sprzedawane (30 dni)" },
  { wartosc: "stan", etykieta: "Największy stan" },
  { wartosc: "symbol", etykieta: "Symbol" },
  { wartosc: "nazwa", etykieta: "Nazwa" },
  { wartosc: "najnowsze", etykieta: "Najnowsze kartoteki" },
  { wartosc: "lokalizacja", etykieta: "Lokalizacja (obchód regałów)" },
];

const LICZBA = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 3 });

const POLA: Array<{ klucz: keyof Pomiar; etykieta: string; jednostka: string }> = [
  { klucz: "bruttoKg", etykieta: "Waga brutto", jednostka: "kg" },
  { klucz: "nettoKg", etykieta: "Waga netto", jednostka: "kg" },
  { klucz: "dlugosc", etykieta: "Długość", jednostka: "cm" },
  { klucz: "szerokosc", etykieta: "Szerokość", jednostka: "cm" },
  { klucz: "wysokosc", etykieta: "Wysokość", jednostka: "cm" },
];

const PUSTY: Pomiar = { bruttoKg: "", nettoKg: "", dlugosc: "", szerokosc: "", wysokosc: "" };

/** Co kartoteka już ma w danym polu, jako tekst; `null` = brak. */
function obecne(p: PozycjaBezWymiarow, klucz: keyof Pomiar): string | null {
  if (klucz === "bruttoKg") return p.brutto === null ? null : LICZBA.format(p.brutto);
  if (klucz === "nettoKg") return p.netto === null ? null : LICZBA.format(p.netto);
  return p[klucz];
}

/** Czego brakuje, krótko — „waga" i „wymiary" zamiast pojedynczych nazw, gdy brak wszystkich. */
export function braki(p: PozycjaBezWymiarow): string {
  const wymiary = (["dlugosc", "szerokosc", "wysokosc"] as const).filter((k) => !p[k]);
  const nazwy = { dlugosc: "długość", szerokosc: "szerokość", wysokosc: "wysokość" };
  return [
    p.brutto === null && p.netto === null ? "waga"
      : p.brutto === null ? "brutto" : p.netto === null ? "netto" : null,
    ...(wymiary.length === 3 ? ["wymiary"] : wymiary.map((k) => nazwy[k])),
  ].filter(Boolean).join(", ");
}

/**
 * Formularz pomiaru jednego towaru.
 *
 * Enter w polu przechodzi do następnego, a w ostatnim zapisuje: waga
 * i miarka zajmują ręce, więc całość ma się dać przejść samą klawiaturą.
 * Kursor startuje w pierwszym polu, którego kartoteka nie ma.
 */
function Formularz({ towar, onZapisano, onPomin }: {
  towar: PozycjaBezWymiarow; onZapisano: () => void; onPomin?: () => void;
}) {
  const [pomiar, setPomiar] = useState<Pomiar>(PUSTY);
  const id = useId();
  const zapis = useZapiszPomiar();
  const pola = useRef<Array<HTMLInputElement | null>>([]);
  const pierwszyBrak = Math.max(0, POLA.findIndex((p) => obecne(towar, p.klucz) === null));
  useEffect(() => { pola.current[pierwszyBrak]?.focus(); }, [pierwszyBrak]);

  const cokolwiek = Object.values(pomiar).some((v) => v.trim() !== "");
  const wyslij = () => {
    if (!cokolwiek || zapis.isPending) return;
    zapis.mutate({ twId: towar.twId, pomiar }, { onSuccess: onZapisano });
  };
  const klawisz = (i: number) => (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (i < POLA.length - 1) pola.current[i + 1]?.focus();
    else wyslij();
  };

  return <form className="flex flex-col gap-4 p-4" onSubmit={(e) => { e.preventDefault(); wyslij(); }}>
    <div>
      <p className="font-mono text-sm text-slate-600">{towar.symbol}{towar.ean ? ` · ${towar.ean}` : ""}</p>
      <h2 className="text-lg font-semibold text-slate-900">{towar.nazwa}</h2>
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      {POLA.map((p, i) => {
        const jest = obecne(towar, p.klucz);
        /* Podpis „w Subiekcie" opisuje pole, ale nie jest jego nazwą — stąd
           `aria-describedby`, a nie wnętrze etykiety. */
        return <div key={p.klucz} className="flex flex-col gap-1 text-sm text-slate-700">
          <label htmlFor={`${id}-${p.klucz}`} className="font-semibold">{p.etykieta} ({p.jednostka})</label>
          <input id={`${id}-${p.klucz}`} aria-describedby={`${id}-${p.klucz}-jest`}
            ref={(el) => { pola.current[i] = el; }} className="field" inputMode="decimal"
            autoComplete="off" value={pomiar[p.klucz]} onKeyDown={klawisz(i)}
            onChange={(e) => setPomiar({ ...pomiar, [p.klucz]: e.target.value })}
            placeholder={jest ?? "np. 12,5"} />
          <span id={`${id}-${p.klucz}-jest`} className="text-podpis text-slate-600">
            {jest === null ? "W Subiekcie: brak" : `W Subiekcie: ${jest} ${p.jednostka}`}</span>
        </div>;
      })}
    </div>
    {zapis.error && <Blad>{(zapis.error as Error).message}</Blad>}
    <div className="flex flex-wrap gap-2">
      <Przycisk type="submit" wariant="glowny" disabled={!cokolwiek || zapis.isPending}>
        {zapis.isPending ? "Zapisuję…" : "Zapisz pomiar"}</Przycisk>
      {onPomin && <Przycisk type="button" onClick={onPomin}>Pomiń</Przycisk>}
    </div>
    <p className="text-sm text-slate-600">Puste pole zostaje w Subiekcie bez zmian. Enter przechodzi
      do następnego pola, w ostatnim zapisuje.</p>
  </form>;
}

/**
 * Okno listy pilnych: biuro wkleja kolumnę symboli z Excela i zapisuje całość.
 *
 * Pole czeka na odczyt listy, bo zapis zastępuje ją w całości. Pisanie przed
 * odczytem zapisałoby puste pole i wyczyściło listę, której człowiek nie widział.
 * Escape zamyka tylko nietknięte pole, żeby wklejonej listy nie wyrzucił rozpęd.
 */
function OknoPilnych({ onZamknij }: { onZamknij: () => void }) {
  const lista = useListaPilnych();
  const zapis = useZapiszPilne();
  const [tekst, setTekst] = useState<string | null>(null);
  const id = useId();
  const okno = useOkno<HTMLDivElement>({ onZamknij: tekst === null ? onZamknij : undefined });
  const wartosc = tekst ?? lista.data?.symbole.join("\n") ?? "";
  const symbole = rozpoznajSymbole(wartosc);

  return <div role="dialog" {...okno} aria-labelledby={`${id}-tytul`}
    className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
    <form className="card flex w-full max-w-lg flex-col gap-3 p-6" onSubmit={(e) => {
      e.preventDefault();
      if (!lista.data || zapis.isPending) return;
      zapis.mutate(symbole, { onSuccess: onZamknij });
    }}>
      <div className="flex items-center justify-between">
        <h2 id={`${id}-tytul`} className="text-naglowek font-bold">Lista pilnych do zmierzenia</h2>
        <button type="button" onClick={onZamknij} className="text-slate-500" aria-label="Zamknij">✕</button>
      </div>
      <label htmlFor={`${id}-pole`} className="text-sm font-semibold text-slate-700">
        Symbole, jeden pod drugim (wklej kolumnę z Excela)</label>
      <textarea id={`${id}-pole`} className="field min-h-60 font-mono" value={wartosc}
        readOnly={!lista.data} aria-describedby={`${id}-ile`} data-fokus-startowy
        onChange={(e) => setTekst(e.target.value)} />
      <p id={`${id}-ile`} className="text-sm text-slate-600">
        {lista.isLoading ? "Wczytuję listę pilnych…"
          : `Rozpoznano ${ile(symbole.length, "symbol", "symbole", "symboli")}.`
            + (symbole.length === 0 ? " Zapis pustej listy wyłącza filtr pilnych." : "")}</p>
      {lista.error && <Blad>{(lista.error as Error).message}</Blad>}
      {zapis.error && <Blad>{(zapis.error as Error).message}</Blad>}
      <div className="flex flex-wrap gap-2">
        <Przycisk type="submit" wariant="glowny" disabled={!lista.data || zapis.isPending}>
          {zapis.isPending ? "Zapisuję…" : "Zapisz"}</Przycisk>
        <Przycisk type="button" onClick={onZamknij}>Anuluj</Przycisk>
      </div>
    </form>
  </div>;
}

export function Wymiary() {
  const [fraza, setFraza] = useState("");
  /* Szukanie liczy serwer — ćwierć sekundy przerwy, jak na ekranie zdjęć. */
  const [q, setQ] = useState("");
  const [offset, setOffset] = useState(0);
  const [sortuj, setSortuj] = useState<SortWymiarow>("sprzedaz");
  const [naStanie, setNaStanie] = useState(false);
  const [sprzedane, setSprzedane] = useState(false);
  const [pilne, setPilne] = useState(false);
  const [oknoPilnych, setOknoPilnych] = useState(false);
  /* Początek symbolu („W") zawęża listę do grupy towarów — ta sama przerwa co szukanie. */
  const [frazaSymbolu, setFrazaSymbolu] = useState("");
  const [symbolOd, setSymbolOd] = useState("");
  useEffect(() => {
    const t = setTimeout(() => { setQ(fraza.trim()); setOffset(0); }, 250);
    return () => clearTimeout(t);
  }, [fraza]);
  useEffect(() => {
    const t = setTimeout(() => { setSymbolOd(poczatekSymbolu(frazaSymbolu)); setOffset(0); }, 250);
    return () => clearTimeout(t);
  }, [frazaSymbolu]);
  const lista = useBezWymiarow(q, offset, sortuj, naStanie, sprzedane, symbolOd, pilne);
  const pozycje = lista.data?.pozycje ?? [];
  /* Szukanie trafiające w jeden towar (skan kodu) przełącza na niego. */
  const praca = usePracaSeryjna(pozycje, q !== "");
  const { wybrany, ostatni } = praca;

  if (lista.data && !lista.data.wlaczone) {
    return <Karta className="flex lg:h-full">
      <Pusto ikona={Ruler}>{lista.data.powod ?? "Wymiary są w tej instalacji wyłączone."}</Pusto>
    </Karta>;
  }

  const razem = lista.data?.razem;
  /* Filtr bez pilnych do zmierzenia nic by nie pokazał, więc chowa się.
     Zaznaczony zostaje widoczny, żeby dało się go odznaczyć. */
  const pilneRazem = lista.data?.pilneRazem ?? 0;
  const filtrPilnych = pilne || pilneRazem > 0;
  const lewa = lista.isLoading ? <Pusto waga="lista">Wczytuję towary bez wymiarów…</Pusto>
    /* Błąd bez danych zamiast „wszystko zmierzone” — awaria to nie koniec pracy. */
    : lista.error && !lista.data ? <BladListy lista={lista} />
    : pozycje.length === 0 ? <Pusto waga="lista">{q ? "Nic nie pasuje do szukania."
        : pilne ? "Wszystkie pilne towary mają wagę i wymiary."
        : symbolOd ? `Każdy towar z symbolem na „${symbolOd}” ma wagę i wymiary.`
        : sprzedane ? "Każdy towar sprzedany w 30 dni ma wagę i wymiary."
        : naStanie ? "Każdy towar na stanie ma wagę i wymiary." : "Każdy towar ma wagę i wymiary."}</Pusto>
    : <ul className="divide-y divide-slate-100">
        {pozycje.map((p) => <WierszBraku key={p.twId} p={p} wybrany={wybrany?.twId === p.twId}
          wKolejce={praca.wKolejce(p)} czeka="Pomiar tego towaru czeka w kolejce do Subiekta"
          onWybierz={() => praca.wybierz(p)}>
          {!praca.wKolejce(p) && <span className="text-sm text-slate-600">
            {p.lokalizacja && <span className="font-mono text-slate-800">{p.lokalizacja} · </span>}brak: {braki(p)}</span>}
        </WierszBraku>)}
      </ul>;

  return <div className="grid gap-4 lg:h-full lg:min-h-0 lg:grid-cols-[23rem_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] 2xl:grid-cols-[25rem_minmax(0,1fr)]">
    <Karta className="flex min-h-0 flex-col overflow-hidden">
      <div className="shrink-0 p-2">
        <Pole value={fraza} onChange={(e) => setFraza(e.target.value)}
          placeholder="Symbol, nazwa albo EAN" aria-label="Szukaj towaru bez wymiarów" />
        <Pole className="mt-2" value={frazaSymbolu} onChange={(e) => setFrazaSymbolu(e.target.value)}
          placeholder="Symbol zaczyna się od…" aria-label="Symbol zaczyna się od" />
        {/* Zmiana porządku albo filtra wraca na pierwszą stronę. */}
        <label className="mt-2 flex items-center gap-2 text-sm text-slate-700">Kolejność
          <select className="field min-w-0 flex-1" value={sortuj}
            onChange={(e) => { setSortuj(e.target.value as SortWymiarow); setOffset(0); }}>
            {SORTOWANIA.map((s) => <option key={s.wartosc} value={s.wartosc}>{s.etykieta}</option>)}
          </select>
        </label>
        <div className="mt-1 flex flex-wrap items-center gap-x-4">
          <Filtr wlaczony={sprzedane} onZmien={(w) => { setSprzedane(w); setOffset(0); }}>Sprzedane w 30 dni</Filtr>
          <Filtr wlaczony={naStanie} onZmien={(w) => { setNaStanie(w); setOffset(0); }}>Tylko na stanie</Filtr>
          {filtrPilnych && <Filtr wlaczony={pilne} onZmien={(w) => { setPilne(w); setOffset(0); }}>
            Tylko pilne ({LICZBA.format(pilneRazem)})</Filtr>}
          <Przycisk type="button" className="ml-auto" onClick={() => setOknoPilnych(true)}>Lista pilnych…</Przycisk>
        </div>
      </div>
      <div className="shrink-0 border-y border-slate-200 bg-slate-50 px-3 py-1">
        <span className="text-xs font-semibold text-slate-600">
          {razem === undefined ? "Towary bez wymiarów" : `${ile(razem, "towar", "towary", "towarów")} bez wagi lub wymiarów`
            + (symbolOd ? ` · symbole na ${symbolOd}` : "")}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{lewa}</div>
      {lista.data && <BladListy lista={lista} />}
      <StronyListy offset={offset} naStronie={NA_STRONIE} razem={razem} onZmien={setOffset} />
    </Karta>
    <Karta className="flex min-h-0 flex-col overflow-y-auto">
      {ostatni && <p role="status" className="shrink-0 border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-900">{ostatni}</p>}
      {wybrany
        /* Klucz po towarze: nowy towar to świeży formularz z pustymi polami. */
        ? <Formularz key={wybrany.twId} towar={wybrany} onPomin={praca.pomin(wybrany)}
            onZapisano={() => praca.zapisano(wybrany,
              `Zapisano pomiar ${wybrany.symbol}. Do Subiekta trafi z kolejki za chwilę.`)} />
        : <Pusto ikona={Ruler}>{pozycje.length ? "Wybierz towar z listy." : "Nie ma towaru do zmierzenia."}</Pusto>}
    </Karta>
    {oknoPilnych && <OknoPilnych onZamknij={() => setOknoPilnych(false)} />}
  </div>;
}
