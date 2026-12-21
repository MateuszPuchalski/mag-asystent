import React, { useState, useEffect, useRef } from "react";
import { dzienMiesiac, Blad, Przycisk, Skopiuj } from "../ui";
import {
  type Pomylka, type OsobaPomylki, useZmienPomylke, useZakonczPomylke, useWznowPomylke,
  useUsunPomylke, useOsobyPomylek, usePozycjePomylki, type ZmianaPomylki,
  pomylkaZKonfliktu,
} from "../api/pomylki";
import { etykietaKodu } from "../zwroty/Pieniadze";
import { UserPlus, Trash2 } from "lucide-react";
import { Konflikt } from "../api/klient";
import { dzisiaj } from "./miesiac";
import { Link } from "react-router-dom";

/** Fakt z kolejki dostaje dopisek, żeby agent wiedział, czemu nie da się go zmienić. */
function Fakt({ tekst, zKolejki }: { tekst: string | null; zKolejki: boolean }) {
  return <span className="whitespace-nowrap">{tekst ?? <span className="text-slate-600">—</span>}
    {zKolejki && tekst && <span className="block text-podpis text-slate-600">z Allegro</span>}</span>;
}

const NOWY_TOWAR: Record<"tak" | "nie", string> = { tak: "wysłany", nie: "nie wysyłamy" };
const opisPowrotu = (w: string | null) => (w === null ? null : w === "nie_wraca" ? "nie wraca" : dzienMiesiac(w));
const opisOdmowy = (o: Pomylka["odmowa"]) =>
  (o.wartosc === "tak" ? (o.kod ? etykietaKodu(o.kod) : "zgłoszona") : o.wartosc === "nie_trzeba" ? "nie trzeba" : null);

/** Przycisk wyboru: ten sam kształt dla pozycji, imion i faktów. */
function Wybor({ wybrany, winny = false, onClick, disabled, title, children }: {
  wybrany: boolean; winny?: boolean; onClick: () => void; disabled?: boolean; title?: string;
  children: React.ReactNode;
}) {
  const ton = winny ? "bg-red-700 text-white hover:bg-red-800"
    : wybrany ? "bg-wertis-ink text-white" : "bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50";
  return <button type="button" aria-pressed={wybrany} disabled={disabled} title={title} onClick={onClick}
    className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold disabled:opacity-50 ${ton}`}>
    {children}</button>;
}

/** Pole, które zapisuje przy wyjściu albo Enterze — tylko gdy treść się zmieniła. */
function PoleZapisu({ id, etykieta, wartosc, podpowiedz, onZapisz }: {
  id: string; etykieta: string; wartosc: string | null; podpowiedz?: string | null;
  onZapisz: (v: string | null) => void;
}) {
  const [tekst, setTekst] = useState(wartosc ?? "");
  useEffect(() => { setTekst(wartosc ?? ""); }, [wartosc]);
  const zapisz = () => {
    const czysty = tekst.trim();
    if (czysty !== (wartosc ?? "")) onZapisz(czysty === "" ? null : czysty);
  };
  return <div className="min-w-0">
    <label htmlFor={id} className="mb-1 block text-xs font-semibold text-slate-700">{etykieta}</label>
    <input id={id} className="field text-sm" value={tekst} maxLength={200}
      placeholder={podpowiedz ?? ""} onChange={(e) => setTekst(e.target.value)} onBlur={zapisz}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); zapisz(); } }} />
    {/* Podpowiedź z komentarza klienta w zwrocie: jedno kliknięcie zamiast
        przepisywania. Znika, gdy pole już coś ma. */}
    {podpowiedz && !tekst && <button type="button" onClick={() => { setTekst(podpowiedz); onZapisz(podpowiedz); }}
      className="mt-1 text-xs font-semibold text-sky-700 underline underline-offset-2">
      Wpisz z komentarza klienta: „{podpowiedz}”</button>}
  </div>;
}

type Rola = "zbieral" | "pakowal";

const POLA_ROLI = {
  zbieral: { id: "zbieralUserId", nazwa: "zbieralNazwa", wina: "winaZbierajacego" },
  pakowal: { id: "pakowalUserId", nazwa: "pakowalNazwa", wina: "winaPakujacego" },
} as const;

/** Ta sama osoba: po koncie, a bez konta po imieniu bez wielkości liter — tak liczy serwer. */
const taSama = (a: OsobaPomylki, b: OsobaPomylki) =>
  a.userId !== null || b.userId !== null ? a.userId === b.userId : a.nazwa.toLowerCase() === b.nazwa.toLowerCase();

/* Osoba bez konta w systemie, np. sezonowa. Pole otwiera się na klik, bo
   zwykle wystarcza lista, a stale otwarte pole kusi, żeby wpisać kogoś, kto
   na liście już stoi. */
function InnaOsoba({ etykieta, onDodaj }: { etykieta: string; onDodaj: (nazwa: string) => void }) {
  const [otwarte, setOtwarte] = useState(false);
  const [tekst, setTekst] = useState("");
  const dodaj = () => {
    const czysty = tekst.trim();
    if (!czysty) return;
    onDodaj(czysty);
    setTekst("");
    setOtwarte(false);
  };
  if (!otwarte) {
    return <Wybor wybrany={false} onClick={() => setOtwarte(true)} title={`${etykieta}: osoba spoza listy`}>
      <UserPlus size={14} aria-hidden="true" />inna osoba</Wybor>;
  }
  return <span className="inline-flex items-center gap-2">
    <input className="field w-44 text-sm" value={tekst} maxLength={60} autoFocus
      aria-label={`${etykieta}: imię osoby spoza listy`} placeholder="Imię i nazwisko"
      onChange={(e) => setTekst(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") { e.preventDefault(); dodaj(); }
        if (e.key === "Escape") setOtwarte(false);
      }} />
    <Wybor wybrany={false} disabled={!tekst.trim()} onClick={dodaj}>Dodaj</Wybor>
  </span>;
}

export function Uzupelnianie({ p, pozaFiltrem, osobyReczne, onZapisano, onZwin, onUsunieto }: {
  p: Pomylka; pozaFiltrem: string | null; osobyReczne: string[];
  onZapisano: (p: Pomylka) => void; onZwin: () => void; onUsunieto: () => void;
}) {
  const zmien = useZmienPomylke();
  const zakoncz = useZakonczPomylke();
  const wznow = useWznowPomylke();
  const usun = useUsunPomylke();
  const [potwierdz, setPotwierdz] = useState(false);
  const osoby = useOsobyPomylek();
  const pozycje = usePozycjePomylki(p.zamowienie ? p.id : null);
  const [info, setInfo] = useState<string | null>(null);

  /* ZAPISY IDĄ PO KOLEI. Każdy niesie wersję, a klik w trakcie poprzedniego
     zapisu poszedłby ze starą i dostał 409. Zmiana z czasu trwania czeka
     i wychodzi zaraz po nim, z wersją z odpowiedzi. */
  const trwa = useRef(false);
  const czeka = useRef<ZmianaPomylki | null>(null);
  const wersja = useRef(p.wersja);
  useEffect(() => { if (!trwa.current) wersja.current = p.wersja; }, [p.wersja]);

  const naKonflikt = (e: unknown) => {
    czeka.current = null;
    if (!(e instanceof Konflikt)) return;
    const swieza = pomylkaZKonfliktu(e);
    if (swieza) { wersja.current = swieza.wersja; onZapisano(swieza); }
    setInfo("Ktoś zmienił tę pomyłkę w międzyczasie. Pokazuję aktualny stan, kliknij jeszcze raz, jeśli trzeba.");
  };

  const wyslij = (v: ZmianaPomylki) => {
    if (trwa.current) { czeka.current = { ...czeka.current, ...v }; return; }
    trwa.current = true;
    setInfo(null);
    zmien.mutate({ id: p.id, wersja: wersja.current, ...v }, {
      onSuccess: (d) => { wersja.current = d.pomylka.wersja; onZapisano(d.pomylka); },
      onError: naKonflikt,
      onSettled: () => {
        trwa.current = false;
        const nastepna = czeka.current;
        czeka.current = null;
        if (nastepna) wyslij(nastepna);
      },
    });
  };

  /* Klik w imię wybiera osobę, klik w wybraną odznacza. Winę wskazuje się
     osobno, w „Kto zawinił": trzy stany na jednym przycisku trzeba było
     znać, a pytanie „kto zawinił" czyta się samo. Zmiana osoby zdejmuje winę,
     bo wina należała do poprzedniej. */
  const klikOsoby = (rola: Rola, o: OsobaPomylki) => {
    const obecna = rola === "zbieral" ? p.zbieral : p.pakowal;
    const k = POLA_ROLI[rola];
    if (obecna && taSama(obecna, o)) wyslij({ [k.id]: null, [k.wina]: false });
    else if (o.userId !== null) wyslij({ [k.id]: o.userId, [k.wina]: false });
    else wyslij({ [k.nazwa]: o.nazwa, [k.wina]: false });
  };

  const bladZapisu = [zmien.error, zakoncz.error, wznow.error, usun.error]
    .find((e) => e && !(e instanceof Konflikt)) as Error | undefined;
  const bladOsob = osoby.error ? "Nie udało się wczytać listy magazynierów." : null;

  const rzadOsob = (rola: Rola, etykieta: string) => {
    const obecna = rola === "zbieral" ? p.zbieral : p.pakowal;
    /* Konta, potem imiona wpisane ręcznie przy innych pomyłkach. Osoba
       spoza obu list (konto skasowane) i tak ma stać: inaczej zapisany
       wybór byłby na ekranie niewidoczny. */
    const wszyscy: OsobaPomylki[] = [...(osoby.data ?? [])];
    for (const nazwa of osobyReczne) {
      const o = { userId: null, nazwa };
      if (!wszyscy.some((x) => taSama(x, o))) wszyscy.push(o);
    }
    if (obecna && !wszyscy.some((x) => taSama(x, obecna))) wszyscy.push(obecna);
    return <div role="group" aria-label={etykieta}>
      <p className="mb-1 text-xs font-semibold text-slate-700">{etykieta}</p>
      <div className="flex flex-wrap items-center gap-2">
        {wszyscy.map((o) => {
          const wybrany = obecna !== null && taSama(obecna, o);
          return <Wybor key={`${o.userId}-${o.nazwa}`} wybrany={wybrany}
            title={wybrany ? "Kliknij jeszcze raz: odznacz" : `${etykieta}: ${o.nazwa}`}
            onClick={() => klikOsoby(rola, o)}>{o.nazwa}</Wybor>;
        })}
        {osoby.isLoading && <span className="text-sm text-slate-600">Wczytuję osoby…</span>}
        <InnaOsoba etykieta={etykieta}
          onDodaj={(nazwa) => wyslij({ [POLA_ROLI[rola].nazwa]: nazwa, [POLA_ROLI[rola].wina]: false })} />
      </div>
    </div>;
  };

  /* Wina per rola, nie per osoba: kto zbierał i pakował tę samą paczkę,
     mógł zawinić tylko przy jednym z tych kroków. */
  const winni: Array<{ rola: Rola; kto: OsobaPomylki; winna: boolean; slowo: string }> = [];
  if (p.zbieral) winni.push({ rola: "zbieral", kto: p.zbieral, winna: p.winaZbierajacego, slowo: "zbierał" });
  if (p.pakowal) winni.push({ rola: "pakowal", kto: p.pakowal, winna: p.winaPakujacego, slowo: "pakował" });

  const lista = pozycje.data?.pozycje ?? [];
  const wrocil = p.towarWrocil.wartosc;
  const dzis = dzisiaj();

  return <div className="space-y-4">
    {pozaFiltrem && <p role="status" className="text-xs text-slate-700">
      Ta pomyłka nie pasuje już do filtru „{pozaFiltrem}”. Zostaje tu do zwinięcia.</p>}
    {info && <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{info}</p>}
    <Blad>{bladZapisu?.message ?? bladOsob}</Blad>

    {/* Co zamówił: pozycje zamówienia jednym kliknięciem. Paragon nie ma
        pozycji, więc wpis ręczny. */}
    <div className="grid gap-4 lg:grid-cols-2">
      {p.zamowienie && lista.length > 0
        ? <div role="group" aria-label="Co zamówił">
            <p className="mb-1 text-xs font-semibold text-slate-700">Co zamówił</p>
            <div className="flex flex-wrap gap-2">
              {lista.map((poz, i) => <Wybor key={`${poz.nazwa}-${i}`} wybrany={p.coZamowil === poz.nazwa}
                onClick={() => wyslij({ coZamowil: p.coZamowil === poz.nazwa ? null : poz.nazwa })}>
                {poz.ilosc > 1 && <span className="tabular-nums">{poz.ilosc}×</span>}{poz.nazwa}</Wybor>)}
            </div>
          </div>
        : <PoleZapisu id={`co-zamowil-${p.id}`} etykieta="Co zamówił" wartosc={p.coZamowil}
            onZapisz={(v) => wyslij({ coZamowil: v })} />}
      <PoleZapisu id={`co-dostal-${p.id}`} etykieta="Co dostał" wartosc={p.coDostal}
        podpowiedz={pozycje.data?.podpowiedz} onZapisz={(v) => wyslij({ coDostal: v })} />
    </div>
    {pozycje.error && <Blad>Nie udało się wczytać pozycji zamówienia: {(pozycje.error as Error).message}</Blad>}

    <div className="grid gap-4 lg:grid-cols-2">
      {rzadOsob("zbieral", "Zbierał")}
      {rzadOsob("pakowal", "Pakował")}
    </div>
    <div role="group" aria-label="Kto zawinił">
      <p className="mb-1 text-xs font-semibold text-slate-700">Kto zawinił</p>
      {winni.length === 0
        ? <p className="text-sm text-slate-600">Najpierw wybierz, kto zbierał albo pakował.</p>
        : <div className="flex flex-wrap gap-2">
            {winni.map((w) => <Wybor key={w.rola} wybrany={w.winna} winny={w.winna}
              onClick={() => wyslij({ [POLA_ROLI[w.rola].wina]: !w.winna })}>
              {w.kto.nazwa} <span className="font-normal">({w.slowo})</span></Wybor>)}
          </div>}
    </div>

    <div className="grid gap-4 md:grid-cols-3">
      <div role="group" aria-label="Nowy towar">
        <p className="mb-1 text-xs font-semibold text-slate-700">Nowy towar</p>
        {p.nowyTowar.zKolejki
          ? <Fakt tekst={p.nowyTowar.wartosc ? NOWY_TOWAR[p.nowyTowar.wartosc] : null} zKolejki />
          : <div className="flex flex-wrap gap-2">
              {(["tak", "nie"] as const).map((w) => <Wybor key={w} wybrany={p.nowyTowar.wartosc === w}
                onClick={() => wyslij({ nowyTowar: p.nowyTowar.wartosc === w ? null : w })}>{NOWY_TOWAR[w]}</Wybor>)}
            </div>}
      </div>
      <div role="group" aria-label="Towar wrócił">
        <p className="mb-1 text-xs font-semibold text-slate-700">Towar wrócił</p>
        {p.towarWrocil.zKolejki
          ? <Fakt tekst={opisPowrotu(wrocil)} zKolejki />
          : <div className="flex flex-wrap items-center gap-2">
              <Wybor wybrany={wrocil === dzis} onClick={() => wyslij({ towarWrocil: wrocil === dzis ? null : dzis })}>
                dziś</Wybor>
              <label className="sr-only" htmlFor={`wrocil-${p.id}`}>Dzień powrotu towaru</label>
              <input id={`wrocil-${p.id}`} type="date" className="field w-40 text-sm" max={dzis}
                value={wrocil && wrocil !== "nie_wraca" ? wrocil : ""}
                onChange={(e) => wyslij({ towarWrocil: e.target.value || null })} />
              <Wybor wybrany={wrocil === "nie_wraca"}
                onClick={() => wyslij({ towarWrocil: wrocil === "nie_wraca" ? null : "nie_wraca" })}>nie wraca</Wybor>
            </div>}
      </div>
      <div role="group" aria-label="Odmowa zwrotu pieniędzy w Allegro">
        <p className="mb-1 text-xs font-semibold text-slate-700">Odmowa w Allegro</p>
        {p.odmowa.zKolejki
          ? <Fakt tekst={opisOdmowy(p.odmowa)} zKolejki />
          : <div className="flex flex-wrap gap-2">
              {([["tak", "zgłoszona"], ["nie_trzeba", "nie trzeba"]] as const).map(([w, napis]) =>
                <Wybor key={w} wybrany={p.odmowa.wartosc === w}
                  onClick={() => wyslij({ odmowa: p.odmowa.wartosc === w ? null : w })}>{napis}</Wybor>)}
            </div>}
      </div>
    </div>

    <PoleZapisu id={`uwagi-${p.id}`} etykieta="Uwagi" wartosc={p.uwagi} onZapisz={(v) => wyslij({ uwagi: v })} />

    <div className="flex flex-wrap items-center gap-3 border-t border-slate-200 pt-3 text-sm">
      {/* Zakończenie liczy się samo z faktów. Ręczne to wyjątek, np. klient
          zatrzymał towar i nic więcej się nie wydarzy. */}
      {p.stan === "zakonczona"
        ? <Przycisk disabled={wznow.isPending} onClick={() => wznow.mutate({ id: p.id, wersja: wersja.current },
            { onSuccess: (d) => onZapisano(d.pomylka), onError: naKonflikt })}>Wznów</Przycisk>
        : <Przycisk disabled={zakoncz.isPending} title="Wyjątek: zakończ, choć brakuje faktów"
            onClick={() => zakoncz.mutate({ id: p.id, wersja: wersja.current },
              { onSuccess: (d) => onZapisano(d.pomylka), onError: naKonflikt })}>Zakończ ręcznie</Przycisk>}
      <Link to={`/obsluga/klient/${encodeURIComponent(p.login)}`}
        className="font-semibold text-sky-700 underline underline-offset-2">Profil klienta</Link>
      {p.zwrotId !== null && <Link to={`/obsluga/zwroty/${p.zwrotId}`}
        className="font-semibold text-sky-700 underline underline-offset-2">Zwrot</Link>}
      {p.zamowienie && <span className="inline-flex items-center gap-1 text-slate-700">
        zamówienie <span className="font-mono text-xs">{p.zamowienie}</span>
        <Skopiuj tekst={p.zamowienie} tytul="Kopiuj numer zamówienia" /></span>}
      <span className="ml-auto inline-flex items-center gap-3">
        {/* Usunięcie pyta drugi raz w tym samym miejscu, bez okna: pomyłki
            nie da się przywrócić, a okno zasłoniłoby, którą się kasuje. */}
        {potwierdz
          ? <span role="group" aria-label="Potwierdź usunięcie" className="inline-flex items-center gap-2">
              <span className="text-slate-700">Usunąć tę pomyłkę na stałe?</span>
              <Przycisk disabled={usun.isPending} onClick={() => usun.mutate({ id: p.id, wersja: wersja.current }, {
                onSuccess: onUsunieto,
                onError: (e) => { setPotwierdz(false); naKonflikt(e); },
              })}>Tak, usuń</Przycisk>
              <Przycisk onClick={() => setPotwierdz(false)}>Nie</Przycisk>
            </span>
          : <button type="button" onClick={() => setPotwierdz(true)} title="Np. gdy klient nie miał racji"
              className="inline-flex items-center gap-1 font-semibold text-ranga-zle underline underline-offset-2">
              <Trash2 size={14} aria-hidden="true" />Usuń pomyłkę</button>}
        <button type="button" onClick={onZwin} className="font-semibold text-slate-700 underline underline-offset-2">
          Zwiń</button>
      </span>
    </div>
  </div>;
}
