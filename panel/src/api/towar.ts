import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./klient";

/* ── Przekrój towaru — `server/src/services/przekroj-towaru.ts` ── */

export interface PrzekrojTowaru {
  twId: number;
  oferty: Array<{ konto: number; ofertaId: string; nazwa: string | null }>;
  otwarteZwroty: Array<{ id: number; numer: string | null; at: string; ilosc: number }>;
  otwarteSprawy: Array<{ id: number; typ: string; numer: string | null; at: string }>;
  otwarteRozmowy: Array<{ id: number; temat: string | null; at: string }>;
  okno: { dni: number; sprzedanych: number; zwroconych: number; reklamacji: number; udzialZwrotow: number | null };
}

export function usePrzekrojTowaru(twId: number | null) {
  return useQuery({
    queryKey: ["towar", "przekroj", twId ?? 0],
    queryFn: () => api<PrzekrojTowaru>(`/api/obsluga/towar/${twId}/przekroj`),
    enabled: twId !== null,
  });
}

/* ── Zmiana lokalizacji — `POST /api/products/:twId/location` ──
   Ta sama trasa i kolejka `set_location` co na kolektorze. Serwer liczy nowe
   pole z bieżącego, więc panel wysyła akcję, nie gotowe pole. */
export type AkcjaLokalizacji = "add" | "replace" | "remove" | "promote";

export function useZmienLokalizacje(twId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: { action: AkcjaLokalizacji; value: string }) =>
      api<{ queueId: number }>(`/api/products/${twId}/location`, { method: "POST", body: JSON.stringify(b) }),
    /* Karta niesie zmiany w kolejce; listy inwentaryzacji niosą adresy. */
    onSettled: () => {
      for (const k of [["towar", twId], ["towary-polki"], ["pokrycie-regalow"], ["roznice-liczenia"]]) {
        void qc.invalidateQueries({ queryKey: k });
      }
    },
  });
}
