import React, { useState } from "react";
import { Store } from "lucide-react";
import { pobierzZdjecieOferty, zbierzBezZdjecia, type StanIndeksu } from "../api/zdjecia";
import { Blad, Przycisk, ile } from "../ui";
import { MALY_BOK } from "./import";
import { pngZrodla, wczytajPlik, zlozGotowy } from "./obraz";
import {
  IndeksStanal, PrzyciskSprawdzania, UwagiSprawdzenia, WierszKandydata, opisDrogi, poKodzie, useSprawdzanieOfert,
  type Kandydat, type Slowa,
} from "./ofertyAllegro";
import {
  Nazwy, OknoPrzebiegu, PrzyciskPrzebiegu, StanPrzebiegu, Wiersz, doArkusza, gdzie, usePrzebieg, zdjec,
} from "./przebieg";

/* ── ZDJĘCIA KARTOTEK Z OFERT ALLEGRO ──────────────────────────────────────
   Towar bez zdjęcia w Subiekcie zwykle ma ofertę ze zdjęciem na Allegro.
   Okno zbiera towary bez zdjęcia, pyta serwer o ofertę każdego symbolu
   i dodaje zdjęcie główne oferty jako biały kwadrat, jak import z folderu.

   Trzy kroki, w każdym jedno główne działanie (ergonomia, punkt 2):
   sprawdzenie ofert, podsumowanie z podglądem, przebieg importu. Otwarcie
   okna tylko czyta stan indeksu z naszej bazy. Pytanie Allegro kosztuje
   limit i zapisuje indeks oraz wybór oferty, więc czeka na przycisk.

   Ekran liczy za agenta (punkt 5): towary bez oferty, z ofertą bez zdjęcia
   i z kolejką odsiewa sam, a agent tylko odznacza zdjęcia, które do
   kartoteki nie pasują (punkt 6). Samo dopasowanie: `ofertyAllegro.tsx`. */

const SLOWA: Slowa = {
  sprawdz: "oferty",
  towary: "bez zdjęcia",
  nicSieNieStalo: "Nic nie zostało dodane.",
  wylaczone: "Dodawanie zdjęć jest w tej instalacji wyłączone.",
};

const zdanieIndeksu = (s: StanIndeksu) =>
  `Znamy ${ile(s.ofert, "naszą ofertę", "nasze oferty", "naszych ofert")}, kody producenta: ${s.zKodem}, do odczytu: ${s.doPobrania}.`;

export function ImportZAllegro({ onZamknij }: { onZamknij: () => void }) {
  const [odznaczone, setOdznaczone] = useState<ReadonlySet<number>>(() => new Set());
  const p = usePrzebieg<Kandydat, { male: boolean }>(onZamknij, async (k, wyslij) => {
    const z = await wczytajPlik(await pobierzZdjecieOferty(k.ofertaId));
    const g = await zlozGotowy(pngZrodla(z), "image/png");
    const w = await wyslij({ twId: k.twId, gotowy: g.base64, plik: `oferta ${k.ofertaId}`, zrodlo: "allegro" });
    /* Małe zdjęcie tylko liczymy: małe jest lepsze niż żadne. */
    return { stan: "gotowe", wSubiekcie: w.wSubiekcie, dane: { male: Math.max(z.szer, z.wys) < MALY_BOK } };
  });
  const s = useSprawdzanieOfert({ p, zbierz: zbierzBezZdjecia, slowa: SLOWA, wyczysc: () => setOdznaczone(new Set()) });
  const { spr } = s;

  const wybrane = (spr?.kandydaci ?? []).filter((k) => !odznaczone.has(k.twId));
  const kodem = (spr?.kandydaci ?? []).filter(poKodzie).length;
  const malych = p.gotowe.filter((g) => g.dane.male).length;
  const wysylka = p.trwa || p.poWysylce;

  const przelacz = (twId: number) => setOdznaczone((o) => {
    const n = new Set(o);
    if (n.has(twId)) n.delete(twId); else n.add(twId);
    return n;
  });

  let tresc: React.ReactNode;
  if (s.postep) {
    tresc = <p role="status" className="text-sm text-slate-700">
      {p.zatrzymuje ? "Zatrzymuję sprawdzanie…" : s.zdanie}</p>;
  } else if (s.wylaczone) {
    tresc = <Blad>{s.wylaczone}</Blad>;
  } else if (s.indeksStanal) {
    tresc = <IndeksStanal s={s}>
      {s.stanIndeksu && <p className="text-sm text-slate-700">{zdanieIndeksu(s.stanIndeksu)}</p>}
    </IndeksStanal>;
  } else if (!spr) {
    /* Krok 1: wyjaśnienie i jeden przycisk na dole. Nic jeszcze nie pytamy. */
    tresc = <div className="flex flex-col items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-6 text-center">
      <Store size={38} className="text-slate-500" aria-hidden="true" />
      <p className="text-tresc font-semibold text-slate-800">Zdjęcia kartotek z Twoich ofert na Allegro</p>
      <p className="text-sm text-slate-700">Sprawdzę każdy towar bez zdjęcia. Gdy ma ofertę o tym samym
        symbolu albo kodzie producenta, pokażę jej zdjęcie główne. Nic nie dodam, zanim nie klikniesz „Dodaj”.</p>
      {s.stanIndeksu && <p className="text-sm text-slate-700">{zdanieIndeksu(s.stanIndeksu)}</p>}
      <p className="text-sm text-slate-600">Tła nie usuwamy. Zdjęcie idzie jako biały kwadrat.</p>
      <Blad>{s.blad}</Blad>
    </div>;
  } else if (!wysylka) {
    /* Krok 2: liczby, potem podgląd do odznaczenia. Jedna decyzja to przycisk na dole. */
    tresc = <div className="flex flex-col gap-3">
      <UwagiSprawdzenia spr={spr} />
      <ul className="divide-y divide-slate-100">
        <Wiersz etykieta="Oferta ze zdjęciem — do dodania" liczba={spr.kandydaci.length}>
          {spr.kandydaci.length > 0 && <p className="text-sm text-slate-600">
            po sygnaturze {spr.kandydaci.length - kodem} · po kodzie producenta {kodem}</p>}
        </Wiersz>
        <Wiersz etykieta="Oferta bez zdjęcia" liczba={spr.bezZdjecia.length}><Nazwy nazwy={spr.bezZdjecia} /></Wiersz>
        <Wiersz etykieta="Bez oferty Allegro" liczba={spr.bezOferty.length}><Nazwy nazwy={spr.bezOferty} /></Wiersz>
        <Wiersz etykieta="Zdjęcie już czeka w kolejce" liczba={spr.czeka.length}><Nazwy nazwy={spr.czeka} /></Wiersz>
        {spr.wieleKartotek.length > 0 && <Wiersz etykieta="Kilka kartotek z tym symbolem — dodaj ręcznie w edytorze"
          liczba={spr.wieleKartotek.length}><Nazwy nazwy={spr.wieleKartotek} /></Wiersz>}
        {spr.kodWKilku.length > 0 && <Wiersz etykieta="Kod producenta w kilku towarach — dodaj ręcznie"
          liczba={spr.kodWKilku.length}><Nazwy nazwy={spr.kodWKilku} /></Wiersz>}
      </ul>
      {spr.kandydaci.length > 0 && <section aria-labelledby="allegro-podglad">
        <h3 id="allegro-podglad" className="text-sm font-semibold text-slate-800">
          Zdjęcia do dodania · odznacz te, które nie pasują</h3>
        <ul className="mt-1 max-h-80 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
          {spr.kandydaci.map((k) => <WierszKandydata key={k.twId} k={k} etykieta={`Dodaj zdjęcie do ${k.symbol}`}
            zaznaczony={!odznaczone.has(k.twId)} onPrzelacz={() => przelacz(k.twId)}>
            <span className="truncate text-slate-600">Oferta: {k.ofertaNazwa}</span>
          </WierszKandydata>)}
        </ul>
      </section>}
    </div>;
  } else {
    /* Krok 3: przebieg i wynik. */
    tresc = <StanPrzebiegu p={p} postep="Postęp importu" zrobiono="Dodano" gotowe="Dodane zdjęcia"
      kolumny={[
        { naglowek: "Oferta", komorka: (k) => <>{k.ofertaNazwa} <span className="font-mono">({k.ofertaId})</span></> },
        { naglowek: "Dopasowanie", klasa: "whitespace-nowrap", komorka: (k) => opisDrogi(k.po) },
      ]}
      arkusz={doArkusza(["Symbol", "Towar", "Oferta", "Nazwa oferty", "Dopasowanie", "Gdzie"],
        p.gotowe.map(({ k, wSubiekcie }) =>
          [k.symbol, k.towar, k.ofertaId, k.ofertaNazwa, opisDrogi(k.po), gdzie(wSubiekcie)]))}
      zrodlo={(k) => `oferta ${k.ofertaId}`}
      recznie="Zdjęcie, które dalej nie przechodzi, dodaj ręcznie w edytorze obok.">
      {malych > 0 && <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
        {zdjec(malych)} ma poniżej {MALY_BOK} px. Poszły bez powiększania, więc na Allegro mogą
        wyglądać słabo. Lepsze zdjęcie podmienisz później w edytorze.</p>}
    </StanPrzebiegu>;
  }

  /* Jedno główne działanie na krok — przycisk na dole okna zmienia się z krokiem. */
  let glowny: React.ReactNode = null;
  if (s.postep || (!s.wylaczone && !spr)) {
    glowny = <PrzyciskSprawdzania s={s} zatrzymuje={p.zatrzymuje} zatrzymaj={p.zatrzymaj} />;
  } else if (spr && wysylka) {
    glowny = <PrzyciskPrzebiegu p={p} />;
  } else if (spr) {
    glowny = <Przycisk wariant="glowny" disabled={wybrane.length === 0} onClick={() => p.zacznij(wybrane)}>
      {wybrane.length ? `Dodaj ${zdjec(wybrane.length)}` : "Nie ma czego dodać"}</Przycisk>;
  }
  const odNowa = spr && !p.trwa && !s.postep;

  return <OknoPrzebiegu p={p} id="allegro-tytul" tytul="Zdjęcia z ofert Allegro" etykietaZamknij="Zamknij okno zdjęć z ofert"
    szerokosc="max-w-2xl"
    pytanie={{ trwa: "Import trwa", zatrzymac: "Zatrzymać go i zamknąć okno?", dalej: "Importuj dalej" }}
    stopka={(glowny || odNowa) && <>
      {odNowa && <Przycisk onClick={s.odNowa}>Sprawdź od nowa</Przycisk>}
      {glowny}
    </>}>{tresc}</OknoPrzebiegu>;
}
