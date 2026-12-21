import React, { useState, useRef, useEffect } from "react";
import type { ZrodloNumeruDosylki, DosylkaSprawy } from "../api/spoiwo";
import { Truck, Undo2 } from "lucide-react";
import { barwaTonu, Skopiuj, Przycisk } from "../ui";
import { Link } from "react-router-dom";
import { PRZEWOZNICY } from "../zwroty/Dowody";

/** Lustro `LIMIT_NUMERU` z `services/dosylka.ts` — dłuższy numer serwer odrzuca. */
const LIMIT_NUMERU = 64;

/** Źródło numeru dosyłki słowami panelu — powód przy `WierszDosylki`. */
const ZRODLO_NUMERU: Record<ZrodloNumeruDosylki, string> = {
  allegro: "numer z Allegro",
  sellasist: "numer z etykiety w Sellasist",
  recznie: "numer wpisany ręcznie",
};

/** Zamówienie Allegro skrótem — ten sam zapis co przy rozmowie (`skrzynka/Os.tsx`). */
const krotkoZamowienie = (id: string) => id.slice(0, 8);

/* JEDNA DOSYŁKA, JEDNA LINIJKA. Zdanie składa serwer, to samo co
   przy historii kolejek. Numer stoi obok z kopiowaniem, bo
   przepisany z ekranu bywa przekręcony.

   ZAMÓWIENIE I ZWROT W LINIJCE. Dosyłek w sprawie bywa kilka, a zdanie
   „Dosyłka w drodze” nie mówi, której paczki dotyczy. Ekran zwrotu prowadzi
   do tego profilu; odnośnik „zwrot” prowadzi z powrotem, bo wiązanie
   jednostronne to wiązanie, którego nie ma (`CLAUDE.md`). Dosyłka wpisana
   ręcznie, bez odmowy, zwrotu nie ma i odnośnika też nie.

   „wpisz numer” jest CICHYM odnośnikiem, nie przyciskiem. Numer ma znaleźć
   automat: w przesyłkach zamówienia w Allegro albo na etykiecie w Sellasist.
   Droga ręczna ma być pod ręką, a nie wołać przy każdej dosyłce.

   ŹRÓDŁO NUMERU STOI PRZY NUMERZE. Numer z Sellasist albo wpisany ręcznie
   może nie istnieć w Allegro, a klient widzi tylko tamten. Agent, który
   podaje numer klientowi, ma wiedzieć, skąd go ma.

   Warunku „sprawa w toku” przy numerze tu nie ma: zakończona sprawa
   przychodzi z pustą listą dosyłek (`prowadzenie-klienta.ts`). */
export function WierszDosylki({ dosylka: x, przewoznicy, pracuje, onZapisz }: {
  dosylka: DosylkaSprawy;
  przewoznicy: string[];
  pracuje: boolean;
  onZapisz: (waybill: string, przewoznik: string, gotowe: () => void) => void;
}) {
  const [forma, setForma] = useState(false);
  /* Fokus wraca na odnośnik po zamknięciu — powód przy formularzu kroku. */
  const otwiera = useRef<HTMLButtonElement>(null);
  const bylaForma = useRef(false);
  useEffect(() => {
    if (bylaForma.current && !forma) otwiera.current?.focus();
    bylaForma.current = forma;
  }, [forma]);
  const krotko = krotkoZamowienie(x.zamowienie);
  /* Nazwa przycisku niesie zamówienie: przy dwóch dosyłkach czytnik ekranu
     mówił dwa razy samo „wpisz numer”, bez znaku, przy której paczce. */
  const czynnosc = x.waybill ? "popraw numer" : "wpisz numer";

  return <li>
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      <Truck size={14} aria-hidden="true" className="shrink-0 text-slate-500" />
      <span className={`font-semibold ${barwaTonu(x.ton)}`}>{x.opis}</span>
      <span className="text-xs text-slate-600" title={x.zamowienie}>zamówienie {krotko}…</span>
      {x.zwrotId !== null && <Link to={`/obsluga/zwroty/${x.zwrotId}`} aria-label={`zwrot zamówienia ${krotko}`}
        className="inline-flex items-center gap-1 text-xs text-slate-600 underline underline-offset-2 hover:text-slate-900">
        <Undo2 size={12} aria-hidden="true" />zwrot</Link>}
      {x.waybill && <span className="inline-flex items-center gap-0.5 font-mono text-xs text-slate-700">
        {x.waybill}<Skopiuj tekst={x.waybill} tytul="Kopiuj numer dosyłki" /></span>}
      {x.waybill && x.zrodlo && <span className="text-xs text-slate-600">{ZRODLO_NUMERU[x.zrodlo]}</span>}
      {!forma && <button ref={otwiera} type="button" disabled={pracuje} onClick={() => setForma(true)}
        aria-label={`${czynnosc} dosyłki zamówienia ${krotko}`}
        className="text-xs text-slate-600 underline underline-offset-2 hover:text-slate-900 disabled:opacity-50">
        {czynnosc}</button>}
    </div>
    {forma && <FormularzNumeru dosylka={x} przewoznicy={przewoznicy} pracuje={pracuje}
      onAnuluj={() => setForma(false)}
      onZapisz={(waybill, przewoznik) => onZapisz(waybill, przewoznik, () => setForma(false))} />}
  </li>;
}

/** `UNKNOWN` z Allegro nie nazywa przewoźnika — śledzenie nie ma pod czym szukać. */
const NIEZNANY_PRZEWOZNIK = "UNKNOWN";
/** Identyfikator Allegro dla przewoźnika spoza listy; takiej dosyłki serwer nie śledzi. */
const INNY_PRZEWOZNIK = "OTHER";
const znanyPrzewoznik = (p: string | null | undefined): p is string =>
  Boolean(p) && p !== NIEZNANY_PRZEWOZNIK;

/* NUMER Z SELLASIST. Przewoźnik ma gotowy wybór: dosyłka jedzie prawie
   zawsze tym samym przewoźnikiem co pierwsza paczka zamówienia, więc zwykle
   zostaje sam numer do wklejenia. Lista to przewoźnicy znani z naszej bazy —
   pole tekstowe dałoby literówkę w identyfikatorze, której śledzenie nigdy
   by nie znalazło (dekalog p. 6).

   BEZ ZNANEGO PRZEWOŹNIKA LISTA ZACZYNA OD PUSTEGO WYBORU, żeby zapis nie
   przeszedł z przewoźnikiem, którego nikt nie wybrał. „inny” stoi zawsze:
   przewoźnik spoza Allegro to prawdziwa odpowiedź, nie brak odpowiedzi. */
function FormularzNumeru({ dosylka: x, przewoznicy, pracuje, onZapisz, onAnuluj }: {
  dosylka: DosylkaSprawy;
  przewoznicy: string[];
  pracuje: boolean;
  onZapisz: (waybill: string, przewoznik: string) => void;
  onAnuluj: () => void;
}) {
  const domyslny = [x.przewoznik, x.przewoznikZamowienia].find(znanyPrzewoznik) ?? "";
  /* Przewoźnik dosyłki i pierwszej paczki stoją na liście także wtedy, gdy
     baza ich nie zna — inaczej lista po cichu podmieniłaby domyślny wybór. */
  const opcje = [...new Set([x.przewoznik, x.przewoznikZamowienia, ...przewoznicy, INNY_PRZEWOZNIK]
    .filter(znanyPrzewoznik))];
  const [waybill, setWaybill] = useState(x.waybill ?? "");
  const [przewoznik, setPrzewoznik] = useState(domyslny);
  const gotowy = waybill.trim() !== "" && przewoznik !== "" && !pracuje;

  return <form className="mt-2 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-2"
    aria-label={x.waybill ? "Popraw numer dosyłki" : "Wpisz numer dosyłki"}
    onSubmit={(e) => { e.preventDefault(); if (gotowy) onZapisz(waybill.trim(), przewoznik); }}>
    <label className="text-xs font-semibold text-slate-700">Numer dosyłki
      {/* Kursor od razu w polu: formularz otwiera się po to, żeby wkleić numer. */}
      <input autoFocus required value={waybill} maxLength={LIMIT_NUMERU} placeholder="z Sellasist"
        onChange={(e) => setWaybill(e.target.value)} className="field mt-1 w-56 font-mono text-sm" />
    </label>
    <label className="text-xs font-semibold text-slate-700">Przewoźnik
      <select value={przewoznik} onChange={(e) => setPrzewoznik(e.target.value)} className="field mt-1 w-auto text-sm">
        {domyslny === "" && <option value="">— wybierz przewoźnika —</option>}
        {opcje.map((p) => <option key={p} value={p}>
          {p === INNY_PRZEWOZNIK ? "inny (nie śledzimy)" : PRZEWOZNICY[p] ?? p}</option>)}
      </select>
    </label>
    <Przycisk type="submit" wariant="glowny" disabled={!gotowy}>Zapisz</Przycisk>
    <Przycisk type="button" onClick={onAnuluj}>Anuluj</Przycisk>
  </form>;
}
