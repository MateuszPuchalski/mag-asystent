import { useState } from "react";
import type { WynikDosylki, Zwrot } from "../api/typy";
import {
  useCofnijPrzelew, useOdmowPlatnosci, useSledzDosylkeZwrotu, useSprawdzPlatnosci,
  useZapiszPrzelew, useZwrocPieniadze,
} from "../api/zwroty";

/**
 * Zapisy sekcji `Pieniadze` razem z ich wynikami.
 *
 * Hook woła EKRAN, nie sekcja. Sekcja montuje się od nowa przy każdym
 * zwrocie, a wynik zapisu ma przeżyć przejście na inny zwrot.
 */
export function usePieniadzeZwrotu() {
  const oddaj = useZwrocPieniadze();
  const odmowaPlatnosci = useOdmowPlatnosci();
  const sledzDosylke = useSledzDosylkeZwrotu();
  const sprawdzPlatnosci = useSprawdzPlatnosci();
  const przelew = useZapiszPrzelew();
  const cofnijPrzelew = useCofnijPrzelew();
  /* ZDANIA SEKCJI PIENIĘDZY NIOSĄ NUMER ZWROTU — błąd i wynik
     założenia dosyłki. Odpowiedź przychodzi po chwili, a operator bywa już
     przy następnym zwrocie. Bez numeru błąd odmowy zwrotu A stanąłby pod
     pieniędzmi zwrotu B. Klucz sekcji tego nie załatwi: te zdania mieszkają
     tutaj, poza nią, bo pisze je odpowiedź mutacji.

     Przejście na inny zwrot ich NIE KASUJE. Odpowiedź, która przyszła po
     odejściu, czeka przy swoim zwrocie: odmowa jest nieodwracalna, więc jej
     wynik nie może przepaść bez słowa. Następny zapis przy tym zwrocie
     zaczyna od czystej sekcji. */
  const [blad, setBlad] = useState<{ zwrotId: number; tekst: string } | null>(null);
  const [wynikDosylki, setWynikDosylki] = useState<{ zwrotId: number; wynik: WynikDosylki } | null>(null);
  /* Wynik sprawdzenia niesie numer zwrotu z tego samego powodu:
     odpowiedź może przyjść, gdy agent stoi już przy następnym zwrocie. */
  const [wynikSprawdzenia, setWynikSprawdzenia] = useState<
    { zwrotId: number; znaleziono: number; wyplacone: boolean; udane: number;
      powodBraku: string | null } | null>(null);
  const bladDla = (zwrotId: number, przedrostek = "") => (e: unknown) =>
    setBlad({ zwrotId, tekst: `${przedrostek}${(e as Error).message}` });
  const czysto = () => { setBlad(null); setWynikDosylki(null); };

  return {
    /** Tę samą odmowę wysyła ciąg „klient nie odesłał” (`ciagi.ts`). */
    odmowaPlatnosci,
    /** Zapisy i ich wyniki dla sekcji przy tym zwrocie. */
    dlaSekcji: (zwrot: Zwrot) => ({
      trwa: oddaj.isPending || odmowaPlatnosci.isPending
        || przelew.isPending || cofnijPrzelew.isPending || sledzDosylke.isPending
        || sprawdzPlatnosci.isPending,
      sprawdzam: sprawdzPlatnosci.isPending && sprawdzPlatnosci.variables?.id === zwrot.id,
      wynikSprawdzenia: wynikSprawdzenia?.zwrotId === zwrot.id ? wynikSprawdzenia : null,
      blad: blad?.zwrotId === zwrot.id ? blad.tekst : "",
      wynikDosylki: wynikDosylki?.zwrotId === zwrot.id ? wynikDosylki.wynik : null,
      onSprawdz: () => {
        setBlad(null);
        setWynikSprawdzenia(null);
        const zwrotId = zwrot.id;
        sprawdzPlatnosci.mutate({ id: zwrotId }, {
          onSuccess: (w) => setWynikSprawdzenia({ zwrotId, znaleziono: w.znaleziono,
            wyplacone: w.wyplacone, powodBraku: w.powodBraku ?? null,
            udane: (w.platnosci ?? []).filter((p) => p.status === "SUCCESS").length }),
          onError: bladDla(zwrotId),
        });
      },
      onZwroc: () => {
        czysto();
        oddaj.mutate({ id: zwrot.id, wersja: zwrot.wersja },
          { onError: bladDla(zwrot.id) });
      },
      onPrzelew: (referencja: string | null) => {
        czysto();
        przelew.mutate({ id: zwrot.id, wersja: zwrot.wersja, referencja },
          { onError: bladDla(zwrot.id) });
      },
      onCofnijPrzelew: () => {
        czysto();
        cofnijPrzelew.mutate({ id: zwrot.id, wersja: zwrot.wersja },
          { onError: bladDla(zwrot.id) });
      },
      onOdmow: (kod: string, powod: string | null) => {
        czysto();
        const zwrotId = zwrot.id;
        odmowaPlatnosci.mutate({ id: zwrotId, kod, powod, wersja: zwrot.wersja }, {
          onSuccess: (w) => { if (w.dosylka) setWynikDosylki({ zwrotId, wynik: w.dosylka }); },
          onError: bladDla(zwrotId),
        });
      },
      onSledzDosylke: () => {
        czysto();
        const zwrotId = zwrot.id;
        sledzDosylke.mutate({ id: zwrotId }, {
          onSuccess: (w) => setWynikDosylki({ zwrotId, wynik: w }),
          /* Porażkę ta trasa mówi błędem 400 ze stałym zdaniem serwera.
             Zdanie „Odmowa wysłana; …” byłoby tu nieprawdą, bo ta trasa
             odmowy nie wysyła — więc przedrostek mówi tylko o śledzeniu. */
          onError: bladDla(zwrotId, "Śledzenia dosyłki nie założono — "),
        });
      },
    }),
  };
}
