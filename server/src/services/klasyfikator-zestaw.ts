import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  BladKluczaCopilota, BladLacznosciCopilota, BladLimituCopilota, BladPrzeciazeniaCopilota,
} from "../adapters/copilot.js";
import {
  wejscieDoPowtorki, wilson, type NadawcaKlasyfikacji, type Udzial,
} from "./copilot-klasyfikacja.js";
import { kodBledu, zapiszWKsiedze } from "./copilot-ksiega.js";
import { kosztUsd, type Tokeny } from "./copilot-koszt.js";
import { zostalyDaneOsobowe, type TrescBezpieczna } from "./copilot-maskowanie.js";
import { walidujOdpowiedz } from "./klasyfikacja-polityka.js";
import { TAKSONOMIA_WERSJA } from "./klasyfikacja-slownik.js";
import { mediana } from "./raporty.js";

/* ── Zestaw testowy klasyfikatora ────────────────────────────────────────────
   Puszcza wiadomości z etykietą człowieka jeszcze raz, innym modelem,
   wysiłkiem albo instrukcją, i mówi, czy zmiana pomogła. Ocenia kod, nie
   model: kategoria zgadza się z etykietą agenta albo nie.

   PODZIAŁ NA NAUKĘ I SPRAWDZIAN. Kto poprawia instrukcję, czyta wyłącznie
   porażki z nauki. Sprawdzian mówi, czy poprawka działa na sprawach, których
   poprawiający nie widział. Bez niego instrukcja dopasowana do znanych spraw
   wyglądałaby na lepszą, niż jest. Część wynika ze skrótu numeru wiadomości
   i ziarna, więc sprawa nie przeskakuje między częściami z przebiegu na
   przebieg, a nowe etykiety same rozkładają się na obie części.

   POWTÓRKI I SZUM. Model z tym samym wejściem nie odpowiada zawsze tak samo.
   Każda sprawa idzie kilka razy, a porównanie dwóch wariantów liczy przedział
   ufności różnicy na parach spraw. Różnica w granicach szumu to brak wyniku,
   nie mały wynik.

   PRÓBKA JEST SKRZYWIONA. Agent częściej poprawia pomyłkę, niż potwierdza
   trafienie, więc trafność tutaj wychodzi niższa niż w biurze. Do porównania
   wariantów to nie przeszkadza: oba dostają te same trudne sprawy.

   TREŚĆ NIE WYCHODZI INNĄ DROGĄ. Do dostawcy idzie wątek zamaskowany dzisiejszym
   kodem, a sprawa, która nie przechodzi kontroli maskowania, do modelu nie
   idzie. Wynik w JSON-ie niesie numery i kategorie, bez treści. Treść ma
   wyłącznie plik porażek z nauki, na życzenie.                              */

/** Zadanie w księdze. Osobne od `klasyfikacja`, bo sufit godzinowy taktu liczy tylko je. */
export const ZADANIE_ZESTAWU_KLASYFIKATORA = "klasyfikacja_zestaw";

/** Udział spraw w sprawdzianie. Jedna trzecia zostawia nauce dość porażek do czytania. */
export const UDZIAL_SPRAWDZIANU = 1 / 3;

export type Czesc = "nauka" | "sprawdzian";
export const CZESCI: readonly Czesc[] = ["nauka", "sprawdzian"];

/** Część sprawy ze skrótu ziarna i numeru wiadomości. Stała między przebiegami. */
export function czescSprawy(messageId: number, ziarno: string): Czesc {
  const h = createHash("sha256").update(`${ziarno}:${messageId}`).digest();
  return h.readUInt32BE(0) / 0x1_0000_0000 < UDZIAL_SPRAWDZIANU ? "sprawdzian" : "nauka";
}

export interface SprawaKlasyfikatora {
  decyzjaId: number;
  messageId: number;
  rozmowaId: number;
  /** Etykieta człowieka: to, co ma wyjść. */
  czlowiek: string;
  /** Co powiedział klasyfikator biura. Punkt odniesienia, nie wynik przebiegu. */
  modelBiura: string | null;
  skrotBiura: string | null;
  czesc: Czesc;
}

/**
 * Sprawy z etykietą człowieka w bieżącym słowniku, od najnowszej.
 * Bierze tylko decyzje, przy których pytano model: wąskie mapowanie i sam
 * załącznik nie mają skrótu wejścia i nie mają czego powtarzać.
 */
export function sprawyKlasyfikatora(
  database: DatabaseSync, o: { ziarno: string; od?: string | null; limit: number },
): SprawaKlasyfikatora[] {
  const wiersze = database.prepare(`SELECT id, message_id, conversation_id,
      kategoria_czlowieka, kategoria_modelu, kontekst_hash
    FROM decyzja_klasyfikacji
    WHERE aktywna=1 AND kategoria_czlowieka IS NOT NULL AND kontekst_hash IS NOT NULL
      AND taksonomia_wersja=? AND at >= ?
    ORDER BY id DESC LIMIT ?`)
    .all(TAKSONOMIA_WERSJA, o.od ?? "", o.limit) as Array<{
      id: number; message_id: number; conversation_id: number;
      kategoria_czlowieka: string; kategoria_modelu: string | null; kontekst_hash: string }>;
  return wiersze.map((w) => ({
    decyzjaId: Number(w.id), messageId: Number(w.message_id), rozmowaId: Number(w.conversation_id),
    czlowiek: w.kategoria_czlowieka, modelBiura: w.kategoria_modelu, skrotBiura: w.kontekst_hash,
    czesc: czescSprawy(Number(w.message_id), o.ziarno),
  }));
}

/** Zgrubna wycena ze średnich tokenów rozpoznań biura. `null` = brak historii. */
export function wycenaKlasyfikatora(
  database: DatabaseSync, model: string, wywolan: number,
): number | null {
  const s = database.prepare(`SELECT AVG(tokeny_wej) wej, AVG(tokeny_wyj) wyj,
      AVG(tokeny_cache_zapis) zapis, AVG(tokeny_cache_odczyt) odczyt, COUNT(*) n
    FROM (SELECT * FROM copilot_wywolanie WHERE zadanie='klasyfikacja' AND wynik='ok'
          ORDER BY id DESC LIMIT 200)`).get() as
    { wej: number | null; wyj: number | null; zapis: number | null; odczyt: number | null; n: number };
  if (!s.n) return null;
  const t: Tokeny = {
    wej: Number(s.wej), wyj: Number(s.wyj), cacheZapis: Number(s.zapis), cacheOdczyt: Number(s.odczyt),
  };
  return kosztUsd(model, t) * wywolan;
}

/** Jedna odpowiedź modelu w przebiegu. `kategoria: null` = błąd albo odpowiedź spoza słownika. */
export interface Proba {
  kategoria: string | null;
  blad: string | null;
  /** Uzasadnienie modelu. Trzymane w pamięci dla pliku porażek, nie idzie do JSON-a. */
  uzasadnienie: string | null;
}

export interface SprawaWPrzebiegu extends SprawaKlasyfikatora {
  /** Dlaczego sprawy nie puszczono; `null` = puszczona. */
  pominieta: string | null;
  /** Czy dzisiejsze wejście różni się od tego, na którym liczyło biuro. */
  wejscieInne: boolean;
  proby: Proba[];
  /** Zamaskowane wejście. Tylko w pamięci, dla pliku porażek. */
  wejscie: TrescBezpieczna | null;
}

export interface PrzebiegKlasyfikatora {
  sprawy: SprawaWPrzebiegu[];
  usd: number;
  msMediana: number | null;
  /** Zdanie dla człowieka, gdy przebieg stanął na dostawcy. */
  przerwano: string | null;
}

/**
 * Przebieg wariantu. Zadania idą po powtórkach, nie po sprawach, więc
 * przerwany przebieg ma pierwszą powtórkę całego zestawu, a nie trzy
 * powtórki połowy spraw.
 */
export async function przebiegKlasyfikatora(
  database: DatabaseSync, sprawy: SprawaKlasyfikatora[],
  o: {
    nadaj: NadawcaKlasyfikacji; powtorzen: number; rownolegle?: number;
    /** Wariant do wierszy błędu: dostawca, który odmówił, nie oddaje ani modelu, ani wersji. */
    wariant?: { model: string; wersja: string };
    postep?: (zrobione: number, wszystkich: number) => void; teraz?: () => Date;
  },
): Promise<PrzebiegKlasyfikatora> {
  const teraz = o.teraz ?? (() => new Date());
  const wynik: SprawaWPrzebiegu[] = sprawy.map((s) => {
    const w = wejscieDoPowtorki(database, s.messageId);
    if (!w) return { ...s, pominieta: "brak treści wiadomości", wejscieInne: false, proby: [], wejscie: null };
    /* Ta sama asercja co w biurze, przed siecią. */
    if (zostalyDaneOsobowe(String(w.tresc))) {
      return { ...s, pominieta: "maskowanie nie oczyściło treści", wejscieInne: false, proby: [], wejscie: null };
    }
    return { ...s, pominieta: null, wejscieInne: w.skrot !== s.skrotBiura, proby: [], wejscie: w.tresc };
  });

  const zadania: Array<{ s: SprawaWPrzebiegu; r: number }> = [];
  for (let r = 0; r < o.powtorzen; r++) {
    for (const s of wynik) if (!s.pominieta) zadania.push({ s, r });
  }
  let usd = 0;
  const czasy: number[] = [];
  let przerwano: string | null = null;
  let nastepne = 0;
  let zrobione = 0;

  const pracownik = async () => {
    while (!przerwano && nastepne < zadania.length) {
      const { s, r } = zadania[nastepne++]!;
      try {
        const odp = await o.nadaj(s.wejscie!);
        usd += kosztUsd(odp.model, odp.zuzycie);
        czasy.push(odp.ms);
        const w = walidujOdpowiedz(odp.surowa);
        s.proby[r] = w.ok
          ? { kategoria: w.odp.kategoria, blad: null, uzasadnienie: w.odp.uzasadnienie }
          : { kategoria: null, blad: w.powod, uzasadnienie: null };
        zapiszWKsiedze(database, {
          zadanie: ZADANIE_ZESTAWU_KLASYFIKATORA, conversationId: s.rozmowaId, model: odp.model,
          zuzycie: odp.zuzycie, ms: odp.ms, wynik: w.ok ? "ok" : "blad",
          blad: w.ok ? null : w.powod, kodBledu: w.ok ? null : "spoza_slownika",
          przezUserId: null, at: teraz(), wersjaInstrukcji: odp.promptWersja, zrodlo: "eval",
          kategoria: w.ok ? w.odp.kategoria : null,
        });
      } catch (e) {
        const powod = (e as Error).message;
        s.proby[r] = { kategoria: null, blad: powod, uzasadnienie: null };
        zapiszWKsiedze(database, {
          zadanie: ZADANIE_ZESTAWU_KLASYFIKATORA, conversationId: s.rozmowaId,
          model: o.wariant?.model ?? "", wersjaInstrukcji: o.wariant?.wersja,
          wynik: "blad", blad: (e as { slad?: string }).slad || powod, kodBledu: kodBledu(e),
          przezUserId: null, at: teraz(), zrodlo: "eval",
        });
        /* Stan dostawcy, nie tej sprawy: dalsze wywołania tylko by płaciły. */
        if (e instanceof BladLimituCopilota || e instanceof BladKluczaCopilota
          || e instanceof BladPrzeciazeniaCopilota || e instanceof BladLacznosciCopilota) {
          przerwano = powod;
        }
      }
      o.postep?.(++zrobione, zadania.length);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, o.rownolegle ?? 4) }, pracownik));

  return { sprawy: wynik, usd: Number(usd.toFixed(6)), msMediana: mediana(czasy), przerwano };
}

/* ── Wynik do pliku: same numery i kategorie ─────────────────────────────── */

export interface WynikKlasyfikatora {
  wariant: { model: string; wysilek: string; wersja: string };
  ziarno: string;
  powtorzen: number;
  at: string;
  usd: number;
  msMediana: number | null;
  przerwano: string | null;
  sprawy: Array<{
    messageId: number; czesc: Czesc; czlowiek: string; modelBiura: string | null;
    wejscieInne: boolean; pominieta: string | null;
    /** Kategoria z każdej powtórki; `null` = błąd, brak odpowiedzi albo kategoria spoza słownika. */
    odpowiedzi: Array<string | null>;
  }>;
}

export function wynikDoPliku(
  p: PrzebiegKlasyfikatora,
  m: { wariant: WynikKlasyfikatora["wariant"]; ziarno: string; powtorzen: number; at: Date },
): WynikKlasyfikatora {
  return {
    wariant: m.wariant, ziarno: m.ziarno, powtorzen: m.powtorzen, at: m.at.toISOString(),
    usd: p.usd, msMediana: p.msMediana, przerwano: p.przerwano,
    sprawy: p.sprawy.map((s) => ({
      messageId: s.messageId, czesc: s.czesc, czlowiek: s.czlowiek, modelBiura: s.modelBiura,
      wejscieInne: s.wejscieInne, pominieta: s.pominieta,
      odpowiedzi: Array.from({ length: s.pominieta ? 0 : m.powtorzen },
        (_, r) => s.proby[r]?.kategoria ?? null),
    })),
  };
}

/* ── Ocena jednego wariantu ──────────────────────────────────────────────── */

export interface OcenaCzesci {
  spraw: number;
  /** Trafne próby wśród prób z odpowiedzią. Błędy liczą się osobno. */
  trafnosc: Udzial | null;
  /** Trafność każdej powtórki z osobna. Rozrzut tych liczb to szum przebiegu. */
  wgPowtorki: Array<number | null>;
  /** Sprawy, w których powtórki dały różne kategorie. */
  niestabilnych: number;
  /** Próby bez kategorii: błąd dostawcy albo odpowiedź spoza słownika. */
  bledow: number;
  /** Zgodność klasyfikatora biura z etykietą, na tych samych sprawach. */
  biuro: Udzial | null;
}

/** Wynik sprawy: udział trafnych powtórek. `null` = żadna powtórka nie odpowiedziała. */
export function wynikSprawy(s: WynikKlasyfikatora["sprawy"][number]): number | null {
  const z = s.odpowiedzi.filter((x): x is string => x !== null);
  return z.length ? z.filter((x) => x === s.czlowiek).length / z.length : null;
}

export function ocenCzesc(w: WynikKlasyfikatora, czesc: Czesc): OcenaCzesci {
  const sprawy = w.sprawy.filter((s) => s.czesc === czesc && !s.pominieta);
  const proby = sprawy.flatMap((s) => s.odpowiedzi.map((o) => ({ o, s })));
  const z = proby.filter((p) => p.o !== null);
  const wgPowtorki = Array.from({ length: w.powtorzen }, (_, r) => {
    const n = sprawy.filter((s) => s.odpowiedzi[r] != null);
    return n.length
      ? Number((n.filter((s) => s.odpowiedzi[r] === s.czlowiek).length / n.length).toFixed(3))
      : null;
  });
  const zBiurem = sprawy.filter((s) => s.modelBiura);
  return {
    spraw: sprawy.length,
    trafnosc: wilson(z.filter((p) => p.o === p.s.czlowiek).length, z.length),
    wgPowtorki,
    niestabilnych: sprawy.filter((s) =>
      new Set(s.odpowiedzi.filter((x) => x !== null)).size > 1).length,
    bledow: proby.length - z.length,
    biuro: wilson(zBiurem.filter((s) => s.modelBiura === s.czlowiek).length, zBiurem.length),
  };
}

/** Pomyłki z nauki: „człowiek → model", od najczęstszej. Sprawdzian zostaje ślepy. */
export function pomylkiNauki(w: WynikKlasyfikatora): Array<{ czlowiek: string; model: string; ile: number }> {
  const licz = new Map<string, { czlowiek: string; model: string; ile: number }>();
  for (const s of w.sprawy) {
    if (s.czesc !== "nauka" || s.pominieta) continue;
    for (const o of s.odpowiedzi) {
      if (o === null || o === s.czlowiek) continue;
      const k = `${s.czlowiek}>${o}`;
      const b = licz.get(k) ?? { czlowiek: s.czlowiek, model: o, ile: 0 };
      b.ile += 1;
      licz.set(k, b);
    }
  }
  return [...licz.values()].sort((a, b) => b.ile - a.ile);
}

/* ── Porównanie dwóch wariantów ──────────────────────────────────────────── */

export type Werdykt = "zostaw" | "przeuczenie" | "regres" | "szum";

export interface PorownanieCzesci {
  par: number;
  /** Średnia różnica wyniku sprawy (nowy − bazowy) z przedziałem 95 %. */
  roznica: number;
  dolna: number;
  gorna: number;
}

export interface Porownanie {
  nauka: PorownanieCzesci | null;
  sprawdzian: PorownanieCzesci | null;
  /** Zmiana kosztu na sprawę w USD (nowy − bazowy). */
  usdNaSprawe: number | null;
  werdykt: Werdykt;
  powod: string;
}

/**
 * Średnia różnica z przedziałem 95 % z listy różnic na PARACH spraw (ta sama
 * sprawa w obu przebiegach). Para usuwa z porównania trudność samej sprawy,
 * więc przedział jest węższy niż z dwóch osobnych trafności przy tej samej
 * liczbie wywołań. Wspólna dla zestawu klasyfikatora i evala szkiców, żeby
 * „ponad szum" znaczyło w obu to samo.
 */
export function przedzialRoznic(d: readonly number[]): PorownanieCzesci | null {
  if (d.length < 2) return null;
  const sr = d.reduce((p, x) => p + x, 0) / d.length;
  const sd = Math.sqrt(d.reduce((p, x) => p + (x - sr) ** 2, 0) / (d.length - 1));
  const pol = 1.96 * sd / Math.sqrt(d.length);
  const r = (x: number) => Number(x.toFixed(3));
  return { par: d.length, roznica: r(sr), dolna: r(sr - pol), gorna: r(sr + pol) };
}

function roznicaCzesci(a: WynikKlasyfikatora, b: WynikKlasyfikatora, czesc: Czesc): PorownanieCzesci | null {
  const zA = new Map(a.sprawy.filter((s) => s.czesc === czesc && !s.pominieta)
    .map((s) => [s.messageId, wynikSprawy(s)]));
  const d: number[] = [];
  for (const s of b.sprawy) {
    if (s.czesc !== czesc || s.pominieta) continue;
    const x = zA.get(s.messageId);
    const y = wynikSprawy(s);
    if (x != null && y != null) d.push(y - x);
  }
  return przedzialRoznic(d);
}

/**
 * Reguły zatrzymania poprawki, w tej kolejności:
 * regres na którejkolwiek części cofa poprawkę; poprawa nauki bez poprawy
 * sprawdzianu to przeuczenie i też ją cofa; poprawa obu zostaje. Reszta to
 * szum: zmiana mniejsza niż to, co przebieg potrafi odróżnić od przypadku.
 */
export function werdyktPorownania(
  nauka: PorownanieCzesci | null, sprawdzian: PorownanieCzesci | null,
): { werdykt: Werdykt; powod: string } {
  const lepiej = (c: PorownanieCzesci | null) => !!c && c.dolna > 0;
  const gorzej = (c: PorownanieCzesci | null) => !!c && c.gorna < 0;
  if (gorzej(nauka) || gorzej(sprawdzian)) {
    return { werdykt: "regres", powod: "Wynik spadł ponad szum. Cofnij poprawkę." };
  }
  if (lepiej(nauka) && lepiej(sprawdzian)) {
    return { werdykt: "zostaw", powod: "Nauka i sprawdzian poprawiły się ponad szum. Poprawka zostaje." };
  }
  if (lepiej(nauka)) {
    return {
      werdykt: "przeuczenie",
      powod: "Nauka się poprawiła, a sprawdzian nie. Poprawka pasuje do znanych spraw. Cofnij ją.",
    };
  }
  return {
    werdykt: "szum",
    powod: "Różnica mieści się w szumie. Nie scalaj tego jako poprawy. "
      + "Przy tańszym wariancie to dobra wiadomość: taniej, bez straty, której da się dowieść.",
  };
}

export function porownaj(bazowy: WynikKlasyfikatora, nowy: WynikKlasyfikatora): Porownanie {
  if (bazowy.ziarno !== nowy.ziarno) {
    throw new Error(`Różne ziarna (${bazowy.ziarno} i ${nowy.ziarno}) dają różne sprawdziany. `
      + "Puść oba warianty z tym samym --ziarno.");
  }
  const nauka = roznicaCzesci(bazowy, nowy, "nauka");
  const sprawdzian = roznicaCzesci(bazowy, nowy, "sprawdzian");
  const naSprawe = (w: WynikKlasyfikatora) => {
    const n = w.sprawy.filter((s) => !s.pominieta).length;
    return n ? w.usd / n : null;
  };
  const a = naSprawe(bazowy);
  const b = naSprawe(nowy);
  const usdNaSprawe = a === null || b === null ? null : Number((b - a).toFixed(6));
  return { nauka, sprawdzian, usdNaSprawe, ...werdyktPorownania(nauka, sprawdzian) };
}

/* ── Raporty ─────────────────────────────────────────────────────────────── */

const proc = (x: number | null | undefined) => (x == null ? "—" : `${(x * 100).toFixed(1)} %`);
const udzial = (u: Udzial | null) =>
  (u ? `${proc(u.p)} (${proc(u.dolna)}–${proc(u.gorna)}, ${u.k}/${u.n})` : "—");
const pp = (x: number) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)} pkt`;

export function raportKlasyfikatora(w: WynikKlasyfikatora, porownanie?: Porownanie | null): string {
  const pominiete = w.sprawy.filter((s) => s.pominieta);
  const inne = w.sprawy.filter((s) => !s.pominieta && s.wejscieInne).length;
  const linie = [
    `# Zestaw klasyfikatora: ${w.wariant.model}, wysiłek ${w.wariant.wysilek}, instrukcja ${w.wariant.wersja}`,
    "",
    `Spraw: ${w.sprawy.length - pominiete.length} (pominiętych ${pominiete.length}). `
      + `Powtórzeń: ${w.powtorzen}. Ziarno: ${w.ziarno}. `
      + `Koszt: ${w.usd.toFixed(4)} USD. Mediana czasu: ${w.msMediana ?? "—"} ms.`,
    ...(inne ? [`Wejście inne niż w dniu decyzji: ${inne} spraw. Zmienił się wątek albo maskowanie.`] : []),
    ...(w.przerwano ? [`**Przebieg przerwany:** ${w.przerwano}`] : []),
    "",
    "| część | spraw | trafność (95 %) | per powtórka | niestabilnych | błędów | biuro na tych sprawach |",
    "|---|---|---|---|---|---|---|",
  ];
  for (const c of CZESCI) {
    const o = ocenCzesc(w, c);
    linie.push(`| ${c} | ${o.spraw} | ${udzial(o.trafnosc)} | ${o.wgPowtorki.map(proc).join(" / ")} `
      + `| ${o.niestabilnych} | ${o.bledow} | ${udzial(o.biuro)} |`);
  }
  linie.push("",
    "Biuro to pierwsza odpowiedź klasyfikatora z dnia decyzji, jedna próba. Próbka jest skrzywiona: "
    + "agent częściej poprawia pomyłkę, niż potwierdza trafienie.");

  const sprawdzian = ocenCzesc(w, "sprawdzian");
  if (sprawdzian.niestabilnych > sprawdzian.spraw / 5) {
    linie.push("", "**Szum wysoki:** ponad co piąta sprawa sprawdzianu zmienia kategorię między powtórkami. "
      + "Dołóż powtórzeń, zanim uwierzysz małej różnicy.");
  }
  const pomylki = pomylkiNauki(w).slice(0, 10);
  if (pomylki.length) {
    linie.push("", "## Najczęstsze pomyłki w nauce (człowiek → model)", "");
    for (const p of pomylki) linie.push(`- ${p.czlowiek} → ${p.model}: ${p.ile}`);
  }
  if (porownanie) {
    linie.push("", "## Porównanie z wariantem bazowym", "");
    for (const c of CZESCI) {
      const r = porownanie[c];
      linie.push(r ? `- ${c}: ${pp(r.roznica)} (95 %: ${pp(r.dolna)} do ${pp(r.gorna)}, par ${r.par})`
        : `- ${c}: za mało wspólnych spraw`);
    }
    if (porownanie.usdNaSprawe !== null) {
      linie.push(`- koszt na sprawę: ${porownanie.usdNaSprawe >= 0 ? "+" : ""}${porownanie.usdNaSprawe.toFixed(6)} USD`);
    }
    linie.push("", `**Werdykt: ${porownanie.werdykt}.** ${porownanie.powod}`);
  }
  return `${linie.join("\n")}\n`;
}

/**
 * Porażki z NAUKI z zamaskowanym wejściem — materiał dla tego, kto poprawia
 * instrukcję. Sprawdzianu tu nie ma z założenia: kto go przeczyta, ten
 * dopasuje do niego instrukcję i sprawdzian przestanie sprawdzać.
 * Porażka to sprawa, w której większość powtórek chybiła.
 */
export function porazkiNauki(p: PrzebiegKlasyfikatora): string {
  const linie = [
    "# Porażki klasyfikatora w nauce",
    "",
    "Zamaskowana treść rozmów. Skasuj plik po przeczytaniu.",
    "Poprawiaj przyczynę, nie sprawę: brakującą regułę albo mylącą granicę kategorii.",
    "Nie wklejaj treści tych rozmów do instrukcji.",
  ];
  for (const s of p.sprawy) {
    if (s.czesc !== "nauka" || s.pominieta || !s.wejscie) continue;
    const z = s.proby.filter((x) => x?.kategoria);
    if (!z.length || z.filter((x) => x.kategoria === s.czlowiek).length * 2 > z.length) continue;
    linie.push("", `## Wiadomość ${s.messageId}: człowiek ${s.czlowiek}`, "",
      ...s.proby.map((x, i) => `- powtórka ${i + 1}: ${x?.kategoria ?? `błąd (${x?.blad ?? "?"})`}`
        + (x?.uzasadnienie ? ` — ${x.uzasadnienie}` : "")),
      "", "```", String(s.wejscie), "```");
  }
  return `${linie.join("\n")}\n`;
}
