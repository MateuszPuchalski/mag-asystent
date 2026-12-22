import { pimHttp, pimWlaczony, type ZrodloPim } from "../adapters/pim.http.js";
import { opisTowaruPim } from "./pim.js";
import type { DatabaseSync } from "node:sqlite";
import { db, transaction } from "../db/db.js";
import type { SubiektAdapter } from "../adapters/subiekt.js";
import { BladOdpowiedziCopilota } from "../adapters/copilot.js";
import { logEvent } from "./events.js";
import { kodBledu, sladPorazki, zapiszWKsiedze, type WpisKsiegi, type ZrodloWywolania } from "./copilot-ksiega.js";
import { zapiszWejscie, type WpisWejscia } from "./copilot-wejscie.js";
import { publishConversationEvent } from "./conversation-realtime.js";
import {
  zamaskujWatek, zostalyDaneOsobowe, type TrescBezpieczna, type WiadomoscWatku,
} from "./copilot-maskowanie.js";
import type { Tokeny } from "./copilot-koszt.js";
import { kartotekaOfertyRozmowy, wybierzOferteRozmowy } from "./oferta-rozmowy.js";
import { zamowienieRozmowy, type PozycjaZamowienia } from "./zamowienia.js";
import { dociagnijTresc } from "./allegro-oferta-tresc.js";
import { zapewnijSnapshotOferty } from "./allegro-oferty-sync.js";
import { buildProductCard } from "./stock.js";
import { podzielStopke } from "./stopka.js";
import { LIMIT_ZNAKOW } from "./wysylka.js";
import { bezPodpisu, ciagiNumerow, zwin } from "../tekst.js";
import { TAKSONOMIA_WERSJA } from "./klasyfikacja-slownik.js";
import { wzorzecOdpowiedzi } from "./wzorce-odpowiedzi.js";
import { WSTEP_LEKCJI, zdanieLekcji } from "./uwagi-agenta.js";
import { numerZamowieniaRozmowy } from "./zamowienia-kandydaci.js";
import {
  idZamowienia, przesylkaDoOdswiezenia, przesylkaZamowienia, sprawdzPrzesylke, zdaniePrzesylki,
  type PrzesylkaDeps,
} from "./przesylka-zamowienia.js";
import { config } from "../config.js";
import { sellasistWlaczony } from "../adapters/sellasist.http.js";
import { chwilaUtc } from "../czas.js";
import { odswiezZamowienieSellasist } from "./sellasist-sync.js";
import { ofertyPoSygnaturze, type LinkDoOferty } from "./allegro-oferty-po-sygnaturze.js";
import {
  przygotujZdjeciaRozmowy, spisZdjec, type Pobieracz, type WynikZdjec, type ZdjecieZBramki,
} from "./copilot-zdjecia.js";
import { faktZwrotu, zdarzeniaZwrotowRozmowy } from "./zwrot-na-osi.js";
import { ocenRealizacji, realizacjaBezAllegro, realizacjaSellasist, stanRealizacji } from "./realizacja-zamowienia.js";
import { dociagnijZamowienie, odswiezZamowienie } from "./allegro-zamowienia-sync.js";
import { werdyktOdrzucenia } from "./przeplyw-kategorii.js";
import { glosAllegro } from "./glos-allegro.js";
import {
  zestawNarzedzi, type UzycieNarzedzia, type WynikWywolania, type ZestawNarzedzi,
} from "./copilot-narzedzia.js";

/* ── Copilot: szkic odpowiedzi z faktów (§14.6, etap F) ──────────────────────

   Każde twierdzenie szkicu ma podpisane źródło, a brak trafienia to puste
   pole, nie zgadywanie. Stąd podział ról, który jest całą treścią tego pliku:
   - SERWER układa FAKTY (F1, F2, …) z kartoteki, oferty, rozpoznania,
     przesyłki i zwrotu, czyli z danych, które już ma.
   - MODEL pisze prozę z faktów i cytuje ich identyfikatory.
   - SERWER SPRAWDZA wynik deterministycznie: każdy numer w szkicu musi stać
     w faktach albo w rozmowie, inaczej szkic jest odrzucony. Zła proza kosztuje
     „brzmi nieładnie"; wymyślony numer kosztowałby zwrot — i tego drugiego
     kod nie przepuszcza niezależnie od tego, jak dobry jest prompt.

   Propozycja NIE trafia do `conversation_draft`: tam mieszka szkic agenta
   pilnowany przez `conversation.version` (409 w trakcie pisania). Wraca
   jako osobny wiersz i do szkicu wchodzi na jawne kliknięcie — polityka
   danych skrzynki: „wynik nie staje się odpowiedzią sam".                    */

export type RodzajFaktu =
  | "oferta" | "kartoteka" | "intake"
  /* Treść oferty. TRZY rodzaje, nie jeden, bo mają różną wagę:
     parametr stoi w polu formularza, zgodność na liście Allegro, a opis to
     proza sprzedawcy, w której wymiar bywa sprzed dwóch wersji towaru. */
  | "oferta_opis" | "oferta_parametry" | "oferta_zgodnosc"
  /* Adres NASZEJ aktywnej aukcji na daną kartotekę. Osobny rodzaj,
     bo to jedyny fakt, który model ma prawo przepisać klientowi DOSŁOWNIE —
     reszta jest materiałem na zdanie, a link jest linkiem albo niczym. */
  | "oferta_link"
  /* Rozpoznanie klasyfikatora: o co klient prosi i jaki
     jest następny krok. Osobny rodzaj, bo to jedyny fakt, który jest
     PRZYPUSZCZENIEM automatu, a nie danymi firmy — model ma go użyć do
     wyboru tematu odpowiedzi, nie cytować jako prawdy. */
  | "rozpoznanie"
  /* Stan paczki zamówienia rozmowy. Osobny rodzaj, bo
     niesie datę sprawdzenia: to stan z chwili pytania Allegro, nie z chwili
     czytania szkicu, i model ma go podać jako taki. */
  | "przesylka"
  /* Kamienie milowe zwrotu tego zamówienia — `zwrot-na-osi.ts`.
     Osobny rodzaj z tego samego powodu co przesyłka: to stan z naszego
     systemu z datą, a nie obietnica, i model ma go podać jako taki. */
  | "zwrot"
  /* Realizacja zamówienia przed nadaniem (`realizacja-zamowienia.ts`):
     płatność, termin nadania, dokument z Subiekta i werdykt „wyślemy dziś".
     Osobny rodzaj, bo jako jedyny niesie gotowe zdanie dla klienta o terminie. */
  | "realizacja"
  /* Pozycja zamówienia rozmowy: towar, który klient KUPIŁ, z ilością.
     Osobny rodzaj, bo „oferta” znaczy towar, o który klient pyta, a przy
     braku w paczce liczy się to, co przyszło, nie to, co oglądał. */
  | "pozycja"
  /* Uwagi biura do wcześniejszych szkiców tej kategorii (`uwagi-agenta.ts`).
     Osobny rodzaj, bo to wskazówka, jak pisać, a nie dana firmy: twierdzenie
     na niej oparte schodzi do „niepewne” tak samo jak przy rozpoznaniu. */
  | "lekcja"
  /* Wskazówki właściciela z Ustawień → Agent: styl i czy proponować towar.
     Wskazówka jak lekcja: mówi, jak pisać, a nie co jest prawdą. */
  | "wskazowka"
  /* Parametry, numery OEM i dopasowania z bazy PIM. Osobny rodzaj, bo jako
     jedyny niesie werdykt „pasuje” sprawdzony przez ludzi albo reguły PIM-a. */
  | "pim";

export interface Fakt { id: string; rodzaj: RodzajFaktu; zdanie: string }

/**
 * Tyle faktu, ile czytają sita: numer i rodzaj. Rodzaj jest tu zwykłym
 * napisem, bo fakt odczytany z zapisanego tekstu zna go tylko wtedy, gdy
 * jest rozpoznaniem (`faktyZTekstu`).
 */
export interface FaktSita { id: string; rodzaj: string }

/**
 * Początek zdania faktu „rozpoznanie". Stoi raz, bo po nim zestaw testowy
 * poznaje ten fakt w tekście, który poszedł do dostawcy.
 */
export const WSTEP_ROZPOZNANIA = "Rozpoznanie bieżącej prośby klienta (automat, może się mylić): ";

/** Początek faktu „wskazowka”; po nim zestaw testowy poznaje go w tekście. */
export const WSTEP_WSKAZOWEK = "Wskazówki właściciela, jak pisać (to nie są dane sklepu): ";

/**
 * Fakt ze wskazówkami właściciela albo `null`, gdy nie ma czego powiedzieć.
 * Przez fakt, nie przez instrukcję: instrukcja ma wersję i skrót w księdze,
 * a tekst właściciela zmienia się w panelu bez wydania.
 */
export function zdanieWskazowek(a: { wskazowki: string; proponujTowar: boolean }): string | null {
  const czesci = [
    a.wskazowki,
    a.proponujTowar
      ? "Gdy w faktach jest towar, który klientowi wyraźnie się przyda, zaproponuj go jednym zdaniem."
      : "Nie proponuj dodatkowego towaru; odpowiadaj tylko na pytanie klienta.",
  ].filter(Boolean);
  return czesci.length ? WSTEP_WSKAZOWEK + czesci.join(" ") : null;
}

/**
 * Fakty odczytane z tekstu wysłanego do dostawcy, czyli z wierszy `F3: …`.
 * Zestaw testowy ma tylko ten tekst, a sita potrzebują numerów i wiedzy,
 * który fakt jest rozpoznaniem. Spis zdjęć pod faktami nie zaczyna wiersza
 * od `F`, więc tu nie wchodzi.
 */
export function faktyZTekstu(tekst: string): FaktSita[] {
  return [...tekst.matchAll(/^(F\d+): (.*)$/gm)].map((m) => ({
    id: m[1]!, rodzaj: m[2]!.startsWith(WSTEP_ROZPOZNANIA) ? "rozpoznanie"
      : m[2]!.startsWith(WSTEP_LEKCJI) ? "lekcja"
        : m[2]!.startsWith(WSTEP_WSKAZOWEK) ? "wskazowka" : "nieznany",
  }));
}

/**
 * Fakty zapisanego wejścia bez faktów podanych rodzajów, dla zestawu
 * testowego: ten sam szkic z lekcjami biura i bez nich. Tutaj, a nie
 * w zestawie, bo `FaktyBezpieczne` produkuje wyłącznie ten plik. Wiersz
 * wypada w całości, a pozostałe fakty trzymają swoje numery, bo szkic
 * zapisany powołuje się właśnie na nie.
 */
export function faktyBez(tekst: FaktyBezpieczne, rodzaje: ReadonlySet<string>): FaktyBezpieczne {
  const doZdjecia = new Set(faktyZTekstu(String(tekst)).filter((f) => rodzaje.has(f.rodzaj)).map((f) => f.id));
  if (doZdjecia.size === 0) return tekst;
  return String(tekst).split("\n")
    .filter((w) => !doZdjecia.has(/^(F\d+): /.exec(w)?.[1] ?? ""))
    .join("\n") as FaktyBezpieczne;
}

/**
 * Kategorie, przy których szkic pyta o dane maszyny i części (intake).
 * `WRONG_PRODUCT` jest na liście, bo „przyszło co innego" rozstrzyga się
 * porównaniem numerów i danych z tabliczki.
 */
const KATEGORIE_Z_INTAKE = new Set<string>([
  "PRODUCT_COMPATIBILITY", "PRODUCT_QUESTION", "PRODUCT_AVAILABILITY", "WRONG_PRODUCT",
]);

/**
 * Fakty w kształcie do wysyłki. Typ OZDOBIONY jak `TrescBezpieczna`, ale
 * z INNEGO powodu: fakty nie przechodzą przez `zamaskuj()`, bo reguła „dziewięć
 * cyfr to telefon" zjadłaby numery OEM — dokładnie te dane, które szkic ma
 * cytować. Bezpieczeństwo bierze się z KONSTRUKCJI: fakty składa TEN PLIK z własnych
 * danych firmy, bez tekstu klienta, bez półki, bez nazwiska pracownika.
 * Składają je trzy miejsca i wszystkie są tutaj: `kontekstSzkicu()` (czysty odczyt)
 * oraz `dopiszLinkiOfert()` i `dopiszPim()`, które dokładają adresy naszych
 * aktywnych aukcji i wiedzę PIM-a — fakty wymagające sieci, więc takie, których
 * czysty odczyt nie mógł zebrać. Producentem tego typu jest ten jeden plik.
 */
export type FaktyBezpieczne = string & { readonly __fakty: unique symbol };

export interface KontekstSzkicu {
  fakty: Fakt[];
  tekstFaktow: FaktyBezpieczne;
  watek: TrescBezpieczna;
  /** Ostatnia wiadomość KLIENTA — na niej liczymy świeżość propozycji. */
  ostatniaWiadomoscId: number | null;
  /** Aktywna decyzja klasyfikatora, której fakt wszedł do szkicu; `null` — bez rozpoznania. */
  decyzjaId: number | null;
  /**
   * Kartoteki, które serwer sam położył w faktach; dziś to kartoteka oferty.
   * Klucz to `zwin(symbol)`. Po linki do naszych aukcji pytamy wyłącznie
   * o nie, nigdy o symbol z treści wiadomości: klient nie wybiera, o co
   * pytamy Allegro.
   */
  kartoteki: Map<string, Kartoteka>;
}

/** Kartoteka w faktach: tyle, ile trzeba, żeby ją nazwać i znaleźć jej aukcję. */
export interface Kartoteka { twId: number; symbol: string; nazwa: string }

/* ── SKĄD MODEL TO WIE ───────────────────────────────────────────────────────
   Model wolno korzysta z własnej wiedzy, ale każde twierdzenie techniczne
   musi stanąć na liście z podpisem, skąd je ma, i sztywno ocenioną pewnością.
   Zdanie bez wpisu wywraca szkic — bo szkic, którego nie da się
   sprawdzić, kosztuje dokładnie tyle, co szkic zmyślony.                    */

/** Skąd wzięło się twierdzenie. Kolejność ma znaczenie: od najmocniejszego. */
export const ZRODLA_TWIERDZENIA = ["fakty", "oferta", "zdjecie", "model"] as const;
export type ZrodloTwierdzenia = (typeof ZRODLA_TWIERDZENIA)[number];

/** Ile temu twierdzeniu wolno ufać. Też od najmocniejszej. */
export const POZIOMY_PEWNOSCI = ["pewne", "prawdopodobne", "niepewne"] as const;
export type PoziomPewnosci = (typeof POZIOMY_PEWNOSCI)[number];

/**
 * SUFIT PEWNOŚCI NA ŹRÓDŁO — i to jest cała „sztywność" oceny.
 *
 * Model deklaruje pewność sam, ale nie może się nią wywyższyć ponad źródło,
 * z którego czerpie. Bez sufitu ocena byłaby jego zdaniem o sobie samym:
 * „pewne", bo brzmi pewnie. Z sufitem jest funkcją tego, na czym stoi.
 *
 * `fakty` — nasza baza: kartoteka, stan, zamówienia, przesyłka. Wolno „pewne".
 * `oferta` — słowa sprzedawcy sprzed lat; najwyżej „prawdopodobne", bo towar
 *   u dostawcy zmienia się bez zmiany opisu.
 * `zdjecie` — odczytane z fotografii przysłanej przez klienta; najwyżej
 *   „prawdopodobne", i to z DWÓCH niezależnych powodów. Pierwszy jest banalny:
 *   litery na tabliczce mylą się z cyframi, a zdjęcie bywa nieostre. Drugi
 *   jest poważniejszy i nie znika przy idealnej ostrości — z tego, że na
 *   zdjęciu widać tabliczkę, NIE wynika, że to tabliczka maszyny, o którą
 *   klient pyta. Zdjęcie bywa z internetu, z maszyny sąsiada albo z drugiej
 *   kosiarki w garażu. „Pewne" zostaje dla naszej bazy.
 * `model` — wiedza własna modelu, bez pokrycia w naszych danych; „niepewne"
 *   i ani stopnia wyżej. To nie jest opinia o modelu, tylko o tym, że nikt
 *   tego u nas nie sprawdził.
 *
 * W dół model może zawsze — kto sam mówi „nie jestem pewien", ten mówi prawdę,
 * której nie mamy powodu poprawiać.
 */
const SUFIT_PEWNOSCI: Record<ZrodloTwierdzenia, PoziomPewnosci> = {
  fakty: "pewne", oferta: "prawdopodobne", zdjecie: "prawdopodobne", model: "niepewne",
};

/** Twierdzenie tak, jak oddał je model — przed obcięciem pewności do sufitu. */
export interface TwierdzenieSurowe {
  teza: string;
  zrodlo: ZrodloTwierdzenia;
  /** `F3`, nazwa parametru z oferty albo `null`, gdy model mówi z siebie. */
  odwolanie: string | null;
  pewnosc: PoziomPewnosci;
}

/** Twierdzenie po ocenie serwera. `obnizona` = model chciał wyżej, niż wolno. */
export interface Twierdzenie extends TwierdzenieSurowe { obnizona: boolean }

/**
 * Sztywna ocena pewności: bierze niższą z dwóch — deklarowanej i sufitu źródła.
 * Zwraca też, czy trzeba było obniżyć, bo to jest miara warta dziennika:
 * model, który regularnie zawyża, mówi coś o sobie.
 */
export function ustalPewnosc(t: TwierdzenieSurowe): Twierdzenie {
  const sufit = SUFIT_PEWNOSCI[t.zrodlo];
  const wyzej = POZIOMY_PEWNOSCI.indexOf(t.pewnosc) < POZIOMY_PEWNOSCI.indexOf(sufit);
  return { ...t, pewnosc: wyzej ? sufit : t.pewnosc, obnizona: wyzej };
}

/**
 * Twierdzenie oparte na fakcie „rozpoznanie" schodzi do „niepewne" ze
 * źródłem `model`. Rozpoznanie jest przypuszczeniem
 * klasyfikatora — model, który powoła się na nie jak na bazę sklepu,
 * dostałby sufit „pewne" za zgadywanie automatu. Instrukcja zabrania takiego
 * powołania, ale sufit pewności stoi w kodzie, nie w dyscyplinie modelu.
 */
export function zRozpoznaniaNiepewne(tw: Twierdzenie[], fakty: readonly FaktSita[]): Twierdzenie[] {
  /* Lekcja z uwag biura i wskazówka właściciela stoją tu z tego samego
     powodu: mówią, jak pisać, a nie są bazą sklepu. */
  const zRozpoznania = new Set(fakty.filter((f) => f.rodzaj === "rozpoznanie" || f.rodzaj === "lekcja"
    || f.rodzaj === "wskazowka").map((f) => f.id));
  return tw.map((t) => t.odwolanie && zRozpoznania.has(t.odwolanie)
    ? { ...t, zrodlo: "model" as const, pewnosc: "niepewne" as const, obnizona: t.pewnosc !== "niepewne" }
    : t);
}

/**
 * Twierdzenia po ocenie. Wpis bez tezy wypada — pusty wiersz w oknie „skąd to
 * wiem" byłby gorszy niż jego brak, bo wygląda na urwaną informację.
 */
export function ocenTwierdzenia(surowe: TwierdzenieSurowe[]): Twierdzenie[] {
  return surowe.filter((t) => t.teza.trim()).map(ustalPewnosc);
}

/* ── ODCZYT ZE ZDJĘCIA: PO CO OSOBNE POLE ───────────────────────────────────
   Bez niego zdjęcia do szkicu WŁOŻYĆ SIĘ NIE DA, i nie jest to kwestia formy.
   `numerySpozaFaktow` odrzuca szkic, w którym stoi numer nieobecny w faktach
   ani w wątku. Tabliczka znamionowa to sama numeracja: „PBRM 39 E4", „131",
   numer seryjny. Model, który ją poprawnie odczyta i użyje, wywróciłby własny
   szkic — każde UDANE odczytanie kasowałoby swój wynik.

   Pole jest więc DEKLARACJĄ: model przepisuje, co widzi, przy numerze zdjęcia,
   a serwer dopiero potem uznaje ten tekst za materiał, z którego wolno cytować.
   Kolejność ma znaczenie — najpierw sprawdzamy, czy `Zn` jest zdjęciem, które
   NAPRAWDĘ wysłaliśmy. Inaczej pole byłoby furtką: dopisz zmyślony odczyt
   i przemyć nim dowolny numer obok kontroli.

   Agent widzi odczyt obok miniatury i rozstrzyga jednym spojrzeniem, czy model
   przeczytał tabliczkę, czy ją sobie wyobraził.                              */

/** Co model odczytał z jednego zdjęcia. `zdjecie` to `Z1`, `Z2` — sprawdzane. */
export interface OdczytZdjecia {
  zdjecie: string;
  tekst: string;
}

/** Surowa odpowiedź modelu. Walidacja jest niżej, w `ulozSzkic`. */
export interface OdpowiedzSzkicu {
  tresc: string;
  uzyteFakty: string[];
  zastrzezenia: string[];
  /**
   * Skąd model wie to, co napisał. Surowe — pewność obcina do sufitu
   * źródła `ocenTwierdzenia`, nie adapter. Pusta lista przy nadawcy-atrapie.
   */
  twierdzenia: TwierdzenieSurowe[];
  /**
   * Co model odczytał ze zdjęć rozmowy. Pusta lista przy nadawcy-atrapie
   * i wtedy, gdy zdjęć nie było — obie sytuacje wyglądają tu tak samo,
   * bo dla walidacji znaczą to samo: nie ma się na co powołać.
   */
  odczytZeZdjec: OdczytZdjecia[];
  /** Czego model potrzebuje, żeby być pewnym odpowiedzi. Brak przy nadawcy-atrapie. */
  potrzebne?: string[];
  model: string;
  zuzycie: Tokeny;
  ms: number;
  /** Po co model sięgnął do bazy, w kolejności wywołań. Brak = nie sięgał. */
  narzedzia?: UzycieNarzedzia[];
  /**
   * Wyniki narzędzi z numerami N#. Na nich serwis sprawdza odwołania
   * i numery szkicu, tak samo jak na faktach F#.
   */
  wynikiNarzedzi?: WynikWywolania[];
  /** Ile żądań poszło do dostawcy. Brak = jedno, bo nadawca bez pętli wysyła jedno żądanie. */
  rund?: number;
  /**
   * Wersja instrukcji, którą nadawca wysłał. Opcjonalna, bo atrapa w teście
   * żadnej nie wysyła, a księga ma wtedy NULL, czyli prawdę.
   */
  wersjaInstrukcji?: string;
}

/**
 * Wysyłka do dostawcy — wstrzykiwana, jak `NadawcaKlasyfikacji`. Dwa argumenty,
 * dwa zamki: wątek musi być `TrescBezpieczna` (tylko `zamaskuj*`), fakty muszą
 * być `FaktyBezpieczne` (tylko ten plik). Goły `string` nie wejdzie żadną
 * z tych dróg nawet przez pomyłkę.
 */
export type NadawcaSzkicu = (
  watek: TrescBezpieczna, fakty: FaktyBezpieczne, zdjecia?: ZdjecieZBramki[],
  narzedzia?: ZestawNarzedzi,
) => Promise<OdpowiedzSzkicu>;

export const OCENY_SZKICU = ["wstawiony", "zastapiony", "odrzucony"] as const;
export type OcenaSzkicu = (typeof OCENY_SZKICU)[number];

export interface SzkicCopilota {
  tresc: string;
  zastrzezenia: string[];
  uzyteFakty: string[];
  messageId: number | null;
  model: string;
  at: string;
  przez: string;
  ocena: OcenaSzkicu | null;
  /**
   * SKĄD MODEL TO WIE — po ocenie serwera, czyli z pewnością już
   * obciętą do sufitu źródła. Panel pokazuje tę listę agentowi OBOK szkicu:
   * tekst dla klienta ma być gładki, a rachunek za niego stoi osobno.
   * Pusta lista przy starych szkicach bez twierdzeń — i to o nich prawda.
   */
  twierdzenia: Twierdzenie[];
  /**
   * CO MODEL ODCZYTAŁ ZE ZDJĘĆ — dla agenta, obok miniatur.
   *
   * Pusta lista znaczy jedno z trojga i ekran nie ma jak ich rozróżnić, bo
   * i nie musi: rozmowa nie miała zdjęć, zdjęcia nie przeszły bramki albo
   * model niczego na nich nie odczytał. We wszystkich trzech przypadkach nie
   * ma się na co powołać, a to jest jedyne, co z tego pola wynika.
   */
  odczytZeZdjec: OdczytZdjecia[];
  /** Po co szkic sięgnął do bazy, bez treści wyników. Pusta = nie sięgał. */
  narzedzia: UzycieNarzedzia[];
  /**
   * CZEGO AGENT POTRZEBUJE, żeby być pewnym odpowiedzi: dana i kto ją ma.
   * Pusta lista znaczy „jestem pewny” albo stary szkic sprzed tego pola.
   */
  potrzebne: string[];
}

/* ── Pytania z intake per typ części (krytyka właściciela, punkt 4) ──────────
   Kupujący nie pisze „OEM 17211-ZL8-023". Pisze „mam kosiarkę z Castoramy,
   jaki filtr". Gdy fakty nie dają odpowiedzi, szkic ma zadać DOKŁADNIE te
   pytania, a nie ogólne „proszę o więcej danych". Słownik jest KODEM, nie
   promptem: biuro dopisze typ części bez dotykania instrukcji modelu.      */
const INTAKE: Array<{ typ: string; slowa: RegExp; pytania: string[] }> = [
  { typ: "nóż", slowa: /\bn[oó]ż|no[zż]e|ostrz/i, pytania: [
    "długość całkowita noża", "średnica otworu centralnego",
    "liczba i rozstaw otworów dodatkowych", "kształt: prosty, mulczujący czy z podniesionymi skrzydłami",
    "grubość", "zdjęcie starego noża na tle linijki" ] },
  { typ: "pasek", slowa: /\bpas(ek|ka|ki|kiem)\b/i, pytania: [
    "profil paska (Z/A/B, 3L/4L/5L, SPZ)", "długość zewnętrzna La albo wewnętrzna Li",
    "zwykły klinowy czy aramidowy (kevlar)", "ile pasków w komplecie" ] },
  { typ: "filtr", slowa: /\bfiltr/i, pytania: [
    "wymiary długość × szerokość × wysokość", "kształt: płaski, okrągły czy owalny",
    "papierowy czy piankowy", "z filtrem wstępnym czy bez", "zdjęcie tabliczki znamionowej silnika" ] },
  { typ: "linka", slowa: /\blink[aiąę]\b|cięgn/i, pytania: [
    "długość pancerza", "długość rdzenia", "rodzaj końcówek",
    "zdjęcie starej linki na tle linijki z widocznymi końcówkami" ] },
  { typ: "rozrusznik", slowa: /rozruszn|spręż/i, pytania: [
    "średnica bębna", "kierunek nawinięcia", "zdjęcie tabliczki znamionowej silnika" ] },
  { typ: "gaźnik lub uszczelka", slowa: /ga[zź]nik|uszczelk|membran/i, pytania: [
    "symbol gaźnika z jego korpusu albo tabliczki silnika",
    "pozycja uszczelki: od strony filtra, od strony kolektora czy między dystansem",
    "zdjęcie starej części" ] },
];

const PYTANIA_OGOLNE = [
  "marka i model maszyny z tabliczki znamionowej", "model silnika, jeśli maszyna go ma osobno",
  "zdjęcie starej części na tle linijki",
];

export function pytaniaIntake(nazwaCzesci: string | null): { typ: string; pytania: string[] } {
  const n = (nazwaCzesci ?? "").trim();
  const w = n ? INTAKE.find((i) => i.slowa.test(n)) : undefined;
  return w ? { typ: w.typ, pytania: w.pytania } : { typ: "część", pytania: PYTANIA_OGOLNE };
}

/**
 * Odwołania do faktów „(F3)", „(F1, F2)" znikają z treści PO sprawdzeniu.
 * Model ma je pisać — to na nich stoi kontrola pokrycia — ale klient nie ma
 * ich czytać. `uzyteFakty` zostaje w wierszu jako ślad dla pomiaru.
 */
export function bezZnacznikow(tresc: string): string {
  return tresc
    /* N# to wynik narzędzia: ten sam znacznik dla kontroli, tak samo zbędny klientowi. */
    .replace(/\s*\(\s*[FN]\d+(?:\s*,\s*[FN]\d+)*\s*\)/g, "")
    .replace(/ {2,}/g, " ")
    .replace(/ +([.,;:!?])/g, "$1");
}

/** Numery ze szkicu, których NIE MA ani w faktach, ani w rozmowie.
 *  Kształt numeru rozstrzyga `ciagiNumerow` z `tekst.ts`, wspólnie z pomiarem
 *  parsera identyfikatorów. */
export function numerySpozaFaktow(tresc: string, dozwolone: string): string[] {
  const korpus = dozwolone.toUpperCase();
  const obce = new Set<string>();
  for (const { numer } of ciagiNumerow(tresc)) {
    if (!korpus.includes(numer.toUpperCase())) obce.add(numer);
  }
  return [...obce];
}

/**
 * Numery, których model użył NIE DEKLARUJĄC, skąd je ma.
 *
 * Odrzuca za numer, którego nie pokrywa żadne twierdzenie ze źródłem `model`.
 * Model wolno powiedzieć „to zwykle ma numer 503 28 32-08", ale musi się pod
 * tym podpisać, a agent musi to zobaczyć w oknie „skąd to wiem", zanim wyśle.
 *
 * Porównanie po `zwin`: „503 28 32-08" w szkicu i „503283208" w tezie to
 * ten sam numer, a różnica w spacjach nie jest powodem do odrzucenia
 * dobrego szkicu.
 */
export function numeryNiezadeklarowane(
  tresc: string, dozwolone: string, twierdzenia: TwierdzenieSurowe[],
): string[] {
  /* `zdjecie` obok `model`: jedno i drugie znaczy „wiem to spoza naszej bazy,
     i mówię skąd". Różnią się sufitem pewności, nie prawem do numeru. */
  const zWiedzy = twierdzenia
    .filter((t) => t.zrodlo === "model" || t.zrodlo === "zdjecie")
    .map((t) => zwin(t.teza).toUpperCase())
    .join(" ");
  return numerySpozaFaktow(tresc, dozwolone)
    .filter((n) => !zWiedzy.includes(zwin(n).toUpperCase()));
}

/**
 * Pozycje zamówienia rozmowy, gdy ticker już je pobrał. Czysty odczyt.
 *
 * Ofertę rozmowy wybiera `wybierzOferteRozmowy`, ta sama funkcja, z której
 * panel pokazuje „ofertę z zamówienia”. Szkic, który widzi inną ofertę niż
 * agent, pisze o czymś innym niż ekran obok.
 */
function pozycjeZamowieniaRozmowy(conversationId: number): PozycjaZamowienia[] {
  const numer = numerZamowieniaRozmowy(conversationId);
  return numer ? zamowienieRozmowy(numer.konto, numer.externalId, db())?.pozycje ?? [] : [];
}

/**
 * Ile pozycji zamówienia wchodzi do faktów.
 *
 * Każda pozycja to jedno zdanie z kartoteką, więc trzy kosztują mniej niż
 * jeden opis oferty. Zamówienia u nas mają zwykle jedną do trzech pozycji,
 * a dłuższe dostają informację, ile ich pominięto, jak lista zgodności.
 */
const SUFIT_POZYCJI = 3;

/** Login rozmówcy z WĄTKU Allegro — nie z tematu, bo temat bywa tytułem oferty. */
export function loginRozmowcy(conversationId: number): string | null {
  const w = db().prepare(`SELECT t.interlocutor_login AS login
      FROM conversation c JOIN allegro_inbox_thread t ON t.id = c.external_conversation_id
     WHERE c.id=?`).get(conversationId) as { login: string | null } | undefined;
  const l = String(w?.login ?? "").trim();
  return l || null;
}

/**
 * Ile znaków opisu oferty wchodzi do faktów.
 *
 * W bazie opis bywa na osiem tysięcy znaków (patrz `allegro-oferta-tresc.ts`),
 * a to jest tekst SPRZEDAŻOWY: gwarancja, wysyłka, „zapraszamy do zakupów".
 * Dane techniczne stoją zwykle na początku, więc bierzemy początek i mówimy
 * wprost, że reszta została ucięta — model, który nie wie o przycięciu,
 * odpowiada „w opisie nie ma", zamiast poprosić agenta o zajrzenie.
 */
const LIMIT_OPISU_W_FAKTACH = 1200;

/**
 * Ile pozycji listy zgodności wchodzi do faktów.
 *
 * Lista „pasuje do" bywa na setki wierszy (jeden na wersję silnika). Model
 * dostaje jej POCZĄTEK i informację o długości: „pasuje do 214 pozycji, oto
 * pierwsze 30" mówi mu prawdę, a wysłanie wszystkich 214 zjadłoby prompt
 * i utopiło w nim resztę faktów.
 */
const LIMIT_ZGODNOSCI = 30;

/**
 * Fakty z TREŚCI oferty: opis, parametry, lista zgodności — wiedza, którą
 * sprzedawca już zapisał, np. do jakich wersji część pasuje.
 *
 * KAŻDY z tych faktów mówi o sobie, że pochodzi z OFERTY, a nie z kartoteki
 * — i to nie jest ozdoba zdania. Kartoteka Subiekta jest stanem magazynu
 * z dzisiaj; opis oferty bywa sprzed trzech lat i opisuje towar, który
 * dostawca w międzyczasie zmienił. Gdy się rozjeżdżają, rację ma kartoteka,
 * a model musi mieć z czego to poznać.
 *
 * Czysty ODCZYT ze snapshotu. Do sieci po treść idzie `ulozSzkic`, PRZED
 * złożeniem kontekstu — tu nie ma prawa być ani jednego żądania.
 */
function faktyZTresciOferty(
  database: DatabaseSync, konto: number, ofertaId: string,
  dodaj: (rodzaj: RodzajFaktu, zdanie: string) => void,
): void {
  const w = database.prepare(`SELECT opis, parametry_json, pasuje_do_json FROM offer_snapshot
      WHERE channel_account_id=? AND external_id=?`).get(konto, ofertaId) as
    { opis: string | null; parametry_json: string | null; pasuje_do_json: string | null } | undefined;
  if (!w) return;

  const parametry = czytajListe<{ nazwa: string; wartosci: string[] }>(w.parametry_json);
  if (parametry.length) {
    dodaj("oferta_parametry", "Parametry Z OFERTY (pola wypełnione przez sprzedawcę): "
      + parametry.map((p) => `${p.nazwa}: ${p.wartosci.join(", ")}`).join("; "));
  }

  const zgodnosc = czytajListe<string>(w.pasuje_do_json);
  if (zgodnosc.length) {
    const ile = zgodnosc.length;
    const pokazane = zgodnosc.slice(0, LIMIT_ZGODNOSCI);
    const ogon = ile > pokazane.length ? ` (lista ma ${ile} pozycji, to są pierwsze ${pokazane.length})` : "";
    dodaj("oferta_zgodnosc", `Lista zgodności Z OFERTY${ogon}: ${pokazane.join(" | ")}`);
  }

  const opis = (w.opis ?? "").trim();
  if (opis) {
    const przyciety = opis.slice(0, LIMIT_OPISU_W_FAKTACH);
    const ogon = przyciety.length < opis.length ? " […opis ucięty, dalszy ciąg w ofercie]" : "";
    dodaj("oferta_opis", `Opis oferty — SŁOWA SPRZEDAWCY, nie kartoteka; gdy przeczy `
      + `kartotece, rację ma kartoteka: ${przyciety}${ogon}`);
  }
}

/** Lista z kolumny JSON. Uszkodzony wpis to pusta lista, nie wywrócony szkic. */
function czytajListe<T>(json: string | null): T[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

const dostepnosc = (ile: number | null, jednostka: string | null) =>
  ile != null && ile > 0 ? `dostępne dziś: ${ile} ${jednostka ?? "szt."}` : "dziś brak na stanie";

/**
 * „Kiedy będzie" przy braku na stanie — z zamówień u dostawcy.
 *
 * Liczy to `zamowioneUDostawcy`. Bez tego szkic przy braku towaru nie ma
 * czego powiedzieć poza „brak". Fakt stoi WYŁĄCZNIE przy braku:
 * przy towarze na półce pytanie o termin nie pada.
 *
 * Nazwy dostawcy i numeru dokumentu NIE ma — to nasza kuchnia, nie odpowiedź
 * dla klienta (ta sama zasada co półka w §10.4). Termin jest terminem
 * DOSTAWCY i fakt mówi to wprost, żeby szkic nie zamienił go w obietnicę.
 */
export function kiedyBedzie(
  karta: { mag: { avail: number }; unit: string | null; zamowione?: Array<{ termin: string | null; ilosc: number; szacunek: boolean }> },
): string | null {
  if (karta.mag.avail > 0) return null;
  const z = karta.zamowione ?? [];
  if (!z.length) return "brak otwartych zamówień u dostawcy — terminu nie znamy";
  const jedn = karta.unit ?? "szt.";
  /* Lista przychodzi posortowana po terminie, bez terminu na końcu. */
  const najblizsze = z[0];
  const ile = z.reduce((a, b) => a + b.ilosc, 0);
  const szac = z.some((w) => w.szacunek) ? "do " : "";
  return `zamówione u dostawcy: ${szac}${ile} ${jedn}`
    + (najblizsze.termin ? `, najbliższy termin dostawcy ${najblizsze.termin.slice(0, 10)}`
      : ", dostawca nie podał terminu")
    + " (termin dostawcy, nie obietnica dla klienta)";
}

/**
 * Fakty dla modelu — czysty ODCZYT, niczego nie zapisuje.
 *
 * Co świadomie NIE wchodzi: półka, rezerwacje, rozbicie na magazyny (§10.4 —
 * adres regału mówi obcemu, jak zbudowany jest magazyn), opis kartoteki
 * w całości (bywa notatką magazynu), historia zakupów klienta (§14.4).
 */
export function kontekstSzkicu(
  conversationId: number, subiekt: SubiektAdapter, teraz = new Date(),
): KontekstSzkicu {
  const wiadomosci = db().prepare(`SELECT id, direction, body, ${glosAllegro("message")} AS od_allegro
      FROM message WHERE conversation_id=? ORDER BY sent_at, id`).all(conversationId) as
    Array<{ id: number; direction: string; body: string | null; od_allegro: number }>;
  if (wiadomosci.length === 0) {
    throw new Error("Rozmowa nie ma żadnej wiadomości — nie ma na co odpowiadać");
  }
  const login = loginRozmowcy(conversationId);
  const watek: WiadomoscWatku[] = wiadomosci.map((m) => ({
    odKlienta: m.direction === "incoming",
    /* Doradca Allegro dostaje własną etykietę — szkic odpowiada kupującemu. */
    odAllegro: Boolean(Number(m.od_allegro)),
    /* Stopka firmowa wycięta tą samą funkcją, którą czyta ją oś rozmowy —
       model nie ma się uczyć naszego podpisu, a znaki kosztują. */
    tresc: m.direction === "outgoing" ? podzielStopke(String(m.body ?? "")).tresc : String(m.body ?? ""),
  }));
  const ostatniaKlienta = [...wiadomosci].reverse()
    .find((m) => m.direction === "incoming" && !Number(m.od_allegro));

  const fakty: Fakt[] = [];
  const dodaj = (rodzaj: RodzajFaktu, zdanie: string) =>
    fakty.push({ id: `F${fakty.length + 1}`, rodzaj, zdanie: bezPodpisu(zdanie.replace(/\s+/g, " ").trim()) });
  /* Kartoteki z faktów zbiera ten sam przebieg, który układa fakty, bo drugi
     przebieg po to samo rozjechałby się z pierwszym. */
  const kartoteki = new Map<string, Kartoteka>();

  const numerZam = numerZamowieniaRozmowy(conversationId);
  const pozycje = numerZam ? zamowienieRozmowy(numerZam.konto, numerZam.externalId, db())?.pozycje ?? [] : [];
  /* Trzy źródła oferty w kolejności panelu: wskazanie ręczne, numer
     z wiadomości, jedyna pozycja zamówienia. Bez trzeciego szkic rozmowy
     o zamówieniu nie znał kupionego towaru, choć panel obok go pokazywał. */
  const oferta = wybierzOferteRozmowy(conversationId, pozycje, db());
  const zZamowienia = oferta?.zrodlo === "zamowienie";
  let nazwaOferty: string | null = null;
  if (oferta) {
    const snap = db().prepare(`SELECT nazwa, sku FROM offer_snapshot
        WHERE channel_account_id=? AND external_id=?`).get(oferta.konto, oferta.ofertaId) as
      { nazwa: string; sku: string | null } | undefined;
    /* Oferta z zamówienia nie dostaje zdania „o którą pyta klient”: klient
       pyta o zakup, a towar nazywa fakt pozycji niżej. Nazwa z pozycji jest
       od razu, więc intake zna typ części także bez snapshotu oferty. */
    if (zZamowienia) {
      nazwaOferty = snap?.nazwa ?? pozycje.find((p) => p.offerId === oferta.ofertaId)?.nazwa ?? null;
    } else if (snap) {
      nazwaOferty = snap.nazwa;
      dodaj("oferta", `Oferta, o którą pyta klient: „${snap.nazwa}"`);
    }
    faktyZTresciOferty(db(), oferta.konto, oferta.ofertaId, dodaj);
    const k = kartotekaOfertyRozmowy(db(), oferta, snap ?? null, pozycje);
    if (k.twId !== null) {
      const karta = buildProductCard(subiekt, k.twId);
      if (karta) {
        kartoteki.set(zwin(karta.sym), { twId: k.twId, symbol: karta.sym, nazwa: karta.name });
        const numery = karta.identyfikatory.map((i) => i.wartosc).join(", ");
        dodaj("kartoteka", `${zZamowienia ? "Kartoteka kupionego towaru (jedynej pozycji zamówienia)" : "Kartoteka oferty"}:`
          + ` ${karta.sym} — ${karta.name}; EAN ${karta.ean || "brak"};`
          + ` numery: ${numery || "brak"}; ${dostepnosc(karta.mag.avail, karta.unit)}`
          + `${kiedyBedzie(karta) ? `; ${kiedyBedzie(karta)}` : ""} (${k.zrodlo})`);
      }
    } else {
      dodaj("oferta", `Oferta bez kartoteki w Subiekcie: ${k.zrodlo}`);
    }
  }

  /* POZYCJE ZAMÓWIENIA: co klient KUPIŁ i ile. Zrzut właściciela: klient
     pisał o braku drugiego łańcucha w paczce, a szkic nie wiedział, co było
     w zamówieniu. Pozycje stoją przy każdym zamówieniu, nie tylko przy
     jednej pozycji, bo „czego brakuje” rozstrzyga się porównaniem z listą.

     Przy kilku pozycjach żadna nie zostaje ofertą rozmowy, tak jak w panelu:
     nie wiemy, o którą pyta klient, więc nie ciągniemy treści żadnej aukcji.
     Każda pozycja niesie za to swoją kartotekę ze stanem, jednym zdaniem. */
  const pokazane = pozycje.slice(0, SUFIT_POZYCJI);
  pokazane.forEach((p, i) => {
    const naglowek = pozycje.length > 1 ? `Pozycja ${i + 1} z ${pozycje.length}` : "Jedyna pozycja";
    let zdanie = `${naglowek} zamówienia klienta (towar KUPIONY, nie pytanie o ofertę): „${p.nazwa}", ilość ${p.ilosc}`;
    if (oferta && p.offerId === oferta.ofertaId) {
      /* Kartotekę tej pozycji podał już fakt oferty wyżej; drugi zapis
         kazałby modelowi sprawdzać, czy oba mówią to samo. */
      zdanie += "; to oferta tej rozmowy, jej kartoteka stoi wyżej";
    } else if (p.twId !== null) {
      const karta = buildProductCard(subiekt, p.twId);
      if (karta) {
        kartoteki.set(zwin(karta.sym), { twId: p.twId, symbol: karta.sym, nazwa: karta.name });
        zdanie += `; kartoteka ${karta.sym} „${karta.name}"; ${dostepnosc(karta.mag.avail, karta.unit)}`
          + ` (${p.twZrodlo ?? "dopasowanie z pozycji"})`;
      }
    } else {
      zdanie += "; bez kartoteki w Subiekcie";
    }
    if (i === pokazane.length - 1 && pozycje.length > pokazane.length) {
      zdanie += `; pozostałych ${pozycje.length - pokazane.length} pozycji nie podajemy, są w zamówieniu`;
    }
    dodaj("pozycja", zdanie);
  });

  /* ROZPOZNANIE BIEŻĄCEJ PROŚBY: szkic dostaje znormalizowaną decyzję
     klasyfikatora, żeby nie prosił o tabliczkę znamionową klienta, który
     pyta, gdzie jest paczka. Decyzja NIEAKTUALNA (klient dopisał po
     rozpoznaniu) nie wchodzi — opisywałaby pytanie, którego już nie zadaje. */
  const rozpoznanie = ostatniaKlienta ? db().prepare(`SELECT id, kategoria, akcja, wymaga_czlowieka,
      brak_danych_zamowienia, brak_danych_produktu FROM decyzja_klasyfikacji
      WHERE message_id=? AND aktywna=1 AND taksonomia_wersja=?`)
    .get(ostatniaKlienta.id, TAKSONOMIA_WERSJA) as {
      id: number; kategoria: string; akcja: string; wymaga_czlowieka: number;
      brak_danych_zamowienia: number; brak_danych_produktu: number } | undefined : undefined;
  if (rozpoznanie) {
    dodaj("rozpoznanie", WSTEP_ROZPOZNANIA
      + `${rozpoznanie.kategoria}; następny krok: ${rozpoznanie.akcja}`
      + (Number(rozpoznanie.brak_danych_zamowienia) ? "; w rozmowie brakuje danych zamówienia" : "")
      + (Number(rozpoznanie.brak_danych_produktu) ? "; w rozmowie brakuje danych towaru lub maszyny" : "")
      + (Number(rozpoznanie.wymaga_czlowieka)
        ? "; sprawa wymaga decyzji człowieka — nie obiecuj rozstrzygnięcia" : "")
      /* Wzorzec odpowiedzi dla TEJ kategorii — powód
         i treść w `wzorce-odpowiedzi.ts`. Stoi w tym samym fakcie, bo jest
         tak samo przypuszczeniem jak kategoria, z której wynika. */
      + (wzorzecOdpowiedzi(rozpoznanie.kategoria)
        ? `; jak odpowiedzieć: ${wzorzecOdpowiedzi(rozpoznanie.kategoria)}` : ""));
    /* Uwagi biura do wcześniejszych szkiców TEJ kategorii, zaraz po wzorcu,
       bo poprawiają go z praktyki. Bez rozpoznania nie ma po czym ich wybrać. */
    const lekcja = zdanieLekcji(db(), rozpoznanie.kategoria, teraz);
    if (lekcja) dodaj("lekcja", lekcja);
  }

  /* PRZESYŁKA, GDY KLIENT PISZE POD ZAMÓWIENIEM. Fakt
     stoi przy każdej rozmowie z zamówieniem, nie tylko przy rozpoznaniu
     „gdzie paczka": pytanie o fakturę czy zwrot też bywa odpowiadane
     zdaniem „paczka jest jeszcze w drodze". Czytamy ZAPISANY stan — świeży
     dociąga `ulozSzkic`, bo ta funkcja zostaje czystym odczytem. */
  const idZam = numerZam ? idZamowienia(db(), numerZam.konto, numerZam.externalId) : null;
  const paczka = idZam === null ? null : przesylkaZamowienia(db(), idZam);
  const zdanieP = paczka ? zdaniePrzesylki(paczka) : null;
  if (zdanieP) dodaj("przesylka", zdanieP);
  /* REALIZACJA PRZED NADANIEM. Stoi przy każdej rozmowie z zamówieniem, jak
     przesyłka: „czy wyjdzie dziś" pada też w wątku o fakturze. Po nadaniu
     milczy, bo wtedy odpowiada fakt o przesyłce. */
  const realizacja = idZam === null || !paczka ? null : stanRealizacji(
    idZam, paczka.waybill !== null || paczka.dostarczonoAt !== null, subiekt, db());
  const ocena = realizacja ? ocenRealizacji(realizacja, teraz) : null;
  if (ocena) dodaj("realizacja", ocena.zdanie);
  /* Zamówienie, którego Allegro nie oddało przed szkicem. Lustro Sellasist
     zna stan magazynu, więc szkic wie przynajmniej, o które zamówienie chodzi
     i co się z nim dzieje. */
  if (numerZam && idZam === null) {
    const sa = realizacjaSellasist(db(), numerZam.externalId, undefined, teraz);
    if (sa) dodaj("realizacja", realizacjaBezAllegro(sa, teraz));
  }
  const zdanieZ = faktZwrotu(zdarzeniaZwrotowRozmowy(db(), conversationId));
  if (zdanieZ) dodaj("zwrot", zdanieZ);

  /* Intake tylko przy prośbie o TOWAR: pytania o maszynę
     przy „gdzie paczka" odpowiadają na pytanie, którego klient nie zadał.
     Bez rozpoznania intake zostaje, bo szkic pod ofertą to najczęściej
     pytanie o część. Typ części czytamy z tytułu oferty: to jedyna nazwa
     części, którą serwer zna, a nie wymyśla. */
  const oTowar = !rozpoznanie || KATEGORIE_Z_INTAKE.has(rozpoznanie.kategoria);
  if (oTowar) {
    const i = pytaniaIntake(nazwaOferty);
    /* „TYLKO o to, czego jeszcze nie podał" stoi w FAKCIE, nie tylko w
       instrukcji: klientka podała komplet danych z tabliczki,
       a szkic poprosił o tabliczkę raz jeszcze, bo fakt brzmiał „zapytaj o…". */
    dodaj("intake", `Gdy fakty nie rozstrzygają, zapytaj klienta TYLKO o to, czego w rozmowie jeszcze nie podał`
      + ` (${i.typ}): ${i.pytania.join("; ")}; to, co już podał, potwierdź jednym zdaniem`);
  }

  /* Wskazówki właściciela przy każdym szkicu, także bez rozpoznania: styl
     i propozycja towaru nie zależą od kategorii. Na końcu, bo to rada, jak
     pisać, a numery faktów o sprawie zostają te same co bez wskazówek. */
  const wskazowka = zdanieWskazowek(config.agent);
  if (wskazowka) dodaj("wskazowka", wskazowka);

  const tekstFaktow = fakty.map((f) => `${f.id}: ${f.zdanie}`).join("\n") as FaktyBezpieczne;
  return {
    fakty, tekstFaktow,
    watek: zamaskujWatek(watek, login),
    ostatniaWiadomoscId: ostatniaKlienta ? Number(ostatniaKlienta.id) : null,
    decyzjaId: rozpoznanie ? Number(rozpoznanie.id) : null,
    kartoteki,
  };
}

/**
 * Dokłada do faktów adresy NASZYCH aktywnych aukcji.
 *
 * Osobno od `kontekstSzkicu`, bo wymaga SIECI, a tamten ma zostać czystym
 * odczytem: otwarcie rozmowy nie strzela do Allegro. Osobno
 * też dlatego, że numeracja faktów musi biec dalej, a nie od nowa — `F12`
 * w odwołaniu modelu ma znaczyć jedno zdanie, nie dwa.
 *
 * Pytamy wyłącznie o kartoteki, które serwer sam położył w faktach. Nigdy
 * o symbol z treści wiadomości: klient nie wybiera, o co pytamy Allegro.
 *
 * Pusta mapa nie dokłada ani jednego faktu i to jest właściwe zachowanie:
 * „nie znamy aktywnej aukcji na tę kartotekę" ma wyglądać jak cisza, a nie
 * jak zdanie, które model mógłby wziąć za zaproszenie do zgadywania.
 */
export function dopiszLinkiOfert(
  k: KontekstSzkicu, linki: Map<string, LinkDoOferty>,
): KontekstSzkicu {
  if (linki.size === 0) return k;
  const fakty = [...k.fakty];
  for (const kartoteka of k.kartoteki.values()) {
    const l = linki.get(zwin(kartoteka.symbol));
    if (!l) continue;
    fakty.push({
      id: `F${fakty.length + 1}`,
      rodzaj: "oferta_link",
      /* Bez półpauzy, i to nie jest drobiazg: `copilot.anthropic.ts` przyznaje
         w komentarzu, że zakaz myślnika jest najsłabszą z pięciu reguł, bo
         model czyta nasz własny tekst jako wzorzec. Fakt czyta tak samo. */
      zdanie: `NASZA AKTYWNA OFERTA na kartotekę ${kartoteka.symbol}: „${l.nazwa}”, adres: ${l.link}`
        .replace(/\s+/g, " ").trim(),
    });
  }
  if (fakty.length === k.fakty.length) return k;
  return {
    ...k,
    fakty,
    tekstFaktow: fakty.map((f) => `${f.id}: ${f.zdanie}`).join("\n") as FaktyBezpieczne,
  };
}

/** Ile kartotek rozmowy pytamy w PIM-ie. Każda to trzy żądania w sieci firmy. */
const KARTOTEK_PIM = 3;
/** Sufit znaków jednego faktu z PIM-a: nóż uniwersalny pasuje do setek maszyn. */
const ZNAKOW_PIM = 2500;

/**
 * Dokłada do faktów to, co o kartotekach rozmowy wie PIM.
 *
 * Jako FAKT, a nie tylko narzędzie, bo najczęstsze pytanie brzmi „czy to pasuje
 * do mojej kosiarki” i dotyczy oferty, którą model już ma na stole. Po narzędzie
 * sięga dopiero przy towarze spoza faktów.
 *
 * Do PIM-a idzie sam symbol. Rozmowa zostaje u nas i służy tylko do wybrania
 * z odpowiedzi maszyn, o których klient pisze. Błąd PIM-a nie przerywa szkicu.
 */
export async function dopiszPim(k: KontekstSzkicu, pim: ZrodloPim | null): Promise<KontekstSzkicu> {
  if (!pim || k.kartoteki.size === 0) return k;
  const opisy = await Promise.all([...k.kartoteki.values()].slice(0, KARTOTEK_PIM).map(async (t) => {
    const linie = await opisTowaruPim(pim, t.symbol, String(k.watek)).catch(() => null);
    return linie ? `Baza PIM o kartotece ${t.symbol}: ${linie.join(". ")}`.replace(/\s+/g, " ").trim() : null;
  }));
  const fakty = [...k.fakty];
  for (const z of opisy) {
    if (!z) continue;
    fakty.push({ id: `F${fakty.length + 1}`, rodzaj: "pim",
      zdanie: z.length > ZNAKOW_PIM ? `${z.slice(0, ZNAKOW_PIM)} […ucięte]` : z });
  }
  if (fakty.length === k.fakty.length) return k;
  return { ...k, fakty, tekstFaktow: fakty.map((f) => `${f.id}: ${f.zdanie}`).join("\n") as FaktyBezpieczne };
}

/**
 * Dociąga stan paczki zamówienia rozmowy, gdy zapisany jest pusty albo stary.
 *
 * Bez sparowanego konta nie pytamy — wzorzec tras reklamacji. Deps
 * przekazane jawnie (testy) omijają ten wyłącznik, bo wstrzykują własne
 * zapytanie i nie dotykają sieci.
 */
export async function odswiezPrzesylke(
  conversationId: number, deps?: PrzesylkaDeps, teraz = Date.now(),
): Promise<void> {
  if (!deps && !config.allegro.clientId) return;
  const numer = numerZamowieniaRozmowy(conversationId);
  const id = numer ? idZamowienia(db(), numer.konto, numer.externalId) : null;
  if (id === null || !przesylkaDoOdswiezenia(przesylkaZamowienia(db(), id), teraz)) return;
  await sprawdzPrzesylke(db(), id, deps).catch(() => undefined);
}

/**
 * Zamówienie rozmowy od nowa przed szkicem — płatność i termin nadania
 * zmieniają się po pierwszym pobraniu. Ta sama bramka co przy przesyłce:
 * bez konta Allegro i bez wstrzykniętych zależności nie pytamy nikogo.
 *
 * Zamówienie, którego jeszcze nie ma, dociągamy. Automat układa szkic zaraz
 * po wiadomości, a ticker zamówień przychodzi później; bez tego szkic nie
 * miał ani realizacji, ani przesyłki.
 */
async function odswiezZamowienieRozmowy(
  conversationId: number, deps: PrzesylkaDeps | undefined, teraz: number,
): Promise<void> {
  if (!deps && !config.allegro.clientId) return;
  const numer = numerZamowieniaRozmowy(conversationId);
  if (!numer) return;
  const id = idZamowienia(db(), numer.konto, numer.externalId);
  if (id === null) {
    await dociagnijZamowienie(db(), numer.konto, numer.externalId, deps, teraz).catch(() => undefined);
    return;
  }
  await odswiezZamowienie(db(), id, deps, teraz).catch(() => undefined);
}

/** Lustro Sellasist młodsze niż to nie wymaga pytania przed szkicem; ticker i tak je odświeża. */
const SWIEZOSC_SELLASIST_MS = 10 * 60_000;

/**
 * Zamówienie z Sellasist przed szkicem, gdy lustra nie ma albo jest
 * nieświeże — klient pyta też o zamówienia sprzed startu lustra. Ta sama
 * zasada co przy Allegro: wolno tylko stąd, nie z otwarcia rozmowy.
 * Odmowa Sellasist zostawia lustro, jakie było (`odswiezZamowienieSellasist`).
 */
async function odswiezSellasistRozmowy(conversationId: number, teraz: Date): Promise<void> {
  if (!sellasistWlaczony()) return;
  const numer = numerZamowieniaRozmowy(conversationId);
  if (!numer) return;
  const w = db().prepare("SELECT MAX(pobrano_at) AS at FROM sellasist_zamowienie WHERE external_id = ?")
    .get(numer.externalId) as { at: string | null } | undefined;
  if (w?.at && teraz.getTime() - chwilaUtc(w.at) < SWIEZOSC_SELLASIST_MS) return;
  await odswiezZamowienieSellasist(db(), numer.externalId).catch(() => undefined);
}

/** Tekst szkicu z rachunkiem źródeł: to, co sita czytają z odpowiedzi modelu. */
export type SzkicSurowy = Pick<OdpowiedzSzkicu,
  "tresc" | "uzyteFakty" | "zastrzezenia" | "twierdzenia" | "odczytZeZdjec">;

/** Powód, dla którego sita odrzuciły szkic. Klucz idzie do księgi przed listą. */
export type KodSita = "zdjecie_spoza_listy" | "numer_niezadeklarowany" | "fakt_spoza_listy" | "za_dlugi";

export type WynikSit =
  | { ok: true; tresc: string; twierdzenia: Twierdzenie[] }
  /** `lista` to winowajcy; przy `za_dlugi` jedna pozycja: długość szkicu. */
  | { ok: false; kod: KodSita; lista: string[] };

/**
 * Sita szkicu, czyli wszystko, co stoi między odpowiedzią modelu a tekstem
 * dla klienta. Czysta funkcja, bo sita mają się dać sprawdzić bez dostawcy
 * modelu i bez bazy.
 *
 * `material` to fakty i wątek. Odczyty zdjęć i wyniki narzędzi dokleja ta
 * funkcja, bo stają się materiałem dopiero po sprawdzeniu tożsamości zdjęć.
 * Zwraca treść już BEZ znaczników `(F3)`: odwołania były potrzebne kontroli,
 * klientowi nie.
 */
export function sitaSzkicu(s: SzkicSurowy, m: {
  fakty: readonly FaktSita[]; material: string; wyslaneZdjecia: ReadonlySet<string>; wynikiN: WynikWywolania[];
}): WynikSit {
  const twierdzenia = zRozpoznaniaNiepewne(ocenTwierdzenia(s.twierdzenia), m.fakty);
  /* ── ODCZYT ZE ZDJĘĆ: NAJPIERW TOŻSAMOŚĆ, POTEM ZAUFANIE ──────────────────
     Odczyt powołany na `Z7`, gdy wysłaliśmy trzy zdjęcia, nie jest pomyłką
     w numeracji — to jedyny znany sposób, żeby przemycić przez `numery-
     SpozaFaktow` numer wzięty z niczego. Dlatego sprawdzenie jest takie samo
     jak przy faktach spoza listy: wywraca szkic, nie filtruje po cichu. */
  const zmyslone = s.odczytZeZdjec.filter((o) => !m.wyslaneZdjecia.has(o.zdjecie));
  if (zmyslone.length) return { ok: false, kod: "zdjecie_spoza_listy", lista: zmyslone.map((o) => o.zdjecie) };
  /* Dopiero TERAZ odczyt staje się materiałem, z którego wolno cytować —
     na równi z faktami i wątkiem. Bez tego każde poprawne odczytanie
     tabliczki wywracałoby własny szkic na odsiewie numerów. */
  const zOdczytu = s.odczytZeZdjec.map((o) => o.tekst).join("\n");
  /* Wynik narzędzia to nasza baza, jak fakty: numer z karty znalezionej
     przez model jest sprawdzalny tak samo jak numer z F#. */
  const zNarzedzi = m.wynikiN.map((w) => w.tresc).join("\n");
  const material = `${m.material}${zOdczytu ? `\n${zOdczytu}` : ""}`
    + (zNarzedzi ? `\n${zNarzedzi}` : "");

  /* Numer wolno wziąć z własnej wiedzy — ale nie po cichu. Niezadeklarowany
     to zdanie, którego agent nie ma jak sprawdzić przed wysłaniem do klienta. */
  const obce = numeryNiezadeklarowane(s.tresc, material, s.twierdzenia);
  if (obce.length) return { ok: false, kod: "numer_niezadeklarowany", lista: obce };
  /* N# spoza wyników to ta sama furtka co F# spoza listy: odwołanie do
     czegoś, czego model nie dostał. */
  const znane = new Set([...m.fakty.map((f) => f.id), ...m.wynikiN.map((w) => w.id)]);
  const nieznane = s.uzyteFakty.filter((f) => !znane.has(f));
  if (nieznane.length) return { ok: false, kod: "fakt_spoza_listy", lista: nieznane };
  /* Nadmiar to BŁĄD, nie przycięcie: ucięte zdanie na końcu szkicu wyglądałoby
     na gotowe, a wysyłka i tak odmówiłaby ponad limitem Allegro. */
  if (s.tresc.length > LIMIT_ZNAKOW) return { ok: false, kod: "za_dlugi", lista: [String(s.tresc.length)] };

  return { ok: true, tresc: bezZnacznikow(s.tresc), twierdzenia };
}

/** Zdanie dla agenta, gdy sito odrzuciło szkic: mówi, co poszło nie tak, bez treści szkicu. */
function zdanieOdrzucenia(w: { kod: KodSita; lista: string[] }, znakow: number): string {
  switch (w.kod) {
    case "zdjecie_spoza_listy":
      return `Model powołał się na zdjęcie ${w.lista[0]}, którego nie dostał — szkic odrzucony.`;
    case "numer_niezadeklarowany":
      return `Model użył numeru ${w.lista[0]}, nie mówiąc, skąd go ma — szkic odrzucony. `
        + "Kliknij ponownie albo napisz odpowiedź sam.";
    case "fakt_spoza_listy":
      return `Model powołał się na fakt ${w.lista[0]}, którego nie dostał — szkic odrzucony.`;
    case "za_dlugi":
      return `Model napisał ${znakow} znaków, a Allegro przyjmuje ${LIMIT_ZNAKOW} — szkic odrzucony.`;
  }
}

/**
 * Ułożenie szkicu: fakty → model → SPRAWDZENIE → zapis. Rzuca, gdy dostawca
 * odmówił albo gdy model wyszedł poza fakty; w obu razach wywołanie było
 * płatne i ląduje w księdze jako `blad`.
 */
/**
 * KTO POPROSIŁ O SZKIC. `id: null` znaczy „nikt, zrobił to takt"
 * i jest to decyzja o źródle wyrażona w danych, nie luka: `przez_user_id`
 * zostaje wtedy puste, a `przez` niesie słowo „automat". Podpisanie
 * automatycznego szkicu kontem agenta, który akurat był zalogowany,
 * zafałszowałoby jedyny pomiar, jaki mamy — ocenę szkicu przez człowieka.
 */
export type AutorSzkicu = {
  id: number | null; name: string;
  /**
   * Pod jakim zadaniem wywołanie staje w księdze; brak = `szkic`. Szkice przed
   * pracą mają własną etykietę, bo liczą własny limit, a sufit
   * godzinowy dnia liczy wyłącznie `szkic` — inaczej poranek zjadałby pierwszą
   * godzinę biura. Karta pomiaru pokazuje je dzięki temu osobno.
   */
  zadanie?: string;
  /**
   * Droga wywołania do księgi. Osobno od `zadanie`, bo szkic po rozpoznaniu
   * liczy się do tego samego sufitu godzinowego co takt, a pomiar ma go
   * widzieć osobno. Brak = NULL w księdze, czyli „nie wiemy”.
   */
  zrodlo?: ZrodloWywolania;
};

export async function ulozSzkic(
  conversationId: number, kto: AutorSzkicu,
  nadaj: NadawcaSzkicu, subiekt: SubiektAdapter, teraz = new Date(),
  pobierzZdjecie?: Pobieracz, przesylka?: PrzesylkaDeps,
): Promise<SzkicCopilota> {
  /* ZAMÓWIENIE I STAN PACZKI PRZED KONTEKSTEM, bo żądania do Allegro wolno
     wysłać tylko stąd, a nie z otwarcia rozmowy. Zamówienie idzie pierwsze,
     bo płatność i termin nadania stoją pod werdyktem „wyślemy dziś". Odmowa
     Allegro nie przerywa szkicu: zostaje stan zapisany wcześniej albo
     milczenie. */
  await odswiezZamowienieRozmowy(conversationId, przesylka, teraz.getTime());
  await odswiezPrzesylke(conversationId, przesylka);
  await odswiezSellasistRozmowy(conversationId, teraz);

  /* TREŚĆ OFERTY PRZED KONTEKSTEM. Opis, parametry i lista
     zgodności kosztują żądanie NA OFERTĘ, więc idą po nie wyłącznie stąd:
     z kliknięcia „Ułóż odpowiedź", gdzie zapis i tak już jest. `kontekstSzkicu`
     zostaje czystym odczytem — inaczej samo otwarcie rozmowy strzelałoby do
     Allegro.

     Odmowa nie przerywa szkicu, który zostaje wtedy bez opisu. Limit
     z Allegro przerywa, bo drugie żądanie pogłębia przerwę. */
  /* Oferta tą samą regułą co fakty niżej, więc także jedyna pozycja
     zamówienia. Stoi PO odświeżeniu zamówienia, bo zamówienie dociągnięte
     przed chwilą też ma pozycje. Przy kilku pozycjach oferty nie ma, więc
     nie ma też żądania. Deps Allegro z testów idą także tutaj, bo to ta
     sama droga szkicu. */
  const oferta = wybierzOferteRozmowy(conversationId, pozycjeZamowieniaRozmowy(conversationId), db());
  if (oferta) {
    const allegro = przesylka ? { query: przesylka.query, apiUrl: przesylka.apiUrl } : {};
    /* Bez kopii oferty treść nie ma gdzie się zapisać, a pierwszy szkic
       przychodzi zwykle przed taktem ofert. Kopię zakładamy więc stąd, jednym
       żądaniem i tylko przy jej braku. Każdy błąd, także limit, kończy się
       szkicem bez treści. */
    await zapewnijSnapshotOferty(oferta.konto, oferta.ofertaId, allegro).catch(() => false);
    await dociagnijTresc(oferta.konto, oferta.ofertaId, allegro);
  }

  const kontekst = kontekstSzkicu(conversationId, subiekt, teraz);

  /* LINKI DO NASZYCH AKTYWNYCH AUKCJI. Bez nich model zamiast wskazać
     ofertę każe klientowi szukać po nazwie albo EAN-ie. `offer_snapshot`
     zna wyłącznie aukcje, pod którymi ktoś napisał, stąd odwrotne wyszukanie.

     JEDNO żądanie na komplet kartotek (`external.id` jest tablicą) i dopiero
     TU, nie w `kontekstSzkicu` — tamten zostaje czystym odczytem. Błąd, także
     limit, nie przerywa szkicu: to ostatnie żądanie do Allegro na tej drodze,
     więc nie ma czego chronić przed pogłębieniem przerwy. */
  const zLinkami = dopiszLinkiOfert(kontekst, await ofertyPoSygnaturze(
    [...kontekst.kartoteki.values()].map((x) => x.symbol)));
  const k = await dopiszPim(zLinkami, pimWlaczony() ? pimHttp : null);

  /* ── ZDJĘCIA Z ROZMOWY ────────────────────────────────────────────────────
     Pobranie stoi PRZED asercją maskowania, bo bajty nie mają prawa wyjść,
     zanim tekst przejdzie kontrolę.

     PIKSELI ZAMASKOWAĆ SIĘ NIE DA i asercja niżej ich nie dotyczy — to nie
     jest przeoczenie, tylko cena zapisana wprost w nagłówku `copilot-zdjecia`
     i w polityce danych. Zdjęcie klienta idzie do dostawcy w całości, także
     z TAKTU, za zgodą właściciela.

     Awaria pobrania NIE wywraca szkicu: `przygotujZdjeciaRozmowy` liczy błędy
     i oddaje, co się udało. */
  const zdjecia: WynikZdjec = await przygotujZdjeciaRozmowy(db(), conversationId, pobierzZdjecie);
  const spis = spisZdjec(zdjecia);
  /* Spis dopinamy do FAKTÓW, nie do wątku: wątek jest tekstem klienta i po to
     przeszedł przez maskowanie, żeby nic naszego się w nim nie znalazło. */
  const tekstFaktow = (spis ? `${k.tekstFaktow}\n\n${spis}` : k.tekstFaktow) as FaktyBezpieczne;

  /* Wspólna część każdego wiersza księgi tego szkicu. Kategoria pod decyzją
     klasyfikacji idzie do każdego, także do porażki: pomiar pyta, które
     kategorie szkicują się najgorzej, a porażka jest tu najcenniejszą odpowiedzią. */
  const kategoria = kategoriaDecyzji(k.decyzjaId);
  const ksiega = (w: Omit<WpisKsiegi, "zadanie" | "przezUserId" | "at">) => zapiszWKsiedze(db(), {
    zadanie: kto.zadanie ?? "szkic", conversationId, przezUserId: kto.id, at: teraz,
    zrodlo: kto.zrodlo ?? null, kategoria, ...w,
  });
  /* Wiersz księgi razem z wejściem wywołania: dokładnie tym, co poszło do
     dostawcy, już zamaskowanym. Wołający trzyma oba w jednej transakcji, bo
     wejście bez wiersza księgi nie wie, czym się skończyło. */
  type ZWywolania = Pick<WpisWejscia, "model" | "wersjaInstrukcji" | "wynikiNarzedzi" | "wyjscie" | "wynikSit">;
  const zWejsciem = (w: Omit<WpisKsiegi, "zadanie" | "przezUserId" | "at">, we: ZWywolania) => {
    zapiszWejscie(db(), {
      wywolanieId: ksiega(w), conversationId, messageId: k.ostatniaWiadomoscId,
      zadanie: kto.zadanie ?? "szkic", zrodlo: kto.zrodlo ?? null, at: teraz,
      watek: k.watek, fakty: tekstFaktow, zdjecia: zdjecia.zdjecia, ...we,
    });
  };

  /* Asercja przed siecią — na WĄTKU, bo tam jest tekst klienta. Faktów nie
     sprawdzamy tymi wzorcami celowo: dziewięć cyfr numeru OEM zapaliłoby
     „telefon" i to byłby fałszywy alarm, a nie zepsute maskowanie. */
  if (zostalyDaneOsobowe(String(k.watek))) {
    /* Model pusty: nic nie wyszło, nic nie zapłacone, pomiar kosztu go pomija. */
    ksiega({ model: "", wynik: "blad", blad: "maskowanie", kodBledu: "maskowanie" });
    throw new Error("Maskowanie nie oczyściło rozmowy — nic nie wyszło do dostawcy");
  }

  /* NARZĘDZIA KARTOTEKI: szkic sięga do bazy, bo klient pyta o towar spoza
     faktów. Bez zapisu do sprawy, a jedyny odczyt
     sieciowy to link oferty po sygnaturze; granica stoi w `copilot-narzedzia`.
     Przełącznik zostaje, bo każda runda to żądanie. */
  const narzedzia = config.copilot.szkicNarzedzia ? zestawNarzedzi(subiekt) : undefined;
  let odp: OdpowiedzSzkicu;
  try {
    odp = narzedzia
      ? await nadaj(k.watek, tekstFaktow, zdjecia.zdjecia, narzedzia)
      : await nadaj(k.watek, tekstFaktow, zdjecia.zdjecia);
  } catch (e) {
    const slad = (e as { slad?: string }).slad || (e as Error).message;
    /* Rundy narzędzi zapłacone przed błędem. Bez nich porażka po trzech
       rundach ważyłaby w pomiarze zero, a kosztowała trzy żądania. Model
       pusty przy błędzie bez rund: pomiar go pomija. */
    const p = sladPorazki(e);
    const t = p.zuzycie && (p.zuzycie.wej || p.zuzycie.wyj) ? p.zuzycie : null;
    const model = t ? config.copilot.model : "";
    /* Wejście porażki też idzie do zestawu, z wynikami narzędzi sprzed
       błędu: sprawa, na której model się wyłożył, jest dla porównania
       najcenniejsza. Wyjścia nie ma, sita nie ruszyły. */
    transaction(db(), () => zWejsciem({
      model, zuzycie: t, wynik: "blad", blad: slad,
      kodBledu: kodBledu(e), rund: p.rund, narzedzi: p.narzedzi, wersjaInstrukcji: p.wersjaInstrukcji,
    }, { model, wersjaInstrukcji: p.wersjaInstrukcji, wynikiNarzedzi: p.wynikiNarzedzi, wynikSit: null }))();
    throw e;
  }
  /* SPRAWDZENIE DETERMINISTYCZNE — orkiestrator, nie wyrocznia. Bez ponowienia:
     wywołanie jest zapłacone, agent widzi zdanie i klika drugi raz, jeśli chce. */
  const sito = sitaSzkicu(odp, {
    fakty: k.fakty, material: `${tekstFaktow}\n${k.watek}`,
    wyslaneZdjecia: new Set(zdjecia.zdjecia.map((z) => z.numer)),
    wynikiN: odp.wynikiNarzedzi ?? [],
  });
  /* Wspólne pola wywołania, które odpowiedziało: rachunek, rundy i wersja. */
  const zOdpowiedzi = {
    model: odp.model, zuzycie: odp.zuzycie, ms: odp.ms, rund: odp.rund ?? 1,
    narzedzi: (odp.narzedzia ?? []).length, wersjaInstrukcji: odp.wersjaInstrukcji ?? null,
  };
  /* Do wejścia surowa odpowiedź PRZED sitami: porównanie modeli pyta także
     o to, co sita odrzuciły. */
  const doWejscia: ZWywolania = {
    model: odp.model, wersjaInstrukcji: odp.wersjaInstrukcji ?? null,
    wynikiNarzedzi: odp.wynikiNarzedzi ?? [], wynikSit: sito.ok ? "ok" : sito.kod,
    wyjscie: {
      tresc: odp.tresc, uzyteFakty: odp.uzyteFakty, zastrzezenia: odp.zastrzezenia,
      twierdzenia: odp.twierdzenia, odczytZeZdjec: odp.odczytZeZdjec,
    },
  };
  if (!sito.ok) {
    /* Twierdzenia odrzuconego szkicu też się liczą: pomiar pyta, czy szkice
       z wiedzy modelu odpadają częściej niż te z faktów. Ta sama ocena co w sicie. */
    transaction(db(), () => zWejsciem({
      ...zOdpowiedzi, wynik: "blad", blad: `${sito.kod}: ${sito.lista.join(", ")}`, kodBledu: sito.kod,
      twierdzenia: zRozpoznaniaNiepewne(ocenTwierdzenia(odp.twierdzenia), k.fakty),
    }, doWejscia))();
    throw new BladOdpowiedziCopilota(zdanieOdrzucenia(sito, odp.tresc.length), 200, sito.kod, sito.kod);
  }
  const { tresc, twierdzenia } = sito;
  transaction(db(), () => {
    db().prepare(`INSERT INTO szkic_copilota
      (conversation_id,tresc,zastrzezenia,uzyte_fakty,message_id,model,at,przez,przez_user_id,
       twierdzenia,odczyt_zdjec,decyzja_id,narzedzia,potrzebne)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(conversation_id) DO UPDATE SET
        tresc=excluded.tresc, zastrzezenia=excluded.zastrzezenia, uzyte_fakty=excluded.uzyte_fakty,
        message_id=excluded.message_id, model=excluded.model, at=excluded.at,
        przez=excluded.przez, przez_user_id=excluded.przez_user_id,
        twierdzenia=excluded.twierdzenia,
        odczyt_zdjec=excluded.odczyt_zdjec, decyzja_id=excluded.decyzja_id,
        narzedzia=excluded.narzedzia, potrzebne=excluded.potrzebne,
        /* Nowa propozycja — stara ocena jej nie dotyczy. */
        ocena=NULL, ocena_at=NULL`)
      .run(conversationId, tresc, JSON.stringify(odp.zastrzezenia), JSON.stringify(odp.uzyteFakty),
        k.ostatniaWiadomoscId, odp.model, teraz.toISOString(), kto.name, kto.id,
        JSON.stringify(twierdzenia), JSON.stringify(odp.odczytZeZdjec), k.decyzjaId,
        JSON.stringify(odp.narzedzia ?? []),
        /* Właściciel może wyłączyć listę „czego brakuje" (Ustawienia → Agent). */
        JSON.stringify(config.agent.potrzebne ? odp.potrzebne ?? [] : []));
    zWejsciem({ ...zOdpowiedzi, wynik: "ok", twierdzenia }, doWejscia);
    /* Ładunki niosą identyfikatory i DŁUGOŚCI, nigdy treść (§19). */
    logEvent("copilot_szkic", kto.name, null, {
      conversationId, znakow: tresc.length, zastrzezen: odp.zastrzezenia.length,
      faktow: k.fakty.length, model: odp.model, tokeny: odp.zuzycie,
      /* Same nazwy narzędzi, nigdy argument ani treść: argument bywa numerem
         z rozmowy, a treść to kartoteka, której dziennik nie potrzebuje. */
      rund: odp.rund ?? 1, narzedzi: (odp.narzedzia ?? []).length,
      narzedziaNazwy: (odp.narzedzia ?? []).map((n) => n.nazwa),
      /* Zdjęcia LICZBAMI, jak przy reklamacji: bez liczby błędów dziennik
         nie pokaże, że żadne zdjęcie nie doszło do modelu. */
      zdjec: zdjecia.zdjecia.length, zdjecBledow: zdjecia.bledow,
      zdjecNieObraz: zdjecia.nieObrazy.length,
    }, kto.id, db());
    db().prepare("INSERT INTO conversation_event(conversation_id, event_type, payload) VALUES (?,?,?)")
      .run(conversationId, "copilot_szkic",
        JSON.stringify({ znakow: tresc.length, model: odp.model, autor: kto.name }));
  })();
  publishConversationEvent("assignment.changed", conversationId, { szkic: true });
  return szkicCopilota(conversationId)!;
}

/** Werdykt agenta o propozycji — jedyna liczba mówiąca, czy przycisk jest wart pieniędzy. */
export function ocenSzkic(
  conversationId: number, ocena: string, kto: { id: number; name: string }, teraz = new Date(),
): { ocena: OcenaSzkicu } {
  if (!(OCENY_SZKICU as readonly string[]).includes(ocena)) {
    throw new Error("Ocena może być „wstawiony”, „zastapiony” albo „odrzucony”.");
  }
  const jest = db().prepare("SELECT 1 FROM szkic_copilota WHERE conversation_id=?").get(conversationId);
  if (!jest) throw new Error("Ta rozmowa nie ma jeszcze szkicu Copilota");
  transaction(db(), () => {
    db().prepare("UPDATE szkic_copilota SET ocena=?, ocena_at=? WHERE conversation_id=?")
      .run(ocena, teraz.toISOString(), conversationId);
    /* Odrzucony szkic to sprzeciw wobec „wyslij" przepływu kategorii:
       automat wysłałby właśnie ten tekst. */
    if (ocena === "odrzucony") werdyktOdrzucenia(db(), conversationId, kto);
    logEvent("copilot_szkic_ocena", kto.name, null, { conversationId, ocena }, kto.id, db());
  })();
  return { ocena: ocena as OcenaSzkicu };
}

/** Odczyt propozycji dla osi rozmowy. `null` = nikt jeszcze nie prosił. */
export function szkicCopilota(conversationId: number): SzkicCopilota | null {
  const w = db().prepare(`SELECT tresc, zastrzezenia, uzyte_fakty, message_id, model, at, przez, ocena,
      twierdzenia, odczyt_zdjec, narzedzia, potrzebne
      FROM szkic_copilota WHERE conversation_id=?`).get(conversationId) as Record<string, unknown> | undefined;
  if (!w) return null;
  return {
    tresc: String(w.tresc),
    zastrzezenia: JSON.parse(String(w.zastrzezenia ?? "[]")) as string[],
    uzyteFakty: JSON.parse(String(w.uzyte_fakty ?? "[]")) as string[],
    messageId: w.message_id == null ? null : Number(w.message_id),
    model: String(w.model), at: String(w.at), przez: String(w.przez),
    ocena: w.ocena == null ? null : String(w.ocena) as OcenaSzkicu,
    twierdzenia: JSON.parse(String(w.twierdzenia ?? "[]")) as Twierdzenie[],
    odczytZeZdjec: JSON.parse(String(w.odczyt_zdjec ?? "[]")) as OdczytZdjecia[],
    narzedzia: JSON.parse(String(w.narzedzia ?? "[]")) as UzycieNarzedzia[],
    potrzebne: JSON.parse(String(w.potrzebne ?? "[]")) as string[],
  };
}

/**
 * Kategoria decyzji klasyfikacji, na której stoi szkic. Kategoria efektywna,
 * czyli po poprawce człowieka, bo pod nią szkic powstał. NULL bez decyzji.
 */
function kategoriaDecyzji(decyzjaId: number | null): string | null {
  if (decyzjaId === null) return null;
  const w = db().prepare("SELECT kategoria FROM decyzja_klasyfikacji WHERE id=?").get(decyzjaId) as
    { kategoria: string | null } | undefined;
  return w?.kategoria ?? null;
}
