import { useEffect, useRef, useState } from "react";
import { Konflikt } from "../api/klient";
import { useWyslij } from "../api/rozmowy";
import type { SzczegolyWysylki } from "../api/typy";
import { OKNO_COFNIECIA_MS, type Odlozona } from "./Odlozone";

type Paczka = Parameters<ReturnType<typeof useWyslij>["mutateAsync"]>[0];

/** Odłożona wysyłka z tym, czego trzeba, żeby ją wysłać albo cofnąć. */
export interface WpisOdlozony extends Odlozona {
  paczka: Paczka;
  body: string;
  /** Błąd z serwera, gdy wysyłka odpadła — z nim wraca się do rozmowy. */
  blad?: unknown;
}

/* Zdanie o odmowie serwera do dymka pod ekranem. Konflikty mają własne
   zdania, bo to one mówią agentowi, CO zastanie po powrocie do rozmowy. */
function opisBledu(e: unknown): string {
  if (e instanceof Konflikt) {
    const s = e.szczegoly as SzczegolyWysylki;
    if (s?.nowaWiadomosc !== undefined) return "klient dopisał w międzyczasie";
  }
  return e instanceof Error ? e.message : String(e);
}

/**
 * Wysyłki czekające na cofnięcie: odliczanie, wysłanie i ich stan na pasku.
 * Pasek rysuje `Odlozone.tsx`, a powrót treści do pola trzyma ekran, bo
 * tylko on zna szkic i otwartą rozmowę.
 */
export function useOdlozoneWysylki() {
  /* ── DRUGA INSTANCJA DLA WYSYŁEK ODŁOŻONYCH ────────────────────────────
     Jedna mutacja na obie drogi gasiłaby przycisk BIEŻĄCEJ rozmowy, gdy po
     dziesięciu sekundach wychodzi odpowiedź do POPRZEDNIEJ: „Wysyłam…" na
     przycisku, którego agent nie kliknął, i Ctrl+Enter połknięty bez słowa.
     Stan odłożonych niesie `odlozone` — tu liczy się tylko wysyłka tej
     rozmowy po jawnej zgodzie z dialogu konfliktu. */
  const wyslijWTle = useWyslij();
  const [odlozone, setOdlozone] = useState<WpisOdlozony[]>([]);
  const timery = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const zmienOdlozona = (klucz: number, zmiana: Partial<WpisOdlozony>) =>
    setOdlozone((l) => l.map((o) => (o.klucz === klucz ? { ...o, ...zmiana } : o)));
  const usunOdlozona = (klucz: number) => {
    clearTimeout(timery.current.get(klucz));
    timery.current.delete(klucz);
    setOdlozone((l) => l.filter((o) => o.klucz !== klucz));
  };

  /* `mutateAsync`, nie `mutate`: kilka odłożonych wysyłek bywa w locie naraz,
     a wywołania zwrotne `mutate` dostaje wyłącznie OSTATNIE wywołanie. */
  function wyslijOdlozona(w: WpisOdlozony) {
    timery.current.delete(w.klucz);
    zmienOdlozona(w.klucz, { stan: { rodzaj: "wysyla" } });
    wyslijWTle.mutateAsync(w.paczka).then((r) => {
      if (r.status === "sent") {
        zmienOdlozona(w.klucz, { stan: { rodzaj: "wyslana" } });
        setTimeout(() => setOdlozone((l) => l.filter((o) => o.klucz !== w.klucz)), 4000);
      } else {
        zmienOdlozona(w.klucz, { stan: { rodzaj: "blad",
          komunikat: "wysyłka nie dała jednoznacznej odpowiedzi — zsynchronizuj wątek" } });
      }
    }).catch((e: unknown) => zmienOdlozona(w.klucz, { blad: e, stan: { rodzaj: "blad", komunikat: opisBledu(e) } }));
  }

  function dolozOdlozona(w: WpisOdlozony) {
    setOdlozone((l) => [...l, w]);
    timery.current.set(w.klucz, setTimeout(() => wyslijOdlozona(w), OKNO_COFNIECIA_MS));
  }

  /* Wyjście z ekranu skrzynki w trakcie odliczania to NIE cofnięcie: agent
     kliknął „Wyślij", więc odpowiedź wychodzi od razu, zamiast przepaść.
     Zamknięcie karty to inna sprawa — o nie pyta `beforeunload` niżej. */
  const odlozoneRef = useRef(odlozone);
  odlozoneRef.current = odlozone;
  useEffect(() => () => {
    for (const w of odlozoneRef.current) {
      if (w.stan.rodzaj !== "czeka") continue;
      clearTimeout(timery.current.get(w.klucz));
      void wyslijWTle.mutateAsync(w.paczka).catch(() => {});
    }
  }, []);
  const czekajace = odlozone.some((o) => o.stan.rodzaj === "czeka" || o.stan.rodzaj === "wysyla");
  useEffect(() => {
    if (!czekajace) return;
    const f = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", f);
    return () => window.removeEventListener("beforeunload", f);
  }, [czekajace]);

  return { odlozone, dolozOdlozona, usunOdlozona };
}
