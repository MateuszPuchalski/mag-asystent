import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./klient";

/* ── Ustawienia agenta ───────────────────────────────────────────────────────
   Wzory typów: `server/src/services/ustawienia-agenta.ts`. Odczyt dla biura,
   zapis zbiorczy przez trasę konfiguracji (admin, próba startu, restart). */

export type TrybAgenta = "ty" | "cien" | "sam";
export type ZnacznikLekcji = "okazja" | "fakty" | "ton";

export interface KategoriaAgenta {
  kategoria: string;
  tryb: TrybAgenta;
  samMozliwe: boolean;
  ocenionych: number;
  zgodnych: number;
}

export interface LekcjaAgenta {
  id: number;
  kategoria: string | null;
  tagi: ZnacznikLekcji[];
  komentarz: string;
  at: string;
  przez: string;
}

export interface UstawieniaAgenta {
  kategorie: KategoriaAgenta[];
  naGodzine: number;
  werdykt: { uznanieDoZl: number; sufitZl: number; znanaWadaUznanych: number };
  styl: { proponujTowar: boolean; potrzebne: boolean; wskazowki: string };
  sufitWskazowek: number;
  lekcje: LekcjaAgenta[];
}

const KLUCZ = ["agent"] as const;

export const useUstawieniaAgenta = () => useQuery({
  queryKey: KLUCZ,
  queryFn: () => api<UstawieniaAgenta>("/api/obsluga/agent"),
});

export function useUsunLekcje() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api<{ ok: boolean }>(`/api/obsluga/agent/lekcje/${id}`, { method: "DELETE" }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KLUCZ }),
  });
}

/**
 * Zapis zbiorczy kluczy `wertis.env`. Serwer sprawdza, czy wstanie, zapisuje
 * i restartuje się sam. Odświeżenie czeka, aż wstanie: wcześniej pokazałoby
 * stare wartości, bo proces czyta plik raz, przy starcie.
 */
export function useZapiszUstawieniaAgenta() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (zmiany: Array<{ klucz: string; wartosc: string | null }>) =>
      api<{ ok: boolean; klucze: string[]; restart: "sam" | "reczny" }>("/api/biuro/konfiguracja/zbiorczo",
        { method: "POST", body: JSON.stringify({ zmiany }) }),
    onSuccess: (d) => {
      if (d.restart === "sam") {
        setTimeout(() => {
          void qc.invalidateQueries({ queryKey: KLUCZ });
          void qc.invalidateQueries({ queryKey: ["konfiguracja"] });
        }, 8000);
      }
    },
  });
}
