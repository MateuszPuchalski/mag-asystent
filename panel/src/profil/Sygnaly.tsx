import React from "react";
import type { ProfilKlienta as Profil } from "../api/spoiwo";
import { AlertTriangle, ExternalLink } from "lucide-react";
import { Link } from "react-router-dom";

/**
 * Najnowsze zamówienie klienta. Kolejność listy to sprawa serwera, a pasek
 * ma pokazać zakup najświeższy, więc wybieramy po dacie. Zamówienie bez daty
 * przegrywa z każdym z datą: nie wiemy, że jest nowsze.
 */
export function najnowszeZamowienie(zamowienia: Profil["zamowienia"]): Profil["zamowienia"][number] | null {
  let wynik: Profil["zamowienia"][number] | null = null;
  for (const z of zamowienia) {
    const t = z.kupionoAt ? Date.parse(z.kupionoAt) : NaN;
    const tWyniku = wynik?.kupionoAt ? Date.parse(wynik.kupionoAt) : NaN;
    if (wynik === null || (Number.isFinite(t) && (!Number.isFinite(tWyniku) || t > tWyniku))) wynik = z;
  }
  return wynik;
}

/* Sygnały na górze, bo odpowiadają na „czy coś się pali". Czerwień WYŁĄCZNIE
   przy tonie „źle" — kolor zapalany zawsze uczy go ignorować. */
export function Sygnaly({ d }: { d: Profil }) {
  return <ul className="flex flex-wrap gap-2" aria-label="Sygnały">
    {d.sygnaly.map((s, i) => {
      const klasa = `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold ${
        s.ton === "zle" ? "bg-red-50 text-ranga-zle" : "bg-slate-100 text-slate-800"}`;
      const tresc = <><AlertTriangle size={14} />{s.tekst}</>;
      return <li key={i}>{!s.cel
        ? <span className={klasa}>{tresc}</span>
        : s.cel.startsWith("/")
          ? <Link to={s.cel} className={`${klasa} hover:underline`}>{tresc}</Link>
          : <a href={s.cel} target="_blank" rel="noreferrer"
              className={`${klasa} hover:underline`}>{tresc}<ExternalLink size={12} /></a>}</li>;
    })}
  </ul>;
}
