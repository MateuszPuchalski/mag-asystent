import React, { useState, useRef, useId } from "react";
import { dzienZKalendarza, terminyOdlozenia, opisTerminu } from "../skrzynka/terminOdlozenia";
import { dataLokalna, dzien, Przycisk } from "../ui";
import { CalendarClock } from "lucide-react";

/** Lustro `LIMIT_KROKU` i `NAJDLUZSZY_KROK_DNI` z `services/prowadzenie-klienta.ts`. */
export const LIMIT_KROKU = 200;
const NAJDLUZSZY_KROK_DNI = 60;
const DOBA_MS = 86_400_000;

/* Trzy kroki, które biuro nazwało jako najczęstsze. Wypełniają
   pole, nie zapisują: „dosłać" bez dopisku, CO dosłać, bywa za krótkie. */
const PODPOWIEDZI_KROKU = ["czekamy na zwrot", "dosłać", "czekamy na dostawcę"] as const;

/* Granice kalendarza kroku, liczone jak na serwerze. Od jutra, bo kalendarz
   daje dzień na 8:00, a dzisiejsza ósma zwykle już minęła — serwer odrzuca
   termin w przeszłości. Sufit to sześćdziesiąt dni od TERAZ, co do
   milisekundy: przed ósmą rano 8:00 ostatniego dnia leży już za sufitem,
   więc wtedy ostatnim dniem jest dzień wcześniejszy. */
function granicaKalendarza(teraz: Date) {
  const jutro = new Date(teraz);
  jutro.setDate(jutro.getDate() + 1);
  const najwczesniej = dzienZKalendarza(dataLokalna(jutro.toISOString())) ?? jutro;
  const sufit = teraz.getTime() + NAJDLUZSZY_KROK_DNI * DOBA_MS;
  const najpozniej = dzienZKalendarza(dataLokalna(new Date(sufit).toISOString())) ?? new Date(sufit);
  if (najpozniej.getTime() > sufit) najpozniej.setDate(najpozniej.getDate() - 1);
  return {
    najwczesniej, najpozniej,
    min: dataLokalna(najwczesniej.toISOString()), max: dataLokalna(najpozniej.toISOString()),
  };
}

/* FORMULARZ KROKU. Gotowy termin ZAPISUJE od razu — wpisany krok i jedno
   kliknięcie, jak przy odłożeniu rozmowy (`terminOdlozenia.ts`, dekalog
   p. 1: wybór zamiast wpisywania). Kalendarz zostaje na resztę jako czwarta
   droga i dopiero on potrzebuje osobnego „Zapisz krok". */
export function FormularzKroku({ poczatek, poczatekTermin = null, pracuje, onZapisz, onAnuluj }: {
  poczatek: string;
  /** Termin z propozycji automatu; wchodzi do kalendarza, gdy mieści się w granicach. */
  poczatekTermin?: string | null;
  pracuje: boolean;
  onZapisz: (krok: string, kiedy: Date) => void;
  onAnuluj: () => void;
}) {
  const [tekst, setTekst] = useState(poczatek);
  /* Chwila otwarcia formularza, nie każdego przerysowania: gotowe terminy
     i granice kalendarza nie mają skakać pod kursorem w trakcie pisania. */
  const [teraz] = useState(() => new Date());
  /* Dzień terminu automatu liczony w strefie przeglądarki, jak reszta
     panelu. Termin spoza granic (dziś, po terminie, za 60 dni) zostawia
     kalendarz pusty: człowiek wybiera sam, zamiast zapisać odmowę serwera. */
  const [kalendarz, setKalendarz] = useState(() => {
    if (!poczatekTermin) return "";
    const dzien = dataLokalna(poczatekTermin);
    const g0 = granicaKalendarza(teraz);
    return dzien >= g0.min && dzien <= g0.max ? dzien : "";
  });
  const pole = useRef<HTMLInputElement>(null);
  const idTerminow = useId();
  const g = granicaKalendarza(teraz);
  const krok = tekst.trim();
  const wybrany = dzienZKalendarza(kalendarz);
  const dobryDzien = wybrany !== null && wybrany.getTime() >= g.najwczesniej.getTime()
    && wybrany.getTime() <= g.najpozniej.getTime();

  return <form className="mt-3 space-y-2 border-t border-slate-100 pt-3" aria-label="Następny krok"
    onSubmit={(e) => { e.preventDefault(); if (krok && wybrany && dobryDzien && !pracuje) onZapisz(krok, wybrany); }}>
    <label className="block text-sm font-semibold text-slate-800" htmlFor="krok-sprawy">Następny krok</label>
    {/* Kursor od razu w polu: formularz otwiera się po to, żeby coś wpisać. */}
    <input id="krok-sprawy" ref={pole} autoFocus value={tekst} maxLength={LIMIT_KROKU}
      onChange={(e) => setTekst(e.target.value)} placeholder="Co ma się stać, np. czekamy na zwrot"
      className="field text-sm" />
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Podpowiedzi kroku">
      {PODPOWIEDZI_KROKU.map((p) => <button key={p} type="button"
        onClick={() => { setTekst(p); pole.current?.focus(); }}
        className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-200">
        {p}</button>)}
    </div>
    {/* Grupa nazwana tym zdaniem: czytnik ekranu mówi przy każdym przycisku,
        że on ZAPISUJE, a nie tylko wybiera datę. */}
    <p id={idTerminow} className="text-xs text-slate-600">Zapisz z terminem:</p>
    <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby={idTerminow}>
      {terminyOdlozenia(teraz).map((t) => <button key={t.etykieta} type="button"
        disabled={!krok || pracuje} onClick={() => onZapisz(krok, t.kiedy)}
        className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-1 text-xs font-bold text-slate-700 hover:bg-slate-200 disabled:opacity-50">
        <CalendarClock size={13} />{opisTerminu(t.kiedy)}
        <span className="font-normal text-slate-600">· {t.etykieta.toLowerCase()}</span>
      </button>)}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <input type="date" aria-label="Termin kroku" min={g.min} max={g.max} value={kalendarz}
        onChange={(e) => setKalendarz(e.target.value)} className="field w-auto text-sm" />
      <Przycisk type="submit" wariant="glowny" disabled={!krok || !dobryDzien || pracuje}>Zapisz krok</Przycisk>
      <Przycisk type="button" onClick={onAnuluj}>Anuluj</Przycisk>
    </div>
  </form>;
}
