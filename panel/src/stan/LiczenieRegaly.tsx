import React, { useState } from "react";
import { usePokrycieRegalow, usePrzywrocAdres, useTowaryPolki, useUsunieteAdresy, type PokrycieRegalu, type UsunietyAdres } from "../api/stan";
import { Blad, Przycisk, czas, dataLokalna } from "../ui";
import { Tabela, Td } from "../ui/wglad";
import { Zdjecie } from "../towar/Zdjecie";
import { LokalizacjaTowaru } from "./LokalizacjaTowaru";

/* ── Adresy zdjęte zerem ────────────────────────────────────────────────
   Zero przy regale usuwa ten adres z lokalizacji towaru od razu (decyzja
   właściciela). Biuro widzi tu skutki zer z dwóch tygodni i odwołuje
   pomyłkę jednym przyciskiem, zamiast szukać jej po kartach towarów. */

const NAZWA_STATUSU: Record<string, string> = {
  pending: "czeka na Subiekta",
  processing: "idzie do Subiekta",
  done: "usunięty w Subiekcie",
  error: "błąd zapisu, ponów w kolejce",
};

function Przywroc({ a }: { a: UsunietyAdres }) {
  const przywroc = usePrzywrocAdres();
  const [blad, setBlad] = useState("");
  return <div className="space-y-1">
    <Przycisk className="!px-2.5 !py-1 !text-xs" disabled={przywroc.isPending}
      onClick={() => { setBlad(""); przywroc.mutate(a.czescId, { onError: (e) => setBlad(e.message) }); }}>
      Przywróć adres</Przycisk>
    <Blad>{blad}</Blad>
  </div>;
}

/* PUSTA SEKCJA TO JEDNA LINIA. Zwykle żadne zero nie zdjęło adresu, a opis
   i pusta tabela zabierały pół ekranu nad mapą regałów. Pusto mówimy dopiero
   z danymi w ręku: przy awarii stoi błąd, nie „nic nie zdjęto”. */
export function UsunieteAdresy() {
  const q = useUsunieteAdresy();
  if (q.data && q.data.adresy.length === 0) {
    return <section aria-labelledby="usuniete-adresy" className="card flex p-4 flex-wrap items-baseline gap-x-2">
      <h2 id="usuniete-adresy" className="text-naglowek font-bold">Adresy zdjęte zerem przy liczeniu</h2>
      <p className="text-sm text-slate-600">żadne zero nie zdjęło adresu w ostatnich dwóch tygodniach.</p>
    </section>;
  }
  return <section aria-labelledby="usuniete-adresy" className="card p-4">
    <h2 id="usuniete-adresy" className="text-naglowek font-bold">Adresy zdjęte zerem przy liczeniu</h2>
    <p className="mb-2 text-sm text-slate-600">
      Ostatnie dwa tygodnie. Przywrócenie dopisuje regał z powrotem do lokalizacji towaru.
    </p>
    <Blad>{q.error?.message}</Blad>
    {q.data && <Tabela naglowki={["Towar", "Regał", "Kto i kiedy", "W Subiekcie", { ukryty: "Działania" }]}
      pusto="Żadne zero nie zdjęło adresu.">
      {q.data.adresy.map((a) => <tr key={a.czescId}>
        <Td><div className="flex items-center gap-3">
          <Zdjecie twId={a.twId} rozmiar={44} nazwa={a.nazwa} />
          <div><div className="font-semibold">{a.symbol}</div><div className="text-xs text-slate-600">{a.nazwa}</div></div>
        </div></Td>
        <Td className="whitespace-nowrap font-semibold">{a.lokalizacja}</Td>
        <Td className="text-slate-600"><div>{a.przez}</div><div className="whitespace-nowrap text-xs">{czas(a.at)}</div></Td>
        <Td className={a.status === "error" ? "text-ranga-zle" : "text-slate-600"}>{NAZWA_STATUSU[a.status] ?? a.status}</Td>
        <Td><Przywroc a={a} /></Td>
      </tr>)}
    </Tabela>}
  </section>;
}

/* ── Pokrycie cyklu po regałach ─────────────────────────────────────────
   Hala liczy regałami, więc dziura w cyklu to regał, którego dawno nikt
   nie dotknął. Ściana kodów nie odpowiada na pytanie „gdzie są dziury”,
   dlatego rysujemy mapę: wiersz to regał (A01), komórki to półki po
   sekcjach (A01-02-03). Barwa to wiek ostatniego liczenia w jednej skali
   zieleni: im ciemniej, tym świeżej. Nigdy liczona półka jest jasnoszara,
   więc dziury widać jako puste miejsca. Progi: rok to połowa cyklu dwóch
   lat, a 30 dni to okno tempa z karty wyżej.

   Mapa nie zastępuje słów: każda komórka ma podpis w dymku, legenda mówi
   liczby, a lista pod spodem jest widokiem tabelarycznym. */

export type WiekRegalu = "nigdy" | "ponad_rok" | "w_roku" | "swiezy";

export function wiekRegalu(r: PokrycieRegalu, teraz = Date.now()): WiekRegalu {
  if (!r.ostatnio) return "nigdy";
  const dni = (teraz - Date.parse(r.ostatnio)) / 86_400_000;
  if (dni > 365) return "ponad_rok";
  return dni > 30 ? "w_roku" : "swiezy";
}

/* Kolejność od najświeższych, tak jak czyta się pasek: zielone to zrobione. */
const KOLEJNOSC: WiekRegalu[] = ["swiezy", "w_roku", "ponad_rok", "nigdy"];
/* `pismo` to barwa napisu na przycisku półki: biel tylko na najciemniejszej zieleni. */
const WYGLAD: Record<WiekRegalu, { nazwa: string; komorka: string; pismo: string }> = {
  swiezy: { nazwa: "w ostatnich 30 dniach", komorka: "bg-emerald-700", pismo: "text-white" },
  w_roku: { nazwa: "w ostatnim roku", komorka: "bg-emerald-400", pismo: "text-slate-900" },
  ponad_rok: { nazwa: "ponad rok temu", komorka: "bg-emerald-200", pismo: "text-slate-900" },
  nigdy: { nazwa: "nigdy", komorka: "bg-slate-200", pismo: "text-slate-900" },
};

/** Półka w układzie strefa → regał → sekcja → półka. */
export interface Polka extends PokrycieRegalu { wiek: WiekRegalu }
export interface RzadRegalu {
  regal: string; sekcje: Array<{ sekcja: string; polki: Polka[] }>;
  liczby: Record<WiekRegalu, number>; policzone: number; wszystkich: number;
}
export interface Strefa { strefa: string; rzedy: RzadRegalu[]; liczby: Record<WiekRegalu, number> }
export interface UkladRegalow { strefy: Strefa[]; rzedy: RzadRegalu[]; inne: PokrycieRegalu[]; liczby: Record<WiekRegalu, number> }

/* Kod z kartoteki: regał (litery i cyfry), sekcja, opcjonalnie półka.
   Reszta, np. „0” albo „16,8”, to śmieci w polu lokalizacji Subiekta,
   a nie regał w hali. Idą do osobnej listy, żeby nie udawały dziur. */
const WZOR = /^([A-Z]+\d*[A-Z]*)-(\d+)(?:-(\d+))?$/;
const porownaj = (a: string, b: string) => a.localeCompare(b, "pl", { numeric: true });
const zero = (): Record<WiekRegalu, number> => ({ swiezy: 0, w_roku: 0, ponad_rok: 0, nigdy: 0 });

export function ukladRegalow(regaly: PokrycieRegalu[], teraz = Date.now()): UkladRegalow {
  const liczby = zero();
  const rzedyMapa = new Map<string, Map<string, Polka[]>>();
  const inne: PokrycieRegalu[] = [];
  for (const r of regaly) {
    const m = WZOR.exec(r.kod.toUpperCase());
    if (!m || !/[A-Z]/.test(m[1])) { inne.push(r); continue; }
    const wiek = wiekRegalu(r, teraz);
    liczby[wiek]++;
    const sekcje = rzedyMapa.get(m[1]) ?? new Map<string, Polka[]>();
    rzedyMapa.set(m[1], sekcje);
    sekcje.set(m[2], [...(sekcje.get(m[2]) ?? []), { ...r, wiek }]);
  }
  const rzedy = [...rzedyMapa.entries()].sort(([a], [b]) => porownaj(a, b)).map(([regal, sekcje]) => {
    const wszystkie = [...sekcje.values()].flat();
    const l = zero();
    for (const p of wszystkie) l[p.wiek]++;
    return {
      regal, liczby: l,
      policzone: wszystkie.length - l.nigdy,
      wszystkich: wszystkie.length,
      sekcje: [...sekcje.entries()].sort(([a], [b]) => porownaj(a, b))
        .map(([sekcja, polki]) => ({ sekcja, polki: polki.sort((a, b) => porownaj(a.kod, b.kod)) })),
    };
  });
  /* Strefa to litery z przodu kodu regału. Daje kilka wierszy zamiast
     kilkudziesięciu, a szczegół rozwija się dopiero na żądanie. */
  const strefy = new Map<string, Strefa>();
  for (const r of rzedy) {
    const nazwa = /^[A-Z]+/.exec(r.regal)?.[0] ?? r.regal;
    const s = strefy.get(nazwa) ?? { strefa: nazwa, rzedy: [], liczby: zero() };
    strefy.set(nazwa, s);
    s.rzedy.push(r);
    for (const w of KOLEJNOSC) s.liczby[w] += r.liczby[w];
  }
  return { liczby, rzedy, strefy: [...strefy.values()], inne: inne.sort((a, b) => porownaj(a.kod, b.kod)) };
}

const razem = (l: Record<WiekRegalu, number>) => KOLEJNOSC.reduce((a, w) => a + l[w], 0);
const procent = (n: number, z: number) => (z ? Math.round((n / z) * 100) : 0);
const opisLiczb = (l: Record<WiekRegalu, number>) => KOLEJNOSC.map((w) => `${WYGLAD[w].nazwa}: ${l[w]}`).join(", ");

/** Pasek udziałów wieku. Opis liczb stoi w aria-label, a obok paska w tekście. */
function Pasek({ liczby, gruby }: { liczby: Record<WiekRegalu, number>; gruby?: boolean }) {
  const z = razem(liczby);
  return <div className={`flex ${gruby ? "h-3" : "h-2"} min-w-0 flex-1 gap-0.5 overflow-hidden rounded`} role="img"
    aria-label={opisLiczb(liczby)}>
    {KOLEJNOSC.filter((w) => liczby[w] > 0).map((w) =>
      <div key={w} className={WYGLAD[w].komorka} style={{ width: `${(liczby[w] / z) * 100}%` }} />)}
  </div>;
}

/** Wiersz streszczenia: nazwa, pasek, odsetek liczonych i liczba nigdy nieliczonych. */
function Wiersz({ nazwa, liczby, mocny }: { nazwa: string; liczby: Record<WiekRegalu, number>; mocny?: boolean }) {
  const z = razem(liczby);
  return <span className="flex flex-1 items-center gap-3">
    <span className={`w-20 shrink-0 tabular-nums ${mocny ? "font-bold" : "font-semibold"}`}>{nazwa}</span>
    <Pasek liczby={liczby} />
    <span className="w-44 shrink-0 text-right text-xs tabular-nums text-slate-600">
      {procent(z - liczby.nigdy, z)}% liczone · {liczby.nigdy} nigdy z {z}
    </span>
  </span>;
}

const opisPolki = (p: Polka) => `${p.kod}: ${p.ostatnio ? `liczona ${dataLokalna(p.ostatnio)}` : "nigdy nie liczona"}`;

/** Pasek całego magazynu z legendą. Liczby stoją w legendzie, barwa tylko je wzmacnia. */
function Podsumowanie({ liczby }: { liczby: Record<WiekRegalu, number> }) {
  const z = razem(liczby);
  return <div className="mb-3 space-y-1.5">
    <div className="flex"><Pasek liczby={liczby} gruby /></div>
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {KOLEJNOSC.map((w) => <li key={w} className="flex items-center gap-1.5">
        <span aria-hidden className={`inline-block h-3 w-3 rounded-sm ${WYGLAD[w].komorka}`} />
        Liczone {WYGLAD[w].nazwa}: <b className="tabular-nums">{liczby[w]}</b>
        <span className="text-slate-600">({procent(liczby[w], z)}%)</span>
      </li>)}
    </ul>
  </div>;
}

/* Własna strzałka zamiast znacznika przeglądarki, bo ten łamie wiersz nad paskiem. */
const WIERSZ = "flex cursor-pointer list-none items-center gap-1.5 rounded px-1 py-1 hover:bg-slate-50 [&::-webkit-details-marker]:hidden";
const STRZALKA = "w-3 shrink-0 text-slate-500";

const LICZBA = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 3 });
const zeZnakiem = (n: number) => (n > 0 ? `+${LICZBA.format(n)}` : n < 0 ? `−${LICZBA.format(-n)}` : "0");

/* ── Półka klikalna do towarów ───────────────────────────────────────────
   Biuro sprawdza konkretne miejsce bez wychodzenia do hali: co stoi na
   półce według kartoteki, ile hala tu ostatnio naliczyła i czy towar się
   zgodził. Różnica dotyczy całego towaru ze wszystkich miejsc, bo tak
   porównuje serwer, i tak ją podpisujemy. Odczyt biegnie dopiero po
   kliknięciu, więc otwarcie mapy dalej nic nie kosztuje. */
export function TowaryPolki({ kod }: { kod: string }) {
  const q = useTowaryPolki(kod);
  return <div className="mb-2 mt-1">
    <Blad>{q.error?.message}</Blad>
    {!q.data
      ? !q.error && <p className="text-sm text-slate-600">Wczytuję towary półki {kod}…</p>
      : <Tabela naglowki={[`Towar na ${kod}`, "Ostatnio liczone tutaj", "Stan w Subiekcie", "Ostatnia różnica towaru", { ukryty: "Działania" }]}
          pusto="Kartoteka nie ma na tej półce żadnego towaru.">
          {q.data.towary.map((t) => <tr key={t.twId}>
            {/* Zdjęcie, bo półkę sprawdza się wzrokiem: „czy to ta donica”
                rozstrzyga obraz szybciej niż symbol. */}
            <Td><div className="flex items-center gap-3">
              <Zdjecie twId={t.twId} rozmiar={44} nazwa={t.nazwa} />
              <div><div className="font-semibold">{t.symbol}</div><div className="text-xs text-slate-600">{t.nazwa}</div></div>
            </div></Td>
            <Td className="tabular-nums">{t.tu
              ? <><div>{LICZBA.format(t.tu.ilosc)} {t.unit}</div>
                <div className="text-xs text-slate-600">{t.tu.przez}, {czas(t.tu.at)}</div></>
              : <span className="text-slate-600">nigdy</span>}</Td>
            <Td className="tabular-nums">{LICZBA.format(t.stanSgt)} {t.unit}</Td>
            <Td className="tabular-nums">{t.porownanie
              ? <><div className={`font-bold ${t.porownanie.policzono < t.porownanie.oczekiwano ? "text-ranga-zle" : ""}`}>
                  {zeZnakiem(t.porownanie.policzono - t.porownanie.oczekiwano)} {t.unit}</div>
                <div className="text-xs text-slate-600">ze wszystkich miejsc, {czas(t.porownanie.at)}</div></>
              : <span className="text-slate-600">jeszcze nie porównano</span>}</Td>
            <Td><LokalizacjaTowaru twId={t.twId} symbol={t.symbol} /></Td>
          </tr>)}
        </Tabela>}
  </div>;
}

/* Półka bez numeru regału: w rozwiniętym regale „A01” powtarzałoby się na
   każdym przycisku. */
const krotko = (kod: string, regal: string) => (kod.startsWith(`${regal}-`) ? kod.slice(regal.length + 1) : kod);

/**
 * Regał: zwinięty to jeden pasek, rozwinięty pokazuje każdą półkę po
 * sekcjach. Półka jest przyciskiem, który rozwija pod regałem jej towary.
 * Przycisk ma co najmniej 24 px (WCAG 2.5.8), a barwa wieku zostaje.
 */
function Regal({ r }: { r: RzadRegalu }) {
  const [wybrana, setWybrana] = useState<string | null>(null);
  return <li>
    <details className="group/regal">
      <summary className={WIERSZ}>
        <span aria-hidden className={`${STRZALKA} group-open/regal:rotate-90`}>▸</span>
        <Wiersz nazwa={r.regal} liczby={r.liczby} />
      </summary>
      <div className="mb-1.5 ml-28 mt-0.5">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`Półki regału ${r.regal}`}>
          {r.sekcje.map((s) => <span key={s.sekcja} className="flex flex-wrap gap-1">
            {s.polki.map((p) => <button key={p.kod} type="button" title={opisPolki(p)} aria-label={opisPolki(p)}
              aria-pressed={wybrana === p.kod} onClick={() => setWybrana(wybrana === p.kod ? null : p.kod)}
              className={`h-6 min-w-[2.75rem] rounded px-1.5 text-xs font-semibold tabular-nums ${WYGLAD[p.wiek].komorka} ${WYGLAD[p.wiek].pismo} ${
                wybrana === p.kod ? "ring-2 ring-slate-900 ring-offset-1" : ""}`}>
              {krotko(p.kod, r.regal)}</button>)}
          </span>)}
        </div>
        {wybrana && <TowaryPolki kod={wybrana} />}
      </div>
    </details>
  </li>;
}

export function PokrycieRegalow() {
  const q = usePokrycieRegalow();
  const uklad = q.data ? ukladRegalow(q.data.regaly) : null;
  return <section aria-labelledby="pokrycie-regalow" className="card p-4">
    <h2 id="pokrycie-regalow" className="text-naglowek font-bold">Regały w cyklu</h2>
    <p className="mb-2 text-sm text-slate-600">
      Wiersz to strefa. Kliknij strefę, by zobaczyć regały, regał, by zobaczyć półki, a półkę, by zobaczyć jej towary. Im ciemniejsza zieleń, tym świeższe liczenie.
    </p>
    <Blad>{q.error?.message}</Blad>
    {uklad && (uklad.rzedy.length === 0 && uklad.inne.length === 0
      ? <p className="text-sm text-slate-600">Kartoteka nie zna jeszcze żadnego regału.</p>
      : <>
        <Podsumowanie liczby={uklad.liczby} />
        <ul className="space-y-0.5 text-sm" aria-label="Mapa regałów">{uklad.strefy.map((s) => <li key={s.strefa}>
          <details className="group/strefa">
            <summary className={WIERSZ}>
              <span aria-hidden className={`${STRZALKA} group-open/strefa:rotate-90`}>▸</span>
              <Wiersz nazwa={`Strefa ${s.strefa}`} liczby={s.liczby} mocny />
            </summary>
            <ul className="mb-2 ml-4 space-y-0" aria-label={`Regały strefy ${s.strefa}`}>
              {s.rzedy.map((r) => <Regal key={r.regal} r={r} />)}
            </ul>
          </details>
        </li>)}</ul>
        {uklad.inne.length > 0 && <details className="mt-3 text-sm">
          <summary className="cursor-pointer">Kody spoza wzorca regałów: {uklad.inne.length}</summary>
          <p className="mt-1 text-slate-600">To zwykle błędy w polu lokalizacji w Subiekcie, nie miejsca w hali.</p>
          <p className="mt-1 tabular-nums">{uklad.inne.map((r) => r.kod).join(", ")}</p>
        </details>}
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer">Lista półek, od najdawniej liczonych</summary>
          <Tabela naglowki={["Półka", "Ostatnie liczenie"]} pusto="Brak półek.">
            {uklad.rzedy.flatMap((r) => r.sekcje.flatMap((s) => s.polki))
              .sort((a, b) => (a.ostatnio ?? "").localeCompare(b.ostatnio ?? "") || porownaj(a.kod, b.kod))
              .map((p) => <tr key={p.kod}>
                <Td className="font-semibold tabular-nums">{p.kod}</Td>
                <Td>{p.ostatnio ? dataLokalna(p.ostatnio) : "nigdy"}</Td>
              </tr>)}
          </Tabela>
        </details>
      </>)}
  </section>;
}
