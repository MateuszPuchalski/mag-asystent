import React, { useState } from "react";
import { Download } from "lucide-react";
import { useRozliczRoznice, useRozniceLiczenia, useZlecPrzeliczenie, type PostepLiczenia, type RoznicaLiczenia } from "../api/stan";
import { Blad, Pole, Przycisk, czas, dataLokalna, ile } from "../ui";
import { Tabela, Td } from "../ui/wglad";
import { Zdjecie } from "../towar/Zdjecie";
import { LokalizacjaTowaru } from "./LokalizacjaTowaru";
import { czasCsv, liczbaCsv, pobierzCsv, poleCsv, zbudujCsv } from "./csv";

/* ── Liczenie cykliczne ─────────────────────────────────────────────────
   Hala liczy w ruchu, bez zatrzymania magazynu, po kilka towarów dziennie.
   Sekcja stoi na ekranie „Inwentaryzacja” i odpowiada na pytanie,
   czy Subiekt ma to, co stoi na półce.

   PANEL NIE KORYGUJE STANU. Korektę robi się w Subiekcie, a tu odnotowuje
   się ją uwagą. Obietnica korekty z panelu byłaby zapisem do Subiekta
   bez zgody właściciela.

   Różnica liczona w ruchu bywa pozorna, więc wiersz podsuwa dwa wyjaśnienia,
   zanim ktoś pójdzie do Subiekta: rezerwację i ruch stanu od liczenia. */

/* Ułamki tylko tam, gdzie są: towar na metry albo kilogramy. */
const LICZBA = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 3 });
const liczba = (n: number) => LICZBA.format(n);
/* Znak zawsze, bo „3" przy różnicy nie mówi, czy brakuje, czy jest za dużo. */
const zeZnakiem = (n: number) => (n > 0 ? `+${liczba(n)}` : n < 0 ? `−${liczba(-n)}` : "0");

/* Statusy zadania terenowego z `services/zadania-terenowe.ts`. Otwarte
   blokują drugie zlecenie, tak samo jak serwer. */
const OTWARTE = new Set(["nowe", "w_toku", "odeslane"]);
const NAZWA_STATUSU: Record<string, string> = {
  nowe: "przeliczenie czeka w hali",
  w_toku: "hala przelicza",
  odeslane: "hala odesłała zlecenie",
  wykonane: "przeliczono",
  anulowane: "zlecenie anulowane",
};

/**
 * Czym jest „oczekiwano": stan w Subiekcie, MM, które jeszcze nie weszły,
 * i towar zebrany do zamówień bez dokumentu sprzedaży.
 */
export function rozpisOczekiwanego(r: RoznicaLiczenia): string {
  const mm = r.wKolejce !== 0 ? ` ${zeZnakiem(r.wKolejce)} MM w kolejce` : "";
  const zebrane = r.zebraneNiewydane > 0 ? ` ${zeZnakiem(-r.zebraneNiewydane)} zebrane bez dokumentu` : "";
  return `Subiekt ${liczba(r.stanSgt)}${mm}${zebrane}`;
}

/** Podpowiedzi przy wierszu. Puste, gdy różnica nie ma prostego wyjaśnienia. */
export function wskazowki(r: RoznicaLiczenia): string[] {
  const w: string[] = [];
  /* Zebrane z Sellasist już odjęto. Brak w granicy rezerwacji to wtedy zbiórka,
     której lustro Sellasist jeszcze nie zna, albo zamówienie spoza niego. */
  if (r.roznica < 0 && -r.roznica <= r.rezSgt) w.push("Może to towar zebrany do zamówienia, którego Sellasist jeszcze nie pokazał");
  /* Stan ruszył od liczenia: korekta wg starej liczby zepsułaby dobry stan. */
  if (r.stanTeraz !== r.stanSgt) w.push(`Stan od liczenia zmienił się na ${liczba(r.stanTeraz)} ${r.unit}`);
  return w;
}

function Akcje({ r }: { r: RoznicaLiczenia }) {
  const rozlicz = useRozliczRoznice();
  const zlec = useZlecPrzeliczenie();
  const [forma, setForma] = useState(false);
  const [uwaga, setUwaga] = useState("");
  const [blad, setBlad] = useState("");
  const otwarte = r.zadanieStatus != null && OTWARTE.has(r.zadanieStatus);
  const status = r.zadanieStatus && (NAZWA_STATUSU[r.zadanieStatus] ?? r.zadanieStatus);

  const zapisz = () => {
    const tekst = uwaga.trim();
    /* Uwaga jest obowiązkowa także na serwerze; tu tylko oszczędza wycieczkę. */
    if (!tekst) { setBlad("Napisz, jak rozliczono różnicę."); return; }
    setBlad("");
    rozlicz.mutate({ id: r.id, uwaga: tekst }, { onError: (e) => setBlad(e.message) });
  };

  return <div className="space-y-1.5">
    {status && <div className="text-xs text-slate-600">{status}</div>}
    {forma
      ? <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); zapisz(); }}>
          <Pole className="w-full" autoFocus maxLength={500} value={uwaga} onChange={(e) => setUwaga(e.target.value)}
            placeholder="np. korekta w Subiekcie, PW 12/2026" aria-label={`Jak rozliczono różnicę ${r.symbol}`} />
          <div className="flex gap-2">
            <Przycisk wariant="glowny" type="submit" className="!px-2.5 !py-1 !text-xs" disabled={rozlicz.isPending}>
              Zapisz rozliczenie</Przycisk>
            <Przycisk type="button" className="!px-2.5 !py-1 !text-xs" onClick={() => { setForma(false); setBlad(""); }}>Anuluj</Przycisk>
          </div>
        </form>
      : <div className="flex flex-wrap gap-2">
          {!otwarte && <Przycisk className="!px-2.5 !py-1 !text-xs" disabled={zlec.isPending}
            onClick={() => { setBlad(""); zlec.mutate(r.id, { onError: (e) => setBlad(e.message) }); }}>
            Zleć przeliczenie</Przycisk>}
          <Przycisk className="!px-2.5 !py-1 !text-xs" onClick={() => { setForma(true); setUwaga(""); setBlad(""); }}>
            Rozlicz</Przycisk>
        </div>}
    <Blad>{blad}</Blad>
    <LokalizacjaTowaru twId={r.twId} symbol={r.symbol} />
  </div>;
}

/**
 * Czy tempo wystarczy na termin. Zero potrzebnego tempa znaczy, że cały MAG
 * jest pokryty, więc nie ma czego gonić.
 */
export function tempoWystarcza(p: PostepLiczenia): boolean {
  return p.potrzeba === 0 || p.tempo >= p.potrzeba;
}

/* ── Postęp cyklu dwóch lat ─────────────────────────────────────────────
   Ustawa pozwala liczyć zapasy raz na dwa lata, jeśli każdy towar zostanie
   w tym czasie policzony. Biuro pyta więc o trzy rzeczy: ile pokryto, do
   kiedy i czy obecne tempo zdąży. Pasek odpowiada na pierwsze, zdania na
   dwa pozostałe.

   TYLKO MAG. Pozostałe magazyny mają własne drogi kontroli ilości, więc
   zdanie mówi to wprost, zamiast udawać pełny obraz firmy. */
function Postep({ p }: { p: PostepLiczenia }) {
  const proc = p.wCyklu ? Math.floor((p.pokryte / p.wCyklu) * 100) : 100;
  const zdazy = tempoWystarcza(p);
  return <div className="mt-3 space-y-1 text-sm">
    <div role="progressbar" aria-label="Pokrycie cyklu dwóch lat" aria-valuemin={0} aria-valuemax={p.wCyklu}
      aria-valuenow={p.pokryte} aria-valuetext={`${proc}%`} className="h-2 overflow-hidden rounded bg-slate-200">
      <div className="h-full bg-ranga-ok" style={{ width: `${proc}%` }} />
    </div>
    <p>
      W cyklu dwóch lat policzono <b>{p.pokryte}</b> z {ile(p.wCyklu, "towaru", "towarów", "towarów")} na MAG ({proc}%).
      Nigdy nie liczono: {p.nigdy}. Inne magazyny nie są w cyklu.
    </p>
    <p>{p.termin
      ? <>Pierwszy cykl trzeba zamknąć do {dataLokalna(p.termin)}.</>
      : <>Cykl ruszy z pierwszym liczeniem na kolektorze.</>}
      {" "}Tempo z 30 dni: {liczba(p.tempo)} dziennie, potrzeba: {p.potrzeba} dziennie.
      {!zdazy && <b className="text-ranga-zle"> Przy tym tempie cykl nie zdąży.</b>}
    </p>
    <p className="text-slate-600">W 30 dniach policzono {p.policzone30d}, zgodnych: {p.zgodne30d}.</p>
  </div>;
}

/* Postęp stoi osobną sekcją na górze ekranu, nad różnicami: długa lista
   różnic spychała go w dół i trzeba było przewijać (prośba właściciela).
   Ten sam odczyt co różnice, więc cache zapytania daje go bez drugiego żądania. */
export function PostepCyklu() {
  const q = useRozniceLiczenia();
  return <section aria-labelledby="postep-cyklu" className="card p-4">
    <h2 id="postep-cyklu" className="text-naglowek font-bold">Postęp cyklu</h2>
    <Blad>{q.error?.message}</Blad>
    {q.data && <Postep p={q.data.podsumowanie} />}
  </section>;
}

/**
 * Różnice do arkusza: dla księgowej jako zestawienie różnic spisu i dla
 * biura do pracy w Excelu. Rozpis oczekiwanego w osobnych kolumnach, bo
 * w arkuszu się je sumuje, a zdanie z ekranu trzeba by rozbierać.
 */
export function csvRoznic(roznice: RoznicaLiczenia[]): string {
  return zbudujCsv(
    ["symbol", "nazwa", "lokalizacja", "jednostka", "policzono", "oczekiwano", "roznica",
      "stan_subiekt", "mm_w_kolejce", "zebrane_bez_dokumentu", "rezerwacja", "stan_teraz",
      "liczyl", "kiedy", "przeliczenie"],
    roznice.map((r) => [
      poleCsv(r.symbol), poleCsv(r.nazwa), poleCsv(r.lokalizacja), poleCsv(r.unit),
      liczbaCsv(r.policzono), liczbaCsv(r.oczekiwano), liczbaCsv(r.roznica),
      liczbaCsv(r.stanSgt), liczbaCsv(r.wKolejce), liczbaCsv(r.zebraneNiewydane), liczbaCsv(r.rezSgt), liczbaCsv(r.stanTeraz),
      poleCsv(r.przez), poleCsv(czasCsv(r.at)),
      poleCsv(r.zadanieStatus ? (NAZWA_STATUSU[r.zadanieStatus] ?? r.zadanieStatus) : ""),
    ]),
  );
}

export function LiczenieCykliczne() {
  const q = useRozniceLiczenia();
  const d = q.data;
  return <section aria-labelledby="liczenie-cykliczne" className="card p-4">
    <div className="flex items-center justify-between gap-2">
      {/* Liczba w nagłówku tylko z danymi w ręku: przy awarii „0” czytałoby się jak koniec pracy. */}
      <h2 id="liczenie-cykliczne" className="text-naglowek font-bold">Różnice z liczenia{d ? ` (${d.roznice.length})` : ""}</h2>
      {/* Plik składa przeglądarka z tego, co już jest na ekranie: zero zapisu i zero drugiego zapytania. */}
      {d && d.roznice.length > 0 && <Przycisk
        onClick={() => pobierzCsv(csvRoznic(d.roznice), `wertis-roznice-liczenia-${dataLokalna(new Date().toISOString())}.csv`)}>
        <Download size={16} />CSV</Przycisk>}
    </div>
    <p className="mb-2 text-sm text-slate-600">
      Hala liczy kilka towarów dziennie, bez zatrzymania magazynu. Korektę stanu robi się w Subiekcie, a tu się ją odnotowuje.
    </p>
    <Blad>{q.error?.message}</Blad>
    {/* Bez danych nie ma zdania ani tabeli: „0 policzonych" przy awarii
        czytałoby się jak cykl, który stoi. */}
    {d && <>
      <Tabela naglowki={["Towar", "Lokalizacja", "Policzono / oczekiwano", "Różnica", "Liczył", { ukryty: "Działania" }]}
        pusto="Brak różnic do rozliczenia.">
        {d.roznice.map((r) => <tr key={r.id}>
          {/* Zdjęcie, bo różnicę rozlicza ktoś, kto towaru nie liczył: obraz mówi szybciej niż symbol. */}
          <Td><div className="flex items-center gap-3">
            <Zdjecie twId={r.twId} rozmiar={44} nazwa={r.nazwa} />
            <div><div className="font-semibold">{r.symbol}</div><div className="text-xs text-slate-600">{r.nazwa}</div></div>
          </div></Td>
          <Td className="whitespace-nowrap">{r.lokalizacja}</Td>
          <Td className="tabular-nums">
            <div>{liczba(r.policzono)} / {liczba(r.oczekiwano)} {r.unit}</div>
            <div className="text-xs text-slate-600">{rozpisOczekiwanego(r)}</div>
          </Td>
          <Td>
            <div className={`whitespace-nowrap font-bold tabular-nums ${r.roznica < 0 ? "text-ranga-zle" : ""}`}>
              {zeZnakiem(r.roznica)} {r.unit}</div>
            {wskazowki(r).map((w) => <div key={w} className="text-xs text-slate-700">{w}</div>)}
          </Td>
          <Td className="text-slate-600"><div>{r.przez}</div><div className="whitespace-nowrap text-xs">{czas(r.at)}</div></Td>
          <Td><Akcje r={r} /></Td>
        </tr>)}
      </Tabela>
    </>}
  </section>;
}
