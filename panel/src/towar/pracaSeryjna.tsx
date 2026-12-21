import React, { useEffect, useRef, useState } from "react";
import { klawiszZajety } from "../nawigacja/fokus";
import { Blad, EtykietaWartosci, Przycisk, WierszKolejki } from "../ui";

/* ── PRACA SERYJNA PO LIŚCIE BRAKÓW ────────────────────────────────────────
   Wspólna lewa kolumna ekranów „Zdjęcia” i „Wymiary”: kartoteki Subiekta,
   którym czegoś brakuje, jedna po drugiej. Po zapisie ekran sam przechodzi
   do następnej, a agent nie szuka kolejnego kroku (ergonomia, punkt 1).

   Towar w kolejce do Subiekta stoi na liście wyszarzony i nie da się go
   wybrać: drugi zapis byłby pracą wyrzuconą, gdy pierwszy dojdzie (punkt 6).
   Zapisane w tej wizycie pamiętamy u siebie, bo lista z serwera dochodzi
   chwilę później, a do tego czasu wiersz już ma być w kolejce. */

const LICZBA = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 3 });

/** Tyle wystarczy, żeby chodzić po liście. */
type Pozycja = { twId: number; oczekuje: boolean };

/** Następny towar do zrobienia: pierwszy wolny za bieżącym, potem od góry listy. */
export function nastepnyWolny<T extends Pozycja>(lista: T[], biezacy: number, zrobione: ReadonlySet<number>):
  T | null {
  const wolny = (p: T) => !p.oczekuje && !zrobione.has(p.twId) && p.twId !== biezacy;
  const i = lista.findIndex((p) => p.twId === biezacy);
  return lista.slice(i + 1).find(wolny) ?? lista.slice(0, Math.max(0, i)).find(wolny) ?? null;
}

/** Sąsiad w liście dla `j`/`k`, z pominięciem towarów czekających w kolejce. */
export function sasiad<T extends Pozycja>(lista: T[], biezacy: number | null, krok: 1 | -1,
  zrobione: ReadonlySet<number>): T | null {
  const wolne = lista.filter((p) => !p.oczekuje && !zrobione.has(p.twId));
  if (wolne.length === 0) return null;
  const i = wolne.findIndex((p) => p.twId === biezacy);
  if (i < 0) return wolne[krok === 1 ? 0 : wolne.length - 1];
  return wolne[i + krok] ?? null;
}

/**
 * Wybór towaru, przejście do następnego i skróty `j`/`k`.
 * `szukanie`: gdy fraza zostawia jeden towar (skan kodu), wybieramy go od razu.
 */
export function usePracaSeryjna<T extends Pozycja>(pozycje: T[], szukanie = false) {
  const [wybrany, setWybrany] = useState<T | null>(null);
  const [zrobione, setZrobione] = useState<ReadonlySet<number>>(() => new Set());
  /** Zdanie o ostatnim zapisie; ruch po liście je zdejmuje. */
  const [ostatni, setOstatni] = useState("");
  const wKolejce = (p: T) => p.oczekuje || zrobione.has(p.twId);
  const wybierz = (p: T) => { setWybrany(p); setOstatni(""); };

  /* Pierwszy wolny towar wybiera się sam. Wybór nie jest zapisem, a oszczędza
     klik przy każdym wejściu na ekran. */
  const jedyny = szukanie && pozycje.length === 1 && !wKolejce(pozycje[0]) ? pozycje[0] : null;
  useEffect(() => {
    if (jedyny) { if (wybrany?.twId !== jedyny.twId) setWybrany(jedyny); return; }
    if (wybrany) return;
    const p = pozycje.find((x) => !x.oczekuje && !zrobione.has(x.twId));
    if (p) setWybrany(p);
  }, [jedyny, pozycje, wybrany, zrobione]);

  /* j/k jak w kolejkach obsługi: ten sam ruch po liście na każdym ekranie
     pracy seryjnej. Słuchacz czyta ref, bo wstaje raz. */
  const ruch = useRef<(e: KeyboardEvent) => void>(() => undefined);
  ruch.current = (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || klawiszZajety(e.target)) return;
    if (e.key !== "j" && e.key !== "k") return;
    const p = sasiad(pozycje, wybrany?.twId ?? null, e.key === "j" ? 1 : -1, zrobione);
    if (p) { e.preventDefault(); wybierz(p); }
  };
  useEffect(() => {
    const sluchaj = (e: KeyboardEvent) => ruch.current(e);
    window.addEventListener("keydown", sluchaj);
    return () => window.removeEventListener("keydown", sluchaj);
  }, []);

  return {
    wybrany, ostatni, wKolejce, wybierz,
    zapisano: (biezacy: T, zdanie: string) => {
      const nowe = new Set(zrobione).add(biezacy.twId);
      setZrobione(nowe);
      setOstatni(zdanie);
      setWybrany(nastepnyWolny(pozycje, biezacy.twId, nowe));
    },
    /* „Pomiń” niczego nie zapisuje: towar zostaje na liście, a ekran idzie dalej. */
    pomin: (biezacy: T) => {
      const p = nastepnyWolny(pozycje, biezacy.twId, zrobione);
      return p ? () => wybierz(p) : undefined;
    },
  };
}

export function WierszBraku({ p, wybrany, wKolejce, czeka, onWybierz, children }: {
  p: { symbol: string; nazwa: string; sprzedaz: number; stan: number };
  wybrany: boolean; wKolejce: boolean;
  /** Podpowiedź przy wyszarzonym wierszu: co czeka w kolejce do Subiekta. */
  czeka: string;
  onWybierz: () => void; children?: React.ReactNode;
}) {
  const tresc = <>
    <span className="flex items-baseline justify-between gap-2">
      <span className="truncate font-mono text-sm text-slate-800">{p.symbol}</span>
      {wKolejce ? <EtykietaWartosci className="shrink-0">w kolejce</EtykietaWartosci>
        /* Sprzedaż i stan przy symbolu: to one tłumaczą kolejność listy. */
        : <span className="shrink-0 text-sm tabular-nums text-slate-600">
            <span className={p.sprzedaz > 0 ? "font-semibold text-slate-800" : undefined}
              title="Sztuki sprzedane w ostatnich 30 dniach">sprzedano {LICZBA.format(p.sprzedaz)}</span>
            {" · "}stan {LICZBA.format(p.stan)}</span>}
    </span>
    <span className={`line-clamp-2 text-sm ${wKolejce ? "text-slate-500" : "text-slate-900"}`}>{p.nazwa}</span>
    {children}
  </>;
  if (!wKolejce) return <WierszKolejki aktywny={wybrany} onKlik={onWybierz}>{tresc}</WierszKolejki>;
  return <li>
    <button type="button" disabled title={czeka}
      className="flex w-full cursor-not-allowed flex-col border-l-[3px] border-l-transparent px-4 py-2 text-left">
      {tresc}
    </button>
  </li>;
}

/** Awaria bazy Subiekta (503) to nie wyłączona funkcja. Mija sama, więc obok zdania stoi ponowienie. */
export function BladListy({ lista }: { lista: { error: unknown; isFetching: boolean; refetch: () => unknown } }) {
  if (!lista.error) return null;
  return <div className="flex flex-col gap-2 p-2">
    <Blad>{(lista.error as Error).message}</Blad>
    <Przycisk onClick={() => void lista.refetch()} disabled={lista.isFetching}>
      {lista.isFetching ? "Pytam jeszcze raz…" : "Spróbuj jeszcze raz"}</Przycisk>
  </div>;
}

export function StronyListy({ offset, naStronie, razem, onZmien }: {
  offset: number; naStronie: number; razem: number | undefined; onZmien: (offset: number) => void;
}) {
  if (razem === undefined || razem <= naStronie) return null;
  return <nav aria-label="Strony listy"
    className="flex shrink-0 items-center justify-between gap-2 border-t border-slate-200 p-2 text-sm text-slate-600">
    <Przycisk disabled={offset === 0} onClick={() => onZmien(Math.max(0, offset - naStronie))}>Wstecz</Przycisk>
    <span>{offset + 1}–{Math.min(offset + naStronie, razem)} z {razem}</span>
    <Przycisk disabled={offset + naStronie >= razem} onClick={() => onZmien(offset + naStronie)}>Dalej</Przycisk>
  </nav>;
}

export function Filtr({ wlaczony, onZmien, children }: {
  wlaczony: boolean; onZmien: (wlaczony: boolean) => void; children: React.ReactNode;
}) {
  return <label className="flex min-h-10 items-center gap-1.5 text-sm text-slate-700">
    <input type="checkbox" checked={wlaczony} onChange={(e) => onZmien(e.target.checked)} />
    {children}
  </label>;
}
