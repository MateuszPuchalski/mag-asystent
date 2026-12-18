import React, { useState } from "react";
import { MapPin } from "lucide-react";
import { useKartaTowaru } from "../api/rozmowy";
import { useZmienLokalizacje, type AkcjaLokalizacji } from "../api/towar";
import { Blad, Pole, Przycisk } from "../ui";

/* Każdy przycisk poza „Dopisz” ma `type="button"`: w formularzu domyślny
   typ to wysyłka, a „Przenieś tylko tu” wysłałoby wtedy dopisanie. */

/* ── Zmiana lokalizacji z inwentaryzacji ────────────────────────────────
   Liczenie wychodzi na jaw przy półce: towar stoi gdzie indziej, niż mówi
   kartoteka. Biuro poprawia adres tu, bez wychodzenia z zakładki (prośba
   właściciela). Droga zapisu jest ta sama co na kolektorze: trasa
   `/api/products/:twId/location` i kolejka `set_location` do Subiekta.

   ZAMKNIĘTE DO KLIKNIĘCIA. Otwarcie ekranu nie czyta kart towarów; kartę
   czyta dopiero rozwinięcie, a zapis idzie wyłącznie przyciskiem.

   ZMIANA W KOLEJCE BLOKUJE NASTĘPNĄ. Serwer liczy nowe pole z tego, co
   Subiekt już ma. Druga zmiana przed zapisem pierwszej liczyłaby się od
   starego pola i po cichu ją cofnęła. Pokazujemy więc, co czeka, i czekamy. */

const OPIS: Record<AkcjaLokalizacji, string> = {
  add: "Dopisz", replace: "Przenieś tylko tu", remove: "Usuń", promote: "Ustaw jako podstawową",
};

export function LokalizacjaTowaru({ twId, symbol }: { twId: number; symbol: string }) {
  const [otwarte, setOtwarte] = useState(false);
  return <div className="space-y-1.5">
    <Przycisk type="button" className="!px-2.5 !py-1 !text-xs" aria-expanded={otwarte} onClick={() => setOtwarte(!otwarte)}>
      <MapPin size={14} />Lokalizacja</Przycisk>
    {otwarte && <Edytor twId={twId} symbol={symbol} />}
  </div>;
}

function Edytor({ twId, symbol }: { twId: number; symbol: string }) {
  const karta = useKartaTowaru(twId);
  const zmien = useZmienLokalizacje(twId);
  const [kod, setKod] = useState("");
  const [blad, setBlad] = useState("");
  const [wyslano, setWyslano] = useState(false);
  const k = karta.data;
  const czeka = k?.pendingLocs ?? [];
  const zablokowane = zmien.isPending || czeka.length > 0;

  const wyslij = (action: AkcjaLokalizacji, value: string) => {
    setBlad("");
    setWyslano(false);
    zmien.mutate({ action, value }, {
      onSuccess: () => { setWyslano(true); setKod(""); },
      onError: (e) => setBlad(e.message),
    });
  };
  const nowy = kod.trim().toUpperCase();

  if (karta.error) return <Blad>{karta.error.message}</Blad>;
  if (!k) return <p className="text-xs text-slate-600">Wczytuję adresy…</p>;
  return <div className="w-72 space-y-2 rounded border border-slate-200 bg-white p-2 text-sm">
    {k.locs.length === 0
      ? <p className="text-slate-600">Towar nie ma adresu w Subiekcie.</p>
      : <ul className="space-y-1" aria-label={`Adresy ${symbol}`}>
        {k.locs.map((l, i) => <li key={l} className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono font-semibold">{l}</span>
          {i === 0 && k.locs.length > 1 && <span className="text-xs text-slate-600">podstawowa</span>}
          <span className="ml-auto flex gap-1">
            {i > 0 && <Przycisk type="button" className="!px-2 !py-0.5 !text-xs" disabled={zablokowane}
              aria-label={`${OPIS.promote}: ${l}`} onClick={() => wyslij("promote", l)}>Podstawowa</Przycisk>}
            <Przycisk type="button" className="!px-2 !py-0.5 !text-xs" disabled={zablokowane}
              aria-label={`${OPIS.remove}: ${l}`} onClick={() => wyslij("remove", l)}>Usuń</Przycisk>
          </span>
        </li>)}
      </ul>}
    {czeka.length > 0 && <p className={czeka.some((c) => c.status === "error") ? "text-ranga-zle" : "text-slate-700"}>
      W kolejce do Subiekta: {czeka.map((c) => `${c.kind === "add" ? "+" : "−"}${c.code}`).join(", ")}.
      {czeka.some((c) => c.status === "error") ? " Zapis padł, ponów go w Stanie systemu." : " Następną zmianę zrobisz po zapisie."}
    </p>}
    <form className="flex flex-wrap gap-1.5" onSubmit={(e) => { e.preventDefault(); if (nowy) wyslij("add", nowy); }}>
      <Pole className="w-full" value={kod} maxLength={40} onChange={(e) => setKod(e.target.value)}
        placeholder="np. B02-01-03" aria-label={`Nowy adres ${symbol}`} disabled={zablokowane} />
      <Przycisk className="!px-2.5 !py-1 !text-xs" type="submit" disabled={zablokowane || !nowy}>{OPIS.add}</Przycisk>
      <Przycisk type="button" className="!px-2.5 !py-1 !text-xs" disabled={zablokowane || !nowy}
        title="Zastępuje wszystkie adresy tym jednym" onClick={() => wyslij("replace", nowy)}>{OPIS.replace}</Przycisk>
    </form>
    <Blad>{blad}</Blad>
    {wyslano && <p className="text-xs text-slate-700">Zmiana poszła do kolejki Subiekta.</p>}
  </div>;
}
