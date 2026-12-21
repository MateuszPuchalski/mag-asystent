import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./klient";
import { klucze } from "./rozmowy";
import type {
  Kategoria, OcenaSzkicu, PomiarCopilota, PropozycjaPrzeplywu, StanCopilota, SzkicCopilota,
  WynikPartii,
} from "./typy";

/* ── Copilot: rozpoznanie, o co pyta klient (§14, etap F) ────────────────────
   Osobny plik, nie dopisek do `rozmowy.ts`: tamten ma już ponad dwadzieścia
   haków, a Copilot będzie rósł o kolejne zadania etapu F. Klucze cache
   dokładamy do JEDNEJ mapy w `rozmowy.ts` — druga mapa rozjechałaby się
   z pierwszą przy pierwszym unieważnieniu.                                   */

export const kluczeCopilota = {
  stan: ["copilot"] as const,
  pomiar: ["copilot-pomiar"] as const,
};

/**
 * Czy da się kliknąć i ile bierze jedno kliknięcie.
 *
 * `staleTime: Infinity`, bo to jest odczyt KONFIGURACJI — zmienia się przy
 * restarcie usługi, nie w trakcie zmiany agenta. Odpytywanie tego zegarem
 * byłoby ruchem po nic.
 */
export function useCopilot() {
  return useQuery({
    queryKey: kluczeCopilota.stan,
    queryFn: () => api<StanCopilota>("/api/obsluga/copilot"),
    staleTime: Infinity,
  });
}

/** Pomiar zza zębatki. Odpytywany dopiero, gdy ktoś otworzy ustawienia. */
export function usePomiarCopilota(wlaczone = true) {
  return useQuery({
    queryKey: kluczeCopilota.pomiar,
    queryFn: () => api<PomiarCopilota>("/api/obsluga/copilot/pomiar"),
    enabled: wlaczone,
  });
}

/**
 * Partia rozpoznania.
 *
 * Unieważnia LISTĘ, nie pojedyncze rozmowy: partia dotyka kilkunastu wierszy
 * naraz, a plakietki siedzą właśnie na liście. Unieważnienie leci także po
 * przerwaniu limitem — wcześniejsze wyniki zostały zapisane i zapłacone,
 * więc ekran ma je pokazać, a nie wyrzucić.
 */
export function useKlasyfikuj() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { rozmowyId: number[] }) =>
      api<WynikPartii>("/api/obsluga/copilot/klasyfikacja",
        { method: "POST", body: JSON.stringify(v) }),
    onSettled: (_d, _e, v) => {
      qc.invalidateQueries({ queryKey: klucze.rozmowy });
      qc.invalidateQueries({ queryKey: kluczeCopilota.pomiar });
      /* Otwarta rozmowa ma własny klucz i własną plakietkę w nagłówku. Bez
         tego agent widziałby świeżą etykietę na liście i pustkę obok tekstu,
         który właśnie czyta. */
      for (const id of v.rozmowyId) qc.invalidateQueries({ queryKey: klucze.rozmowa(id) });
    },
  });
}

/**
 * Etykieta człowieka: potwierdzenie albo poprawka kategorii. Unieważnia
 * rozmowę, listę I pomiar — etykieta jest pomiarem, a plakietka stoi w obu
 * miejscach ekranu.
 */
export function usePoprawKlasyfikacje() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { rozmowaId: number; kategoria: Kategoria }) =>
      api<{ kategoria: Kategoria; decyzjaId: number }>(
        `/api/obsluga/copilot/klasyfikacja/${v.rozmowaId}/korekta`,
        { method: "POST", body: JSON.stringify({ kategoria: v.kategoria }) }),
    onSettled: (_d, _e, v) => {
      qc.invalidateQueries({ queryKey: klucze.rozmowy });
      qc.invalidateQueries({ queryKey: klucze.rozmowa(v.rozmowaId) });
      qc.invalidateQueries({ queryKey: kluczeCopilota.pomiar });
    },
  });
}

/* ── Szkic odpowiedzi z faktów (§14.6) ───────────────────────────────────────
   Jedna rozmowa na kliknięcie. Unieważnia ROZMOWĘ, bo propozycja jedzie
   w `osRozmowy` obok szkicu agenta — i pomiar, bo każde wywołanie kosztuje. */

export function useUlozSzkic() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { rozmowaId: number }) =>
      api<{ szkic: SzkicCopilota }>("/api/obsluga/copilot/szkic",
        { method: "POST", body: JSON.stringify(v) }),
    onSettled: (_d, _e, v) => {
      qc.invalidateQueries({ queryKey: klucze.rozmowa(v.rozmowaId) });
      qc.invalidateQueries({ queryKey: kluczeCopilota.pomiar });
    },
  });
}

/** Werdykt agenta o szkicu: wstawił, zastąpił, odrzucił. To jest miernik. */
export function useOcenSzkic() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { rozmowaId: number; ocena: OcenaSzkicu }) =>
      api<{ ocena: OcenaSzkicu }>(`/api/obsluga/copilot/szkic/${v.rozmowaId}/ocena`,
        { method: "POST", body: JSON.stringify({ ocena: v.ocena }) }),
    onSettled: (_d, _e, v) => {
      qc.invalidateQueries({ queryKey: klucze.rozmowa(v.rozmowaId) });
      qc.invalidateQueries({ queryKey: kluczeCopilota.pomiar });
    },
  });
}

/** Znacznik uwagi: co w szkicu było nie tak. Słownik stoi w `services/uwagi-agenta.ts`. */
export type ZnacznikUwagi = "okazja" | "fakty" | "ton";

/** Uwaga dla agenta: co było nie tak. Wraca do kolejnych szkiców kategorii jako lekcja. */
export function useUwagaDlaAgenta() {
  return useMutation({
    mutationFn: (v: { rozmowaId: number; tagi: ZnacznikUwagi[]; komentarz: string }) =>
      api<{ uwaga: { id: number } }>(`/api/obsluga/copilot/szkic/${v.rozmowaId}/uwaga`,
        { method: "POST", body: JSON.stringify({ tagi: v.tagi, komentarz: v.komentarz }) }),
  });
}

/* ── Werdykt o propozycji przepływu ──────────────────────────────────────────
   Agent mówi „tak" albo „nie" temu, co automat BY zrobił. Zgoda wykonuje krok
   po stronie serwera: zleca weryfikację hali albo oznacza rozmowę jako pilną.
   Przy szkicu, który automat wysłał sam, werdykt jest tylko oceną po fakcie.
   Unieważniamy więc wszystko, co ten krok zmienia na ekranie: rozmowę, listę
   z priorytetem, zadania hali i pomiar zgodności. `onSettled`, a nie
   `onSuccess`, bo przy 409 („rozpoznanie się zmieniło") karta ma pokazać
   propozycje nowej decyzji, a nie zostać przy starych. */
export function useWerdyktPrzeplywu() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { rozmowaId: number; propozycjaId: number; werdykt: "zgoda" | "sprzeciw" }) =>
      api<{ propozycja: PropozycjaPrzeplywu }>(
        `/api/obsluga/rozmowy/${v.rozmowaId}/przeplyw/${v.propozycjaId}`,
        { method: "POST", body: JSON.stringify({ werdykt: v.werdykt }) }),
    onSettled: (_d, _e, v) => {
      qc.invalidateQueries({ queryKey: klucze.rozmowa(v.rozmowaId) });
      qc.invalidateQueries({ queryKey: klucze.rozmowy });
      qc.invalidateQueries({ queryKey: klucze.zadania });
      qc.invalidateQueries({ queryKey: kluczeCopilota.pomiar });
    },
  });
}
