import React, { useState } from "react";
import { type Pomylka, useNowaPomylka } from "../api/pomylki";
import { Karta, Przycisk, Blad } from "../ui";
import { Plus } from "lucide-react";

/* Paragon: sprzedaż poza Allegro, więc nikt nie zna klienta ani zamówienia.
   Trzy pola i nic więcej — osoby agent wybiera już w rozwiniętym wierszu. */
export function NowyParagon({ zamknij, onZalozono }: { zamknij: () => void; onZalozono: (p: Pomylka) => void }) {
  const nowa = useNowaPomylka();
  const [login, setLogin] = useState("");
  const [coZamowil, setCoZamowil] = useState("");
  const [coDostal, setCoDostal] = useState("");
  const gotowe = login.trim().length > 0;
  return <Karta className="p-4" role="region" aria-label="Nowa pomyłka z paragonu">
    <form className="grid gap-3 md:grid-cols-[repeat(3,minmax(0,1fr))_auto] md:items-end" onSubmit={(e) => {
      e.preventDefault();
      if (!gotowe) return;
      nowa.mutate({ login: login.trim(), coZamowil: coZamowil.trim() || null, coDostal: coDostal.trim() || null },
        { onSuccess: (d) => onZalozono(d.pomylka) });
    }}>
      {/* Podpowiedź pod polem, bo przy paragonie nie ma loginu i agent wpisuje
          klienta sam. Rejestr trzyma tylko nazwę, bez adresu i telefonu
          (`docs/obsluga-klienta.md`). */}
      <div>
        <label className="text-xs font-semibold text-slate-700">Klient
          <input className="field mt-1 text-sm" value={login} onChange={(e) => setLogin(e.target.value)}
            aria-describedby="paragon-klient-podpowiedz" autoFocus /></label>
        <p id="paragon-klient-podpowiedz" className="mt-1 text-podpis text-slate-600">
          Najkrótsza nazwa, po której poznasz klienta. Bez adresu i telefonu.</p>
      </div>
      <label className="text-xs font-semibold text-slate-700">Co zamówił
        <input className="field mt-1 text-sm" value={coZamowil} onChange={(e) => setCoZamowil(e.target.value)} /></label>
      <label className="text-xs font-semibold text-slate-700">Co dostał
        <input className="field mt-1 text-sm" value={coDostal} onChange={(e) => setCoDostal(e.target.value)} /></label>
      <div className="flex gap-2">
        <Przycisk type="button" onClick={zamknij}>Anuluj</Przycisk>
        <Przycisk wariant="glowny" disabled={!gotowe || nowa.isPending}><Plus size={16} />Załóż</Przycisk>
      </div>
    </form>
    <div className="mt-2"><Blad>{(nowa.error as Error | null)?.message}</Blad></div>
  </Karta>;
}
