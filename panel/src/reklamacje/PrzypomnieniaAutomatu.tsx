import React from "react";
import { AlertTriangle, CornerDownLeft } from "lucide-react";
import type { PrzypomnienieAutomatu, RodzajPrzypomnienia } from "../api/typy";

/* ── PRZYPOMNIENIA AUTOMATU W CIENIU ─────────────────────────────────────────
   Automat mówi, o czym przypomniałby klientowi albo biuru. W trybie cienia
   niczego nie wysyła: tekst do klienta trafia do pola odpowiedzi dopiero
   kliknięciem agenta, a wysyła go agent, po własnej poprawce.

   STOI NAD POLEM ODPOWIEDZI, bo tam agent pisze (dekalog, pkt 1 i 2).
   Prawa kolumna należy do decyzji, a przypomnienie jest wiadomością.

   WSTAWIENIE DOKLEJA, NIE ZASTĘPUJE (pkt 6). Tekst agenta w polu zostaje,
   a przypomnienie staje pod nim po pustej linii. Kiedy treść już jest
   w polu, przycisk znika, żeby drugi klik nie dokleił jej drugi raz.

   Barwa nie jest bursztynowa: bursztyn przy pisaniu znaczy „to idzie teraz
   do klienta”, a przypomnienie nigdzie nie idzie samo. Uwaga dla biura
   dostaje barwę rangi „uwaga”, jak inne zdania o terminie. */

/** Rodzaj słowem — wspólny dla ekranu sprawy i Analizy. */
export const RODZAJ_PRZYPOMNIENIA: Record<RodzajPrzypomnienia, string> = {
  dowody: "Dowody od klienta",
  nadanie: "Nadanie paczki",
  termin: "Termin",
  serwis: "Serwis",
};

/** Dokleja przypomnienie pod tekst agenta; puste pole dostaje samo przypomnienie. */
export function wstawDoOdpowiedzi(szkic: string, tresc: string): string {
  return szkic.trim() === "" ? tresc : `${szkic.trimEnd()}\n\n${tresc}`;
}

export function PrzypomnieniaAutomatu({ przypomnienia, szkic, czatAktywny, onWstaw }: {
  /** Brak pola (starszy serwer) i pusta lista rysują to samo: nic. */
  przypomnienia?: PrzypomnienieAutomatu[];
  /** Bieżąca treść pola odpowiedzi. */
  szkic: string;
  /** Przy zamkniętej rozmowie nie ma pola, więc nie ma dokąd wstawiać. */
  czatAktywny: boolean;
  onWstaw: (nowySzkic: string) => void;
}) {
  const lista = przypomnienia ?? [];
  if (lista.length === 0) return null;
  const doKlienta = czatAktywny ? lista.filter((p) => p.do === "klient") : [];
  const doBiura = lista.filter((p) => p.do === "biuro");
  if (doKlienta.length === 0 && doBiura.length === 0) return null;

  return <section aria-label="Przypomnienia automatu" className="flex flex-col gap-2 px-4 pt-3">
    {doBiura.map((p, i) => <p key={`b-${p.rodzaj}-${i}`}
      className="flex items-start gap-1.5 text-sm text-ranga-uwaga">
      <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
      <span><b>{RODZAJ_PRZYPOMNIENIA[p.rodzaj]}:</b> {p.powod}</span>
    </p>)}
    {doKlienta.map((p, i) => {
      const wPolu = p.tresc !== null && szkic.includes(p.tresc.trim());
      return <div key={`k-${p.rodzaj}-${i}`}
        className="flex flex-col gap-1.5 rounded-lg border border-slate-200 px-3 py-2">
        <p className="text-sm text-slate-700">
          <b>Automat napisałby teraz</b> · {RODZAJ_PRZYPOMNIENIA[p.rodzaj].toLowerCase()} · {p.powod}
        </p>
        {p.tresc && <p className="whitespace-pre-line text-tresc text-slate-900">{p.tresc}</p>}
        {p.tresc && (wPolu
          ? <p className="text-xs text-slate-600">Ten tekst stoi już w odpowiedzi.</p>
          : <button type="button" onClick={() => onWstaw(wstawDoOdpowiedzi(szkic, p.tresc!))}
              className="inline-flex min-h-8 items-center gap-1 self-start rounded-md border border-slate-300 px-2 text-xs font-semibold text-slate-800 hover:bg-slate-50">
              <CornerDownLeft aria-hidden="true" className="h-3.5 w-3.5" />Wstaw do odpowiedzi
            </button>)}
      </div>;
    })}
  </section>;
}
