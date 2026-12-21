import React from "react";
import type { RodzajSprawyKlienta, ProfilKlienta as Profil } from "../api/spoiwo";
import { MessageSquare, Undo2, Scale, ChevronRight, PackageX } from "lucide-react";
import { Karta, dataCyfrowa } from "../ui";
import { Link } from "react-router-dom";
import { type Pomylka, adresPomylki } from "../api/pomylki";

const IKONY: Record<RodzajSprawyKlienta, React.ComponentType<{ size?: number; className?: string }>> = {
  rozmowa: MessageSquare, zwrot: Undo2, reklamacja: Scale,
};
const NAZWY: Record<RodzajSprawyKlienta, string> = {
  rozmowa: "Rozmowa", zwrot: "Zwrot", reklamacja: "Reklamacja"
};

/* „OTWARTE W KOLEJKACH", nie „Otwarte sprawy": słowo „sprawa" na tym
   ekranie znaczy jedno — to, co ktoś prowadzi dla klienta. Wiersze tutaj to
   byty kolejek, każdy ze swoim właścicielem. */
export function Otwarte({ d }: { d: Profil }) {
  return <Karta className="overflow-hidden p-0" role="region" aria-label="Otwarte w kolejkach">
    <div className="border-b border-slate-200 bg-slate-50 px-4 py-2"><b>Otwarte w kolejkach</b>
      <span className="ml-2 text-sm text-slate-600">{d.otwarte.length}</span></div>
    {d.otwarte.length === 0
      ? <p className="px-4 py-2 text-sm text-slate-500">Nic nie jest otwarte.</p>
      : <ul>{d.otwarte.map((o) => {
          const Ikona = IKONY[o.rodzaj];
          return <li key={`${o.rodzaj}-${o.id}`} className="border-t first:border-t-0">
            <Link to={o.cel} className="flex items-center gap-3 px-4 py-2 text-sm hover:bg-slate-50">
              <Ikona size={15} className="shrink-0 text-slate-500" />
              <span className="w-24 shrink-0 text-xs font-semibold text-slate-600">{NAZWY[o.rodzaj]}</span>
              <span className="min-w-0 flex-1 truncate">{o.opis}</span>
              <span className="shrink-0 text-xs font-semibold text-slate-700">{o.stan}</span>
              <ChevronRight size={15} className="shrink-0 text-slate-400" />
            </Link>
          </li>;
        })}</ul>}
  </Karta>;
}

/* POMYŁKI WYSYŁKOWE KLIENTA — wiązanie zwrotne rejestru. Rejestr prowadzi na
   profil po loginie, więc profil prowadzi do wiersza pomyłki. Sekcji nie ma,
   gdy klient nie miał pomyłek: pusta karta przy każdym kliencie byłaby tłem. */
export function PomylkiKlienta({ pomylki }: { pomylki: Pomylka[] }) {
  return <Karta className="overflow-hidden p-0" role="region" aria-label="Pomyłki wysyłkowe">
    <div className="border-b border-slate-200 bg-slate-50 px-4 py-2"><b>Pomyłki wysyłkowe</b>
      <span className="ml-2 text-sm text-slate-600">{pomylki.length}</span></div>
    <ul>{pomylki.map((p) => <li key={p.id} className="border-t first:border-t-0">
      <Link to={adresPomylki(p.id, p.zgloszono)} className="flex items-center gap-3 px-4 py-2 text-sm hover:bg-slate-50">
        <PackageX size={15} className="shrink-0 text-slate-500" />
        <span className="w-24 shrink-0 tabular-nums text-slate-700">{dataCyfrowa(p.zgloszono)}</span>
        <span className="min-w-0 flex-1 truncate">{p.opis ?? "do uzupełnienia"}</span>
        <span className="shrink-0 text-xs font-semibold text-slate-700">{STAN_POMYLKI[p.stan]}</span>
        <ChevronRight size={15} className="shrink-0 text-slate-500" />
      </Link>
    </li>)}</ul>
  </Karta>;
}

const STAN_POMYLKI: Record<Pomylka["stan"], string> = {
  do_uzupelnienia: "do uzupełnienia", w_toku: "w toku", zakonczona: "zakończona",
};
