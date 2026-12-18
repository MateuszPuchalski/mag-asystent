import React from "react";
import { ClipboardCheck } from "lucide-react";
import { LiczenieCykliczne, PostepCyklu } from "../stan/Liczenie";
import { PokrycieRegalow, UsunieteAdresy } from "../stan/LiczenieRegaly";

/* ── INWENTARYZACJA ─────────────────────────────────────────────────────
   Wszystko, co biuro robi z liczeniem w hali: postęp cyklu, mapa regałów,
   różnice do rozliczenia i adresy zdjęte zerem.

   WŁASNA ZAKŁADKA, decyzją właściciela. Różnice rozlicza się codziennie,
   więc to praca, a nie wgląd schowany w menu „Więcej” pod rekoncyliacją.

   KOLEJNOŚĆ, decyzją właściciela: najpierw postęp i mapa regałów, bo po nie
   wchodzi się najczęściej, a długa lista różnic spychała je pod przewijanie.
   Różnice mają licznik w nagłówku sekcji, więc ich brak widać bez szukania.

   Wszystkie trzy odczyty są tanie i biegną przy otwarciu, bez zapisu. */
export function Inwentaryzacja() {
  return <div className="space-y-2 lg:h-full lg:overflow-y-auto">
    <h1 className="text-tytul flex items-center gap-2 font-bold"><ClipboardCheck size={20} />Inwentaryzacja</h1>
    <PostepCyklu />
    <PokrycieRegalow />
    <LiczenieCykliczne />
    <UsunieteAdresy />
  </div>;
}
