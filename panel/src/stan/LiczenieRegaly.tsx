import React, { useState } from "react";
import { usePokrycieRegalow, usePrzywrocAdres, useUsunieteAdresy, type PokrycieRegalu, type UsunietyAdres } from "../api/stan";
import { Blad, Przycisk, czas, dataLokalna } from "../ui";
import { Tabela, Td } from "../ui/wglad";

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

export function UsunieteAdresy() {
  const q = useUsunieteAdresy();
  return <section aria-labelledby="usuniete-adresy" className="mt-6">
    <h3 id="usuniete-adresy" className="font-bold">Adresy zdjęte zerem przy liczeniu</h3>
    <p className="mb-2 text-sm text-slate-600">
      Ostatnie dwa tygodnie. Przywrócenie dopisuje regał z powrotem do lokalizacji towaru.
    </p>
    <Blad>{q.error?.message}</Blad>
    {q.data && <Tabela naglowki={["Towar", "Regał", "Kto i kiedy", "W Subiekcie", { ukryty: "Działania" }]}
      pusto="Żadne zero nie zdjęło adresu.">
      {q.data.adresy.map((a) => <tr key={a.czescId}>
        <Td><div className="font-semibold">{a.symbol}</div><div className="text-xs text-slate-600">{a.nazwa}</div></Td>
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
const WYGLAD: Record<WiekRegalu, { nazwa: string; komorka: string }> = {
  swiezy: { nazwa: "w ostatnich 30 dniach", komorka: "bg-emerald-700" },
  w_roku: { nazwa: "w ostatnim roku", komorka: "bg-emerald-400" },
  ponad_rok: { nazwa: "ponad rok temu", komorka: "bg-emerald-200" },
  nigdy: { nazwa: "nigdy", komorka: "bg-slate-200" },
};

/** Półka w układzie regał → sekcja → półka. */
export interface Polka extends PokrycieRegalu { wiek: WiekRegalu }
export interface RzadRegalu { regal: string; sekcje: Array<{ sekcja: string; polki: Polka[] }>; policzone: number; wszystkich: number }
export interface UkladRegalow { rzedy: RzadRegalu[]; inne: PokrycieRegalu[]; liczby: Record<WiekRegalu, number> }

/* Kod z kartoteki: regał (litery i cyfry), sekcja, opcjonalnie półka.
   Reszta, np. „0” albo „16,8”, to śmieci w polu lokalizacji Subiekta,
   a nie regał w hali. Idą do osobnej listy, żeby nie udawały dziur. */
const WZOR = /^([A-Z]+\d*[A-Z]*)-(\d+)(?:-(\d+))?$/;
const porownaj = (a: string, b: string) => a.localeCompare(b, "pl", { numeric: true });

export function ukladRegalow(regaly: PokrycieRegalu[], teraz = Date.now()): UkladRegalow {
  const liczby: Record<WiekRegalu, number> = { swiezy: 0, w_roku: 0, ponad_rok: 0, nigdy: 0 };
  const rzedy = new Map<string, Map<string, Polka[]>>();
  const inne: PokrycieRegalu[] = [];
  for (const r of regaly) {
    const m = WZOR.exec(r.kod.toUpperCase());
    if (!m || !/[A-Z]/.test(m[1])) { inne.push(r); continue; }
    const wiek = wiekRegalu(r, teraz);
    liczby[wiek]++;
    const sekcje = rzedy.get(m[1]) ?? new Map<string, Polka[]>();
    rzedy.set(m[1], sekcje);
    sekcje.set(m[2], [...(sekcje.get(m[2]) ?? []), { ...r, wiek }]);
  }
  return {
    liczby,
    inne: inne.sort((a, b) => porownaj(a.kod, b.kod)),
    rzedy: [...rzedy.entries()].sort(([a], [b]) => porownaj(a, b)).map(([regal, sekcje]) => {
      const wszystkie = [...sekcje.values()].flat();
      return {
        regal,
        policzone: wszystkie.filter((p) => p.wiek !== "nigdy").length,
        wszystkich: wszystkie.length,
        sekcje: [...sekcje.entries()].sort(([a], [b]) => porownaj(a, b))
          .map(([sekcja, polki]) => ({ sekcja, polki: polki.sort((a, b) => porownaj(a.kod, b.kod)) })),
      };
    }),
  };
}

const opisPolki = (p: Polka) => `${p.kod}: ${p.ostatnio ? `liczona ${dataLokalna(p.ostatnio)}` : "nigdy nie liczona"}`;

/** Pasek udziałów z legendą. Liczby stoją w legendzie, barwa tylko je wzmacnia. */
function Podsumowanie({ liczby }: { liczby: Record<WiekRegalu, number> }) {
  const razem = KOLEJNOSC.reduce((a, w) => a + liczby[w], 0);
  const proc = (n: number) => (razem ? Math.round((n / razem) * 100) : 0);
  return <div className="mb-3 space-y-1.5">
    <div className="flex h-3 gap-0.5 overflow-hidden rounded" role="img"
      aria-label={KOLEJNOSC.map((w) => `${WYGLAD[w].nazwa}: ${liczby[w]}`).join(", ")}>
      {KOLEJNOSC.filter((w) => liczby[w] > 0).map((w) =>
        <div key={w} className={WYGLAD[w].komorka} style={{ width: `${(liczby[w] / razem) * 100}%` }} />)}
    </div>
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {KOLEJNOSC.map((w) => <li key={w} className="flex items-center gap-1.5">
        <span aria-hidden className={`inline-block h-3 w-3 rounded-sm ${WYGLAD[w].komorka}`} />
        Liczone {WYGLAD[w].nazwa}: <b className="tabular-nums">{liczby[w]}</b>
        <span className="text-slate-600">({proc(liczby[w])}%)</span>
      </li>)}
    </ul>
  </div>;
}

/** Jeden regał: etykieta, półki po sekcjach z przerwą między sekcjami, licznik. */
function Rzad({ r }: { r: RzadRegalu }) {
  return <li className="flex items-center gap-2">
    <span className="w-14 shrink-0 text-xs font-semibold tabular-nums">{r.regal}</span>
    <div className="flex flex-1 flex-wrap items-center gap-1.5">
      {r.sekcje.map((s) => <span key={s.sekcja} className="flex gap-0.5" title={`${r.regal}-${s.sekcja}`}>
        {s.polki.map((p) => <span key={p.kod} title={opisPolki(p)} aria-label={opisPolki(p)} role="img"
          className={`inline-block h-2.5 w-2.5 rounded-sm ${WYGLAD[p.wiek].komorka}`} />)}
      </span>)}
    </div>
    <span className="shrink-0 text-xs tabular-nums text-slate-600">{r.policzone} z {r.wszystkich}</span>
  </li>;
}

export function PokrycieRegalow() {
  const q = usePokrycieRegalow();
  const uklad = q.data ? ukladRegalow(q.data.regaly) : null;
  return <section aria-labelledby="pokrycie-regalow" className="mt-6">
    <h3 id="pokrycie-regalow" className="font-bold">Regały w cyklu</h3>
    <p className="mb-2 text-sm text-slate-600">
      Każdy kwadrat to półka z kartoteki, wiersz to regał. Im ciemniejsza zieleń, tym świeższe liczenie; szare jeszcze nie liczone.
    </p>
    <Blad>{q.error?.message}</Blad>
    {uklad && (uklad.rzedy.length === 0 && uklad.inne.length === 0
      ? <p className="text-sm text-slate-600">Kartoteka nie zna jeszcze żadnego regału.</p>
      : <>
        <Podsumowanie liczby={uklad.liczby} />
        <ul className="space-y-1" aria-label="Mapa regałów">{uklad.rzedy.map((r) => <Rzad key={r.regal} r={r} />)}</ul>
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
