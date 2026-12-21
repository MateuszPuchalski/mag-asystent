import { Database, FileText, Brain, Camera, Globe } from "lucide-react";
import { Zwijka } from "./Zwijka";
import type { PoziomPewnosci, TwierdzenieCopilota, ZrodloTwierdzenia } from "../api/typy";

/**
 * Okno „Skąd to wiem" — rachunek Copilota za tekst, który agent
 * zaraz wyśle klientowi.
 *
 * Model może użyć własnej wiedzy pod warunkiem właściciela — „pełna swoboda, ale niech przy tym załącza źródła, sztywno oceniany poziom
 * pewności" — i to okno jest miejscem, w którym ten warunek stoi na ekranie.
 *
 * DLACZEGO OSOBNO OD SZKICU. Klient ma dostać gładki tekst, a nie tekst
 * podziurawiony przypisami; agent ma zobaczyć, na czym ten tekst stoi. To są
 * dwie różne potrzeby i jedno pole nie obsłuży obu — proza z odnośnikami jest
 * nieczytelna dla obu stron naraz.
 *
 * ZAWSZE ZWINIĘTE. Zdania spoza bazy woła lista „Sprawdź przed wysłaniem”
 * nad tym oknem, więc okno nie musi wołać drugi raz. Kto chce zobaczyć cały
 * rachunek, z twierdzeniami z bazy, otwiera je jednym kliknięciem.
 */

/** Jak nazwać źródło agentowi. Nie skrótem — agent czyta to raz i musi zrozumieć. */
const ZRODLA: Record<ZrodloTwierdzenia, { etykieta: string; klasa: string; Ikona: typeof Database }> = {
  fakty: { etykieta: "z bazy", klasa: "border-emerald-200 bg-emerald-50 text-emerald-900", Ikona: Database },
  oferta: { etykieta: "z opisu oferty", klasa: "border-sky-200 bg-sky-50 text-sky-900", Ikona: FileText },
  /* Fiolet, bo zdjęcie nie jest ani naszą bazą, ani wiedzą modelu, a agent ma
     je rozpoznać nie czytając etykiety. Bursztyn zostaje przy wiedzy modelu:
     to on woła o sprawdzenie najgłośniej. */
  zdjecie: { etykieta: "ze zdjęcia klienta", klasa: "border-violet-200 bg-violet-50 text-violet-900", Ikona: Camera },
  /* Strona w sieci. Dziś żadna droga Copilota jej nie czyta, ale stare
     twierdzenia w bazie ją niosą i bez etykiety źródła kłamałyby.
     Szarość, nie zieleń bazy: cudza strona to twierdzenie kogoś obcego. */
  siec: { etykieta: "ze strony w sieci", klasa: "border-slate-200 bg-slate-50 text-slate-800", Ikona: Globe },
  model: { etykieta: "z wiedzy modelu", klasa: "border-amber-200 bg-amber-50 text-amber-900", Ikona: Brain },
};

const PEWNOSC: Record<PoziomPewnosci, string> = {
  pewne: "text-emerald-800",
  prawdopodobne: "text-slate-600",
  niepewne: "text-amber-800",
};

/** Twierdzenie, którego agent nie może wziąć na wiarę — te decydują o otwarciu okna. */
export const doSprawdzenia = (t: TwierdzenieCopilota) => t.zrodlo !== "fakty";

/**
 * „Sprawdź przed wysłaniem” — JEDYNE miejsce, które woła agenta o uwagę.
 *
 * Właściciel: „musimy ekstremalnie uprościć, dzieje się za dużo”. Agent przy
 * szkicu tylko weryfikuje, więc dostaje jedną listę rzeczy, których nasza
 * baza nie potwierdza: braki zgłoszone przez model i twierdzenia spoza bazy,
 * każde z cichym źródłem. Szkic w całości z bazy nie rysuje niczego, bo
 * wtedy nie ma czego sprawdzać.
 */
export function SprawdzPrzedWyslaniem({ zastrzezenia, twierdzenia, potrzebne = [] }: {
  zastrzezenia: string[]; twierdzenia: TwierdzenieCopilota[];
  /** Czego agent potrzebuje, żeby być pewnym. Stoi w tej samej ramce, bo to ta sama robota: domknąć lukę. */
  potrzebne?: string[];
}) {
  const spozaBazy = twierdzenia.filter(doSprawdzenia);
  if (zastrzezenia.length === 0 && spozaBazy.length === 0 && potrzebne.length === 0) return null;
  return <section aria-label="Do sprawdzenia przed wysłaniem"
    className="mb-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
    <b className="font-semibold">Sprawdź przed wysłaniem</b>
    <ul className="mt-1 space-y-0.5 list-disc pl-4">
      {zastrzezenia.map((z, i) => <li key={`z${i}`}>{z}</li>)}
      {spozaBazy.map((t, i) => <li key={`t${i}`}>{t.teza}
        <span className="text-amber-900"> · {ZRODLA[t.zrodlo].etykieta}</span></li>)}
    </ul>
    {/* Właściciel: „niech agent też pisze, czego potrzebuje do bycia pewnym
        odpowiedzi”. Osobny podtytuł, bo to prośba agenta, a nie luka w tekście. */}
    {potrzebne.length > 0 && <>
      <b className="mt-2 block font-semibold">Żeby być pewnym, agent potrzebuje</b>
      <ul className="mt-1 space-y-0.5 list-disc pl-4" aria-label="Czego agent potrzebuje">
        {potrzebne.map((p, i) => <li key={`p${i}`}>{p}</li>)}
      </ul>
    </>}
  </section>;
}

export function ProcesCopilota({ twierdzenia, cicha = false }: {
  twierdzenia: TwierdzenieCopilota[];
  /** Cichy odnośnik w rzędzie pod szkicem, zamiast bloku w ramce. */
  cicha?: boolean;
}) {
  const ile = twierdzenia.filter(doSprawdzenia).length;
  if (twierdzenia.length === 0) return null;

  /* ZWIJKA ZAMIAST WŁASNEGO `useState`. Kształt i słowa bez zmian —
     zmienia się tylko to, że trzy bloki karty Copilota mają jedną
     implementację zwijania zamiast trzech kopii tej samej logiki.

     Stan startowy liczy się RAZ, przy pierwszym renderze tego szkicu: nowy
     szkic to nowy komponent, bo `key` w rodzicu wisi na czasie szkicu. Bez
     tego okno zamykałoby się agentowi pod ręką przy każdym odświeżeniu. */
  /* ZAWSZE ZWINIĘTE. To, co agent musi sprawdzić, stoi wyżej w liście
     „Sprawdź przed wysłaniem”. Pełny rachunek z twierdzeniami z bazy jest
     dla tego, kto chce zajrzeć głębiej, więc nie zabiera wysokości. */
  return <Zwijka
    tytul="Skąd to wiem"
    podpis={ile > 0 ? `${ile} spoza bazy` : `${twierdzenia.length} z bazy`}
    domyslnieOtwarte={false}
    cicha={cicha}
  >
    <ul className="p-2 text-xs" aria-label="Twierdzenia szkicu ze źródłem">
      {twierdzenia.map((t, i) => {
        const z = ZRODLA[t.zrodlo];
        return <li key={i} className="mb-1.5 last:mb-0">
          <span className={`mr-1.5 inline-flex items-center gap-1 rounded border px-1.5 py-0.5 ${z.klasa}`}>
            <z.Ikona size={11} aria-hidden />{z.etykieta}{t.odwolanie ? ` ${t.odwolanie}` : ""}
          </span>
          <span className="text-slate-800">{t.teza}</span>
          <span className={`ml-1.5 ${PEWNOSC[t.pewnosc]}`}>· {t.pewnosc}</span>
          {/* Obniżenie mówi agentowi coś o MODELU, nie o części: model uznał
              to zdanie za mocniejsze, niż pozwala jego źródło. */}
          {t.obnizona && <span className="ml-1 text-slate-500">(pewność obniżona przez serwer)</span>}
        </li>;
      })}
    </ul>
  </Zwijka>;
}
