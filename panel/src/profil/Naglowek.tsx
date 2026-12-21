import React from "react";
import type { ProfilKlienta as Profil } from "../api/spoiwo";
import { najnowszeZamowienie } from "./Sygnaly";
import { Karta, LoginKlienta, dzien } from "../ui";
import { UserRound } from "lucide-react";
import { zlote } from "../api/zwroty";
import { DrogaKlienta } from "../sprawy/DrogaKlienta";

function Liczba({ ile, podpis }: { ile: React.ReactNode; podpis: string }) {
  return <div className="min-w-0">
    <p className="text-naglowek font-bold tabular-nums text-slate-900">{ile}</p>
    <p className="text-podpis text-slate-600">{podpis}</p>
  </div>;
}

export function Naglowek({ d }: { d: Profil }) {
  const l = d.liczby;
  const ostatnie = najnowszeZamowienie(d.zamowienia ?? []);
  return <Karta className="p-4">
    <div className="flex flex-wrap items-center gap-3">
      <UserRound size={20} className="text-slate-500" />
      <LoginKlienta login={d.login} className="text-tytul font-bold text-slate-900" />
      {l.pierwszyZakup && <span className="text-sm text-slate-600">
        klient od {dzien(l.pierwszyZakup)}</span>}
    </div>
    <div className="mt-3 grid grid-cols-3 gap-4 sm:grid-cols-5">
      <Liczba ile={l.zamowien} podpis="zamówienia" />
      <Liczba ile={zlote(l.wydanoGrosze, l.waluta ?? "PLN")} podpis="zapłacone" />
      <Liczba ile={l.rozmow} podpis="rozmowy" />
      <Liczba ile={l.zwrotow} podpis="zwroty" />
      <Liczba ile={l.reklamacji} podpis="reklamacje" />
    </div>
    {ostatnie && <div className="mt-3 border-t border-slate-200 pt-3">
      <p className="mb-2 text-podpis text-slate-600">Ostatnie zamówienie</p>
      {/* Numer zamówienia stoi niżej na liście zamówień, więc pasek go nie
          powtarza. Przystanki prowadzą do kolejek, a profil do nich wraca. */}
      <DrogaKlienta plaska bezNumerow orderId={ostatnie.id} />
    </div>}
  </Karta>;
}
