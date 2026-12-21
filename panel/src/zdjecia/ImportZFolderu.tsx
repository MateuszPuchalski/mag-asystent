import React, { useState } from "react";
import { FolderInput } from "lucide-react";
import { useDopasujSymbole } from "../api/zdjecia";
import { Blad, Przycisk, ile } from "../ui";
import { pngZrodla, wczytajPlik, zlozGotowy } from "./obraz";
import {
  MALY_BOK, jedenNaTowar, klasyfikuj, paczki, poKolei, przypiszSymbole, rozbierz, wybierzWariant,
  type Klasa, type Wariant,
} from "./import";
import {
  Nazwy, OknoPrzebiegu, PrzyciskPrzebiegu, StanPrzebiegu, Wiersz, doArkusza, opisBledu, towarow, usePrzebieg, zdjec,
} from "./przebieg";

/* ── IMPORT ZDJĘĆ Z FOLDERU ────────────────────────────────────────────────
   Trzy kroki, w każdym jedno główne działanie (ergonomia, punkt 2):
   wybór plików, podsumowanie z liczbami, przebieg importu.

   Ekran liczy za agenta, zamiast pytać o każdy plik (punkt 5). Klasy
   policzone przed startem odsiewają towary ze zdjęciem i z kolejką, więc
   import nie nadpisze niczego, czego nie powinien (punkt 6).

   Każdy plik idzie jako biały kwadrat bez usuwania tła i bez powiększania,
   decyzją właściciela. Małe zdjęcia tylko liczymy, bo małe jest lepsze
   niż żadne. */

/** `towar` to nazwa kartoteki z Subiekta — w podsumowaniu mówi, KOMU doszło zdjęcie. */
interface DoImportu extends Wariant { symbol: string; twId: number; plik: File; towar: string | null }

/* Ścieżka z folderem, bo przy `min.jpg` czy `miniaturka.jpg` sama nazwa nic nie mówi. */
const sciezka = (p: File) => p.webkitRelativePath || p.name;

interface Sprawdzenie {
  wszystkich: number;
  odrzucone: number;
  niesymbole: string[];
  klasy: Record<Exclude<Klasa, "do_importu">, string[]>;
  /** Symbol → nazwy plików, dla listy nieznanych symboli. */
  plikiSymbolu: Map<string, string[]>;
  lista: DoImportu[];
  nieczytelne: Array<{ nazwa: string; powod: string }>;
  duplikaty: number;
}

const plikow = (n: number) => ile(n, "plik", "pliki", "plików");

export function ImportZFolderu({ onZamknij }: { onZamknij: () => void }) {
  const dopasuj = useDopasujSymbole();
  const [sprawdzam, setSprawdzam] = useState<{ z: number; ile: number } | null>(null);
  const [blad, setBlad] = useState("");
  const [wylaczone, setWylaczone] = useState<string | null>(null);
  const [spr, setSpr] = useState<Sprawdzenie | null>(null);
  const p = usePrzebieg<DoImportu, null>(onZamknij, async (poz, wyslij) => {
    const g = await zlozGotowy(pngZrodla(await wczytajPlik(poz.plik)), "image/png");
    const w = await wyslij({ twId: poz.twId, gotowy: g.base64, plik: poz.plik.name });
    return { stan: "gotowe", wSubiekcie: w.wSubiekcie, dane: null };
  });
  const { zywy } = p;

  async function sprawdz(pliki: File[]) {
    setBlad(""); setWylaczone(null); setSpr(null); p.wyczysc();
    const r = rozbierz(pliki);
    const nazwa = sciezka;
    const nazwyTowarow = new Map<number, string | null>();
    let plikiSymbolu = new Map<string, string[]>();
    const klasy: Sprawdzenie["klasy"] = { ma_zdjecie: [], czeka: [], zablokowany: [], niejednoznaczny: [], wiele_symboli: [], nieznany_symbol: [] };
    const trafione: Array<{ symbol: string; twId: number; pliki: File[] }> = [];
    if (r.pliki.length > 0) {
      setSprawdzam({ z: 0, ile: 0 });
      let d;
      try {
        /* Pytamy o wszystkich kandydatów naraz: który jest symbolem, wie Subiekt. */
        d = await dopasuj.mutateAsync(paczki(r.pliki.flatMap((x) => x.kandydaci.flatMap((l) => l.symbole))));
      } catch (e) {
        if (!zywy.current) return;
        setSprawdzam(null);
        setBlad(`${opisBledu(e)} Nic nie zostało dodane — wybierz pliki jeszcze raz.`);
        return;
      }
      if (!zywy.current) return;
      if (!d.wlaczone) {
        setSprawdzam(null);
        setWylaczone(d.powod ?? "Dodawanie zdjęć jest w tej instalacji wyłączone.");
        return;
      }
      const mapa = new Map(d.pozycje.map((p) => [p.symbol.toUpperCase(), p]));
      const grupy = przypiszSymbole(r.pliki, mapa);
      plikiSymbolu = new Map(grupy.map((g) => [g.symbol, g.pliki.map(nazwa)]));
      for (const g of grupy) {
        /* Kilka towarów w jednej nazwie: zgadywanie dałoby zdjęcie złej kartotece. */
        if (g.wiele) { klasy.wiele_symboli.push(g.symbol); continue; }
        const poz = mapa.get(g.symbol);
        const k = klasyfikuj(poz);
        if (k === "do_importu" && poz?.twId != null) {
          trafione.push({ symbol: g.symbol, twId: poz.twId, pliki: g.pliki });
          nazwyTowarow.set(poz.twId, poz.nazwa);
        }
        else if (k !== "do_importu") klasy[k].push(g.symbol);
      }
    }

    const wybrane = jedenNaTowar(trafione);

    /* Wymiary znamy dopiero z płótna. Czytamy tylko pliki do dodania,
       bo reszta i tak nie pójdzie, a każdy odczyt kosztuje pamięć. */
    const plikiDoCzytania = wybrane.flatMap((w) => w.pliki);
    setSprawdzam({ z: 0, ile: plikiDoCzytania.length });
    const wymiary = new Map<File, Wariant | string>();
    let przeczytane = 0;
    await poKolei(plikiDoCzytania, 4, async (p) => {
      try {
        const z = await wczytajPlik(p);
        wymiary.set(p, { nazwa: p.name, typ: p.type, bajtow: p.size, szer: z.szer, wys: z.wys });
      } catch (e) {
        wymiary.set(p, opisBledu(e));
      }
      przeczytane++;
      if (zywy.current) setSprawdzam({ z: przeczytane, ile: plikiDoCzytania.length });
    });
    if (!zywy.current) return;

    const lista: DoImportu[] = [];
    const nieczytelne: Sprawdzenie["nieczytelne"] = [];
    for (const w of wybrane) {
      const dobre: Array<Wariant & { plik: File }> = [];
      for (const p of w.pliki) {
        const x = wymiary.get(p);
        if (typeof x === "string" || !x) nieczytelne.push({ nazwa: p.name, powod: x ?? "Nie udało się odczytać." });
        else dobre.push({ ...x, plik: p });
      }
      if (dobre.length) {
        lista.push({ ...wybierzWariant(dobre), symbol: w.symbol, twId: w.twId, towar: nazwyTowarow.get(w.twId) ?? null });
      }
    }
    setSprawdzam(null);
    setSpr({
      wszystkich: pliki.length, odrzucone: r.odrzucone.length, niesymbole: r.niesymbole.map(nazwa),
      klasy, plikiSymbolu, lista, nieczytelne, duplikaty: wybrane.filter((w) => w.pliki.length > 1).length,
    });
  }

  const przyjmij = (pliki: FileList | null | undefined) => {
    if (pliki?.length) void sprawdz([...pliki]);
  };

  const lista = spr?.lista ?? [];
  const male = lista.filter((p) => Math.max(p.szer, p.wys) < MALY_BOK).length;

  let tresc: React.ReactNode;
  if (sprawdzam) {
    tresc = <p role="status" className="text-sm text-slate-700">
      {sprawdzam.ile ? `Sprawdzam zdjęcia: ${sprawdzam.z} z ${sprawdzam.ile}…` : "Szukam symboli w Subiekcie…"}</p>;
  } else if (wylaczone) {
    tresc = <Blad>{wylaczone}</Blad>;
  } else if (!spr) {
    /* Krok 1: wybór. Folder i pliki obok siebie, bo folder nie każdemu
       systemowi da się upuścić, a pliki — tak. */
    tresc = <div onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); przyjmij(e.dataTransfer.files); }}
      className="flex min-h-48 flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 p-6 text-center">
      <FolderInput size={38} className="text-slate-500" aria-hidden="true" />
      <p className="text-tresc font-semibold text-slate-800">Upuść tutaj zdjęcia nazwane symbolem towaru</p>
      <p className="text-sm text-slate-600">Nazwa pliku to symbol, np. W08-0501.jpg. Tła nie usuwamy.</p>
      <div className="flex flex-wrap justify-center gap-2">
        <label className="btn-primary cursor-pointer">
          Wybierz folder
          <input type="file" multiple accept="image/*" className="sr-only"
            ref={(el) => { el?.setAttribute("webkitdirectory", ""); }}
            onChange={(e) => { przyjmij(e.target.files); e.target.value = ""; }} />
        </label>
        <label className="btn-secondary cursor-pointer">
          Wybierz pliki
          <input type="file" multiple accept="image/*" className="sr-only"
            onChange={(e) => { przyjmij(e.target.files); e.target.value = ""; }} />
        </label>
      </div>
      <Blad>{blad}</Blad>
    </div>;
  } else if (!p.trwa && !p.poWysylce) {
    /* Krok 2: podsumowanie. Same liczby, a jedna decyzja to przycisk na dole. */
    const nieznane = spr.klasy.nieznany_symbol.flatMap((s) => spr.plikiSymbolu.get(s) ?? [s]);
    tresc = <div className="flex flex-col gap-3">
      <p className="text-sm text-slate-700">Wybrano {plikow(spr.wszystkich)}.</p>
      <ul className="divide-y divide-slate-100">
        <Wiersz etykieta="Do dodania" liczba={lista.length} />
        <Wiersz etykieta="Mają już zdjęcie" liczba={spr.klasy.ma_zdjecie.length} />
        <Wiersz etykieta="Zdjęcie czeka w kolejce do Subiekta" liczba={spr.klasy.czeka.length} />
        <Wiersz etykieta="Zablokowane w Subiekcie" liczba={spr.klasy.zablokowany.length} />
        <Wiersz etykieta="Kilka kartotek z tym symbolem — dodaj ręcznie w edytorze" liczba={spr.klasy.niejednoznaczny.length}>
          <Nazwy nazwy={spr.klasy.niejednoznaczny.flatMap((s) => spr.plikiSymbolu.get(s) ?? [s])} /></Wiersz>
        <Wiersz etykieta="Kilka różnych symboli w jednej nazwie — dodaj ręcznie w edytorze" liczba={spr.klasy.wiele_symboli.length}>
          <Nazwy nazwy={spr.klasy.wiele_symboli.flatMap((s) => (spr.plikiSymbolu.get(s) ?? []).map((n) => `${n} (${s})`))} /></Wiersz>
        <Wiersz etykieta="Nie ma takiego symbolu w Subiekcie" liczba={spr.klasy.nieznany_symbol.length}>
          <Nazwy nazwy={nieznane} /></Wiersz>
        <Wiersz etykieta="Ani nazwa pliku, ani folder nie mają symbolu" liczba={spr.niesymbole.length}>
          <Nazwy nazwy={spr.niesymbole} /></Wiersz>
        {spr.nieczytelne.length > 0 && <Wiersz etykieta="Pliki, których nie da się odczytać" liczba={spr.nieczytelne.length}>
          <Nazwy nazwy={spr.nieczytelne.map((n) => `${n.nazwa} — ${n.powod}`)} /></Wiersz>}
        {spr.odrzucone > 0 && <Wiersz etykieta="Pliki, które nie są zdjęciami" liczba={spr.odrzucone} />}
      </ul>
      {spr.duplikaty > 0 && <p className="text-sm text-slate-700">
        {towarow(spr.duplikaty)} ma po kilka plików. Biorę ten z większą liczbą pikseli.</p>}
      {male > 0 && <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
        {zdjec(male)} z {lista.length} ma poniżej {MALY_BOK} px. Pójdą bez powiększania, więc na
        Allegro mogą wyglądać słabo. Lepsze zdjęcie podmienisz później w edytorze.</p>}
    </div>;
  } else {
    /* Krok 3: przebieg i wynik. */
    tresc = <StanPrzebiegu p={p} postep="Postęp importu" zrobiono="Dodano" gotowe="Dodane zdjęcia"
      kolumny={[{ naglowek: "Plik", klasa: "break-all", komorka: (k) => sciezka(k.plik) }]}
      arkusz={doArkusza(["Symbol", "Towar", "Plik"], p.gotowe.map(({ k }) => [k.symbol, k.towar ?? "", sciezka(k.plik)]))}
      zrodlo={(k) => k.plik.name}
      recznie="Plik, który dalej nie przechodzi, dodaj ręcznie w edytorze obok." />;
  }

  /* Jedno główne działanie na krok — przycisk na dole okna zmienia się z krokiem. */
  let glowny: React.ReactNode = null;
  if (p.trwa || p.poWysylce) {
    glowny = <PrzyciskPrzebiegu p={p} />;
  } else if (spr && !sprawdzam) {
    glowny = <Przycisk wariant="glowny" disabled={lista.length === 0} onClick={() => p.zacznij(lista)}>
      {lista.length ? `Dodaj ${zdjec(lista.length)}` : "Nie ma czego dodać"}</Przycisk>;
  }

  return <OknoPrzebiegu p={p} id="import-tytul" tytul="Import zdjęć z folderu" etykietaZamknij="Zamknij okno importu"
    szerokosc="max-w-xl"
    pytanie={{ trwa: "Import trwa", zatrzymac: "Zatrzymać go i zamknąć okno?", dalej: "Importuj dalej" }}
    stopka={(glowny || (spr && !p.trwa)) && <>
      {spr && !p.trwa && <Przycisk onClick={() => { setSpr(null); p.wyczysc(); }}>Wybierz inne pliki</Przycisk>}
      {glowny}
    </>}>{tresc}</OknoPrzebiegu>;
}
