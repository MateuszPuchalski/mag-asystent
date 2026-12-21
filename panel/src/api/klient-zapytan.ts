import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { BrakSesji, zglosBrakPolaczenia, zglosBrakSesji } from "./klient";

/* Jeden cache zapytań na cały panel zastępuje ręczne odświeżanie co
   piętnaście sekund. To jest ta część wyceny z `docs/obsluga-klienta.md` §7,
   za którą płacimy TanStackiem: ekrany dzielą stan zamiast każdy swój.

   Budowa mieszka tu, a nie w `main.tsx`, żeby test mógł złożyć
   ten sam klient i sprawdzić odświeżenie wspólnych kluczy niżej. */

/* ── ODŚWIEŻENIE PO KAŻDEJ ZMIANIE, NA KAŻDYM EKRANIE ──────────────────────
   Mutacja w zwrotach albo reklamacjach odświeżała tylko swoją
   kolejkę. „Do zrobienia" i otwarta rozmowa dowiadywały się o niej dopiero
   po 10–30 sekundach, więc wiersz „do decyzji" wisiał nad sprawą już
   rozstrzygniętą. Te dwa klucze czyta pośrednio KAŻDY ekran (licznik
   w nagłówku, blok zwrotu przy rozmowie), więc dostają je wszystkie
   mutacje naraz. Ręczna lista przy każdym hooku zapominała o nowych.
   Odświeża się tylko to, na co ktoś patrzy — zapytania aktywne.
   Terminy dołączają z tego samego powodu: licznik zakładki czyta je
   z każdego ekranu, a nowy krok albo werdykt zdejmuje sprawę z listy. */
export const WSPOLNE_KLUCZE = [["do-decyzji"], ["terminy"], ["rozmowa"]] as const;

export function nowyKlientZapytan(): QueryClient {
  const klient: QueryClient = new QueryClient({
    /* Wygasła sesja w dowolnym zapytaniu albo mutacji wraca do logowania
       — szczegół przy `zglosBrakSesji` w `api/klient.ts`. */
    /* Brak połączenia w dowolnym zapytaniu albo mutacji zapala pasek pod
       nagłówkiem — szczegół przy `BrakPolaczenia` w `api/klient.ts`. */
    queryCache: new QueryCache({ onError: (e) => { zglosBrakSesji(e); zglosBrakPolaczenia(e); } }),
    mutationCache: new MutationCache({
      onError: (e) => { zglosBrakSesji(e); zglosBrakPolaczenia(e); },
      onSuccess: () => {
        for (const k of WSPOLNE_KLUCZE) void klient.invalidateQueries({ queryKey: [...k] });
      },
    }),
    defaultOptions: {
      queries: {
        /* Sesja wygasła nie jest błędem do ponowienia — ekran ma wrócić do
           logowania. Bez tego panel próbowałby trzy razy i pokazał błąd. */
        retry: (proba, blad) => !(blad instanceof BrakSesji) && proba < 2,
        staleTime: 10_000,
        refetchOnWindowFocus: true,
      },
    },
  });
  return klient;
}
