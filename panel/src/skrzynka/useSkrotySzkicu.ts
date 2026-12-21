import { useEffect, useRef } from "react";
import { klawiszZajety } from "../nawigacja/fokus";

/* ── E I R PRZY KARCIE SZKICU ───────────────────────────────────────────
   „Wstaw do odpowiedzi" i „Odrzuć" z klawiatury, ten sam strażnik co
   w kolejce: pole tekstowe wygrywa zawsze, bo „e" w słowie „jest" nie może
   wstawiać szkicu. Klawisze działają tylko przy karcie na ekranie —
   z cudzą rozmową albo bez propozycji nie robią nic. */
export function useSkrotySzkicu(karta: { popraw: () => void; odrzuc: () => void; widoczna: boolean }) {
  const skrot = useRef(karta);
  skrot.current = karta;
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (klawiszZajety(e.target)) return;
      if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing || !skrot.current.widoczna) return;
      if (e.key === "e" || e.key === "E") { e.preventDefault(); skrot.current.popraw(); }
      if (e.key === "r" || e.key === "R") { e.preventDefault(); skrot.current.odrzuc(); }
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, []);
}
