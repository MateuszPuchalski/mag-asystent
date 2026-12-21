import React, { useState, useEffect } from "react";
import {
  type ProfilKlienta as Profil, useNotatkaKlienta, useCofnijNotatkeKlienta,
} from "../api/spoiwo";
import { Karta, Blad, Przycisk, czas } from "../ui";
import { StickyNote } from "lucide-react";

/* NOTATKA ZAPISUJE SIĘ NA KLIKNIĘCIE, nie przy każdym znaku: każdy zapis to
   wpis w dzienniku, a „zero zapisu przy patrzeniu" wyklucza zapis przy samym
   otwarciu. Cofnięcie przywraca jedno poprzednie brzmienie. */
export function Notatka({ login, notatka }: { login: string; notatka: Profil["notatka"] }) {
  const [tresc, setTresc] = useState(notatka?.tresc ?? "");
  useEffect(() => { setTresc(notatka?.tresc ?? ""); }, [notatka?.tresc]);
  const zapisz = useNotatkaKlienta(login);
  const cofnij = useCofnijNotatkeKlienta(login);
  const zmieniona = tresc.trim() !== (notatka?.tresc ?? "");
  const blad = (zapisz.error ?? cofnij.error) as Error | null;
  return <Karta className="p-4" role="region" aria-label="Notatka o kliencie">
    <p className="mb-2 flex items-center gap-2"><StickyNote size={15} className="text-slate-500" />
      <b>Notatka o kliencie</b></p>
    <label className="sr-only" htmlFor="notatka-klienta">Notatka o kliencie</label>
    <textarea id="notatka-klienta" rows={3} value={tresc} maxLength={1000}
      onChange={(e) => setTresc(e.target.value)}
      placeholder="Co warto wiedzieć przed odpowiedzią — widzi cały zespół"
      className="field w-full resize-y text-sm" />
    <Blad>{blad?.message}</Blad>
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <Przycisk wariant="glowny" disabled={!zmieniona || zapisz.isPending}
        onClick={() => zapisz.mutate(tresc.trim() || null)}>
        {zapisz.isPending ? "ZAPISUJĘ…" : "ZAPISZ"}</Przycisk>
      {notatka?.cofalna && <Przycisk disabled={cofnij.isPending} onClick={() => cofnij.mutate()}>
        Cofnij</Przycisk>}
      {notatka && <span className="text-xs text-slate-500">{notatka.przez}, {czas(notatka.at)}</span>}
    </div>
  </Karta>;
}
