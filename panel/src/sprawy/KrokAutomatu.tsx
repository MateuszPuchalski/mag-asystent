import React from "react";
import { Link } from "react-router-dom";
import { Bot, ExternalLink } from "lucide-react";
import type { KrokAutomatu, RodzajKrokuAutomatu } from "../api/typy";
import { Przycisk, termin } from "../ui";

/* ── NASTĘPNY KROK AUTOMATU W CIENIU ─────────────────────────────────────────
   Automat mówi, jaki krok sprawy klienta postawiłby teraz. W trybie cienia
   niczego nie zapisuje: „Weź ten krok” tylko wypełnia formularz kroku,
   a zapisuje człowiek swoim przyciskiem. Zakończenia automat nie klika
   nigdy, bo kończy zawsze człowiek (S6 w `docs/obsluga-klienta-calosc.md`).

   Barwa nie jest bursztynowa: bursztyn znaczy akcję główną i uwagę, a
   propozycja nigdzie nie idzie sama. Stoi w ramce jak „Automat napisałby
   teraz” w reklamacji, żeby ręka poznała ten sam kształt. */

/** Rodzaj kroku słowem — wspólny dla profilu i Analizy. */
export const RODZAJ_KROKU: Record<RodzajKrokuAutomatu, string> = {
  odpowiedz: "Odpowiedź klientowi",
  werdykt: "Werdykt reklamacji",
  paczka_klienta: "Paczka od klienta",
  zwrot: "Zwrot",
  dosylka: "Dosyłka",
  serwis: "Serwis",
  zakoncz: "Zakończenie sprawy",
  brak: "Nic do zrobienia",
};

/* Ścieżka panelu idzie przez router, adres zewnętrzny w nowej karcie —
   tak samo jak sygnały na profilu. */
function Otworz({ link }: { link: string }) {
  const klasa = "inline-flex items-center gap-1 text-xs font-semibold text-slate-700 underline underline-offset-2 hover:text-slate-900";
  return link.startsWith("/")
    ? <Link to={link} className={klasa}>Otwórz</Link>
    : <a href={link} target="_blank" rel="noreferrer" className={klasa}>Otwórz<ExternalLink size={11} aria-hidden="true" /></a>;
}

export function PropozycjaKroku({ krok, onWez, pracuje }: {
  krok: KrokAutomatu;
  /** Wypełnia formularz kroku. Brak = karta nie ma gdzie go wpisać. */
  onWez?: () => void;
  pracuje: boolean;
}) {
  /* „Brak” to jedno zdanie bez ramki i bez przycisku: nie ma czego wziąć,
     a ramka przy każdym kliencie uczyłaby ją pomijać (dekalog p. 5). */
  if (krok.rodzaj === "brak") {
    return <p className="mt-2 flex items-center gap-1.5 text-sm text-slate-600">
      <Bot size={14} aria-hidden="true" className="shrink-0 text-slate-500" />Automat: nic do zrobienia</p>;
  }
  const konczy = krok.rodzaj === "zakoncz";
  return <section aria-label="Propozycja automatu"
    className="mt-2 flex flex-col gap-1.5 rounded-lg border border-slate-200 px-3 py-2">
    <p className="flex flex-wrap items-baseline gap-x-1.5 text-sm text-slate-800">
      <Bot size={14} aria-hidden="true" className="shrink-0 self-center text-slate-500" />
      <b>{konczy ? "Automat proponuje zakończyć sprawę" : "Automat proponuje"}:</b>
      <span>{krok.opis}</span>
      {krok.termin && <span className="whitespace-nowrap tabular-nums">· do {termin(krok.termin)}</span>}
    </p>
    <p className="text-xs text-slate-600">{krok.powod}</p>
    {/* Przy zakończeniu przycisku nie ma: kończy człowiek istniejącym
        „Zakończ sprawę”, który wtedy staje się akcją główną karty. */}
    {(krok.link || (!konczy && onWez)) && <div className="flex flex-wrap items-center gap-3">
      {!konczy && onWez && <Przycisk disabled={pracuje} onClick={onWez}>Weź ten krok</Przycisk>}
      {krok.link && <Otworz link={krok.link} />}
    </div>}
    {konczy && <p className="text-xs text-slate-600">Kończysz Ty, przyciskiem „Zakończ sprawę”.</p>}
  </section>;
}
