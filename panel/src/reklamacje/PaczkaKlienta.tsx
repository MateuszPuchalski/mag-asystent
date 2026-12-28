import React, { useEffect, useId, useState } from "react";
import { AlertTriangle, Clock } from "lucide-react";
import type { DokadPaczki, PaczkaKlienta as Paczka } from "../api/typy";
import { czas, dataCyfrowa, dniSlowo, dzien, Skopiuj } from "../ui";

/* ── KARTA „PACZKA OD KLIENTA” ───────────────────────────────────────────────
   Odpowiada na jedno pytanie: czy klient w ogóle nadał towar, który miał
   odesłać. Stoi pod decyzją, bo odesłanie uzgadnia się przy werdykcie.

   AGENT PIERWSZY, CZŁOWIEK DO WYJĄTKÓW. Numer nadania wyławia serwer
   z wiadomości klienta i sam pyta przewoźnika o stan. Człowiek wskazuje
   tylko, dokąd paczka jedzie. Numer wpisuje ręcznie wtedy, gdy automat
   go nie znalazł albo nie rozpoznał przewoźnika.

   KARTA NIC NIE WYSYŁA SAMA. Każdy zapis to jawne kliknięcie, a otwarcie
   sprawy liczy zero zapisów (`ekrany/Reklamacje.test.tsx`).

   BRAK DANYCH TO KRESKA. Nieznana liczba dni bez numeru mówi „—”, a nie
   „0 dni”, bo zero czytałoby się jako „dopiero co uzgodnione”.          */

export const DOKAD: Record<DokadPaczki, { przycisk: string; zdanie: string }> = {
  do_nas: { przycisk: "do nas", zdanie: "Klient odsyła towar do nas" },
  serwis: { przycisk: "do serwisu", zdanie: "Klient odsyła towar do serwisu" },
  producent: { przycisk: "do producenta", zdanie: "Klient odsyła towar do producenta" },
};
const KOLEJNOSC: DokadPaczki[] = ["do_nas", "serwis", "producent"];

/* `carrierId` Allegro, które umiemy śledzić. OTHER stoi na końcu, bo to
   wyjście awaryjne: numer zostaje zapisany, ale stanu nikt nie sprawdzi. */
export const PRZEWOZNICY_PACZKI: Array<[string, string]> = [
  ["INPOST", "InPost"],
  ["DPD", "DPD"],
  ["DHL", "DHL"],
  ["POCZTA_POLSKA", "Poczta Polska"],
  ["ORLEN", "Orlen Paczka"],
  ["UPS", "UPS"],
  ["ALLEGRO", "Allegro"],
  ["DB_SCHENKER", "DB Schenker"],
  ["SUUS", "Suus"],
  ["DPD_SK", "DPD Słowacja"],
  ["OTHER", "Inny — nie śledzimy"],
];
const NAZWA_PRZEWOZNIKA = Object.fromEntries(PRZEWOZNICY_PACZKI) as Record<string, string>;

/** Od ilu dni bez numeru karta mówi tonem uwagi. */
export const PROG_DNI_BEZ_NUMERU = 5;

type Ranga = "ok" | "zle" | "nic";

/** Stan śledzenia słowem. Nieznany kod pokazuje się surowy, jak na drodze sprawy. */
export function stanPaczki(p: Paczka): { slowo: string; ranga: Ranga } {
  if (p.przewoznik === "OTHER") return { slowo: "Nie śledzimy — przewoźnik spoza listy", ranga: "nic" };
  switch (p.status) {
    case null: return { slowo: "Jeszcze nie sprawdzona", ranga: "nic" };
    case "DELIVERED":
      return { slowo: p.dostarczonoAt ? `Doręczona ${dzien(p.dostarczonoAt)}` : "Doręczona", ranga: "ok" };
    case "IN_TRANSIT": return { slowo: "W drodze", ranga: "nic" };
    case "NOTICE_LEFT": return { slowo: "Awizo", ranga: "nic" };
    case "PENDING": return { slowo: "Czeka na nadanie", ranga: "nic" };
    case "RELEASED_FOR_DELIVERY": return { slowo: "Wydana do doręczenia", ranga: "nic" };
    case "AVAILABLE_FOR_PICKUP": return { slowo: "Czeka do odbioru", ranga: "nic" };
    case "ISSUE": return { slowo: "Problem z przesyłką", ranga: "zle" };
    case "RETURNED": return { slowo: "Wraca do nadawcy", ranga: "zle" };
    default: return { slowo: `Przewoźnik mówi: ${p.status}`, ranga: "nic" };
  }
}

const PISMO_RANGI: Record<Ranga, string> = {
  ok: "text-ranga-ok", zle: "text-ranga-zle", nic: "text-slate-900",
};

/** Trzy przyciski „dokąd” — ten sam rząd przy pierwszym wyborze i przy zmianie. */
function Dokad({ trwa, obecny, onWybierz }: {
  trwa: boolean; obecny?: DokadPaczki; onWybierz: (d: DokadPaczki) => void;
}) {
  const id = useId();
  return <div role="group" aria-labelledby={id} className="flex flex-wrap items-center gap-2">
    <span id={id} className="text-sm font-semibold text-slate-700">Klient odsyła:</span>
    {KOLEJNOSC.filter((d) => d !== obecny).map((d) =>
      <button key={d} type="button" disabled={trwa} onClick={() => onWybierz(d)}
        className="btn-secondary h-10">{DOKAD[d].przycisk}</button>)}
  </div>;
}

/** Lista przewoźników bez wartości domyślnej — zły domyślny śledziłby nie tę paczkę. */
function WyborPrzewoznika({ wartosc, onZmien }: { wartosc: string; onZmien: (v: string) => void }) {
  return <label className="flex flex-col gap-1 text-sm text-slate-600">
    Przewoźnik
    <select className="field h-10 py-0 text-sm text-wertis-ink" value={wartosc}
      onChange={(e) => onZmien(e.target.value)}>
      <option value="" disabled>Wybierz przewoźnika</option>
      {PRZEWOZNICY_PACZKI.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
    </select>
  </label>;
}

export function PaczkaKlienta({ paczka, trwa, blad, onDokad, onNumer }: {
  /** `undefined` = starszy serwer: karty wtedy nie ma wcale. */
  paczka: Paczka | null | undefined;
  trwa: boolean;
  /** Zdanie z serwera: konflikt wersji, odmowa, brak połączenia. */
  blad: string;
  onDokad: (d: DokadPaczki) => void;
  /** `gotowe` zamyka formularz dopiero po udanym zapisie — błąd zostawia wpis. */
  onNumer: (v: { waybill: string; przewoznik: string }, gotowe: () => void) => void;
}) {
  const tytul = useId();
  const [zmianaDokad, setZmianaDokad] = useState(false);
  const [wpis, setWpis] = useState(false);
  const [numer, setNumer] = useState("");
  const [przewoznik, setPrzewoznik] = useState("");

  /* Po zapisie z serwera formularz wraca do spoczynku. Bez tego „Zmień”
     zostawałoby otwarte nad nowym celem paczki. */
  useEffect(() => { setZmianaDokad(false); }, [paczka?.dokad]);

  if (paczka === undefined) return null;

  const otworzWpis = (start: string) => { setNumer(start); setPrzewoznik(""); setWpis(true); };
  const zapiszNumer = (waybill: string) =>
    onNumer({ waybill: waybill.trim(), przewoznik }, () => setWpis(false));

  const ramka = (tresc: React.ReactNode) =>
    <section aria-labelledby={tytul} className="card flex flex-col gap-2.5 px-5 py-4">
      <h2 id={tytul} className="text-naglowek font-bold">Paczka od klienta</h2>
      {tresc}
      {blad && <p className="text-sm font-semibold text-ranga-zle">{blad}</p>}
    </section>;

  /* ── Nic nie uzgodniono: jeden wiersz, cele dopiero na żądanie ──────────
     Większość spraw nie ma paczki od klienta, a pełna karta spychała produkt
     pod krawędź ekranu laptopa. */
  if (paczka === null && !zmianaDokad) {
    return <section aria-labelledby={tytul} className="card flex flex-col gap-2 px-5 py-4">
      <div className="flex items-center justify-between gap-3">
        <h2 id={tytul} className="text-naglowek font-bold">Paczka od klienta</h2>
        <button type="button" onClick={() => setZmianaDokad(true)}
          className="h-9 flex-none rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-900 hover:bg-slate-50">
          Klient odsyła…</button>
      </div>
      {blad && <p className="text-sm font-semibold text-ranga-zle">{blad}</p>}
    </section>;
  }
  if (paczka === null) {
    return ramka(<>
      <p className="text-sm text-slate-600">
        Wskaż, dokąd jedzie towar. Numer nadania znajdę w wiadomościach klienta.</p>
      <Dokad trwa={trwa} onWybierz={onDokad} />
      <button type="button" onClick={() => setZmianaDokad(false)}
        className="btn-secondary h-10 self-start">Anuluj</button>
    </>);
  }

  /* Formularz ręcznego numeru: numer i przewoźnik razem, bo jeden bez drugiego
     nie da się śledzić. Przycisk martwy, dopóki brakuje któregoś. */
  const formularzNumeru = (zNumerem: boolean) => {
    const waybill = zNumerem ? numer : (paczka.waybill ?? "");
    const gotowe = waybill.trim() !== "" && przewoznik !== "";
    return <div className="flex flex-col gap-2 rounded-lg border border-slate-200 px-3 py-2.5">
      {zNumerem && <label className="flex flex-col gap-1 text-sm text-slate-600">
        Numer nadania
        <input className="field h-10 font-mono text-sm text-wertis-ink" value={numer} autoFocus
          onChange={(e) => setNumer(e.target.value)} />
      </label>}
      <WyborPrzewoznika wartosc={przewoznik} onZmien={setPrzewoznik} />
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={trwa || !gotowe} onClick={() => zapiszNumer(waybill)}
          className="btn-primary h-10">{trwa ? "Zapisuję…" : zNumerem ? "Zapisz numer" : "Zapisz przewoźnika"}</button>
        {zNumerem && <button type="button" disabled={trwa} onClick={() => setWpis(false)}
          className="btn-secondary h-10">Anuluj</button>}
      </div>
    </div>;
  };

  const dni = paczka.dniBezNumeru;
  const dlugo = dni !== null && dni >= PROG_DNI_BEZ_NUMERU;

  let numerSekcja: React.ReactNode;
  if (paczka.waybill === null) {
    numerSekcja = <>
      <p className={`flex items-start gap-2 text-sm ${dlugo ? "font-semibold text-ranga-uwaga" : "text-slate-700"}`}>
        {dlugo ? <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 flex-none" />
          : <Clock size={16} aria-hidden="true" className="mt-0.5 flex-none" />}
        <span>Czekamy na numer nadania — szukam go w wiadomościach klienta.
          {" "}Bez numeru od: {dni === null ? "—" : dniSlowo(dni)}</span>
      </p>
      {wpis ? formularzNumeru(true)
        : <button type="button" onClick={() => otworzWpis("")}
            className="btn-secondary h-10 self-start">Wpisz numer ręcznie</button>}
    </>;
  } else if (paczka.przewoznik === null) {
    /* Numer jest, przewoźnika nie znamy: bez niego nie ma czego śledzić.
       To jedyny moment, w którym automat czeka na człowieka. */
    numerSekcja = <>
      <p className="flex items-center gap-1.5 text-sm text-slate-700">
        Numer nadania <b className="break-all font-mono text-slate-900">{paczka.waybill}</b>
        <Skopiuj tekst={paczka.waybill} tytul="Kopiuj numer nadania" />
      </p>
      <p className="flex items-start gap-2 text-sm font-semibold text-ranga-uwaga">
        <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 flex-none" />
        Nie rozpoznałem przewoźnika. Wskaż go, a zacznę śledzić paczkę.</p>
      {formularzNumeru(false)}
    </>;
  } else {
    const stan = stanPaczki(paczka);
    numerSekcja = <>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
        <dt className="text-slate-600">Numer</dt>
        <dd className="flex items-center gap-1.5">
          <b className="break-all font-mono text-slate-900">{paczka.waybill}</b>
          <Skopiuj tekst={paczka.waybill} tytul="Kopiuj numer nadania" />
        </dd>
        <dt className="text-slate-600">Przewoźnik</dt>
        <dd>{NAZWA_PRZEWOZNIKA[paczka.przewoznik] ?? paczka.przewoznik}</dd>
        <dt className="text-slate-600">Stan</dt>
        <dd className={`font-semibold ${PISMO_RANGI[stan.ranga]}`}>{stan.slowo}</dd>
      </dl>
      <p className="text-xs text-slate-600">
        {paczka.zrodlo === "wiadomosc" ? "Numer z wiadomości klienta"
          : paczka.zrodlo === "recznie" ? "Numer wpisany ręcznie" : "Źródło numeru: —"}
        {paczka.sprawdzonoAt && ` · sprawdzono ${czas(paczka.sprawdzonoAt)}`}
        {!wpis && <>{" · "}
          <button type="button" onClick={() => otworzWpis(paczka.waybill ?? "")}
            className="min-h-6 font-semibold text-slate-700 underline underline-offset-2">Popraw numer</button>
        </>}
      </p>
      {wpis && formularzNumeru(true)}
    </>;
  }

  return ramka(<>
    <div className="flex items-start justify-between gap-3">
      <p className="text-sm">
        <b>{DOKAD[paczka.dokad].zdanie}</b><br />
        <span className="text-slate-600">od {dataCyfrowa(paczka.uzgodnionoAt)} · {paczka.uzgodnil}</span>
      </p>
      {!zmianaDokad && <button type="button" onClick={() => setZmianaDokad(true)}
        className="h-9 flex-none rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-900 hover:bg-slate-50">
        Zmień</button>}
    </div>
    {zmianaDokad && <div className="flex flex-col gap-2">
      <Dokad trwa={trwa} obecny={paczka.dokad} onWybierz={onDokad} />
      <button type="button" onClick={() => setZmianaDokad(false)}
        className="btn-secondary h-10 self-start">Zostaw bez zmian</button>
    </div>}
    <div className="flex flex-col gap-2 border-t border-slate-200 pt-2.5">{numerSekcja}</div>
  </>);
}
