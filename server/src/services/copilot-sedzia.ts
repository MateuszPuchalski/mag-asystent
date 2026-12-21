import type { DatabaseSync } from "node:sqlite";
import {
  BladKluczaCopilota, BladLacznosciCopilota, BladLimituCopilota, BladPrzeciazeniaCopilota,
} from "../adapters/copilot.js";
import { wilson, type Udzial } from "./copilot-klasyfikacja.js";
import { kodBledu, zapiszWKsiedze } from "./copilot-ksiega.js";
import { kosztUsd, type Tokeny } from "./copilot-koszt.js";
import type { TrescBezpieczna } from "./copilot-maskowanie.js";
import type { FaktyBezpieczne } from "./copilot-szkic.js";
import type { WejscieSzkicu } from "./copilot-wejscie.js";
import type { LosSzkicu, Przebieg, SprawaZestawu, StanSzkicu } from "./copilot-zestaw.js";
import { logEvent } from "./events.js";
import {
  czescSprawy, przedzialRoznic, werdyktPorownania, type Czesc, type PorownanieCzesci, type Werdykt,
} from "./klasyfikator-zestaw.js";

/* ── Eval szkiców: sędzia-model i jego kalibracja ────────────────────────────
   Zestaw szkiców (`copilot-zestaw.ts`) mówi, czy szkic przechodzi sita, ile
   kosztuje i jak blisko jest wysłanej odpowiedzi. Nie mówi, czy jest DOBRY.
   Bez tej liczby agent nie ma jak sam się poprawiać, bo nie wie, czy zmiana
   pomogła. Ten plik dokłada ją sędzią-modelem, wyłącznie w zestawie, nigdy
   przy kliencie, bo przy kliencie ostatnie słowo ma człowiek.

   SĘDZIEMU WIERZYMY DOPIERO PO KALIBRACJI. Kalibracja ocenia szkice, które
   biuro już oceniło, i liczy zgodność. Sędzia, który nie zgadza się z biurem,
   mierzy własny gust; poprawiamy wtedy rubrykę, nie agenta.

   WYNIK SPRAWY: 1, gdy szkic przechodzi sita i sędzia mówi „bez poprawek";
   0, gdy odpada na sicie albo sędzia chce poprawki; brak, gdy dostawca nie
   odpowiedział. Szkic odrzucony sitem nigdy nie trafia do agenta, więc jest
   tak samo zły jak szkic do poprawy.

   PORÓWNANIE WARIANTÓW idzie regułami zestawu klasyfikatora: części nauka
   i sprawdzian ze skrótu numeru wejścia, różnica na parach spraw i ten sam
   werdykt (`werdyktPorownania`). Kto poprawia instrukcję, czyta porażki
   z nauki. Sprawdzian mówi, czy poprawka działa poza nimi.

   TREŚĆ NIE WYCHODZI. Wynik w pliku i dziennik niosą numery wejść, części,
   kategorie i oceny. Uzasadnienie sędziego bywa cytatem z rozmowy, więc idzie
   wyłącznie do pliku ocen (`--oceny`), który zostaje na serwerze.                         */

/* Enumy czyta model razem z rubryką. Zmiana któregoś podnosi `PROMPT_OCENY`
   tak samo jak zmiana `INSTRUKCJA_OCENY`. */
export const FAKTY_OCENY = ["zgodne", "blad"] as const;
export const TONY_OCENY = ["dobry", "do_poprawy"] as const;
export const OKAZJE_OCENY = ["wykorzystana", "pominieta", "brak"] as const;

export interface OcenaSedziego {
  fakty: (typeof FAKTY_OCENY)[number];
  ton: (typeof TONY_OCENY)[number];
  okazja: (typeof OKAZJE_OCENY)[number];
  doPoprawy: boolean;
  uzasadnienie: string;
}

export interface OdpowiedzSedziego {
  ocena: OcenaSedziego;
  model: string;
  wersja: string;
  zuzycie: Tokeny;
  ms: number;
}

export type NadawcaOceny = (w: {
  watek: TrescBezpieczna; fakty: FaktyBezpieczne; szkic: string;
}) => Promise<OdpowiedzSedziego>;

/** Zadanie w księdze. Osobne od zestawu szkiców, żeby koszt sędziego było widać osobno. */
export const ZADANIE_SEDZIEGO = "szkic_sedzia";

/** Jeden szkic do oceny: wejście, z którego powstał, i to, co z niego wyszło. */
export interface SzkicDoOceny {
  wejscie: WejscieSzkicu;
  tresc: string | null;
  stan: StanSzkicu;
  kategoria: string | null;
}

export type OcenaWSprawie =
  | { stan: "ocena"; ocena: OcenaSedziego; usd: number }
  | { stan: "sito" }
  | { stan: "blad"; kod: string };

export interface PrzebiegOceny {
  oceny: OcenaWSprawie[];
  przerwano: Przebieg["przerwano"];
  usd: number;
}

const SERIA_BLEDOW_SEDZIEGO = 3;

/**
 * Ocena szkiców po kolei, bez równoległości: limit dostawcy jest wspólny
 * z biurem. Szkic odrzucony sitem do sędziego nie idzie, bo jego wynik już
 * znamy. Każde wywołanie zostawia wiersz w księdze, także nieudane.
 */
export async function ocenSzkice(
  database: DatabaseSync, szkice: readonly SzkicDoOceny[],
  o: {
    ocen: NadawcaOceny;
    /** Wersja rubryki do księgi, także przy błędzie, gdy odpowiedź jej nie niesie. */
    rubryka: string;
    teraz?: () => Date;
    postep?: (z: number, w: number) => void;
  },
): Promise<PrzebiegOceny> {
  const oceny: OcenaWSprawie[] = [];
  let przerwano: Przebieg["przerwano"] = null;
  let bledowZRzedu = 0;
  let usd = 0;
  for (const s of szkice) {
    if (przerwano) {
      oceny.push({ stan: "blad", kod: "nie_puszczono" });
      continue;
    }
    if (s.stan.stan === "sito") {
      oceny.push({ stan: "sito" });
      continue;
    }
    if (s.stan.stan === "blad" || s.tresc === null) {
      oceny.push({ stan: "blad", kod: s.stan.stan === "blad" ? s.stan.kod : "brak_tresci" });
      continue;
    }
    const wspolne = {
      zadanie: ZADANIE_SEDZIEGO, conversationId: s.wejscie.conversationId, przezUserId: null,
      at: (o.teraz ?? (() => new Date()))(), zrodlo: "eval" as const, kategoria: s.kategoria,
    };
    try {
      const odp = await o.ocen({ watek: s.wejscie.watek, fakty: s.wejscie.fakty, szkic: s.tresc });
      zapiszWKsiedze(database, {
        ...wspolne, model: odp.model, zuzycie: odp.zuzycie, ms: odp.ms, wynik: "ok",
        wersjaInstrukcji: odp.wersja,
      });
      const koszt = kosztUsd(odp.model, odp.zuzycie);
      usd += koszt;
      oceny.push({ stan: "ocena", ocena: odp.ocena, usd: koszt });
      bledowZRzedu = 0;
    } catch (e) {
      const kod = kodBledu(e);
      zapiszWKsiedze(database, {
        ...wspolne, model: "", wynik: "blad", kodBledu: kod, wersjaInstrukcji: o.rubryka,
        blad: (e as { slad?: string }).slad || (e as Error).message,
      });
      oceny.push({ stan: "blad", kod });
      if (e instanceof BladLimituCopilota) przerwano = "limit";
      if (e instanceof BladKluczaCopilota) przerwano = "klucz";
      if (e instanceof BladPrzeciazeniaCopilota) przerwano = "przeciazenie";
      if (e instanceof BladLacznosciCopilota) przerwano = "lacznosc";
      bledowZRzedu += 1;
      if (!przerwano && bledowZRzedu >= SERIA_BLEDOW_SEDZIEGO) przerwano = "seria_bledow";
    }
    o.postep?.(oceny.length, szkice.length);
  }
  return { oceny, przerwano, usd: Number(usd.toFixed(6)) };
}

/** Wynik sprawy: 1 dobry szkic, 0 szkic do poprawy albo odrzucony sitem, `null` brak oceny. */
export function wynikOceny(o: OcenaWSprawie): number | null {
  if (o.stan === "sito") return 0;
  if (o.stan === "blad") return null;
  return o.ocena.doPoprawy ? 0 : 1;
}

/* ── Kalibracja: sędzia kontra biuro ─────────────────────────────────────── */

/**
 * Losy, które niosą werdykt biura. Wysłany bez zmian = dobry, odrzucony =
 * zły. „Poprawiony" bywa i przecinkiem, i nowym tekstem, więc liczy się
 * osobno i nie wchodzi do zgodności: wynik na nim nic by nie rozstrzygał.
 */
export const LOSY_KALIBRACJI: readonly LosSzkicu[] = ["bez_zmian", "poprawiony", "odrzucony"];

/** Sprawy, w których biuro wydało werdykt o szkicu, który przeszedł sita. */
export function sprawyKalibracji(sprawy: readonly SprawaZestawu[]): SprawaZestawu[] {
  return sprawy.filter((s) => !s.pominieta && s.bazowy.stan === "ok" && s.bazowy.tresc !== null
    && LOSY_KALIBRACJI.includes(s.los));
}

export interface Kalibracja {
  /** Los szkicu u biura × werdykt sędziego. */
  tabela: Array<{ los: LosSzkicu; bezPoprawek: number; doPoprawy: number; bezOceny: number }>;
  /** Zgodność na jasnych werdyktach biura: bez zmian i odrzucony. */
  zgodnosc: Udzial | null;
  /** Ile szkiców odrzuconych przez biuro sędzia też chce poprawić. */
  wykrywaZle: Udzial | null;
  /** Ile szkiców wysłanych bez zmian sędzia też puszcza. */
  przepuszczaDobre: Udzial | null;
  /** Liczba znaczników sędziego, żeby było widać, za co najczęściej gani. */
  znaczniki: { faktyBlad: number; tonDoPoprawy: number; okazjaPominieta: number; ocen: number };
  usd: number;
}

export function kalibracjaSedziego(sprawy: readonly SprawaZestawu[], p: PrzebiegOceny): Kalibracja {
  const tabela = LOSY_KALIBRACJI.map((los) => ({ los, bezPoprawek: 0, doPoprawy: 0, bezOceny: 0 }));
  const licz = { zgodnych: 0, jasnych: 0, zleWykryte: 0, zlych: 0, dobrePuszczone: 0, dobrych: 0 };
  const znaczniki = { faktyBlad: 0, tonDoPoprawy: 0, okazjaPominieta: 0, ocen: 0 };
  sprawy.forEach((s, i) => {
    const o = p.oceny[i];
    const wiersz = tabela.find((t) => t.los === s.los);
    if (!o || !wiersz) return;
    if (o.stan !== "ocena") {
      wiersz.bezOceny += 1;
      return;
    }
    const doPoprawy = o.ocena.doPoprawy;
    if (doPoprawy) wiersz.doPoprawy += 1;
    else wiersz.bezPoprawek += 1;
    znaczniki.ocen += 1;
    if (o.ocena.fakty === "blad") znaczniki.faktyBlad += 1;
    if (o.ocena.ton === "do_poprawy") znaczniki.tonDoPoprawy += 1;
    if (o.ocena.okazja === "pominieta") znaczniki.okazjaPominieta += 1;
    if (s.los === "bez_zmian") {
      licz.jasnych += 1;
      licz.dobrych += 1;
      if (!doPoprawy) {
        licz.zgodnych += 1;
        licz.dobrePuszczone += 1;
      }
    } else if (s.los === "odrzucony") {
      licz.jasnych += 1;
      licz.zlych += 1;
      if (doPoprawy) {
        licz.zgodnych += 1;
        licz.zleWykryte += 1;
      }
    }
  });
  return {
    tabela,
    zgodnosc: wilson(licz.zgodnych, licz.jasnych),
    wykrywaZle: wilson(licz.zleWykryte, licz.zlych),
    przepuszczaDobre: wilson(licz.dobrePuszczone, licz.dobrych),
    znaczniki,
    usd: p.usd,
  };
}

/* ── Wynik evala do pliku i porównanie dwóch wariantów ───────────────────── */

export interface ProbaEvalu {
  /** 1, 0 albo `null` jak w `wynikOceny`. */
  wynik: number | null;
  fakty: OcenaSedziego["fakty"] | null;
  ton: OcenaSedziego["ton"] | null;
  okazja: OcenaSedziego["okazja"] | null;
  /** Kod sita albo błędu, gdy sędzia nie oceniał. */
  kod: string | null;
}

export interface SprawaEvalu {
  wejscieId: number;
  czesc: Czesc;
  kategoria: string | null;
  los: LosSzkicu;
  proby: ProbaEvalu[];
}

export interface WynikEvalu {
  rodzaj: "eval_szkicow";
  ziarno: string;
  wariant: {
    model: string; instrukcja: string; sedzia: string; rubryka: string;
    /** Które fakty zdjęto z wejścia, np. „bez lekcji”; brak = pełne. */
    fakty?: string;
  };
  powtorzen: number;
  at: string;
  /** Koszt szkiców i sędziego razem. */
  usd: number;
  sprawy: SprawaEvalu[];
}

/** Próba z wyniku szkicu i oceny. Bez treści: sama liczba i znaczniki. */
export function probaEvalu(o: OcenaWSprawie, stan: StanSzkicu): ProbaEvalu {
  if (o.stan === "ocena") {
    return { wynik: wynikOceny(o), fakty: o.ocena.fakty, ton: o.ocena.ton, okazja: o.ocena.okazja, kod: null };
  }
  const kod = o.stan === "blad" ? o.kod : stan.stan === "sito" ? stan.kod : null;
  return { wynik: wynikOceny(o), fakty: null, ton: null, okazja: null, kod };
}

/**
 * Składa wynik evala z kilku powtórzeń. Powtórzenie to ten sam zestaw spraw
 * puszczony jeszcze raz: model z tym samym wejściem nie pisze zawsze tak samo,
 * więc jedna próba na sprawę myli szum z wynikiem.
 */
export function wynikEvalu(
  powtorzenia: ReadonlyArray<{ przebieg: Przebieg; oceny: PrzebiegOceny }>,
  o: { ziarno: string; wariant: WynikEvalu["wariant"]; at: Date; usdSzkicow: number },
): WynikEvalu {
  const sprawy = new Map<number, SprawaEvalu>();
  for (const { przebieg, oceny } of powtorzenia) {
    przebieg.wyniki.forEach((w, i) => {
      const id = w.sprawa.wejscie.id;
      const s = sprawy.get(id) ?? {
        wejscieId: id, czesc: czescSprawy(id, o.ziarno), kategoria: w.sprawa.kategoria,
        los: w.sprawa.los, proby: [],
      };
      const ocena: OcenaWSprawie = oceny.oceny[i] ?? { stan: "blad", kod: "brak_oceny" };
      s.proby.push(probaEvalu(ocena, w.nowy));
      sprawy.set(id, s);
    });
  }
  const usdSedziego = powtorzenia.reduce((s, p) => s + p.oceny.usd, 0);
  return {
    rodzaj: "eval_szkicow", ziarno: o.ziarno, wariant: o.wariant, powtorzen: powtorzenia.length,
    at: o.at.toISOString(), usd: Number((o.usdSzkicow + usdSedziego).toFixed(6)),
    sprawy: [...sprawy.values()].sort((a, b) => a.wejscieId - b.wejscieId),
  };
}

/** Średni wynik sprawy z jej prób; `null`, gdy żadna próba nie ma oceny. */
export function wynikSprawyEvalu(s: SprawaEvalu): number | null {
  const l = s.proby.map((p) => p.wynik).filter((x): x is number => x !== null);
  return l.length ? l.reduce((a, b) => a + b, 0) / l.length : null;
}

export interface OcenaCzesciEvalu {
  spraw: number;
  /** Średni wynik spraw: udział szkiców, które biuro wysłałoby bez poprawek. */
  wynik: number | null;
  sito: number;
  faktyBlad: number;
  tonDoPoprawy: number;
  okazjaPominieta: number;
  ocen: number;
}

export function ocenCzescEvalu(w: WynikEvalu, czesc: Czesc): OcenaCzesciEvalu {
  const sprawy = w.sprawy.filter((s) => s.czesc === czesc);
  const wyniki = sprawy.map(wynikSprawyEvalu).filter((x): x is number => x !== null);
  const proby = sprawy.flatMap((s) => s.proby);
  return {
    spraw: wyniki.length,
    wynik: wyniki.length ? Number((wyniki.reduce((a, b) => a + b, 0) / wyniki.length).toFixed(3)) : null,
    sito: proby.filter((p) => p.wynik === 0 && p.fakty === null).length,
    faktyBlad: proby.filter((p) => p.fakty === "blad").length,
    tonDoPoprawy: proby.filter((p) => p.ton === "do_poprawy").length,
    okazjaPominieta: proby.filter((p) => p.okazja === "pominieta").length,
    ocen: proby.filter((p) => p.fakty !== null).length,
  };
}

export interface PorownanieEvalu {
  nauka: PorownanieCzesci | null;
  sprawdzian: PorownanieCzesci | null;
  werdykt: Werdykt;
  powod: string;
}

/**
 * Porównanie dwóch evali na parach spraw. Inne ziarno to inny sprawdzian,
 * a inny sędzia albo rubryka to inna miara: oba przypadki zatrzymują porównanie.
 */
export function porownajEvale(bazowy: WynikEvalu, nowy: WynikEvalu): PorownanieEvalu {
  if (bazowy.ziarno !== nowy.ziarno) {
    throw new Error(`Różne ziarna (${bazowy.ziarno} i ${nowy.ziarno}) dają różne sprawdziany. `
      + "Puść oba warianty z tym samym --ziarno.");
  }
  if (bazowy.wariant.rubryka !== nowy.wariant.rubryka || bazowy.wariant.sedzia !== nowy.wariant.sedzia) {
    throw new Error("Oba warianty oceniał inny sędzia albo inna rubryka. To dwie różne miary, nie porównanie.");
  }
  const roznice = (czesc: Czesc) => {
    const zA = new Map(bazowy.sprawy.filter((s) => s.czesc === czesc)
      .map((s) => [s.wejscieId, wynikSprawyEvalu(s)]));
    const d: number[] = [];
    for (const s of nowy.sprawy) {
      if (s.czesc !== czesc) continue;
      const x = zA.get(s.wejscieId);
      const y = wynikSprawyEvalu(s);
      if (x != null && y != null) d.push(y - x);
    }
    return przedzialRoznic(d);
  };
  const nauka = roznice("nauka");
  const sprawdzian = roznice("sprawdzian");
  return { nauka, sprawdzian, ...werdyktPorownania(nauka, sprawdzian) };
}

/** Dziennik: same liczby, jak w zestawie szkiców. */
export function zapiszEvalWDzienniku(database: DatabaseSync, w: WynikEvalu): void {
  logEvent("copilot_eval", "system", null, {
    spraw: w.sprawy.length, powtorzen: w.powtorzen, ziarno: w.ziarno,
    model: w.wariant.model, instrukcja: w.wariant.instrukcja, sedzia: w.wariant.sedzia,
    fakty: w.wariant.fakty ?? "pełne",
    wynikNauka: ocenCzescEvalu(w, "nauka").wynik, wynikSprawdzian: ocenCzescEvalu(w, "sprawdzian").wynik,
    usd: w.usd,
  }, null, database);
}

/* ── Raporty: liczby i numery, bez treści ────────────────────────────────── */

const proc = (x: number | null | undefined) => (x == null ? "—" : `${(x * 100).toFixed(1)} %`);
const udzial = (u: Udzial | null) =>
  (u ? `${proc(u.p)} (${proc(u.dolna)}–${proc(u.gorna)}, ${u.k}/${u.n})` : "—");
const pp = (x: number) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)} pkt`;
const dol = (x: number) => `${x.toFixed(4).replace(".", ",")} USD`;
const tabela = (naglowki: string[], wiersze: string[][]): string => [
  `| ${naglowki.join(" | ")} |`,
  `|${naglowki.map(() => "---").join("|")}|`,
  ...wiersze.map((w) => `| ${w.join(" | ")} |`),
].join("\n");

const OPIS_LOSU_KALIBRACJI: Partial<Record<LosSzkicu, string>> = {
  bez_zmian: "biuro wysłało bez zmian",
  poprawiony: "biuro poprawiło",
  odrzucony: "biuro odrzuciło",
};

export function raportKalibracji(k: Kalibracja, o: { sedzia: string; rubryka: string }): string {
  const z = k.znaczniki;
  const udzialZnacznika = (n: number) => (z.ocen ? proc(n / z.ocen) : "—");
  return [
    "# Kalibracja sędziego szkiców",
    "",
    `Sędzia: ${o.sedzia}, rubryka ${o.rubryka}. Oceniane są szkice zapisane, które przeszły sita i mają werdykt biura.`,
    "",
    tabela(["los szkicu", "sędzia: bez poprawek", "sędzia: do poprawy", "bez oceny"],
      k.tabela.map((t) => [OPIS_LOSU_KALIBRACJI[t.los] ?? t.los, String(t.bezPoprawek),
        String(t.doPoprawy), String(t.bezOceny)])),
    "",
    `Zgodność z biurem (bez zmian i odrzucone): ${udzial(k.zgodnosc)}`,
    `Szkice odrzucone, które sędzia też chce poprawić: ${udzial(k.wykrywaZle)}`,
    `Szkice wysłane bez zmian, które sędzia też puszcza: ${udzial(k.przepuszczaDobre)}`,
    "",
    "Wiersz „biuro poprawiło” nie wchodzi do zgodności: poprawka bywa przecinkiem albo nowym tekstem.",
    "Przedział w nawiasie to 95 %. Szeroki przedział znaczy: za mało ocen, żeby sędziemu wierzyć.",
    "",
    "## Za co sędzia gani",
    "",
    tabela(["znacznik", "udział ocen"], [
      ["błąd faktów", udzialZnacznika(z.faktyBlad)],
      ["ton do poprawy", udzialZnacznika(z.tonDoPoprawy)],
      ["pominięta okazja", udzialZnacznika(z.okazjaPominieta)],
    ]),
    "",
    `Koszt sędziego: ${dol(k.usd)}.`,
    "",
  ].join("\n");
}

export function raportEvalu(w: WynikEvalu, porownanie?: PorownanieEvalu | null): string {
  const czesci: Czesc[] = ["nauka", "sprawdzian"];
  const udzialW = (n: number, o: OcenaCzesciEvalu) => (o.ocen ? proc(n / o.ocen) : "—");
  const linie = [
    "# Eval szkiców",
    "",
    `Model szkicu: ${w.wariant.model}. Instrukcja: ${w.wariant.instrukcja}. `
      + `Fakty: ${w.wariant.fakty ?? "pełne"}. `
      + `Sędzia: ${w.wariant.sedzia}, rubryka ${w.wariant.rubryka}. Ziarno: ${w.ziarno}. Powtórzeń: ${w.powtorzen}.`,
    "",
    tabela(["część", "spraw", "wynik", "odpadło na sicie", "błąd faktów", "ton do poprawy", "pominięta okazja"],
      czesci.map((c) => {
        const o = ocenCzescEvalu(w, c);
        return [c, String(o.spraw), proc(o.wynik), String(o.sito),
          udzialW(o.faktyBlad, o), udzialW(o.tonDoPoprawy, o), udzialW(o.okazjaPominieta, o)];
      })),
    "",
    "Wynik to udział szkiców, które biuro wysłałoby bez poprawek: przeszły sita i sędzia ich nie gani.",
    "Udziały znaczników liczą się od ocen sędziego, bez szkiców odrzuconych sitem.",
    "",
    `Koszt przebiegu (szkice i sędzia): ${dol(w.usd)}.`,
  ];
  if (porownanie) {
    const wiersz = (c: PorownanieCzesci | null) =>
      (c ? `${pp(c.roznica)} (${pp(c.dolna)} do ${pp(c.gorna)}, par ${c.par})` : "za mało par");
    linie.push(
      "", "## Porównanie z wariantem bazowym", "",
      `Nauka: ${wiersz(porownanie.nauka)}`,
      `Sprawdzian: ${wiersz(porownanie.sprawdzian)}`,
      "", `**Werdykt: ${porownanie.werdykt}.** ${porownanie.powod}`,
    );
  }
  linie.push("");
  return linie.join("\n");
}

/**
 * Porażki z NAUKI do czytania przy poprawianiu instrukcji: numer wejścia,
 * kategoria i znaczniki. Treść sprawy i uzasadnienie sędziego są w pliku ocen.
 * Sprawdzianu tu nie ma: kto go czyta, przestaje mieć sprawdzian.
 */
export function porazkiNaukiEvalu(w: WynikEvalu): string {
  const opisProby = (p: ProbaEvalu): string => {
    if (p.fakty === null) return p.kod ?? "—";
    const z = [p.fakty === "blad" ? "fakty" : "", p.ton === "do_poprawy" ? "ton" : "",
      p.okazja === "pominieta" ? "okazja" : ""].filter(Boolean);
    return p.wynik === 1 ? "dobry" : z.join("+") || "inne";
  };
  const wiersze = w.sprawy.filter((s) => s.czesc === "nauka" && (wynikSprawyEvalu(s) ?? 1) < 1)
    .map((s) => [String(s.wejscieId), s.kategoria ?? "—", s.proby.map(opisProby).join(", ")]);
  return [
    "# Porażki z nauki", "",
    wiersze.length ? tabela(["wejście", "kategoria", "każda próba"], wiersze) : "Brak porażek w nauce.",
    "",
  ].join("\n");
}

/**
 * Oceny do czytania przez człowieka: szkic, znaczniki i uzasadnienie
 * sędziego, wyłącznie z nauki. To TREŚĆ rozmów, choć zamaskowana; plik
 * zostaje na serwerze i znika po przeczytaniu.
 */
export function paryOceny(szkice: readonly SzkicDoOceny[], p: PrzebiegOceny, ziarno: string): string {
  const linie = [
    "# Oceny sędziego — treść rozmów, nie wynosić z serwera", "",
    "Plik niesie zamaskowane rozmowy klientów. Skasuj go po przeczytaniu.",
    "Sprawy ze sprawdzianu są pominięte: kto je czyta, przestaje mieć sprawdzian.", "",
  ];
  szkice.forEach((s, i) => {
    const o = p.oceny[i];
    if (!o || o.stan !== "ocena" || czescSprawy(s.wejscie.id, ziarno) !== "nauka") return;
    linie.push(
      `## Wejście ${s.wejscie.id}`, "",
      `Fakty: ${o.ocena.fakty}. Ton: ${o.ocena.ton}. Okazja: ${o.ocena.okazja}. `
        + `Do poprawy: ${o.ocena.doPoprawy ? "tak" : "nie"}.`,
      "", `Uzasadnienie: ${o.ocena.uzasadnienie}`,
      "", "### Szkic", "", "```", s.tresc ?? "", "```", "",
    );
  });
  return linie.join("\n");
}

/** Tokeny odpowiedzi sędziego w szacunku: cztery pola, dwa zdania i myśl. */
const TOKENY_ODPOWIEDZI_SEDZIEGO = 800;

/**
 * Szacunek kosztu sędziego przed puszczeniem. Wejście szkicu biura mierzy
 * długość faktów i rozmowy; do tego rubryka i odpowiedź. Zgrubny.
 */
export function wycenaSedziego(sprawy: readonly SprawaZestawu[], model: string): number {
  return Number(sprawy.reduce((s, x) => s + kosztUsd(model, {
    wej: (x.bazowy.zuzycie?.wej ?? 4000) + (x.bazowy.zuzycie?.cacheOdczyt ?? 0) + 1500,
    wyj: TOKENY_ODPOWIEDZI_SEDZIEGO, cacheZapis: 0, cacheOdczyt: 0,
  }), 0).toFixed(6));
}
