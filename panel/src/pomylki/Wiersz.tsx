import React, { useRef, useEffect } from "react";
import type { Pomylka, OsobaPomylki } from "../api/pomylki";
import { dataCyfrowa, dzienMiesiac, Plakietka } from "../ui";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import { Uzupelnianie } from "./Uzupelnianie";

const STAN: Record<Pomylka["stan"], { slowo: string; status: string }> = {
  do_uzupelnienia: { slowo: "do uzupełnienia", status: "new" },
  w_toku: { slowo: "w toku", status: "open" },
  zakonczona: { slowo: "zakończona", status: "resolved" },
};

export const KOLUMNY = ["Data", "Klient", "Pomyłka", "Zbierał", "Pakował", "Stan"];

/** Osoba w komórce: imię, a winny słowem i czerwienią — sama barwa nie wystarczy (WCAG 1.4.1). */
function Osoba({ o, winny }: { o: OsobaPomylki | null; winny: boolean }) {
  if (!o) return <span className="text-slate-600">—</span>;
  if (!winny) return <span>{o.nazwa}</span>;
  return <span className="inline-flex items-center gap-1 rounded bg-red-50 px-1.5 py-0.5 font-semibold text-ranga-zle">
    {o.nazwa}<span className="text-podpis font-bold">winny</span></span>;
}

export function Wiersz({ p, rozwiniety, pozaFiltrem, osobyReczne, onPrzelacz, onZapisano, onUsunieto }: {
  p: Pomylka; rozwiniety: boolean; pozaFiltrem: string | null; osobyReczne: string[];
  onPrzelacz: () => void; onZapisano: (p: Pomylka) => void; onUsunieto: () => void;
}) {
  const ref = useRef<HTMLTableRowElement>(null);
  /* Wejście z adresu rozwija wiersz, który bywa daleko w dole listy. */
  useEffect(() => { if (rozwiniety) ref.current?.scrollIntoView?.({ block: "nearest" }); }, [rozwiniety]);
  const opis = p.opis ?? (p.coDostal || p.coZamowil
    ? `${p.coDostal ?? "?"} zamiast ${p.coZamowil ?? "?"}` : null);
  const idPanelu = `pomylka-${p.id}`;
  return <>
    {/* Klik w cały wiersz rozwija go, bo to największy cel na ekranie.
        Dla klawiatury i czytnika rozwija przycisk z datą. */}
    <tr ref={ref} onClick={onPrzelacz}
      className={`cursor-pointer border-t border-slate-200 align-top ${rozwiniety ? "bg-slate-50" : "hover:bg-slate-50"}`}>
      <td className="whitespace-nowrap px-3 py-2">
        <button type="button" aria-expanded={rozwiniety} aria-controls={rozwiniety ? idPanelu : undefined}
          onClick={(e) => { e.stopPropagation(); onPrzelacz(); }}
          aria-label={`Pomyłka z ${dataCyfrowa(p.zgloszono)}, klient ${p.login} — ${rozwiniety ? "zwiń" : "rozwiń"}`}
          className="inline-flex items-center gap-1 font-semibold tabular-nums">
          {rozwiniety ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
          {dzienMiesiac(p.zgloszono)}</button>
      </td>
      <td className="px-3 py-2">
        <Link to={`/obsluga/klient/${encodeURIComponent(p.login)}`} onClick={(e) => e.stopPropagation()}
          className="font-semibold text-sky-700 underline underline-offset-2">{p.login}</Link>
      </td>
      <td className="max-w-64 px-3 py-2">
        {opis ? <span className="line-clamp-2" title={opis}>{opis}</span>
          : <span className="italic text-slate-600">do uzupełnienia</span>}
      </td>
      <td className="whitespace-nowrap px-3 py-2"><Osoba o={p.zbieral} winny={p.winaZbierajacego} /></td>
      <td className="whitespace-nowrap px-3 py-2"><Osoba o={p.pakowal} winny={p.winaPakujacego} /></td>
      <td className="whitespace-nowrap px-3 py-2">
        <Plakietka status={STAN[p.stan].status}>{STAN[p.stan].slowo}</Plakietka>
        {p.zakonczonaRecznie && <span className="block text-podpis text-slate-600">ręcznie</span>}
        {!p.zamowienie && <span className="block text-podpis text-slate-600">paragon</span>}
      </td>
    </tr>
    {rozwiniety && <tr id={idPanelu} className="bg-slate-50">
      <td colSpan={KOLUMNY.length} className="px-4 pb-4 pt-1">
        <Uzupelnianie key={p.id} p={p} pozaFiltrem={pozaFiltrem} osobyReczne={osobyReczne}
          onZapisano={onZapisano} onZwin={onPrzelacz} onUsunieto={onUsunieto} />
      </td>
    </tr>}
  </>;
}
