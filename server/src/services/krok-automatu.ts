import type { DatabaseSync } from "node:sqlite";
import { chwilaUtc, dataLokalna } from "../czas.js";
import { kontaLoginu, rozmowyPoLoginie } from "./klient-historia.js";
import { statusRozmowy } from "./rozmowa-status.js";
import { klientCzeka, rozstrzygnieta } from "./reklamacja-reguly.js";
import { reklamacjeKlienta } from "./reklamacje.js";
import { paczkaReklamacji, PROG_BEZ_NUMERU_DNI, type Dokad } from "./reklamacja-paczka-opis.js";
import { PROG_SERWISU_DNI, PROG_TERMINU_DNI } from "./przypomnienia-automatu.js";
import { listaZwrotow } from "./zwroty.js";
import { TERMIN_ODESLANIA_DNI, type Kubelek as KubelekZwrotu } from "./zwrot-kubelek.js";
import {
  doreczonaDoZakonczenia, najwazniejszaDosylka, pilnaDosylka, type DosylkaSprawy,
} from "./dosylka-opis.js";
import type { SprawaKlienta } from "./prowadzenie-klienta.js";

/* ── Następny krok sprawy klienta, automat w trybie cienia ───────────────────
   Decyzja właściciela: agent ma prowadzić klienta przez wszystkie kolejki,
   bo pytanie staje się reklamacją, a reklamacja zwrotem. Najpierw w cieniu:
   automat mówi, jaki krok postawiłby sam, a krok dalej stawia człowiek.

   Wzorzec z `werdykt-automatu.ts`. Czysta funkcja faktów (`krokZFaktow`),
   fakty składa odczyt z istniejących dróg kolejek. Zamraża propozycję
   dopiero ruch człowieka przy sprawie, w dzienniku (`klient_sprawa_krok`
   i `klient_sprawa_zakonczona`), a pomiar czyta ją stamtąd.

   CZYSTY ODCZYT. Nic tu nie pisze, nie wysyła i nie woła Allegro.

   PĘTLA IMPORTÓW. Ten plik zna sprawę klienta wyłącznie jako TYP. Sprawę
   podaje wołający, bo `prowadzenie-klienta.ts` woła ten plik przy zapisie,
   a import w drugą stronę zamknąłby cykl (S4).

   PRYWATNOŚĆ. Zdania niosą numery spraw i daty, nigdy loginu, tematu
   rozmowy, treści kroku ani numeru przesyłki. Temat i krok bywają słowami
   klienta, a numer paczki prowadzi do adresu nadawcy. */

/** Wersja reguł. Pomiar porównuje wyłącznie propozycje jednej wersji. */
export const KROK_WERSJA = "k1";

export const RODZAJE_KROKU = [
  "odpowiedz", "werdykt", "paczka_klienta", "zwrot", "dosylka", "serwis", "zakoncz", "brak",
] as const;
export type RodzajKroku = (typeof RODZAJE_KROKU)[number];

export interface KrokAutomatu {
  rodzaj: RodzajKroku;
  /** Zdanie po polsku dla biura, jak opis kroku wpisywany ręcznie. */
  opis: string;
  /** Termin kroku (ISO), `null` = bez terminu. */
  termin: string | null;
  /** Skąd to wiemy: jedno zdanie z faktem źródłowym. */
  powod: string;
  /** Odnośnik do ekranu panelu z pracą, `null` gdy brak. */
  link: string | null;
}

/** Fakty jednego klienta ze wszystkich kolejek naraz — wejście czystej reguły. */
export interface FaktyKroku {
  login: string;
  rozmowy: Array<{
    id: number;
    /** Ostatnie słowo klienta, nie podziękowanie (`statusRozmowy`). */
    czekaNaNas: boolean;
    /** Rozmowa w toku: ani zakończona, ani spam. */
    otwarta: boolean;
    /** Ostatni ruch rozmowy. */
    at: string;
  }>;
  reklamacje: Array<{
    id: number;
    numer: string | null;
    decyzjaDo: string | null;
    /** Bez werdyktu Allegro i bez naszego wysłanego werdyktu. */
    otwarta: boolean;
    /** Klient czeka na zdanie, a czat przyjmie odpowiedź. */
    klientCzeka: boolean;
    ostatniaAt: string | null;
    paczka: { dokad: Dokad; uzgodnionoAt: string; maNumer: boolean; dostarczonoAt: string | null } | null;
  }>;
  zwroty: Array<{
    id: number;
    numer: string | null;
    orderId: string | null;
    kubelek: KubelekZwrotu;
    terminAt: string | null;
    utworzono: string;
    nadany: boolean;
    dotarl: boolean;
    kwotaUstalona: boolean;
    /** Kiedy Allegro pierwszy raz pokazało, że pieniądze wróciły. */
    rozliczonyAt: string | null;
  }>;
  /** Sprawa klienta (S6) i chwila ostatniego ruchu człowieka; `null`, gdy jej nie ma. */
  sprawa: { stan: "w_toku" | "zakonczona"; krokDo: string; zmienionoAt: string; dosylki: DosylkaSprawy[] } | null;
}

const DZIEN = 86_400_000;

/** DD.MM na dobie magazynu. */
const dm = (iso: string): string => dataLokalna(iso).split("-").reverse().slice(0, 2).join(".");
const plus = (iso: string, dni: number): string => new Date(chwilaUtc(iso) + dni * DZIEN).toISOString();
/** Wcześniejszy z terminów; brak liczy się jak „nieskończenie daleko”. */
const wczesniej = (a: string | null, b: string | null): string | null =>
  a === null ? b : b === null ? a : (chwilaUtc(a) <= chwilaUtc(b) ? a : b);
const rosnacoPoTerminie = <T>(f: (x: T) => string | null) => (a: T, b: T): number => {
  const ta = f(a);
  const tb = f(b);
  return (ta === null ? Infinity : chwilaUtc(ta)) - (tb === null ? Infinity : chwilaUtc(tb));
};
const numerSprawy = (n: string | null): string => (n ? ` ${n}` : "");
const doCelu: Record<Dokad, string> = { do_nas: "do nas", serwis: "do serwisu", producent: "do producenta" };
const poRuchu = (at: string | null, zmienionoAt: string): boolean =>
  at !== null && chwilaUtc(at) > chwilaUtc(zmienionoAt);

/**
 * Następny krok sprawy klienta. Pierwsza pasująca reguła wygrywa, a kolejność
 * niesie powód przy każdej z nich. Czysta funkcja: test sprawdza regułę bez bazy.
 */
export function krokZFaktow(f: FaktyKroku, teraz: Date): KrokAutomatu {
  const dzis = teraz.toISOString();
  const profil = `/obsluga/klient/${encodeURIComponent(f.login)}`;

  /* 1. ODPOWIEDŹ. Klient, który czeka na zdanie, to jedyna praca, której
     nie stawia zegar Allegro, a każda godzina jej kosztuje. Stoi więc
     przed werdyktem: odpowiedź zajmuje minutę, werdykt ma swój termin.
     Najdłużej czekający pierwszy. */
  const czekaja = [
    ...f.rozmowy.filter((r) => r.czekaNaNas)
      .map((r) => ({ at: r.at as string | null, link: `/obsluga/skrzynka/${r.id}`, gdzie: "w rozmowie",
        zrodlo: "Rozmowa" })),
    ...f.reklamacje.filter((r) => r.klientCzeka)
      .map((r) => ({ at: r.ostatniaAt, link: `/obsluga/reklamacje/${r.id}`,
        gdzie: `w reklamacji${numerSprawy(r.numer)}`, zrodlo: `Reklamacja${numerSprawy(r.numer)}` })),
  ].sort(rosnacoPoTerminie((x) => x.at));
  if (czekaja.length > 0) {
    const c = czekaja[0];
    const reszta = czekaja.length > 1 ? ` (czeka jeszcze ${czekaja.length - 1})` : "";
    return {
      rodzaj: "odpowiedz", opis: `Odpowiedz klientowi ${c.gdzie}${reszta}.`, termin: dzis, link: c.link,
      powod: `${c.zrodlo}: ostatnie słowo klienta${c.at ? ` z ${dm(c.at)}` : ""}, bez naszej odpowiedzi.`,
    };
  }

  /* Paczka zmienia pytanie przy otwartej reklamacji: póki towar jedzie,
     werdykt czeka na niego. Termin Allegro bije jednak paczkę, gdy zostały
     najwyżej dwa dni — Allegro rozstrzygnie za nas, paczka czy nie. */
  const otwarte = f.reklamacje.filter((r) => r.otwarta);
  const naglacy = (r: FaktyKroku["reklamacje"][number]): boolean => {
    if (!r.decyzjaDo) return false;
    return Math.floor((chwilaUtc(r.decyzjaDo) - teraz.getTime()) / DZIEN) <= PROG_TERMINU_DNI;
  };
  const wDrodze = (r: FaktyKroku["reklamacje"][number]) => r.paczka !== null && r.paczka.dostarczonoAt === null;
  const uSerwisu = (r: FaktyKroku["reklamacje"][number]) =>
    r.paczka !== null && r.paczka.dokad !== "do_nas" && r.paczka.dostarczonoAt !== null;

  /* 2. WERDYKT. Termin decyzji stawia Allegro, więc to najtwardszy zegar
     po kliencie, który czeka. Najbliższy termin pierwszy. */
  const doWerdyktu = otwarte.filter((r) => naglacy(r) || (!wDrodze(r) && !uSerwisu(r)))
    .sort(rosnacoPoTerminie((r) => r.decyzjaDo));
  if (doWerdyktu.length > 0) {
    const r = doWerdyktu[0];
    const towar = r.paczka?.dokad === "do_nas" && r.paczka.dostarczonoAt
      ? `towar doszedł do nas ${dm(r.paczka.dostarczonoAt)}; ` : "";
    return {
      rodzaj: "werdykt", opis: `Wydaj werdykt w reklamacji${numerSprawy(r.numer)}.`, termin: r.decyzjaDo,
      link: `/obsluga/reklamacje/${r.id}`,
      powod: `Reklamacja${numerSprawy(r.numer)}: ${towar}${r.decyzjaDo
        ? `termin decyzji ${dm(r.decyzjaDo)}` : "Allegro nie podało terminu decyzji"}.`,
    };
  }

  /* 3. PACZKA OD KLIENTA. Uzgodniona, a nie doszła: bez numeru pilnujemy
     nadania w progu kolejki, w drodze nic nie ponaglamy. */
  const paczki = otwarte.filter(wDrodze).map((r) => ({
    r, p: r.paczka!,
    termin: r.paczka!.maNumer ? null : plus(r.paczka!.uzgodnionoAt, PROG_BEZ_NUMERU_DNI),
  })).sort(rosnacoPoTerminie((x) => x.termin));
  if (paczki.length > 0) {
    const { r, p, termin } = paczki[0];
    return {
      rodzaj: "paczka_klienta", termin, link: `/obsluga/reklamacje/${r.id}`,
      opis: p.maNumer
        ? `Paczka klienta jedzie ${doCelu[p.dokad]}; sprawdź doręczenie.`
        : `Dopilnuj, żeby klient nadał paczkę ${doCelu[p.dokad]} i podał numer.`,
      powod: `Reklamacja${numerSprawy(r.numer)}: odesłanie ${doCelu[p.dokad]} uzgodnione ${dm(p.uzgodnionoAt)}, ${
        p.maNumer ? "paczka w drodze" : "numeru brak"}.`,
    };
  }

  /* 4. SERWIS. Towar leży u serwisu albo producenta; pytamy o wynik po
     zwykłym czasie ekspertyzy, ale nie później niż termin decyzji. */
  const serwisy = otwarte.filter(uSerwisu).map((r) => ({
    r, termin: wczesniej(plus(r.paczka!.dostarczonoAt!, PROG_SERWISU_DNI), r.decyzjaDo),
  })).sort(rosnacoPoTerminie((x) => x.termin));
  if (serwisy.length > 0) {
    const { r, termin } = serwisy[0];
    const p = r.paczka!;
    return {
      rodzaj: "serwis", termin, link: `/obsluga/reklamacje/${r.id}`,
      opis: `Zapytaj ${p.dokad === "serwis" ? "serwis" : "producenta"} o wynik sprawdzenia.`,
      powod: `Reklamacja${numerSprawy(r.numer)}: paczka doszła ${doCelu[p.dokad]} ${dm(p.dostarczonoAt!)}, werdyktu brak.`,
    };
  }

  /* 5. ZWROT. Zwrot przy wymianie zostaje otwarty na zawsze, bo pieniędzy
     się nie oddaje — ta sama reguła co podpowiedź zakończenia na profilu.
     Jego los niesie dosyłka, więc taki zwrot tu odpada. */
  const dosylki = f.sprawa?.stan === "w_toku" ? f.sprawa.dosylki : [];
  const zamowieniaDosylek = new Set(dosylki.map((d) => d.zamowienie));
  const KONCOWE: KubelekZwrotu[] = ["zamkniety", "odrzucony"];
  const zwroty = f.zwroty.filter((z) => !KONCOWE.includes(z.kubelek) && !zamowieniaDosylek.has(z.orderId ?? ""))
    .map((z) => ({
      z,
      /* Zegar obsługi biegnie od paczki u nas; przed nadaniem znamy tylko
         ustawowe czternaście dni klienta na odesłanie. Paczka w drodze nie
         ma terminu, bo gonienie jej nic nie da. */
      termin: z.terminAt ?? (z.nadany || z.dotarl ? null : plus(z.utworzono, TERMIN_ODESLANIA_DNI)),
    })).sort(rosnacoPoTerminie((x) => x.termin));
  if (zwroty.length > 0) {
    const { z, termin } = zwroty[0];
    const nr = numerSprawy(z.numer);
    const [opis, stan] = ((): [string, string] => {
      if (z.kubelek === "decyzja") {
        if (z.dotarl || z.terminAt) return [`Przyjmij albo odrzuć zwrot${nr}.`, "paczka dotarła"];
        if (z.nadany) return [`Zwrot${nr} jedzie do nas; sprawdź doręczenie.`, "paczka w drodze"];
        return [`Sprawdź, czy klient nada zwrot${nr}.`, `zgłoszony ${dm(z.utworzono)}, paczka nienadana`];
      }
      if (z.kubelek === "ocena") return [`Oceń towar ze zwrotu${nr}.`, "towar czeka na ocenę"];
      if (z.kubelek === "korekta") return [`Wystaw korektę do zwrotu${nr}.`, "korekty brak"];
      return z.kwotaUstalona
        ? [`Oddaj pieniądze za zwrot${nr}.`, "pieniądze nie poszły"]
        : [`Ustal kwotę zwrotu${nr}.`, "kwoty brak"];
    })();
    return {
      rodzaj: "zwrot", opis, termin, link: `/obsluga/zwroty/${z.id}`,
      powod: `Zwrot${nr}: ${stan}${termin ? `, termin ${dm(termin)}` : ""}.`,
    };
  }

  /* 6. DOSYŁKA. Przewoźnika spoza Allegro nikt nie śledzi, więc taka
     dosyłka nie czeka na nic, co automat zobaczy. Kłopot albo brak numeru
     woła dziś; inaczej obowiązuje termin kroku dosyłki. */
  const sprawa = f.sprawa;
  const jada = dosylki.filter((d) => d.dostarczonoAt === null && !(d.przewoznik === "OTHER" && d.waybill !== null));
  if (sprawa && jada.length > 0) {
    const d = najwazniejszaDosylka(jada)!;
    return {
      rodzaj: "dosylka", opis: `Dopilnuj dosyłki: ${d.opis}.`,
      termin: pilnaDosylka(d) ? dzis : sprawa.krokDo, link: profil,
      powod: `Dosyłka z ${dm(d.zalozonoAt)}: ${d.opis}.`,
    };
  }

  /* 7. ZAKOŃCZENIE wg tabeli S6, tylko przy pustych kolejkach i sprawie
     w toku. Fakt rozstrzygający musi przyjść PO ostatnim ruchu człowieka,
     jak w podpowiedzi profilu: ruch po nim znaczy, że agent go widział
     i ma jeszcze coś do zrobienia. */
  const kolejkiPuste = !f.rozmowy.some((r) => r.otwarta) && otwarte.length === 0 && zwroty.length === 0;
  if (sprawa?.stan === "w_toku" && kolejkiPuste) {
    const doszla = doreczonaDoZakonczenia(dosylki, sprawa.zmienionoAt);
    const oddane = f.zwroty.filter((z) => poRuchu(z.rozliczonyAt, sprawa.zmienionoAt))
      .sort(rosnacoPoTerminie((z) => z.rozliczonyAt)).at(-1);
    const odpowiedz = f.rozmowy.filter((r) => !r.otwarta && poRuchu(r.at, sprawa.zmienionoAt))
      .sort(rosnacoPoTerminie((r) => r.at)).at(-1);
    const powod = doszla
      ? `Dosyłka doręczona ${dm(doszla.dostarczonoAt!)}: wymiana się spełniła.`
      : oddane ? `Zwrot${numerSprawy(oddane.numer)}: pieniądze wróciły do klienta ${dm(oddane.rozliczonyAt!)}.`
        : odpowiedz ? `Rozmowa z ${dm(odpowiedz.at)}: klient dostał odpowiedź i nie dopisał.`
          : null;
    if (powod) {
      return { rodzaj: "zakoncz", opis: "Zakończ sprawę klienta.", termin: dzis, link: profil, powod };
    }
  }

  /* 8. BRAK. Automat nie wymyśla kroku: pusty wynik też jest pomiarem. */
  return {
    rodzaj: "brak", termin: null, link: null,
    opis: "Automat nie widzi następnego kroku.",
    powod: sprawa?.stan === "w_toku"
      ? `Kolejki puste; krok biura czeka do ${dm(sprawa.krokDo)}.`
      : "Kolejki klienta są puste.",
  };
}

/** Sprawa klienta z chwilą ostatniego ruchu człowieka — tak, jak podaje ją wołający. */
export interface SprawaDoKroku {
  sprawa: SprawaKlienta;
  zmienionoAt: string;
}

/**
 * Zwroty starsze niż to okno i już zamknięte nie mówią nic o następnym
 * kroku. Okno mieści ustawowe 14 dni, siedem dni obsługi i drogę paczki.
 */
export const OKNO_ZWROTOW_DNI = 60;

/**
 * Fakty klienta z istniejących dróg kolejek: rozmowy jak profil, reklamacje
 * w składzie kolejki, zwroty z `listaZwrotow`, dosyłki ze sprawy. CZYSTY
 * ODCZYT. Sprawę podaje wołający — powód w nagłówku pliku.
 */
export function faktyKroku(
  database: DatabaseSync, login: string, teraz: Date, sprawa: SprawaDoKroku | null,
): FaktyKroku {
  const t = teraz.getTime();
  const rozmowy: FaktyKroku["rozmowy"] = [];
  const widziane = new Set<number>();
  for (const konto of new Set(kontaLoginu(database, login).map((k) => k.konto))) {
    for (const r of rozmowyPoLoginie(database, konto, login)) {
      if (widziane.has(r.id)) continue;
      widziane.add(r.id);
      const st = statusRozmowy(database, r.id, t);
      if (st === "spam") continue;
      rozmowy.push({ id: r.id, czekaNaNas: st === "waiting_for_us",
        otwarta: st !== "resolved" && st !== "closed", at: r.updated_at });
    }
  }

  const reklamacje = reklamacjeKlienta(database, login, t).map((r) => {
    const p = paczkaReklamacji(database, r.id, t);
    return {
      id: r.id, numer: r.numer, decyzjaDo: r.decyzjaDo,
      otwarta: !rozstrzygnieta(r),
      /* Ta sama reguła co kubełek „do odpowiedzi”, plus czat, który
         przyjmie odpowiedź: inaczej odpowiedzieć się nie da. */
      klientCzeka: r.czatAktywny && klientCzeka(r, t),
      ostatniaAt: r.ostatniaWiadomoscAt,
      paczka: p ? { dokad: p.dokad, uzgodnionoAt: p.uzgodnionoAt, maNumer: p.waybill !== null,
        dostarczonoAt: p.dostarczonoAt } : null,
    };
  });

  const od = new Date(t - OKNO_ZWROTOW_DNI * DZIEN).toISOString();
  const zwroty = (database.prepare(`SELECT id FROM zwrot_klienta
      WHERE kupujacy_login = ? COLLATE NOCASE
        AND (zamkniety_at IS NULL OR julianday(created_at) >= julianday(?))`)
    .all(login, od) as Array<{ id: number }>)
    .flatMap((w) => listaZwrotow(database, t, { id: Number(w.id) }, { bezRabatow: true }))
    .map((z) => ({
      id: z.id, numer: z.numer, orderId: z.orderId, kubelek: z.kubelek, terminAt: z.terminAt,
      utworzono: z.utworzono, nadany: z.paczkaAt !== null, dotarl: z.dostarczonoAt !== null,
      kwotaUstalona: z.kwotaGrosze !== null, rozliczonyAt: z.rozliczonyAllegroAt,
    }));

  return {
    login, rozmowy, reklamacje, zwroty,
    sprawa: sprawa ? {
      stan: sprawa.sprawa.stan, krokDo: sprawa.sprawa.krokDo, zmienionoAt: sprawa.zmienionoAt,
      dosylki: sprawa.sprawa.dosylki,
    } : null,
  };
}

/** Następny krok klienta po loginie — fakty z bazy i czysta reguła. Zero zapisu. */
export function krokAutomatu(
  database: DatabaseSync, login: string, teraz: Date, sprawa: SprawaDoKroku | null,
): KrokAutomatu {
  return krokZFaktow(faktyKroku(database, login, teraz, sprawa), teraz);
}

/**
 * Propozycja do zamrożenia w dzienniku przy ruchu człowieka. Błąd odczytu to
 * brak pola, nigdy blokada zapisu: cień nie ma prawa zatrzymać pracy biura.
 */
export function automatDoDziennika(
  database: DatabaseSync, login: string, teraz: Date, sprawa: SprawaDoKroku | null,
): { rodzaj: RodzajKroku; termin: string | null; wersja: string } | null {
  try {
    const k = krokAutomatu(database, login, teraz, sprawa);
    return { rodzaj: k.rodzaj, termin: k.termin, wersja: KROK_WERSJA };
  } catch {
    return null;
  }
}

/* ── Pomiar zgodności ────────────────────────────────────────────────────────
   Z dziennika, nie z kopii: każdy ruch człowieka przy sprawie niesie
   propozycję z chwili ruchu. Zawsze z liczbą ruchów, bo odsetek z trzech
   spraw nic nie mówi. */

export interface ZgodnoscKroku {
  rodzaj: RodzajKroku;
  /** Ruchy człowieka (krok albo zakończenie), gdy automat mówił ten rodzaj. */
  ruchow: number;
  /** Z nich zakończenia sprawy. Przy „zakoncz” to zgoda, przy innych rozjazd. */
  zakonczylCzlowiek: number;
  /** Krok człowieka z terminem tej samej doby lokalnej co termin automatu. */
  terminZgodny: number;
}

interface ZapisRuchu {
  termin?: unknown;
  automat?: { rodzaj?: unknown; termin?: unknown; wersja?: unknown } | null;
}

export function zgodnoscKrokow(database: DatabaseSync, odIso: string): ZgodnoscKroku[] {
  const wiersze = database.prepare(`SELECT type, payload FROM events
     WHERE type IN ('klient_sprawa_krok', 'klient_sprawa_zakonczona') AND created_at >= ? ORDER BY id`)
    .all(odIso) as Array<{ type: string; payload: string | null }>;
  const wynik = new Map<RodzajKroku, ZgodnoscKroku>();
  for (const w of wiersze) {
    let p: ZapisRuchu;
    try { p = JSON.parse(w.payload ?? "{}") as ZapisRuchu; } catch { continue; }
    const a = p?.automat;
    if (!a || a.wersja !== KROK_WERSJA || !(RODZAJE_KROKU as readonly unknown[]).includes(a.rodzaj)) continue;
    const rodzaj = a.rodzaj as RodzajKroku;
    const k = wynik.get(rodzaj) ?? { rodzaj, ruchow: 0, zakonczylCzlowiek: 0, terminZgodny: 0 };
    k.ruchow++;
    if (w.type === "klient_sprawa_zakonczona") k.zakonczylCzlowiek++;
    else if (typeof a.termin === "string" && typeof p.termin === "string"
      && dataLokalna(a.termin) === dataLokalna(p.termin)) k.terminZgodny++;
    wynik.set(rodzaj, k);
  }
  return [...wynik.values()].sort((a, b) => b.ruchow - a.ruchow || a.rodzaj.localeCompare(b.rodzaj));
}
