import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./klient";
import type { ProblemyZakupu } from "./typy";

/* ── Stan systemu ───────────────────────────────────────────────────────
   Przeniesiony z NADZORU w `biuro.html`. Trasy są TE SAME, którymi jeździło
   biuro — przeprowadzka zmienia front, nie umowę z serwerem. Wzory typów
   leżą na serwerze obok funkcji, które je liczą: `routes/queue.ts`,
   `services/reconcile.ts`, `services/ean.ts`, `services/wymiana.ts`,
   `routes/allegro.ts` i `services/lokalizacje-masowe.ts`.

   Zapisy wołają `api()` BEZ CIAŁA tam, gdzie trasa go nie czyta. Biuro
   wysyłało `"{}"`; panel ma regułę pustego żądania bez typu treści
   (`klient.test.ts`) i trzyma się jej także tutaj. */

/* ── Kolejka zapisów do Subiekta ───────────────────────────────────────── */

export interface ZadanieKolejki {
  id: number;
  time: string;
  status: "pending" | "processing" | "waiting_for_doc" | "done" | "error" | "cancelled" | string;
  label: string;
  detail: string;
  errMsg: string | null;
}

export interface Kolejka {
  items: ZadanieKolejki[];
  summary: { pending: number; error: number; done: number };
}

/* Rytm 30 s, jak cykl biura: kolejka to stan TERAZ, a zadanie w błędzie ma
   się pojawić bez przeładowania strony. */
export const useKolejka = () => useQuery({
  queryKey: ["kolejkaSfery"],
  queryFn: () => api<Kolejka>("/api/queue"),
  refetchInterval: 30_000,
});

export function useRuchKolejki() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ruch }: { id: number; ruch: "retry" | "cancel" }) =>
      api<{ ok: boolean }>(`/api/queue/${id}/${ruch}`, { method: "POST" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["kolejkaSfery"] });
      /* Zadanie w błędzie stoi też w DO DECYZJI — ponowione ma stamtąd zejść. */
      qc.invalidateQueries({ queryKey: ["do-decyzji"] });
    },
  });
}

/* ── Rekoncyliacja ─────────────────────────────────────────────────────── */

export type RodzajRozjazdu = "lokalizacja" | "zadanie_w_bledzie" | "utknelo_w_buforze" | "mm_czeka"
  | "kosz_czeka_na_korekte" | "kosz_bez_powrotu" | "zwrot_bez_przelewu"
  | "zwrot_po_terminie" | "zwrot_rozliczony_bez_korekty";

export interface Rekoncyliacja {
  at: string;
  sprawdzono: { kartotek: number; zadan: number };
  rozjazdy: Array<{ rodzaj: RodzajRozjazdu; klucz: string; opis: string; odKiedy: string | null }>;
}

/**
 * Rekoncyliacja NA ŻĄDANIE, nigdy przy otwarciu ekranu. Porównuje całą
 * kartotekę z Subiektem — to najdroższy odczyt tej zakładki, a jego wynik
 * zwykle brzmi „bez rozjazdów". Nocny przebieg i tak ją liczy.
 */
export const useRekoncyliacja = () => useQuery({
  queryKey: ["rekoncyliacja"],
  queryFn: () => api<Rekoncyliacja>("/api/reconcile"),
  enabled: false,
  retry: false,
});

/* ── Liczenie cykliczne ─────────────────────────────────────────────────
   Wzór typów obok serwisu: `services/liczenie.ts`. Hala liczy w ruchu, więc
   różnica to podejrzenie, nie wyrok. Panel nie pisze do Subiekta: korektę
   robi się tam, a tu się ją odnotowuje uwagą. */

export interface RoznicaLiczenia {
  id: number;
  twId: number;
  symbol: string;
  nazwa: string;
  unit: string;
  lokalizacja: string;
  policzono: number;
  oczekiwano: number;
  stanSgt: number;
  rezSgt: number;
  wKolejce: number;
  /** Zebrane w Sellasist bez FS ani PA, już odjęte od oczekiwanego. */
  zebraneNiewydane: number;
  /** Policzono minus oczekiwano: ujemna to brak na półce. */
  roznica: number;
  stanTeraz: number;
  at: string;
  przez: string;
  zadanieId: number | null;
  zadanieStatus: string | null;
}

export interface RozniceLiczenia {
  roznice: RoznicaLiczenia[];
  podsumowanie: PostepLiczenia;
}

/** Postęp cyklu dwóch lat; liczy serwer, powód w `services/liczenie-roznice.ts`. */
export interface PostepLiczenia {
  wCyklu: number;
  policzone30d: number;
  zgodne30d: number;
  pokryte: number;
  nigdy: number;
  cyklOd: string | null;
  termin: string | null;
  tempo: number;
  potrzeba: number;
}

/* Czysty odczyt, tani i bez Subiekta, więc biegnie przy rozwinięciu karty.
   Na żądanie zostaje wyłącznie droga rekoncyliacja. */
export const useRozniceLiczenia = () => useQuery({
  queryKey: ["roznice-liczenia"],
  queryFn: () => api<RozniceLiczenia>("/api/liczenie/roznice"),
});

export function useRozliczRoznice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, uwaga }: { id: number; uwaga: string }) =>
      api<{ ok: boolean }>(`/api/liczenie/${id}/rozlicz`, { method: "POST", body: JSON.stringify({ uwaga }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["roznice-liczenia"] }),
  });
}

export function useZlecPrzeliczenie() {
  const qc = useQueryClient();
  return useMutation({
    /* Bez ciała — trasa go nie czyta, a reguła klienta HTTP zabrania typu treści. */
    mutationFn: (id: number) => api<{ zadanie: unknown }>(`/api/liczenie/${id}/przelicz`, { method: "POST" }),
    /* Odświeża też po błędzie: „już zlecone" znaczy, że lista ma stary status. */
    onSettled: () => qc.invalidateQueries({ queryKey: ["roznice-liczenia"] }),
  });
}

/** Adres zdjęty z kartoteki zerem przy regale; kształt z `services/liczenie-adresy.ts`. */
export interface UsunietyAdres {
  czescId: number;
  twId: number;
  symbol: string;
  nazwa: string;
  lokalizacja: string;
  at: string;
  przez: string;
  /** Stan zadania w kolejce Subiekta. */
  status: string;
}

export const useUsunieteAdresy = () => useQuery({
  queryKey: ["usuniete-adresy"],
  queryFn: () => api<{ adresy: UsunietyAdres[] }>("/api/liczenie/usuniete-adresy"),
});

export function usePrzywrocAdres() {
  const qc = useQueryClient();
  return useMutation({
    /* Bez ciała, więc bez typu treści (reguła klienta HTTP). */
    mutationFn: (czescId: number) =>
      api<{ skutek: string }>(`/api/liczenie/usuniete-adresy/${czescId}/przywroc`, { method: "POST" }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["usuniete-adresy"] }),
  });
}

/** Regał z datą ostatniego liczenia; `null` = nigdy. */
export interface PokrycieRegalu { kod: string; ostatnio: string | null }

export const usePokrycieRegalow = () => useQuery({
  queryKey: ["pokrycie-regalow"],
  queryFn: () => api<{ regaly: PokrycieRegalu[] }>("/api/liczenie/regaly"),
});

/** Towar na półce z mapy: stan Subiekta, ostatnia liczba z tej półki i porównanie całego towaru. */
export interface TowarPolki {
  twId: number; symbol: string; nazwa: string; unit: string; stanSgt: number;
  tu: { ilosc: number; at: string; przez: string } | null;
  porownanie: { policzono: number; oczekiwano: number; at: string } | null;
}

/** Odczyt dopiero po kliknięciu półki: mapa ma setki półek, a patrzy się na jedną. */
export const useTowaryPolki = (kod: string | null) => useQuery({
  queryKey: ["towary-polki", kod],
  queryFn: () => api<{ kod: string; towary: TowarPolki[] }>(`/api/liczenie/polka/${encodeURIComponent(kod!)}`),
  enabled: !!kod,
});

/* ── Kolizje kodów kreskowych ───────────────────────────────────────────── */

export interface KolizjaKodu {
  ean: string;
  hits: number;
  autoResolved: number;
  twIds: number[];
  lastSeen: string | null;
  rozstrzygniecie: { rodzaj: "poprawione" | "dopuszczone"; notatka: string | null; at: string; przez: string | null } | null;
  trafienPoDecyzji: number;
}

export const useKolizje = () => useQuery({
  queryKey: ["kolizjeKodow"],
  queryFn: () => api<{ conflicts: KolizjaKodu[] }>("/api/ean-conflicts").then((d) => d.conflicts ?? []),
});

export function useRozstrzygnijKolizje() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ean, rodzaj, notatka }: { ean: string; rodzaj: "poprawione" | "dopuszczone"; notatka: string }) =>
      api(`/api/ean-conflicts/${encodeURIComponent(ean)}/rozstrzygnij`, {
        method: "POST", body: JSON.stringify({ rodzaj, notatka: notatka || undefined }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["kolizjeKodow"] });
      qc.invalidateQueries({ queryKey: ["do-decyzji"] });
    },
  });
}

/* ── Wymiana z halą ────────────────────────────────────────────────────── */

export type KanalWymiany = "zadanie" | "niezgodnosc" | "pominiecie" | "kolizja" | "notatka";

export interface WierszWymiany {
  kanal: KanalWymiany;
  kierunek: string;
  zamknietych: number;
  medianaMin: number | null;
  p90Min: number | null;
  otwartych: number;
  najstarszaOtwartaMin: number | null;
}

export interface AlarmWymiany {
  dni: number;
  minSpraw: number;
  spoznionychRazem: number;
  kanaly: Array<{ kanal: KanalWymiany; spoznionych: number; progMin: number | null;
    podstawa: "p90" | "podloga" | "za_malo_spraw"; n: number; najstarszaSpoznionaMin: number | null }>;
}

export const useWymiana = (dni: number) => useQuery({
  queryKey: ["wymiana", dni],
  queryFn: () => api<{ wiersze: WierszWymiany[] }>(`/api/biuro/wymiana?dni=${dni}`).then((d) => d.wiersze ?? []),
  placeholderData: (poprzednie) => poprzednie,
});

/* Okno alarmu jest STAŁE (30 dni, bez parametru) — suwak przy tabeli rządzi
   tabelą, a sygnał, który zmienia treść przy przestawieniu listy, przestaje
   być sygnałem. Powód stoi przy trasie w `routes/biuro.ts`. */
/* Rytm 30 s: plakietka w nagłówku ma urosnąć sama, jak w cyklu
   biura, a nie dopiero po wejściu na stan systemu. Odczyt jest tani (GET po
   jednym zapytaniu na kanał) i nic nie zapisuje. */
export const useAlarmWymiany = () => useQuery({
  queryKey: ["alarmWymiany"],
  queryFn: () => api<AlarmWymiany>("/api/biuro/alarm-wymiany"),
  refetchInterval: 30_000,
});

/* ── Konto Allegro ─────────────────────────────────────────────────────── */

export interface StanAllegro {
  stan: "polaczone" | "niepolaczone" | "zle_srodowisko" | "dev" | "wylaczone" | string;
  srodowisko: string;
  wygasa: string | null;
  /** Czy Problemy z zakupem dochodzą — opis kształtu przy typie w `typy.ts`. */
  problemyZakupu: ProblemyZakupu;
}

export const useStanAllegro = () => useQuery({
  queryKey: ["stanAllegro"],
  queryFn: () => api<StanAllegro>("/api/biuro/allegro/status"),
});

export function useRozlaczAllegro() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api("/api/biuro/allegro", { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["stanAllegro"] }),
  });
}

/* ── Serwer: operacje ratunkowe ─────────────────────────────────────────── */

export const useResync = () => useMutation({
  mutationFn: () => api<{ stats?: Record<string, unknown> }>("/api/admin/resync", { method: "POST" }),
});

export const useOdswiezZdjecia = () => useMutation({
  mutationFn: () => api<{ zapomniano?: number }>("/api/admin/zdjecia/odswiez", { method: "POST" }),
});

/* ── Masowa zmiana lokalizacji z arkusza ────────────────────────────────── */

export interface ZmianaAdresu {
  symbol: string;
  twId: number;
  nazwa: string;
  przed: string;
  po: string;
  znikaja: string[];
  zachowane: string[];
}

export interface RaportArkusza {
  wierszy: number;
  doZmiany: ZmianaAdresu[];
  bezZmian: number;
  nieznane: string[];
  odrzucone: Array<{ symbol: string; powod: string }>;
  wKolejce: number;
  zakolejkowano: number | null;
}

/** Treść żądania: pary z .xlsx rozbiera przeglądarka, CSV — serwer. */
export type TrescArkusza = { wiersze: Array<{ symbol: string; lokalizacja: string }> } | { csv: string };

/**
 * Jedna trasa na podgląd i zapis — `zastosuj` odróżnia jedno od drugiego.
 * Nie da się więc zastosować czegoś innego, niż się widziało na ekranie.
 */
export function useArkuszLokalizacji() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (x: { tresc: TrescArkusza; zachowaj: Record<string, string[]>; zastosuj: boolean }) =>
      api<RaportArkusza>("/api/biuro/lokalizacje/arkusz", {
        method: "POST", body: JSON.stringify({ ...x.tresc, zachowaj: x.zachowaj, zastosuj: x.zastosuj }),
      }),
    onSuccess: (_r, x) => { if (x.zastosuj) qc.invalidateQueries({ queryKey: ["kolejkaSfery"] }); },
  });
}

/* ── Test na żywym Allegro ───────────────────────────────────────────────
   Wzór typu obok serwisu: `services/sonda-rzeczywistosci.ts`. Otwarcie
   karty CZYTA ostatni przebieg; nowy biegnie wyłącznie na kliknięcie albo
   raz dziennie w takcie serwera. */
export type KrokSondy = "watki" | "sprawa" | "zdjecie_rozmowy" | "zdjecie_reklamacji" | "zdjecia_copilota";
export interface WynikSondy {
  krok: KrokSondy; wynik: "ok" | "blad" | "pominiety"; szczegol: string | null; ms: number;
}
export interface StanSondy { przebieg: string | null; kroki: WynikSondy[] }

export function useSonda() {
  return useQuery({
    queryKey: ["stan", "sonda"],
    queryFn: () => api<StanSondy>("/api/biuro/sonda-rzeczywistosci"),
  });
}

export function useSondujTeraz() {
  const qc = useQueryClient();
  return useMutation({
    /* Bez ciała — reguła klienta HTTP z CLAUDE.md. */
    mutationFn: () => api<StanSondy>("/api/biuro/sonda-rzeczywistosci", { method: "POST" }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["stan", "sonda"] });
      void qc.invalidateQueries({ queryKey: ["do-decyzji"] });
    },
  });
}
