import { useEffect, useRef } from "react";
import type { useRozmowa } from "../api/rozmowy";
import { useZglosPominiecie } from "../api/wglad";

type Pobyt = { id: number; dzialal: boolean; kategoria: string | null };

/* ── POMINIĘCIE ROZMOWY ──────────────────────────────────────────────────
   Pomiar pod decyzję właściciela: jak często agent
   otwiera rozmowę i odchodzi bez ruchu — bez wysyłki, zakończenia,
   odłożenia i notatki. Ten koszt mówi, ile rozmów bez możliwego ruchu
   stoi w kolejce.

   NIGDY PRZY OTWARCIU. Raport idzie przy WYJŚCIU: przejście do innej
   rozmowy, wyjście z ekranu, zamknięcie karty. Zapis jest zbiorczy, bez
   osoby i bez rozmowy (`POST /api/obsluga/pominiecie`, wyjątek od
   `logEvent` przyjęty przez właściciela — powód przy trasie).

   RAPORT ODROCZONY O JEDEN OBRÓT PĘTLI. `StrictMode` montuje efekty dwa
   razy; natychmiastowy raport przy sprzątaniu liczyłby pominięcie przy
   każdym otwarciu. Ta sama rozmowa zamontowana z powrotem odwołuje raport. */
export function usePominiecieRozmowy(
  wybranaId: number | null, dane: ReturnType<typeof useRozmowa>["data"],
): () => void {
  const zglosPominiecie = useZglosPominiecie();
  const pobyt = useRef<Pobyt | null>(null);
  const raportPominiecia = useRef<{ p: Pobyt; t: ReturnType<typeof setTimeout> } | null>(null);
  const oznaczDzialanie = () => { if (pobyt.current) pobyt.current.dzialal = true; };
  useEffect(() => {
    if (wybranaId === null) return;
    const o = raportPominiecia.current;
    if (o && o.p.id === wybranaId) {
      clearTimeout(o.t);
      raportPominiecia.current = null;
      pobyt.current = o.p;
    } else {
      pobyt.current = { id: wybranaId, dzialal: false, kategoria: null };
    }
    return () => {
      const p = pobyt.current;
      pobyt.current = null;
      if (!p || p.dzialal) return;
      const t = setTimeout(() => {
        if (raportPominiecia.current?.p === p) raportPominiecia.current = null;
        zglosPominiecie(p.kategoria);
      }, 0);
      raportPominiecia.current = { p, t };
    };
  }, [wybranaId]);
  /* Kategoria przychodzi z danymi rozmowy, a raport idzie dopiero przy
     wyjściu — dopisujemy ją, gdy się wczyta. */
  useEffect(() => {
    const p = pobyt.current;
    const k = dane?.rozmowa.kopilot;
    if (!p || dane?.rozmowa.id !== p.id) return;
    p.kategoria = k ? (k.status === "FAILED" ? "nierozpoznane" : k.kategoria) : null;
  }, [dane]);
  /* Zamknięcie karty: odroczony raport by nie zdążył, więc idzie od razu
     (`keepalive` w haku), a pobyt dostaje znacznik, żeby nie poszedł drugi raz. */
  useEffect(() => {
    const f = () => {
      const p = pobyt.current;
      if (p && !p.dzialal) { p.dzialal = true; zglosPominiecie(p.kategoria); }
    };
    window.addEventListener("pagehide", f);
    return () => window.removeEventListener("pagehide", f);
  }, []);

  return oznaczDzialanie;
}
