import React from "react";
import { ClipboardCheck } from "lucide-react";
import { LiczenieCykliczne } from "../stan/Liczenie";
import { PokrycieRegalow, UsunieteAdresy } from "../stan/LiczenieRegaly";

/* ── INWENTARYZACJA ─────────────────────────────────────────────────────
   Wszystko, co biuro robi z liczeniem w hali: różnice do rozliczenia,
   adresy zdjęte zerem i postęp cyklu po regałach.

   WŁASNA ZAKŁADKA, decyzją właściciela. Różnice rozlicza się codziennie,
   więc to praca, a nie wgląd schowany w menu „Więcej” pod rekoncyliacją.

   KOLEJNOŚĆ (dekalog pkt 1 i 5): najpierw różnice z przyciskiem, który ktoś
   musi nacisnąć, potem adresy zdjęte zerem, które czasem trzeba odwołać,
   a na końcu mapa regałów do czytania.

   Wszystkie trzy odczyty są tanie i biegną przy otwarciu, bez zapisu. */
export function Inwentaryzacja() {
  return <div className="space-y-2 lg:h-full lg:overflow-y-auto">
    <h1 className="text-tytul flex items-center gap-2 font-bold"><ClipboardCheck size={20} />Inwentaryzacja</h1>
    <LiczenieCykliczne />
    <UsunieteAdresy />
    <PokrycieRegalow />
  </div>;
}
