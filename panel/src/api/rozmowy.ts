import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./klient";
import type {
  KartaTowaru, OsRozmowy, PokrycieSygnatur,
  DokumentySprzedazy, HistoriaKlienta, MiesiacEskalacji,
  Rozmowa, StanPrzesylki, StanSkrzynki, StatusRozmowy,
  WynikWysylki, Zadanie, Zdrowie,
} from "./typy";

/* Klucze cache w jednym miejscu. Literał rozsypany po plikach kończy się tym,
   że unieważnienie mija się z zapytaniem o jedną literę — i ekran pokazuje
   stare dane bez żadnego objawu. */
export const klucze = {
  rozmowy: ["rozmowy"] as const,
  rozmowa: (id: number) => ["rozmowa", id] as const,
  zadania: ["zadania"] as const,
  ja: ["ja"] as const,
  zdrowie: ["zdrowie"] as const,
  sygnatury: ["sygnatury"] as const,
  eskalacja: ["eskalacja"] as const,
  towar: (twId: number) => ["towar", twId] as const,
  zalaczniki: (id: number) => ["zalaczniki", id] as const,
  historiaKlienta: (id: number) => ["historiaKlienta", id] as const,
  dokumentySprzedazy: (id: number) => ["dokumentySprzedazy", id] as const,
};

export function useJa() {
  return useQuery({
    queryKey: klucze.ja,
    /* `login` czyta formularz własnego hasła: menedżer haseł zapisuje nowe
       hasło przy właściwym koncie tylko wtedy, gdy widzi login obok pól. */
    queryFn: () => api<{ user: { userId: number; name: string; role: string; login?: string | null } }>("/api/auth/me"),
    staleTime: Infinity,
  });
}

export function useRozmowy() {
  return useQuery({
    queryKey: klucze.rozmowy,
    queryFn: () => api<{ rozmowy: Rozmowa[]; stan: StanSkrzynki }>("/api/obsluga/rozmowy"),
  });
}

export function useRozmowa(id: number | null) {
  return useQuery({
    queryKey: klucze.rozmowa(id ?? 0),
    queryFn: () => api<OsRozmowy>(`/api/obsluga/rozmowy/${id}`),
    enabled: id !== null,
  });
}

/** Miara eskalacji za zębatką (S5 spoiwa) — odczyt bez osi osobowej. */
export function useEskalacja() {
  return useQuery({
    queryKey: klucze.eskalacja,
    queryFn: () => api<{ miesiace: MiesiacEskalacji[] }>("/api/obsluga/eskalacja"),
  });
}

export function useZadania() {
  return useQuery({
    queryKey: klucze.zadania,
    queryFn: () => api<{ zadania: Zadanie[] }>("/api/zadania-terenowe"),
  });
}


/* Szkic jest współdzielony, więc zapis jest jawny i niesie wersję. Cicha
   autozapisywarka gubiłaby cudzą pracę przy dwóch agentach na jednej sprawie. */
/* ── Załączniki do odpowiedzi ────────────────────────────────────────────────
   Plik idzie do Allegro OD RAZU przy dodaniu, nie przy wysyłce: odmowę typu
   albo rozmiaru agent ma zobaczyć, gdy jeszcze da się wybrać inny plik.
   Serwer trzyma potem sam numer deklaracji, bajtów u siebie nie zostawia.

   Lista jest osobnym zapytaniem, a nie polem `useRozmowa`: tamten odczyt
   odświeża się przy KAŻDYM zdarzeniu szyny, a załączniki zmieniają się
   wyłącznie wtedy, gdy ktoś je doda albo zdejmie.                          */
export interface ZalacznikSzkicu {
  id: number;
  allegroId: string;
  nazwa: string;
  typ: string;
  rozmiar: number;
  dodal: string | null;
}

export function useZalaczniki(id: number | null) {
  return useQuery({
    queryKey: klucze.zalaczniki(id ?? 0),
    queryFn: () => api<{ zalaczniki: ZalacznikSzkicu[] }>(`/api/conversations/${id}/zalaczniki`),
    enabled: id !== null,
  });
}

export function useDodajZalacznik() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number; nazwa: string; typ: string; dane: string }) =>
      api<ZalacznikSzkicu>(`/api/conversations/${v.id}/zalaczniki`, {
        method: "POST",
        body: JSON.stringify({ nazwa: v.nazwa, typ: v.typ, dane: v.dane }),
      }),
    onSettled: (_d, _e, v) => qc.invalidateQueries({ queryKey: klucze.zalaczniki(v.id) }),
  });
}

export function useUsunZalacznik() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number; zalacznikId: number }) =>
      api(`/api/conversations/${v.id}/zalaczniki/${v.zalacznikId}`, { method: "DELETE" }),
    onSettled: (_d, _e, v) => qc.invalidateQueries({ queryKey: klucze.zalaczniki(v.id) }),
  });
}

export function useZapiszSzkic() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number; body: string; expectedLastMessageId: number | null; expectedVersion: number | null }) =>
      api<{ version: number }>(`/api/conversations/${v.id}/draft`, {
        method: "PUT",
        body: JSON.stringify({
          body: v.body,
          expectedLastMessageId: v.expectedLastMessageId,
          expectedVersion: v.expectedVersion,
        }),
      }),
    onSettled: (_d, _e, v) => qc.invalidateQueries({ queryKey: klucze.rozmowa(v.id) }),
  });
}

export function useZlecPomiar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { rozmowaId: number; wiadomoscId: number; instrukcja: string; twId: number | null }) =>
      api("/api/obsluga/zadania/pomiar", { method: "POST", body: JSON.stringify(v) }),
    onSettled: (_d, _e, v) => {
      qc.invalidateQueries({ queryKey: klucze.rozmowa(v.rozmowaId) });
      qc.invalidateQueries({ queryKey: klucze.zadania });
    },
  });
}

/**
 * Dwie odpowiedzi biura na zadanie odesłane przez halę.
 *
 * `ponow` i `anuluj` — trzeciej nie ma i to jest celowe. Zadanie odesłane
 * leży po stronie biura i musi z tej strony zejść, bo inaczej odesłanie
 * zamieniłoby jedną ślepą uliczkę (`w_toku` na zawsze) w drugą.
 *
 * Instrukcja jedzie z ponowieniem, bo najczęstszą reakcją na „nie da się"
 * jest przeformułowanie zlecenia. Osobne, nowe zadanie zerwałoby powiązanie
 * z rozmową, a razem z nim wynik przestałby wracać na jej oś.
 */
export function usePonowZadanie() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number; instrukcja?: string }) =>
      api(`/api/zadania-terenowe/${v.id}/ponow`, {
        method: "POST", body: JSON.stringify({ instrukcja: v.instrukcja }),
      }),
    onSettled: () => qc.invalidateQueries({ queryKey: klucze.zadania }),
  });
}

export function useAnulujZadanie() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number }) =>
      api(`/api/zadania-terenowe/${v.id}/anuluj`, { method: "POST" }),
    onSettled: () => qc.invalidateQueries({ queryKey: klucze.zadania }),
  });
}

export function useNoweZadanie() {
  const qc = useQueryClient();
  return useMutation({
    /* Źródło domyślnie „panel" (ręczne z ekranu Zadań). Zlecenie ze sprawy
       podaje własne `zrodlo` i `zrodloRef` — `sprawy/ZlecHali.tsx`. */
    mutationFn: (v: Record<string, unknown>) =>
      api<{ zadanie: Zadanie }>("/api/zadania-terenowe",
        { method: "POST", body: JSON.stringify({ zrodlo: "panel", ...v }) }),
    onSettled: () => qc.invalidateQueries({ queryKey: klucze.zadania }),
  });
}

/**
 * Stan integracji z `/api/health` (§21).
 *
 * Odpytujemy zegarem, nie szyną zdarzeń: awaria synchronizacji objawia się
 * właśnie tym, że żadne zdarzenie nie przychodzi. Ekran, który czeka na
 * sygnał od zepsutego nadawcy, milczy razem z nim.
 */
export function useZdrowie() {
  return useQuery({
    queryKey: klucze.zdrowie,
    queryFn: () => api<Zdrowie>("/api/health"),
    refetchInterval: 30_000,
    staleTime: 0,
  });
}

export function useSynchronizuj() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api("/api/obsluga/synchronizuj", { method: "POST" }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: klucze.zdrowie });
      qc.invalidateQueries({ queryKey: klucze.rozmowy });
    },
  });
}

/**
 * Karta towaru z Subiekta — OSOBNO od rozmowy.
 *
 * Nie doklejamy jej do `useRozmowa`, bo tamten odczyt odświeża się przy każdym
 * zdarzeniu szyny, a karta ciągnie kolejkę MM, zamienniki i wszystkie
 * magazyny. Pobiera się dopiero wtedy, gdy jest czym: bez kartoteki nie ma
 * czego pytać.
 */
export function useKartaTowaru(twId: number | null) {
  return useQuery({
    queryKey: klucze.towar(twId ?? 0),
    queryFn: () => api<KartaTowaru>(`/api/products/${twId}`),
    enabled: twId !== null,
  });
}

/** Ręczne wskazanie kartoteki dla oferty z rozmowy; `twId: null` je zdejmuje. */
export function useWskazKartoteke() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number; ofertaId: string; twId: number | null }) =>
      api(`/api/conversations/${v.id}/kartoteka`, {
        method: "POST", body: JSON.stringify({ ofertaId: v.ofertaId, twId: v.twId }),
      }),
    onSettled: (_d, _e, v) => qc.invalidateQueries({ queryKey: klucze.rozmowa(v.id) }),
  });
}

/** Ręczna flaga „pilne" (§10.2). */
export function useUstawPriorytet() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number; priorytet: "normalny" | "pilny" }) =>
      api(`/api/obsluga/rozmowy/${v.id}/priorytet`, {
        method: "POST", body: JSON.stringify({ priorytet: v.priorytet }),
      }),
    onSettled: (_d, _e, v) => {
      qc.invalidateQueries({ queryKey: klucze.rozmowy });
      qc.invalidateQueries({ queryKey: klucze.rozmowa(v.id) });
    },
  });
}

/**
 * Znacznik „sprawa reklamacyjna" — NASZ, nie Allegro.
 *
 * Sprawy posprzedażowej sprzedawca nie może założyć: `/sale/issues` ma
 * wyłącznie GET. Ta mutacja mówi wyłącznie, jak biuro prowadzi rozmowę.
 *
 * Unieważnia KOLEJKĘ i rozmowę, jak priorytet: plakietka stoi w obu miejscach,
 * a znacznik widoczny tylko w otwartej rozmowie nie zmieniałby wyboru pracy.
 */
export function useUstawReklamacyjna() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number; reklamacyjna: boolean }) =>
      api(`/api/obsluga/rozmowy/${v.id}/reklamacyjna`, {
        method: "POST", body: JSON.stringify({ reklamacyjna: v.reklamacyjna }),
      }),
    onSettled: (_d, _e, v) => {
      qc.invalidateQueries({ queryKey: klucze.rozmowy });
      qc.invalidateQueries({ queryKey: klucze.rozmowa(v.id) });
    },
  });
}

export function useWskazOferte() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number; ofertaId: string }) =>
      api(`/api/conversations/${v.id}/oferta`, {
        method: "POST", body: JSON.stringify({ ofertaId: v.ofertaId }),
      }),
    onSettled: (_d, _e, v) => qc.invalidateQueries({ queryKey: klucze.rozmowa(v.id) }),
  });
}

/**
 * Gdzie jest paczka zamówienia tej rozmowy.
 *
 * Bliźniak `useSprawdzPrzesylke` z reklamacji: dwa żądania u Allegro, więc
 * na jawne kliknięcie. Unieważniamy samą rozmowę — stan paczki jest częścią
 * jej zamówienia (`zamowienie.przesylka`), nie kolejki.
 */
export function useSprawdzPrzesylkeRozmowy() {
  const qc = useQueryClient();
  return useMutation({
    /* Bez ciała — i dlatego bez `body`: pusty JSON to `FST_ERR_CTP_EMPTY_JSON_BODY`. */
    mutationFn: (v: { id: number }) =>
      api<StanPrzesylki>(`/api/conversations/${v.id}/przesylka`, { method: "POST" }),
    onSettled: (_d, _e, v) => qc.invalidateQueries({ queryKey: klucze.rozmowa(v.id) }),
  });
}

/**
 * Ręczne wskazanie ZAMÓWIENIA dla rozmowy.
 *
 * Bliźniak `useWskazOferte` i z tego samego powodu: numeru, którego Allegro
 * nie przysłało, panel nie zgaduje. Unieważniamy samą rozmowę — powiązanie
 * zmienia jej kolumnę kontekstu, a nie kolejkę.
 *
 * Błędu NIE łapiemy tutaj: serwer odbija numer spoza zakupów tego kupującego,
 * a to zdanie ma stanąć przy liście, nie w pasku na górze ekranu.
 */
export function useWskazZamowienie() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number; externalId: string }) =>
      api(`/api/conversations/${v.id}/zamowienie`, {
        method: "POST", body: JSON.stringify({ externalId: v.externalId }),
      }),
    onSettled: (_d, _e, v) => qc.invalidateQueries({ queryKey: klucze.rozmowa(v.id) }),
  });
}

/**
 * Wysyłka odpowiedzi do klienta (§8.5).
 *
 * Konflikt świeżości NIE jest tu łapany: `Konflikt` leci do ekranu, bo to on
 * ma pokazać dopisek klienta obok szkicu i poprosić o jawną zgodę.
 */
/**
 * Zakończ / Otwórz ponownie. Jeden werdykt zamiast menu
 * statusów. Zakończenie przy pytaniu bez odpowiedzi serwer odbija 409
 * (`pytanieBezOdpowiedzi`), dopóki nie przyjdzie `mimoPytania`.
 */
export function useZakoncz() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number; mimoPytania?: boolean }) =>
      api(`/api/conversations/${v.id}/zakoncz`, {
        method: "POST", body: JSON.stringify({ mimoPytania: Boolean(v.mimoPytania) }),
      }),
    onSettled: (_d, _e, v) => {
      qc.invalidateQueries({ queryKey: klucze.rozmowa(v.id) });
      qc.invalidateQueries({ queryKey: klucze.rozmowy });
    },
  });
}

/**
 * Odłóż do terminu — powód przy `odlozRozmowe` na serwerze.
 * `doKiedy: null` zdejmuje odłożenie („Cofnij", „Wróć teraz"). Pole idzie
 * zawsze, także jako `null`: serwer odbija ciało bez niego, żeby literówka
 * nie budziła rozmowy po cichu.
 */
export function useOdloz() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number; doKiedy: string | null }) =>
      api<{ status: StatusRozmowy; snoozedUntil: string | null }>(`/api/conversations/${v.id}/odloz`, {
        method: "POST", body: JSON.stringify({ doKiedy: v.doKiedy }),
      }),
    onSettled: (_d, _e, v) => {
      qc.invalidateQueries({ queryKey: klucze.rozmowa(v.id) });
      qc.invalidateQueries({ queryKey: klucze.rozmowy });
    },
  });
}

/**
 * Następna rozmowa czeka w pamięci, zanim agent do niej przejdzie.
 *
 * Po wysyłce ekran sam przechodzi dalej, ale do tej pory dopiero
 * wtedy pytał serwer o treść — środek kolumny mówił przez tę chwilę „Wybierz
 * rozmowę z listy", a prawa kolumna znikała. Czekanie na każdą rozmowę to
 * czekanie pomnożone przez całą kolejkę.
 *
 * To jest ODCZYT (GET), więc reguła „zero zapisu przy patrzeniu" stoi.
 * `staleTime` jak domyślny w kliencie zapytań: świeższej treści szuka i tak
 * szyna zdarzeń, a wczytana za wcześnie rozmowa odświeży się przy wejściu.
 */
export function usePrzygotujRozmowe() {
  const qc = useQueryClient();
  return (id: number) => void qc.prefetchQuery({
    queryKey: klucze.rozmowa(id),
    queryFn: () => api<OsRozmowy>(`/api/obsluga/rozmowy/${id}`),
    staleTime: 10_000,
  });
}

export function useOtworz() {
  const qc = useQueryClient();
  return useMutation({
    /* Bez ciała — i dlatego bez `body`: pusty JSON to `FST_ERR_CTP_EMPTY_JSON_BODY`.
       Ciało idzie WYŁĄCZNIE z paska „Cofnij": serwer liczy to
       otwarcie jako cofnięte zakończenie w pomiarze tarcia. */
    mutationFn: (v: { id: number; zCofniecia?: boolean }) => api(`/api/conversations/${v.id}/otworz`, {
      method: "POST", ...(v.zCofniecia ? { body: JSON.stringify({ zCofniecia: true }) } : {}),
    }),
    onSettled: (_d, _e, v) => {
      qc.invalidateQueries({ queryKey: klucze.rozmowa(v.id) });
      qc.invalidateQueries({ queryKey: klucze.rozmowy });
    },
  });
}

export function useWyslij() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: {
      id: number; body: string; expectedVersion: number;
      expectedLastMessageId: number | null;
      mimoNowejWiadomosci?: boolean;
      /** „Wyślij i zakończ" — werdykt w tej samej transakcji co wiadomość. */
      zakoncz?: boolean;
      /** Ms od otwarcia rozmowy do kliknięcia „Wyślij" — pomiar tarcia. */
      msOdOtwarcia?: number;
    }) => api<WynikWysylki>(`/api/conversations/${v.id}/send`, {
      method: "POST",
      body: JSON.stringify({
        body: v.body, expectedVersion: v.expectedVersion,
        expectedLastMessageId: v.expectedLastMessageId,
        mimoNowejWiadomosci: Boolean(v.mimoNowejWiadomosci),
        zakoncz: Boolean(v.zakoncz),
        msOdOtwarcia: v.msOdOtwarcia,
      }),
    }),
    onSettled: (_d, _e, v) => {
      qc.invalidateQueries({ queryKey: klucze.rozmowa(v.id) });
      qc.invalidateQueries({ queryKey: klucze.rozmowy });
      /* Serwer KONSUMUJE załączniki przy udanej wysyłce (znikają razem ze
         szkicem), więc lista na ekranie jest po niej nieaktualna. */
      qc.invalidateQueries({ queryKey: klucze.zalaczniki(v.id) });
    },
  });
}

/**
 * Cofnięta wysyłka — sam wpis do pomiaru tarcia. Czekanie
 * dziesięciu sekund mieszka w przeglądarce, więc bez tego serwer nie wie,
 * że agent zawrócił odpowiedź. Porażka wpisu nie ma prawa zatrzymać
 * cofnięcia — agent już zdecydował, a pomiar to nie jego sprawa.
 */
export function zglosCofnietaWysylke(id: number, msOdKolejki?: number): void {
  /* Bez czasu — bez ciała, bo pusty JSON to `FST_ERR_CTP_EMPTY_JSON_BODY`.
     Z czasem — ms od odłożenia wysyłki do „Cofnij", do pytania
     właściciela, czy dziesięć sekund to za długo. Serwer przycina liczbę. */
  /* `method` jako pierwsze pole literału, nie w gałęzi warunku: strażnik
     tras w `routes/skrzynka.test.ts` czyta metodę ze źródła tego pliku. */
  void api(`/api/conversations/${id}/wysylka-cofnieta`, { method: "POST",
    ...(msOdKolejki === undefined ? {} : { body: JSON.stringify({ msOdKolejki }) }) }).catch(() => {});
}

/**
 * Komentarz wewnętrzny. Adres pilnuje strażnik w `routes/skrzynka.test.ts`.
 */
export function useDodajKomentarz() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { rozmowaId: number; body: string }) =>
      api<{ id: number }>(`/api/conversations/${v.rozmowaId}/comments`,
        { method: "POST", body: JSON.stringify({ body: v.body }) }),
    onSettled: (_d, _e, v) => {
      qc.invalidateQueries({ queryKey: klucze.rozmowa(v.rozmowaId) });
    },
  });
}

/**
 * Konta biura do filtra osoby w dzienniku — z istniejącej trasy `/api/users`.
 *
 * Bez własnej końcówki: lista kont jest już wystawiona biuru i adminowi,
 * a drugi adres na te same dane znaczyłby dwa miejsca do pilnowania przy
 * zmianie ról.
 */
export function useAgenci() {
  return useQuery({
    queryKey: ["agenci"],
    queryFn: () => api<{ users: Array<{ userId: number; name: string; role: string }> }>("/api/users"),
    staleTime: 5 * 60_000,
    /* Hala nie dostaje listy kont (403) i to jest poprawne — wtedy filtr
       zostaje pusty, a ekran nie ma prawa się o to wywrócić. */
    retry: false,
  });
}

/**
 * Pokrycie sygnatur — ile ofert wiąże się z kartoteką Subiekta.
 *
 * Bez `refetchInterval`: to jest obraz KATALOGU, nie ruchu. Zmienia się, gdy
 * ktoś wypełni sygnaturę w Allegro albo doda kartotekę — czyli w rytmie
 * godzin, nie sekund. Odświeżenie przy powrocie do okna wystarczy.
 */
export function usePokrycieSygnatur() {
  return useQuery({
    queryKey: klucze.sygnatury,
    queryFn: () => api<PokrycieSygnatur>("/api/obsluga/sygnatury"),
    staleTime: 60_000,
  });
}

/* ── Historia klienta (§10.1, zakładka KLIENT) ───────────────────────────────
   Osobne zapytanie, nie pole rozmowy: złączenia po loginie kosztują, a oś
   rozmowy przeładowuje się przy każdym zdarzeniu szyny. Zakładkę otwiera się rzadziej niż rozmowę, więc płaci za siebie
   dopiero wtedy, gdy ktoś na nią patrzy. */
export function useHistoriaKlienta(id: number | null) {
  return useQuery({
    queryKey: klucze.historiaKlienta(id ?? 0),
    queryFn: () => api<HistoriaKlienta>(`/api/obsluga/rozmowy/${id}/klient`),
    enabled: id !== null,
  });
}

/**
 * Faktura i paragon zamówienia rozmowy — tylko dokumenty z jego
 * numerem. `wlaczone`, bo woła to wyłącznie soczewka „Faktura": pytanie
 * o dokumenty przy każdej rozmowie byłoby pracą, której nikt nie ogląda.
 */
export function useDokumentySprzedazy(id: number | null, wlaczone: boolean) {
  return useQuery({
    queryKey: klucze.dokumentySprzedazy(id ?? 0),
    queryFn: () => api<DokumentySprzedazy>(`/api/obsluga/rozmowy/${id}/dokumenty-sprzedazy`),
    enabled: id !== null && wlaczone,
  });
}
