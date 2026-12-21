import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { BrakPolaczenia, Konflikt } from "../api/klient";
import { useImportGotowych } from "../api/zdjecia";
import { useOkno } from "../nawigacja/fokus";
import { Przycisk, PrzyciskKopiuj, ile } from "../ui";
import { WSPOLBIEZNOSC, poKolei } from "./import";

/* ── PRZEBIEG WYSYŁKI ZDJĘĆ: WSPÓLNY DLA TRZECH OKIEN ──────────────────────
   Import z folderu, zdjęcia z ofert i zamiana niewyraźnych kończą się tak
   samo: lista towarów idzie do serwera w dwóch torach, agent widzi postęp,
   może zatrzymać i ponowić nieudane. Ten kawałek stoi raz, bo poprawka
   w jednej kopii zostawiałaby dwa okna ze starym zachowaniem.

   Okno daje od siebie: skąd bierze listę, jak wysyła jeden towar i jakimi
   słowami o tym mówi. */

/** Tyle przebieg musi wiedzieć o towarze; resztę zna okno. */
export interface Towar { twId: number; symbol: string; towar: string | null }

/** `dane` to to, co okno chce pokazać przy gotowym zdjęciu, np. ocena po zamianie. */
export type Wynik<D> =
  | { stan: "gotowe"; wSubiekcie: boolean; dane: D }
  | { stan: "pominiete" | "blad"; powod: string };

type Wyslij = ReturnType<typeof useImportGotowych>["wyslij"];

export const opisBledu = (e: unknown): string =>
  e instanceof BrakPolaczenia ? "Brak połączenia z serwerem. Kliknij „Ponów nieudane”, gdy wróci."
    : e instanceof Error && e.message ? e.message : "Nieznany błąd. Kliknij „Ponów nieudane”.";

export const zdjec = (n: number) => ile(n, "zdjęcie", "zdjęcia", "zdjęć");
export const towarow = (n: number) => ile(n, "towar", "towary", "towarów");

/** Tabulatory, bo wklejone do Excela same rozkładają się na kolumny. */
export const doArkusza = (naglowki: string[], wiersze: string[][]): string =>
  [naglowki, ...wiersze.map((w) => w.map((x) => x.replace(/\s+/g, " ")))].map((w) => w.join("\t")).join("\n");

export const gdzie = (wSubiekcie: boolean) => (wSubiekcie ? "kolejka do Subiekta" : "tylko WERTIS");

export function usePrzebieg<K extends Towar, D>(onZamknij: () => void,
  wyslijJeden: (k: K, wyslij: Wyslij) => Promise<Wynik<D>>) {
  const { wyslij, zakoncz } = useImportGotowych();
  const [lista, setLista] = useState<readonly K[]>([]);
  const [wyniki, setWyniki] = useState<ReadonlyMap<number, Wynik<D>>>(() => new Map());
  const [biezace, setBiezace] = useState<readonly string[]>([]);
  const [trwa, setTrwa] = useState(false);
  const [zatrzymuje, setZatrzymuje] = useState(false);
  const [pytanie, setPytanie] = useState(false);

  /* Refy, bo pętla żyje dłużej niż jeden render i czyta stan „teraz”. */
  const stop = useRef(false);
  const trwaRef = useRef(false);
  const zamknijPo = useRef(false);
  const zywy = useRef(true);
  /** Przerwanie czekania, które okno zaczęło przed importem (przerwa dla Allegro). */
  const przerwij = useRef<(() => void) | null>(null);
  const koniec = useRef(zakoncz);
  koniec.current = zakoncz;
  const zamknijRef = useRef(onZamknij);
  zamknijRef.current = onZamknij;

  /* Okno znika w trakcie (zmiana zakładki): nowych zdjęć nie zaczynamy.
     Listę odświeży koniec pętli, gdy dojdą zdjęcia już wysłane. */
  useEffect(() => {
    /* Ustawiane i tu, bo `StrictMode` odmontowuje efekt na próbę. */
    zywy.current = true;
    return () => { zywy.current = false; stop.current = true; przerwij.current?.(); };
  }, []);

  /* Zamknięcie w trakcie wysyłki pyta, zamiast gubić postęp po cichu.
     Sprawdzanie niczego nie wysyła, więc zamyka się od razu. */
  const zamknij = () => {
    if (trwaRef.current) { setPytanie(true); return; }
    onZamknij();
  };
  const okno = useOkno<HTMLDivElement>({ onZamknij: zamknij });

  async function puszczaj(doWyslania: readonly K[]) {
    stop.current = false;
    zamknijPo.current = false;
    trwaRef.current = true;
    setTrwa(true); setZatrzymuje(false); setPytanie(false);
    await poKolei(doWyslania, WSPOLBIEZNOSC, async (k) => {
      if (zywy.current) setBiezace((b) => [...b, k.symbol]);
      let w: Wynik<D>;
      try {
        w = await wyslijJeden(k, wyslij);
      } catch (e) {
        /* 409: zdjęcie już czeka albo funkcję wyłączono. Nic do naprawienia
           w pliku, więc to pominięcie, a nie błąd. */
        w = e instanceof Konflikt ? { stan: "pominiete", powod: e.message } : { stan: "blad", powod: opisBledu(e) };
      }
      if (!zywy.current) return;
      setWyniki((m) => new Map(m).set(k.twId, w));
      setBiezace((b) => b.filter((s) => s !== k.symbol));
    }, () => stop.current);
    trwaRef.current = false;
    koniec.current();
    if (!zywy.current) return;
    setTrwa(false); setZatrzymuje(false);
    if (zamknijPo.current) zamknijRef.current();
  }

  const zatrzymaj = (iZamknij = false) => {
    stop.current = true;
    zamknijPo.current = iZamknij;
    przerwij.current?.();
    setZatrzymuje(true);
    setPytanie(false);
  };

  const wStanie = (stan: Wynik<D>["stan"]) => lista.filter((k) => wyniki.get(k.twId)?.stan === stan);
  return {
    lista, wyniki, biezace, trwa, zatrzymuje, setZatrzymuje, pytanie, setPytanie,
    stop, zywy, przerwij, zamknij, okno, zatrzymaj, onZamknij,
    /** Pierwsza wysyłka: lista zostaje w oknie jako mianownik postępu. */
    zacznij: (l: readonly K[]) => { setLista(l); void puszczaj(l); },
    /** Druga i następne: tylko nieudane i niewysłane, na tle tej samej listy. */
    ponow: (l: readonly K[]) => void puszczaj(l),
    wyczysc: () => { setLista([]); setWyniki(new Map()); },
    poWysylce: wyniki.size > 0 && !trwa,
    /* Kolejność listy, nie kolejność zakończenia: przy dwóch torach ta druga
       skakałaby i trudniej byłoby porównać ją ze źródłem. */
    gotowe: lista.flatMap((k) => {
      const w = wyniki.get(k.twId);
      return w?.stan === "gotowe" ? [{ k, wSubiekcie: w.wSubiekcie, dane: w.dane }] : [];
    }),
    pominiete: wStanie("pominiete"),
    bledy: wStanie("blad"),
    niewyslane: lista.filter((k) => !wyniki.has(k.twId)),
  };
}

export type Przebieg<K extends Towar, D> = ReturnType<typeof usePrzebieg<K, D>>;

/** Rozwijana lista nazw: liczba zawsze widoczna, nazwy dopiero na żądanie (punkt 2). */
export function Nazwy({ nazwy }: { nazwy: string[] }) {
  if (nazwy.length === 0) return null;
  return <details className="mt-1 text-sm text-slate-700">
    <summary className="cursor-pointer text-slate-600">Pokaż nazwy</summary>
    <ul className="mt-1 max-h-40 overflow-y-auto font-mono">
      {nazwy.map((n) => <li key={n}>{n}</li>)}</ul>
  </details>;
}

export function Wiersz({ etykieta, liczba, children }: { etykieta: string; liczba: number; children?: React.ReactNode }) {
  return <li className="py-1.5">
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <span className="text-slate-700">{etykieta}</span>
      <span className="font-semibold tabular-nums text-slate-900">{liczba}</span>
    </div>
    {children}
  </li>;
}

export function PasekPostepu({ etykieta, z, wszystkich }: { etykieta: string; z: number; wszystkich: number }) {
  return <div role="progressbar" aria-label={etykieta} aria-valuemin={0} aria-valuemax={wszystkich}
    aria-valuenow={z} aria-valuetext={`${z} z ${wszystkich}`} className="h-2 overflow-hidden rounded bg-slate-200">
    <div className="h-full bg-slate-700" style={{ width: `${wszystkich ? Math.round((z / wszystkich) * 100) : 0}%` }} />
  </div>;
}

/** Kolumna tabeli gotowych zdjęć. Symbol, Towar i Gdzie dokłada sama tabela. */
export interface Kolumna<K, D> { naglowek: string; klasa?: string; komorka: (k: K, dane: D) => React.ReactNode }

/** Postęp, a po wysyłce wynik: co poszło, co pominięto i co nie przeszło. */
export function StanPrzebiegu<K extends Towar, D>({ p, postep, zrobiono, gotowe, kolumny, arkusz, zrodlo, recznie, children }: {
  p: Przebieg<K, D>;
  postep: string;
  /** Czasownik zdania z wynikiem: „Dodano” albo „Zamieniono”. */
  zrobiono: string;
  /** Tytuł listy gotowych, np. „Dodane zdjęcia”. */
  gotowe: string;
  kolumny: Array<Kolumna<K, D>>;
  arkusz: string;
  /** Skąd zdjęcie, w nawiasie przy błędzie. */
  zrodlo: (k: K) => string;
  /** Co zrobić z tym, co dalej nie przechodzi. */
  recznie: string;
  /** Uwaga okna pod zdaniem z wynikiem. */
  children?: React.ReactNode;
}) {
  const zrobione = p.wyniki.size;
  const powod = (k: K) => { const w = p.wyniki.get(k.twId); return w && w.stan !== "gotowe" ? w.powod : ""; };
  return <div className="flex flex-col gap-3">
    <PasekPostepu etykieta={postep} z={zrobione} wszystkich={p.lista.length} />
    <p className="text-sm font-semibold text-slate-900">{zrobione} z {p.lista.length}
      {p.trwa && p.biezace.length > 0 && <span className="font-normal text-slate-700">
        {" · "}teraz <span className="font-mono">{p.biezace.join(", ")}</span></span>}</p>
    {p.zatrzymuje && p.trwa && <p role="status" className="text-sm text-slate-700">
      Kończę bieżące zdjęcia, nowych nie zaczynam…</p>}
    {p.poWysylce && <p role="status" className="text-sm text-slate-800">
      {zrobiono} {p.gotowe.length}, pominięto {p.pominiete.length}, błędy {p.bledy.length}
      {p.niewyslane.length > 0 ? `, nie wysłano ${p.niewyslane.length}` : ""}.
      {p.gotowe.some((g) => !g.wSubiekcie) ? " Ta instalacja nie wysyła zdjęć do Subiekta, więc zostały w WERTIS." : ""}</p>}
    {p.poWysylce && children}
    {p.gotowe.length > 0 && <details open className="text-sm text-slate-700">
      {/* Rozwinięte od razu: to odpowiedź na pytanie „co poszło do której kartoteki”. */}
      <summary className="cursor-pointer text-slate-600">{gotowe}: {p.gotowe.length}</summary>
      <div className="mt-1 flex justify-end">
        <PrzyciskKopiuj tekst={arkusz}>Kopiuj listę do arkusza</PrzyciskKopiuj>
      </div>
      <div className="mt-1 max-h-64 overflow-y-auto">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 bg-white text-slate-600">
            <tr>
              {["Symbol", "Towar", ...kolumny.map((x) => x.naglowek)].map((n) =>
                <th key={n} scope="col" className="py-1 pr-2 font-semibold">{n}</th>)}
              <th scope="col" className="py-1 font-semibold">Gdzie</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {p.gotowe.map(({ k, wSubiekcie, dane }) => <tr key={k.twId}>
              <td className="py-1 pr-2 font-mono whitespace-nowrap">{k.symbol}</td>
              <td className="py-1 pr-2 text-slate-900">{k.towar ?? "—"}</td>
              {kolumny.map((x) => <td key={x.naglowek} className={`py-1 pr-2 text-slate-700 ${x.klasa ?? ""}`}>
                {x.komorka(k, dane)}</td>)}
              <td className="py-1 whitespace-nowrap text-slate-700">{gdzie(wSubiekcie)}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
    </details>}
    {p.pominiete.length > 0 && <details className="text-sm text-slate-700">
      <summary className="cursor-pointer text-slate-600">Pominięte: {p.pominiete.length}</summary>
      <ul className="mt-1 max-h-40 overflow-y-auto">
        {p.pominiete.map((k) => <li key={k.twId}><span className="font-mono">{k.symbol}</span> — {powod(k)}</li>)}
      </ul></details>}
    {p.bledy.length > 0 && <div>
      <p className="text-sm font-semibold text-red-700">Błędy: {p.bledy.length}</p>
      <ul className="mt-1 max-h-48 overflow-y-auto text-sm text-slate-800">
        {p.bledy.map((k) => <li key={k.twId} className="py-0.5">
          <span className="font-mono">{k.symbol}</span> ({zrodlo(k)}) — {powod(k)}</li>)}
      </ul>
      {!p.trwa && <p className="mt-1 text-sm text-slate-600">{recznie}</p>}
    </div>}
  </div>;
}

export function PrzyciskZatrzymaj({ zatrzymuje, zatrzymaj }: { zatrzymuje: boolean; zatrzymaj: () => void }) {
  return <Przycisk onClick={() => zatrzymaj()} disabled={zatrzymuje}>
    {zatrzymuje ? "Zatrzymuję…" : "Zatrzymaj"}</Przycisk>;
}

/** Główny przycisk od startu wysyłki: zatrzymaj, potem dokończ albo ponów, na końcu zamknij. */
export function PrzyciskPrzebiegu<K extends Towar, D>({ p }: { p: Przebieg<K, D> }) {
  if (p.trwa) return <PrzyciskZatrzymaj zatrzymuje={p.zatrzymuje} zatrzymaj={p.zatrzymaj} />;
  const doPonowienia = [...p.bledy, ...p.niewyslane];
  if (doPonowienia.length === 0) return <Przycisk wariant="glowny" onClick={p.onZamknij}>Zamknij</Przycisk>;
  return <Przycisk wariant="glowny" onClick={() => p.ponow(doPonowienia)}>
    {p.niewyslane.length ? `Dokończ: ${zdjec(doPonowienia.length)}` : `Ponów nieudane (${p.bledy.length})`}</Przycisk>;
}

/** Rama okna: tytuł, treść, pytanie przy zamykaniu w trakcie i przyciski na dole. */
export function OknoPrzebiegu<K extends Towar, D>({ p, id, tytul, etykietaZamknij, szerokosc, pytanie, stopka, children }: {
  p: Przebieg<K, D>;
  id: string;
  tytul: string;
  etykietaZamknij: string;
  /** Klasa szerokości wpisana w całości, żeby Tailwind ją znalazł. */
  szerokosc: string;
  /** Słowa pytania: „Import trwa”, „Zatrzymać go i zamknąć okno?”, „Importuj dalej”. */
  pytanie: { trwa: string; zatrzymac: string; dalej: string };
  /** `null`, gdy w tym kroku nie ma czego kliknąć: pasek przycisków wtedy znika. */
  stopka: React.ReactNode;
  children: React.ReactNode;
}) {
  const { okno } = p;
  return <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={p.zamknij}>
    <div role="dialog" {...okno} aria-labelledby={id} onClick={(e) => e.stopPropagation()}
      className={`card flex max-h-full w-full ${szerokosc} flex-col`}>
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 px-5 py-3">
        <h2 id={id} className="text-naglowek font-bold text-slate-900">{tytul}</h2>
        <button type="button" onClick={p.zamknij} aria-label={etykietaZamknij}
          className="grid h-10 w-10 place-items-center rounded-lg text-slate-600 hover:bg-slate-100">
          <X size={18} aria-hidden="true" /></button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
      {p.pytanie && <div role="alert" className="shrink-0 border-t border-amber-300 bg-amber-50 px-5 py-3">
        <p className="text-sm text-amber-900">{pytanie.trwa}: {p.wyniki.size} z {p.lista.length}. {pytanie.zatrzymac} Wysłane
          zdjęcia zostaną.</p>
        <div className="mt-2 flex justify-end gap-2">
          <Przycisk onClick={() => p.setPytanie(false)} autoFocus>{pytanie.dalej}</Przycisk>
          <Przycisk onClick={() => p.zatrzymaj(true)}>Zatrzymaj i zamknij</Przycisk>
        </div>
      </div>}
      {stopka && <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-slate-200 px-5 py-3">{stopka}</footer>}
    </div>
  </div>;
}
