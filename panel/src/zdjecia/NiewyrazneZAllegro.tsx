import React, { useState } from "react";
import { ScanSearch } from "lucide-react";
import { BrakPolaczenia, OdmowaPodgladu } from "../api/klient";
import { pobierzZdjecieOferty, pobierzZdjecieTowaru, zbierzZeZdjeciem } from "../api/zdjecia";
import { useZdjecie } from "../towar/useZdjecie";
import { Blad, Przycisk, ile } from "../ui";
import { poKolei } from "./import";
import { ocenZdjecie, pngZrodla, wczytajPlik, zlozGotowy } from "./obraz";
import { MAKS_BOKU_GOTOWEGO } from "./obrobka";
import {
  IndeksStanal, PrzyciskSprawdzania, Ramka, UwagiSprawdzenia, WierszKandydata, opisDrogi, poKodzie, useSprawdzanieOfert,
  useWKadrze, type Kandydat, type Slowa,
} from "./ofertyAllegro";
import { lepszeOd, odNajgorszych, podProgiem, type Ocena } from "./ostrosc";
import {
  Nazwy, OknoPrzebiegu, PasekPostepu, PrzyciskPrzebiegu, StanPrzebiegu, Wiersz, doArkusza, gdzie, usePrzebieg, zdjec,
} from "./przebieg";

/* ── NIEWYRAŹNE ZDJĘCIA KARTOTEK ZASTĄPIONE ZDJĘCIAMI Z ALLEGRO ────────────
   Część kartotek ma zdjęcie małe albo rozmyte, a nasza oferta tego towaru
   ma lepsze. Okno mierzy zdjęcia w przeglądarce, układa je od najgorszych
   i zamienia zaznaczone na zdjęcie z oferty.

   Zamiana nie kasuje niczego: zdjęcie z oferty staje się GŁÓWNYM, a stare
   zostaje w Subiekcie jako dodatkowe. Pomyłkę da się więc cofnąć ręcznie,
   a decyzja właściciela brzmi: nic nie kasujemy.

   Ekran liczy za agenta (ergonomia, punkt 5). Sam zbiera towary, dopasowuje
   oferty, mierzy i zaznacza te pod progiem. Agent tylko odznacza zdjęcia,
   które do kartoteki nie pasują (punkt 6). Przed wysyłką okno mierzy też
   zdjęcie oferty i pomija zamianę, która niczego by nie poprawiła.

   Otwarcie okna tylko czyta stan indeksu ofert. Indeks, dopasowanie i pomiar
   ruszają z przycisku, bo pytanie Allegro kosztuje limit i zapisuje bazę. */

/** Ile zdjęć mierzymy naraz. Trzy, jak wspólna kolejka obrazów: więcej zagłodziłoby kolektory. */
const POMIAR_NARAZ = 3;

/** Domyślne progi listy. Bok jak na Allegro, ostrość z pomiaru zdjęć kartotek. */
const PROG_BOKU = 400;
const PROG_OSTROSCI = 100;

/** Towar do zamiany, z oceną zdjęcia, które dziś ma w Subiekcie. */
interface DoZamiany extends Kandydat { przed: Ocena }

/** Pomiar zdjęcia z Subiekta: ocena albo powód, dla którego nie wyszedł. */
type Pomiar = { ocena: Ocena } | { blad: string };

const NIE_LEPSZE = "zdjęcie z Allegro nie jest lepsze";

const SLOWA: Slowa = {
  sprawdz: "zdjęcia",
  towary: "ze zdjęciem",
  nicSieNieStalo: "Nic nie zostało zamienione.",
  wylaczone: "Zdjęcia kartotek są w tej instalacji wyłączone.",
};

/* 404 to brak zdjęcia mimo listy, 413 — plik ponad limit serwera. Oba to
   odpowiedź o pliku, nie awaria, więc stoją jako powód, bez ponawiania. */
const opisPomiaru = (e: unknown): string =>
  e instanceof OdmowaPodgladu && e.status === 404 ? "Subiekt nie oddał zdjęcia"
    : e instanceof BrakPolaczenia ? "brak połączenia z serwerem"
    : e instanceof Error && e.message ? e.message : "nie udało się zmierzyć";

const LICZBA = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 0 });
const opisOceny = (o: Ocena) =>
  `bok ${o.bok} px · ostrość ${o.ostrosc === null ? "nie da się ocenić" : LICZBA.format(o.ostrosc)}`;
const krotko = (o: Ocena) => `${o.bok} px / ${o.ostrosc === null ? "—" : LICZBA.format(o.ostrosc)}`;

function MiniaturaKartoteki({ twId, symbol }: { twId: number; symbol: string }) {
  const [ramka, widac] = useWKadrze();
  return <Ramka ramka={ramka} widac={widac} url={useZdjecie(widac ? twId : null)} alt={`Zdjęcie w Subiekcie: ${symbol}`} />;
}

/** Pole progu: liczba całkowita od zera. Pusty albo zły wpis nie zmienia progu, żeby lista nie skakała przy pisaniu. */
function PoleProgu({ etykieta, wartosc, onZmien }: { etykieta: string; wartosc: number; onZmien: (n: number) => void }) {
  const [tekst, setTekst] = useState(String(wartosc));
  return <input type="number" min={0} step={1} inputMode="numeric" aria-label={etykieta} value={tekst}
    onChange={(e) => {
      setTekst(e.target.value);
      const n = Number(e.target.value);
      if (e.target.value.trim() !== "" && Number.isFinite(n) && n >= 0) onZmien(n);
    }}
    className="field w-20 tabular-nums" />;
}

export function NiewyrazneZAllegro({ onZamknij }: { onZamknij: () => void }) {
  const [pomiary, setPomiary] = useState<ReadonlyMap<number, Pomiar>>(() => new Map());
  const [progBoku, setProgBoku] = useState(PROG_BOKU);
  const [progOstrosci, setProgOstrosci] = useState(PROG_OSTROSCI);
  /** Wybór agenta ponad domyślny; bez wpisu zaznaczenie wynika z progu. */
  const [wybor, setWybor] = useState<ReadonlyMap<number, boolean>>(() => new Map());
  const p = usePrzebieg<DoZamiany, Ocena>(onZamknij, async (k, wyslij) => {
    const z = await wczytajPlik(await pobierzZdjecieOferty(k.ofertaId));
    const po = ocenZdjecie(z);
    /* Do Subiekta idzie kwadrat najwyżej 800 px, więc większy bok oferty
       ponad ten limit niczego nie poprawia. Porównujemy to, co tam trafi. */
    if (!lepszeOd(k.przed, { ...po, bok: Math.min(po.bok, MAKS_BOKU_GOTOWEGO) })) {
      return { stan: "pominiete", powod: NIE_LEPSZE };
    }
    const g = await zlozGotowy(pngZrodla(z), "image/png");
    const w = await wyslij({
      twId: k.twId, gotowy: g.base64, plik: `oferta ${k.ofertaId}`, zrodlo: "allegro", zamien: true,
    });
    return { stan: "gotowe", wSubiekcie: w.wSubiekcie, dane: po };
  });
  const s = useSprawdzanieOfert({
    p, zbierz: zbierzZeZdjeciem, slowa: SLOWA, poDopasowaniu: zmierz,
    wyczysc: () => { setPomiary(new Map()); setWybor(new Map()); },
  });
  const { spr, postep } = s;

  /** Pomiar zdjęć z Subiekta. Sam odczyt; zatrzymany zostawia zmierzone na liście. */
  async function zmierz(doPomiaru: readonly Kandydat[]) {
    const { stop, zywy } = p;
    stop.current = false;
    p.setZatrzymuje(false);
    let z = 0;
    s.setPostep({ faza: "mierze", z, ile: doPomiaru.length });
    await poKolei(doPomiaru, POMIAR_NARAZ, async (k) => {
      let w: Pomiar;
      try {
        w = { ocena: ocenZdjecie(await wczytajPlik(await pobierzZdjecieTowaru(k.twId))) };
      } catch (e) {
        w = { blad: opisPomiaru(e) };
      }
      z++;
      if (!zywy.current) return;
      setPomiary((m) => new Map(m).set(k.twId, w));
      s.setPostep({ faza: "mierze", z, ile: doPomiaru.length });
    }, () => stop.current || !zywy.current);
    if (!zywy.current) return;
    s.setPostep(null); p.setZatrzymuje(false);
  }

  const kandydaci = spr?.kandydaci ?? [];
  const zmierzone = kandydaci.flatMap((k): DoZamiany[] => {
    const w = pomiary.get(k.twId);
    return w && "ocena" in w ? [{ ...k, przed: w.ocena }] : [];
  }).sort((a, b) => odNajgorszych(a.przed, b.przed));
  const nieZmierzone = kandydaci.flatMap((k) => {
    const w = pomiary.get(k.twId);
    return w && "blad" in w ? [{ k, powod: w.blad }] : [];
  });
  const doPomiaru = kandydaci.filter((k) => !pomiary.has(k.twId));
  /* Dla agenta to jedna grupa: w obu przypadkach nie wiadomo, któremu towarowi dać zdjęcie. */
  const niejednoznaczne = spr ? [...spr.wieleKartotek, ...spr.kodWKilku] : [];
  const pod = (k: DoZamiany) => podProgiem(k.przed, progBoku, progOstrosci);
  /* Kod producenta to słabszy dowód, a zamiana zmienia zdjęcie główne. Taki towar zaznacza agent. */
  const zaznaczony = (k: DoZamiany) => wybor.get(k.twId) ?? (pod(k) && !poKodzie(k));
  const niewyraznych = zmierzone.filter(pod).length;
  const kodemPod = zmierzone.filter((k) => pod(k) && poKodzie(k)).length;
  const wybrane = zmierzone.filter(zaznaczony);
  const wysylka = p.trwa || p.poWysylce;

  const przelacz = (k: DoZamiany) => setWybor((m) => new Map(m).set(k.twId, !zaznaczony(k)));

  let tresc: React.ReactNode;
  if (postep) {
    tresc = <div className="flex flex-col gap-2">
      {postep.faza === "mierze" && <PasekPostepu etykieta="Postęp pomiaru" z={postep.z} wszystkich={postep.ile} />}
      <p role="status" className="text-sm text-slate-700">{p.zatrzymuje ? "Zatrzymuję…" : s.zdanie}</p>
    </div>;
  } else if (s.wylaczone) {
    tresc = <Blad>{s.wylaczone}</Blad>;
  } else if (s.indeksStanal) {
    tresc = <IndeksStanal s={s} />;
  } else if (!spr) {
    tresc = <div className="flex flex-col items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-6 text-center">
      <ScanSearch size={38} className="text-slate-500" aria-hidden="true" />
      <p className="text-tresc font-semibold text-slate-800">Niewyraźne zdjęcia kartotek</p>
      <p className="text-sm text-slate-700">Zmierzę zdjęcie każdego towaru, który ma ofertę ze zdjęciem.
        Pokażę je od najgorszych, obok zdjęcia z oferty. Nic nie zamienię, zanim nie klikniesz „Zamień”.</p>
      <p className="text-sm text-slate-600">Stare zdjęcie zostaje w Subiekcie jako dodatkowe. Nowe idzie jako biały kwadrat.</p>
      {s.stanIndeksu && <p className="text-sm text-slate-700">
        Znamy {ile(s.stanIndeksu.ofert, "naszą ofertę", "nasze oferty", "naszych ofert")}.</p>}
      <Blad>{s.blad}</Blad>
    </div>;
  } else if (!wysylka) {
    tresc = <div className="flex flex-col gap-3">
      <UwagiSprawdzenia spr={spr} />
      <ul className="divide-y divide-slate-100">
        <Wiersz etykieta="Oferta ze zdjęciem — zmierzone" liczba={zmierzone.length}>
          {doPomiaru.length > 0 && <p className="text-sm text-slate-600">niezmierzone: {doPomiaru.length}</p>}
        </Wiersz>
        <Wiersz etykieta="Nie udało się zmierzyć" liczba={nieZmierzone.length}>
          <Nazwy nazwy={nieZmierzone.map(({ k, powod }) => `${k.symbol} — ${powod}`)} /></Wiersz>
        <Wiersz etykieta="Oferta bez zdjęcia" liczba={spr.bezZdjecia.length}><Nazwy nazwy={spr.bezZdjecia} /></Wiersz>
        <Wiersz etykieta="Bez oferty Allegro" liczba={spr.bezOferty.length}><Nazwy nazwy={spr.bezOferty} /></Wiersz>
        <Wiersz etykieta="Zdjęcie już czeka w kolejce" liczba={spr.czeka.length}><Nazwy nazwy={spr.czeka} /></Wiersz>
        {niejednoznaczne.length > 0 && <Wiersz etykieta="Kilka kartotek albo kilka towarów — popraw ręcznie"
          liczba={niejednoznaczne.length}><Nazwy nazwy={niejednoznaczne} /></Wiersz>}
      </ul>
      {zmierzone.length > 0 && <section aria-labelledby="niewyrazne-lista" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-700">
          <span>Niewyraźne to bok poniżej</span>
          <PoleProgu etykieta="Próg boku w pikselach" wartosc={progBoku} onZmien={setProgBoku} />
          <span>px lub ostrość poniżej</span>
          <PoleProgu etykieta="Próg ostrości" wartosc={progOstrosci} onZmien={setProgOstrosci} />
        </div>
        <h3 id="niewyrazne-lista" className="text-sm font-semibold text-slate-800">
          Niewyraźnych: {niewyraznych} z {zmierzone.length} zmierzonych · odznacz te, których oferta nie pasuje</h3>
        {kodemPod > 0 && <p className="text-sm text-slate-700">
          Dopasowane po kodzie producenta nie są zaznaczane same: {kodemPod}</p>}
        <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
          {zmierzone.map((k) => <WierszKandydata key={k.twId} k={k} etykieta={`Zamień zdjęcie ${k.symbol}`}
            zaznaczony={zaznaczony(k)} onPrzelacz={() => przelacz(k)}
            przedOferta={<MiniaturaKartoteki twId={k.twId} symbol={k.symbol} />}>
            <span className={pod(k) ? "font-semibold text-slate-800" : "text-slate-600"}>{opisOceny(k.przed)}</span>
          </WierszKandydata>)}
        </ul>
      </section>}
    </div>;
  } else {
    tresc = <StanPrzebiegu p={p} postep="Postęp zamiany" zrobiono="Zamieniono" gotowe="Zamienione zdjęcia"
      kolumny={[
        { naglowek: "Oferta", komorka: (k) => <>{k.ofertaNazwa} <span className="font-mono">({k.ofertaId})</span></> },
        { naglowek: "Dopasowanie", klasa: "whitespace-nowrap", komorka: (k) => opisDrogi(k.po) },
        { naglowek: "Przed", klasa: "whitespace-nowrap tabular-nums", komorka: (k) => krotko(k.przed) },
        { naglowek: "Po", klasa: "whitespace-nowrap tabular-nums", komorka: (_k, po) => krotko(po) },
      ]}
      arkusz={doArkusza(["Symbol", "Towar", "Oferta", "Nazwa oferty", "Dopasowanie", "Przed", "Po", "Gdzie"],
        p.gotowe.map(({ k, wSubiekcie, dane: po }) =>
          [k.symbol, k.towar, k.ofertaId, k.ofertaNazwa, opisDrogi(k.po), krotko(k.przed), krotko(po), gdzie(wSubiekcie)]))}
      zrodlo={(k) => `oferta ${k.ofertaId}`}
      recznie="Zdjęcie, które dalej nie przechodzi, podmień ręcznie w Subiekcie." />;
  }

  /* Jedno główne działanie na krok — przycisk na dole okna zmienia się z krokiem. */
  let glowny: React.ReactNode = null;
  if (postep || (!s.wylaczone && !spr)) {
    glowny = <PrzyciskSprawdzania s={s} zatrzymuje={p.zatrzymuje} zatrzymaj={p.zatrzymaj} />;
  } else if (spr && wysylka) {
    glowny = <PrzyciskPrzebiegu p={p} />;
  } else if (spr) {
    glowny = <Przycisk wariant="glowny" disabled={wybrane.length === 0} onClick={() => p.zacznij(wybrane)}>
      {wybrane.length ? `Zamień ${zdjec(wybrane.length)}` : "Nie ma czego zamienić"}</Przycisk>;
  }
  const odNowa = spr && !p.trwa && !postep;

  return <OknoPrzebiegu p={p} id="niewyrazne-tytul" tytul="Niewyraźne zdjęcia z ofert Allegro"
    etykietaZamknij="Zamknij okno niewyraźnych zdjęć" szerokosc="max-w-3xl"
    pytanie={{ trwa: "Zamiana trwa", zatrzymac: "Zatrzymać ją i zamknąć okno?", dalej: "Zamieniaj dalej" }}
    stopka={(glowny || odNowa) && <>
      {odNowa && <Przycisk onClick={s.odNowa}>Sprawdź od nowa</Przycisk>}
      {odNowa && !p.poWysylce && doPomiaru.length > 0 && <Przycisk onClick={() => void zmierz(doPomiaru)}>
        Dokończ pomiar ({doPomiaru.length})</Przycisk>}
      {glowny}
    </>}>{tresc}</OknoPrzebiegu>;
}
