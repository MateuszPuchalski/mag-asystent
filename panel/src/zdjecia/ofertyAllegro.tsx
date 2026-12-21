import React, { useEffect, useRef, useState } from "react";
import { BrakPolaczenia, Konflikt, PrzerwaAllegro } from "../api/klient";
import {
  useBudujIndeks, useDopasujOferty, useStanIndeksu,
  type DrogaDopasowania, type ListaTowarow, type PostepIndeksu, type PozycjaOferty,
} from "../api/zdjecia";
import { useZdjecieOferty } from "../towar/useZdjecie";
import { Blad, Przycisk, ile } from "../ui";
import { PrzyciskZatrzymaj, opisBledu, towarow, type Przebieg, type Towar } from "./przebieg";

/* ── DOPASOWANIE KARTOTEK DO NASZYCH OFERT ─────────────────────────────────
   Wspólna pierwsza połowa dwóch okien: „Z ofert Allegro” (towar nie ma
   zdjęcia) i „Popraw niewyraźne” (ma słabe). Oba odświeżają indeks ofert,
   zbierają towary i pytają serwer o ofertę każdego symbolu.

   Oferta pasuje po sygnaturze (`external.id`) albo po kodzie producenta.
   Kodu Allegro nie wyszukuje, więc sprawdzenie najpierw odświeża lokalny
   indeks naszych ofert. Zatrzymany indeks nie blokuje dopasowania: sygnatura
   działa bez niego, a resztę dokończy następne sprawdzenie, bo przeczytane
   kody leżą już w bazie. */

/** Towar i oferta, z której weźmiemy zdjęcie. */
export interface Kandydat extends Towar {
  towar: string; ofertaId: string; ofertaNazwa: string; po: DrogaDopasowania | null;
}

export interface Sprawdzenie {
  /** Oferta ma zdjęcie, więc jest co wysłać. */
  kandydaci: Kandydat[];
  bezZdjecia: string[];
  bezOferty: string[];
  czeka: string[];
  wieleKartotek: string[];
  /** Kod producenta oferty trafia w kilka naszych symboli; zgadywanie dałoby zdjęcie złemu towarowi. */
  kodWKilku: string[];
  /** Zdanie o niepełnym indeksie kodów producenta; puste, gdy indeks jest pełny. */
  uwaga: string;
  /** Ile towarów sprawdzono, gdy przebieg stanął przed końcem. */
  przerwane: { sprawdzono: number; wszystkich: number } | null;
  /** Zdanie o tym, dlaczego pytanie Allegro stanęło. */
  blad: string;
}

export type Postep =
  | PostepIndeksu
  | { faza: "zbieram"; z: number; razem: number | null }
  | { faza: "pytam"; z: number; ile: number }
  | { faza: "przerwa"; koniec: number }
  | { faza: "mierze"; z: number; ile: number };

/** Słowa, którymi okna różnią się w tym samym kroku. */
export interface Slowa {
  /** Co sprawdza przycisk: „oferty” albo „zdjęcia”. */
  sprawdz: "oferty" | "zdjęcia";
  /** Jakie towary zbieramy: „bez zdjęcia” albo „ze zdjęciem”. */
  towary: "bez zdjęcia" | "ze zdjęciem";
  nicSieNieStalo: string;
  wylaczone: string;
}

/** Tyle ze stanu przebiegu potrzebuje sprawdzanie: wspólne „stop” i ramka okna. */
type Sterowanie = Pick<Przebieg<Towar, unknown>, "stop" | "zywy" | "przerwij" | "setZatrzymuje" | "wyczysc">;

/** Tyle dopasowanie bierze z listy towarów, niezależnie od tego, czy mają zdjęcie. */
interface PozycjaListy { twId: number; symbol: string; nazwa: string; oczekuje: boolean }

const opisPrzerwy = (e: unknown, sprawdz: string): string =>
  e instanceof PrzerwaAllegro
    ? "Allegro dalej prosi o przerwę. Spróbuj za kilka minut — sprawdzone towary zostają poniżej."
    : e instanceof BrakPolaczenia ? `Brak połączenia z serwerem. Sprawdź ${sprawdz} jeszcze raz, gdy wróci.`
    : `${e instanceof Error && e.message ? e.message : "Allegro nie odpowiedziało."} Sprawdź ${sprawdz} jeszcze raz za chwilę.`;

const opisIndeksu = (e: unknown): string =>
  `${e instanceof PrzerwaAllegro ? "Allegro dalej prosi o przerwę przy czytaniu naszych ofert."
    : e instanceof BrakPolaczenia ? "Brak połączenia z serwerem przy czytaniu naszych ofert."
    : e instanceof Error && e.message ? e.message : "Allegro nie oddało listy naszych ofert."} Przeczytane oferty zostają.`;

export const opisDrogi = (po: DrogaDopasowania | null) =>
  po === "kod_producenta" ? "kod producenta" : po === "sygnatura" ? "sygnatura" : "—";

/** Kod producenta to słabszy dowód niż sygnatura. */
export const poKodzie = (k: Kandydat) => k.po === "kod_producenta";

const klucz = (s: string) => s.trim().toUpperCase();
const nazwaPozycji = (t: PozycjaListy) => `${t.symbol} — ${t.nazwa}`;

function zdaniePostepu(p: Postep, teraz: number, slowa: Slowa): string {
  switch (p.faza) {
    case "lista": return p.razem === null ? "Odświeżam listę naszych ofert…"
      : `Odświeżam listę naszych ofert: ${p.z} z ${p.razem}…`;
    case "kody": return p.zostalo === null ? "Czytam kody producenta…"
      : `Czytam kody producenta: pobrano ${p.pobrano}, zostało ${p.zostalo}…`;
    case "zbieram": return p.razem === null ? `Zbieram towary ${slowa.towary}…`
      : `Zbieram towary ${slowa.towary}: ${p.z} z ${p.razem}…`;
    case "pytam": return `Pytam Allegro: ${p.z} z ${p.ile}…`;
    case "mierze": return `Mierzę zdjęcia w Subiekcie: ${p.z} z ${p.ile}…`;
    case "przerwa": return `Allegro prosi o przerwę. Pytam znowu za ${Math.max(0, Math.ceil((p.koniec - teraz) / 1000))} s.`;
  }
}

export function useSprawdzanieOfert({ p, zbierz, slowa, wyczysc, poDopasowaniu }: {
  p: Sterowanie;
  zbierz: (postep: (zebrane: number, razem: number) => void, stop: () => boolean) =>
    Promise<ListaTowarow<PozycjaListy> | null>;
  slowa: Slowa;
  /** Wyczyszczenie wyborów okna przed nowym sprawdzeniem. */
  wyczysc: () => void;
  /** Dalszy ciąg w oknie; nie rusza, gdy agent zatrzymał dopasowanie. */
  poDopasowaniu?: (kandydaci: Kandydat[]) => Promise<void>;
}) {
  const dopasuj = useDopasujOferty();
  const budujIndeks = useBudujIndeks();
  const stanIndeksu = useStanIndeksu();
  const [postep, setPostep] = useState<Postep | null>(null);
  const [blad, setBlad] = useState("");
  const [wylaczone, setWylaczone] = useState<string | null>(null);
  /** Zdanie, gdy indeks stanął przed końcem; agent decyduje, czy dopasować z tym, co jest. */
  const [indeksStanal, setIndeksStanal] = useState<string | null>(null);
  const [spr, setSpr] = useState<Sprawdzenie | null>(null);
  const [teraz, setTeraz] = useState(() => Date.now());
  const { stop, zywy, przerwij, setZatrzymuje } = p;

  /* Odliczanie przerwy co sekundę, tylko gdy przerwa trwa. */
  const wPrzerwie = postep?.faza === "przerwa";
  useEffect(() => {
    if (!wPrzerwie) return;
    setTeraz(Date.now());
    const t = setInterval(() => setTeraz(Date.now()), 1000);
    return () => clearInterval(t);
  }, [wPrzerwie]);

  const pokaz = (x: Postep) => { if (zywy.current) setPostep(x); };
  const stanalo = () => { setPostep(null); setZatrzymuje(false); };

  /** Przerwa przed ponowieniem paczki; `false`, gdy agent zatrzymał w trakcie. */
  const czekaj = (ms: number) => new Promise<boolean>((gotowe) => {
    pokaz({ faza: "przerwa", koniec: Date.now() + ms });
    const t = setTimeout(() => { przerwij.current = null; gotowe(!stop.current); }, ms);
    przerwij.current = () => { clearTimeout(t); przerwij.current = null; gotowe(false); };
  });

  async function sprawdz() {
    stop.current = false;
    setZatrzymuje(false);
    setBlad(""); setWylaczone(null); setSpr(null); setIndeksStanal(null);
    p.wyczysc();
    wyczysc();
    setPostep({ faza: "lista", z: 0, razem: null });
    await stanIndeksu.refetch();
    if (!zywy.current) return;
    const ix = await budujIndeks({ postep: pokaz, czekaj, stop: () => stop.current });
    if (!zywy.current) return;
    /* 409 to funkcja wyłączona: powie o tym dopasowanie, jednym zdaniem serwera. */
    if (ix.zatrzymane || (ix.blad !== undefined && !(ix.blad instanceof Konflikt))) {
      stanalo();
      setIndeksStanal(ix.zatrzymane ? "Zatrzymano czytanie naszych ofert. Przeczytane oferty zostają." : opisIndeksu(ix.blad));
      return;
    }
    await dopasujWszystko(ix.nieodczytane
      ? `Kodów producenta z ${ile(ix.nieodczytane, "oferty", "ofert", "ofert")} nie udało się teraz odczytać. Następne sprawdzenie spróbuje znowu.`
      : "");
  }

  async function dopasujWszystko(uwaga: string) {
    stop.current = false;
    setZatrzymuje(false);
    setIndeksStanal(null);
    setPostep({ faza: "zbieram", z: 0, razem: null });
    let towary: ListaTowarow<PozycjaListy> | null;
    try {
      towary = await zbierz((z, razem) => pokaz({ faza: "zbieram", z, razem }), () => stop.current);
    } catch (e) {
      if (!zywy.current) return;
      setPostep(null);
      setBlad(`${opisBledu(e)} ${slowa.nicSieNieStalo}`);
      return;
    }
    if (!zywy.current) return;
    if (!towary) { stanalo(); return; }
    if (!towary.wlaczone) {
      setPostep(null);
      setWylaczone(towary.powod ?? slowa.wylaczone);
      return;
    }

    /* Towar z kolejką nie idzie do Allegro: drugie zdjęcie serwer i tak
       odrzuci. Symbol kilku kartotek też nie, bo zgadywanie dałoby zdjęcie
       złemu towarowi. */
    const czeka: string[] = [];
    const wgSymbolu = new Map<string, PozycjaListy[]>();
    for (const t of towary.pozycje) {
      if (t.oczekuje) { czeka.push(nazwaPozycji(t)); continue; }
      const k = klucz(t.symbol);
      wgSymbolu.set(k, [...(wgSymbolu.get(k) ?? []), t]);
    }
    const wieleKartotek: string[] = [];
    const bezOferty: string[] = [];
    const doPytania = new Map<string, PozycjaListy>();
    for (const [k, l] of wgSymbolu) {
      if (!k) bezOferty.push(...l.map(nazwaPozycji));
      else if (l.length > 1) wieleKartotek.push(...l.map(nazwaPozycji));
      else doPytania.set(k, l[0]);
    }

    const symbole = [...doPytania.values()].map((t) => t.symbol.trim());
    const d = await dopasuj(symbole, {
      postep: (z, ile) => pokaz({ faza: "pytam", z, ile }), czekaj, stop: () => stop.current,
    });
    if (!zywy.current) return;
    stanalo();
    if (d.wylaczone) { setWylaczone(d.wylaczone); return; }

    const odpowiedzi = new Map<string, PozycjaOferty>(d.pozycje.map((x) => [klucz(x.symbol), x]));
    const kandydaci: Kandydat[] = [];
    const bezZdjecia: string[] = [];
    const kodWKilku: string[] = [];
    for (const [k, t] of doPytania) {
      const o = odpowiedzi.get(k);
      /* Symbol, o który nie zdążyliśmy zapytać, nie jest „bez oferty”. */
      if (!o) continue;
      if (!o.oferta) (o.niejednoznaczny ? kodWKilku : bezOferty).push(nazwaPozycji(t));
      else if (!o.oferta.zdjecie) bezZdjecia.push(nazwaPozycji(t));
      else kandydaci.push({
        twId: t.twId, symbol: t.symbol, towar: t.nazwa, ofertaId: o.oferta.id, ofertaNazwa: o.oferta.nazwa, po: o.po ?? null,
      });
    }
    const niepelne = d.zatrzymane || d.blad !== undefined;
    setSpr({
      kandydaci, bezZdjecia, bezOferty, czeka, wieleKartotek, kodWKilku, uwaga,
      przerwane: niepelne ? { sprawdzono: d.pozycje.length, wszystkich: symbole.length } : null,
      blad: d.blad !== undefined ? opisPrzerwy(d.blad, slowa.sprawdz) : "",
    });
    if (!d.zatrzymane) await poDopasowaniu?.(kandydaci);
  }

  return {
    postep, setPostep, blad, wylaczone, indeksStanal, spr, slowa, stanIndeksu: stanIndeksu.data,
    zdanie: postep && zdaniePostepu(postep, teraz, slowa),
    sprawdz: () => void sprawdz(),
    dopasujZTymCoJest: () => void dopasujWszystko(""),
    odNowa: () => { setSpr(null); p.wyczysc(); wyczysc(); },
  };
}

export type SprawdzanieOfert = ReturnType<typeof useSprawdzanieOfert>;

/** Uwagi nad liczbami sprawdzenia: awaria, niepełny indeks, przerwany przebieg. */
export function UwagiSprawdzenia({ spr }: { spr: Sprawdzenie }) {
  return <>
    {spr.blad && <Blad>{spr.blad}</Blad>}
    {spr.uwaga && <p className="text-sm text-slate-700">{spr.uwaga}</p>}
    {spr.przerwane && <p className="text-sm text-slate-700">
      Sprawdzono {spr.przerwane.sprawdzono} z {towarow(spr.przerwane.wszystkich)}. Reszty nie liczę poniżej.</p>}
  </>;
}

/** Indeks stanął: sygnatura dalej działa, więc agent może dopasować teraz. */
export function IndeksStanal({ s, children }: { s: SprawdzanieOfert; children?: React.ReactNode }) {
  return <div className="flex flex-col gap-2">
    <p role="status" className="text-sm text-slate-800">{s.indeksStanal}</p>
    {children}
    <p className="text-sm text-slate-700">Możesz dopasować towary z tym, co już znamy. Resztę kodów
      dokończy następne „Sprawdź {s.slowa.sprawdz}”.</p>
  </div>;
}

/** Główny przycisk przed listą kandydatów. */
export function PrzyciskSprawdzania({ s, zatrzymuje, zatrzymaj }: {
  s: SprawdzanieOfert; zatrzymuje: boolean; zatrzymaj: () => void;
}) {
  if (s.postep) return <PrzyciskZatrzymaj zatrzymuje={zatrzymuje} zatrzymaj={zatrzymaj} />;
  return s.indeksStanal
    ? <Przycisk wariant="glowny" onClick={s.dopasujZTymCoJest}>Dopasuj z tym, co jest</Przycisk>
    : <Przycisk wariant="glowny" onClick={s.sprawdz}>Sprawdź {s.slowa.sprawdz}</Przycisk>;
}

/** Czy ramka jest w kadrze listy. Miniatury zamawiamy dopiero wtedy, bo setki naraz zajęłyby kolejkę obrazów. */
export function useWKadrze(): [React.RefObject<HTMLDivElement | null>, boolean] {
  const ramka = useRef<HTMLDivElement>(null);
  const [widac, setWidac] = useState(false);
  useEffect(() => {
    if (widac || !ramka.current) return;
    if (typeof IntersectionObserver === "undefined") { setWidac(true); return; }
    const obs = new IntersectionObserver((w) => { if (w.some((x) => x.isIntersecting)) setWidac(true); },
      { rootMargin: "200px 0px" });
    obs.observe(ramka.current);
    return () => obs.disconnect();
  }, [widac]);
  return [ramka, widac];
}

export function Ramka({ ramka, url, widac, alt }: {
  ramka: React.RefObject<HTMLDivElement | null>; url: string | null | undefined; widac: boolean; alt: string;
}) {
  return <div ref={ramka} className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded border border-slate-200 bg-white">
    {url ? <img src={url} alt={alt} loading="lazy" className="h-full w-full object-contain" />
      : url === null && widac ? <span className="text-podpis text-slate-600">brak</span> : null}
  </div>;
}

/** Miniatura oferty z naszej trasy (sesja w nagłówku, więc przez hak, nie `<img src>`). */
function MiniaturaOferty({ ofertaId, nazwa }: { ofertaId: string; nazwa: string }) {
  const [ramka, widac] = useWKadrze();
  return <Ramka ramka={ramka} widac={widac} url={useZdjecieOferty(widac ? ofertaId : null)} alt={`Zdjęcie oferty: ${nazwa}`} />;
}

/** Wiersz do odznaczenia: zdjęcia obok siebie, symbol, nazwa i jedno zdanie okna. */
export function WierszKandydata({ k, etykieta, zaznaczony, onPrzelacz, przedOferta, children }: {
  k: Kandydat; etykieta: string; zaznaczony: boolean; onPrzelacz: () => void;
  przedOferta?: React.ReactNode; children: React.ReactNode;
}) {
  return <li>
    <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-slate-50">
      <input type="checkbox" checked={zaznaczony} onChange={onPrzelacz} aria-label={etykieta} className="h-4 w-4 shrink-0" />
      {przedOferta}
      <MiniaturaOferty ofertaId={k.ofertaId} nazwa={k.ofertaNazwa} />
      <span className="flex min-w-0 flex-col text-sm">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-mono text-slate-800">{k.symbol}</span>
          {poKodzie(k) && <span className="rounded border border-slate-300 px-1 text-podpis text-slate-700">
            kod producenta</span>}
        </span>
        <span className="line-clamp-2 text-slate-900">{k.towar}</span>
        {children}
      </span>
    </label>
  </li>;
}
