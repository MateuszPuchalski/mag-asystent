import { type StanMagazynu, stanyNiezerowe } from "./magazyny.js";
import type { ZlotaStrefa } from "../types.js";
import {
  type BrakMm, type ProblemMm, type PowodBezPowrotu, problemyMm, koszeBezPowrotu, brakiMm,
} from "./kosz-mm.js";
import { db } from "../db/db.js";
import { jestKoszemWirtualnym, RODZAJ_KARTON, RODZAJ_ODPAD, wierszKosza } from "./kosz-wspolne.js";
import { adresyOczekiwane, adresyWszystkie, porownajAlejkowo } from "./dostawa-adresy.js";
import { subiekt } from "../context.js";
import { adnotacjaStrefy } from "./zbiorki.js";
import { koszDoEdycji } from "./koszyk-wspolny.js";

/* ── Kosze: lista i szczegół ─────────────────────────────────────────────────
   Sam odczyt. Cykl życia kosza opisuje `kosz-wspolne.ts`.                  */

export interface PozycjaKosza {
  /**
   * Wiersze SKLEJONE z tym w jeden — ten sam towar z innych zwrotów.
   *
   * Pusta lista znaczy „wiersz jest sam". Kolektor nie musi o tym wiedzieć:
   * widzi jedną pozycję z sumaryczną ilością i odkłada ją jednym ruchem.
   * Lista jest tu dla biura i dla testów, bo bez niej nie da się sprawdzić,
   * że za jedną linijką stoją trzy zwroty.
   */
  sklejone: number[];
  id: number;
  twId: number;
  symbol: string;
  nazwa: string;
  ilosc: number;
  status: string;
  /** Jednostka z kartoteki (`szt.`, `kpl.`) — kolektor przestaje zgadywać. */
  unit: string;
  /**
   * Gdzie ten towar jeszcze leży — magazyny z niezerowym stanem, malejąco.
   *
   * Przy zwrocie to pytanie pada częściej niż przy dostawie: towar wraca
   * pojedynczo i bywa wycofany ze sprzedaży, więc „na regale zwrotów zostały
   * jeszcze 3" rozstrzyga, czy kosz jest już rozniesiony w całości.
   */
  stany: StanMagazynu[];
  /** Podpowiedź przeslotowania — ta sama, którą niesie karta towaru. */
  zlotaStrefa?: ZlotaStrefa;
  /** Adres ŻYWY z kartoteki skorygowany o kolejkę — nie snapshot. */
  lokOczekiwana: string | null;
  /**
   * WSZYSTKIE adresy tego towaru, pickingowy pierwszy.
   *
   * Zwrot wraca pojedynczo i najtaniej dołożyć go tam, gdzie ten towar już
   * leży — a półka pickingowa bywa pełna albo daleko od miejsca, w którym
   * magazynier akurat stoi. Do tej wersji kolektor znał tylko ją i człowiek
   * musiał otwierać kartę towaru, żeby zobaczyć resztę.
   */
  lokalizacje: string[];
  lokFaktyczna: string | null;
  odlozonoPrzez: string | null;
  /** Kiedy odłożona. Sama osoba to pół odpowiedzi na to samo pytanie. */
  odlozonoAt: string | null;
  /** Sprawa pominięcia zamknięta przez biuro. */
  zalatwioneAt: string | null;
  zalatwionePrzez: string | null;
  zalatwioneNotatka: string | null;
  /** Dlaczego pozycja została pominięta; null poza statusem `skipped`. */
  powod: string | null;
  /** Odłożona na PÓŹNIEJ — zjeżdża na koniec listy, ale zostaje do zrobienia. */
  pozniejAt: string | null;
  /** Stan zadania MM cofającego bufor; null przed zakończeniem kosza. */
  mmStatus: string | null;
  mmNumer: string | null;
}

export interface SzczegolKosza {
  id: number;
  kod: string;
  status: string;
  utworzonoAt: string;
  zamknietoAt: string | null;
  zamknietoPrzez: string | null;
  rozlozonoAt: string | null;
  /** Kto rozłożył — patrz komentarz przy `WierszListyKoszy`. */
  rozlozonoPrzez: string | null;
  pozycje: PozycjaKosza[];
  odlozonych: number;
  /**
   * Numer przesunięcia MM z Subiekta, gdy kosz powstał z dokumentu; NULL =
   * kosz złożony w aplikacji. Kolektor po tym pozna, że po ZAKOŃCZ nie ma
   * żadnego dokumentu do obiecywania — ten wystawia biuro.
   */
  mmNumer: string | null;
  /**
   * Powrót z bufora: stan zadania MM ZWROTY→MAG i numer dokumentu,
   * gdy już wyszedł. `null` znaczy „temu koszowi powrót się nie należy albo
   * jeszcze nie wyszedł" — biuro czyta to na karcie kosza, bo inaczej pytanie
   * „czy stan wrócił na halę" wymagałoby zajrzenia do Subiekta.
   */
  powrot: { status: string; numer: string | null } | null;
  /** Kartoteki, których brakuje na magazynie źródłowym MM jeszcze niewykonanego. */
  brakiMm: BrakMm[];
  /** `zwroty` albo `karton` — kolektor po tym wie, którą fazę pokazać. */
  rodzaj: string;
  /** Kto i kiedy anulował karton; NULL przy każdym innym koszu. */
  anulowanoAt: string | null;
  anulowanoPrzez: string | null;
  /**
   * Czy zawartość wolno jeszcze poprawić — czyli czy dokumentu MM
   * jeszcze nie ma i żadne zadanie go nie wystawia. Ekran po tym wie, czy
   * pokazać PRZELICZ ZE ZWROTÓW; regułę trzyma `koszDoEdycji`.
   */
  doEdycji: boolean;
  /** Zwroty wnoszące pozycje do tego kosza — panel czyta `k.zwroty.length`. */
  zwroty: Array<{ id: number; numer: string; korektaNumer: string | null }>;
}

export interface WierszListyKoszy {
  id: number;
  kod: string;
  status: string;
  pozycji: number;
  odlozonych: number;
  /**
   * Ile pozycji hala pominęła — dla biura to jedyny sygnał, że kosz
   * wrócił NIEKOMPLETNY. Bez tej liczby „3/6 poz." wyglądałoby jak praca
   * w toku, a nie jak sprawa do wyjaśnienia.
   */
  pominietych: number;
  /** Numer przesunięcia MM; null = kosz złożony w aplikacji, nie z dokumentu. */
  mmNumer: string | null;
  utworzonoAt: string;
  zamknietoAt: string | null;
  zamknietoPrzez: string | null;
  /**
   * Kto i kiedy rozłożył kosz. Dane leżały w bazie od pierwszego
   * zakończenia, ale nie miały drogi na ekran — biuro pytało „kto to zrobił"
   * i szło po odpowiedź do dziennika. NULL do chwili zakończenia, i znowu
   * NULL po COFNIJ ZAKOŃCZENIE: kosz, który wrócił do rozkładania, nie jest
   * rozłożony przez nikogo.
   */
  rozlozonoAt: string | null;
  rozlozonoPrzez: string | null;
  /** `zwroty` albo `karton` — kolektor po tym wie, którą fazę pokazać. */
  rodzaj: string;
  anulowanoAt: string | null;
  anulowanoPrzez: string | null;
  /** Ile ZWROTÓW wniosło pozycje do kosza. Panel czytał to pole, serwer go nie oddawał. */
  zwrotow: number;
  /**
   * Ile zwrotów z tego kosza NIE MA jeszcze numeru korekty.
   *
   * To jest odpowiedź na pytanie „dlaczego nie ma MM": dokument wychodzi
   * dopiero, gdy korekty są komplet (`wypuscGotoweKoszyki`). Bez tej liczby
   * kosz zamknięty i bez numeru wygląda na awarię zamiast na czekanie.
   */
  brakujeKorekt: number;
  /**
   * Na czym stoi dokument MM tego kosza:
   * `gotowa` — numer jest; `zamowiona` — zadanie czeka w kolejce Sfery;
   * `blad` — kolejka odmówiła; `czeka_na_korekte` — brakuje numerów korekt;
   * `brak` — kosz otwarty albo z dokumentu Subiekta, więc MM mu się nie należy.
   */
  mmStan: "gotowa" | "zamowiona" | "blad" | "czeka_na_korekte" | "brak";
  /**
   * Koszyk wirtualny: złożony w panelu, bez dokumentu MM pod sobą.
   * Zbiera towar ze zwrotów, po zamknięciu rodzi MM i na tym się kończy —
   * halę rozkłada kosz z TAMTEGO dokumentu. Kolektor go nie dostaje.
   */
  wirtualny: boolean;
  /** Kłopot z MM tego kosza; `null` = wszystkie MM weszły za pierwszym razem. */
  problemMm: ProblemMm | null;  /**
   * Rozłożony ponad dobę temu, a MM powrotne nie powstało — stan
   * wisi na regale zwrotów. Warunek przy `koszeBezPowrotu`, przyczyna przy
   * `PowodBezPowrotu`; `null` = powrót jest albo jeszcze się nie należy.
   */
  bezPowrotu: PowodBezPowrotu | null;
}

export function listaKoszy(): WierszListyKoszy[] {
  const problemy = problemyMm();
  const bezPowrotu = new Map(koszeBezPowrotu().map((k) => [k.id, k.powod]));
  /* Rozłożone tylko świeże: lista służy pracy, historię trzyma audyt.
     WYJĄTEK: kosz z kłopotem MM stoi na liście, dopóki kłopot
     mieści się w oknie `PROBLEM_MM_DNI` — biuro sprawdza stany także po
     koszach rozłożonych dawno. */
  const wiersze = db()
    .prepare(
      `SELECT k.id, k.kod, k.status, k.utworzono_at,
              k.zamknieto_at, k.zamknieto_przez, k.rozlozono_at, k.rozlozono_przez,
              (SELECT COUNT(*) FROM kosz_pozycja p WHERE p.kosz_id = k.id) AS pozycji,
              (SELECT COUNT(*) FROM kosz_pozycja p WHERE p.kosz_id = k.id AND p.status='done') AS odlozonych,
              (SELECT COUNT(*) FROM kosz_pozycja p WHERE p.kosz_id = k.id AND p.status='skipped') AS pominietych,
              /* Zwroty wnoszące pozycje — liczone PO ZWROCIE, nie po pozycji:
                 jeden zwrot bywa kilkoma kartotekami, a od 0.328.0 komplet
                 wchodzi do kosza kilkoma wierszami naraz. */
              (SELECT COUNT(DISTINCT zp.zwrot_id) FROM kosz_pozycja p
                 JOIN zwrot_klienta_pozycja zp ON zp.id = p.zwrot_pozycja_id
                WHERE p.kosz_id = k.id) AS zwrotow,
              /* Zwroty BEZ numeru korekty — to one trzymają dokument MM.
                 Ten sam warunek co w brakujaceKorekty(); gdyby się rozjechał,
                 ekran tłumaczyłby czekanie inaczej, niż wygląda naprawdę. */
              (SELECT COUNT(DISTINCT zp.zwrot_id) FROM kosz_pozycja p
                 JOIN zwrot_klienta_pozycja zp ON zp.id = p.zwrot_pozycja_id
                 JOIN zwrot_klienta z ON z.id = zp.zwrot_id
                WHERE p.kosz_id = k.id AND z.korekta_numer IS NULL) AS brakuje_korekt,
              (SELECT q.status FROM sfera_queue q WHERE q.id = k.mm_queue_id) AS mm_status,
              k.mm_numer, k.mm_queue_id, k.rodzaj, k.anulowano_at, k.anulowano_przez, k.mm_dok_id
       FROM kosz k
       WHERE k.status NOT IN ('rozlozony', 'anulowany')
          -- granica ISO, nie datetime(): powód przy GRANICA_OKNA w raporty.ts
          OR COALESCE(k.rozlozono_at, k.anulowano_at) >= strftime('%Y-%m-%dT%H:%M:%fZ','now','-14 days')
          OR k.id IN (SELECT value FROM json_each(?))
       ORDER BY CASE k.status WHEN 'otwarty' THEN 0 WHEN 'zamkniety' THEN 1 ELSE 2 END, k.id DESC`
    )
    /* Kosz bez MM powrotnego też zostaje po oknie dwóch tygodni: jego stan
       wisi na regale zwrotów, dopóki ktoś tego nie naprawi. */
    .all(JSON.stringify([...problemy.keys(), ...bezPowrotu.keys()])) as Array<Record<string, unknown>>;
  return wiersze.map((w) => ({
    id: w.id as number,
    kod: w.kod as string,
    status: w.status as string,
    pozycji: w.pozycji as number,
    odlozonych: w.odlozonych as number,
    pominietych: w.pominietych as number,
    mmNumer: (w.mm_numer as string) ?? null,
    utworzonoAt: w.utworzono_at as string,
    zamknietoAt: (w.zamknieto_at as string) ?? null,
    zamknietoPrzez: (w.zamknieto_przez as string) ?? null,
    rozlozonoAt: (w.rozlozono_at as string) ?? null,
    rozlozonoPrzez: (w.rozlozono_przez as string) ?? null,
    rodzaj: (w.rodzaj as string) ?? "zwroty",
    anulowanoAt: (w.anulowano_at as string) ?? null,
    anulowanoPrzez: (w.anulowano_przez as string) ?? null,
    zwrotow: Number(w.zwrotow ?? 0),
    brakujeKorekt: Number(w.brakuje_korekt ?? 0),
    mmStan: stanMm(w),
    wirtualny: jestKoszemWirtualnym({ kod: String(w.kod), mm_dok_id: (w.mm_dok_id as number) ?? null }),
    problemMm: problemy.get(Number(w.id)) ?? null,
    bezPowrotu: bezPowrotu.get(Number(w.id)) ?? null,
  }));
}

/**
 * Na czym stoi dokument MM kosza.
 *
 * Kolejność pytań jest treścią: numer bije wszystko, bo dokument już jest;
 * błąd kolejki bije czekanie na korektę, bo to inna praca i innego człowieka.
 * Kosz otwarty ani kosz Z DOKUMENTU nie czekają na nic — tam MM albo dopiero
 * będzie zamawiana, albo nigdy jej nie było.
 */
function stanMm(w: Record<string, unknown>): WierszListyKoszy["mmStan"] {
  if (w.mm_numer) return "gotowa";
  /* Kosz ROZŁOŻONY też bywa w czekaniu: hala rozkłada go przed korektą, a MM
     na regał wychodzi dopiero po niej (`wypuscGotoweKoszyki`). Poza tym jednym
     przypadkiem rozłożony kosz o dokument już nie pyta. */
  if (w.status === "rozlozony") {
    return !w.mm_queue_id && Number(w.brakuje_korekt ?? 0) > 0 ? "czeka_na_korekte" : "brak";
  }
  if (w.status !== "zamkniety") return "brak";
  if (w.mm_queue_id) return w.mm_status === "error" ? "blad" : "zamowiona";
  return Number(w.brakuje_korekt ?? 0) > 0 ? "czeka_na_korekte" : "brak";
}

/** Kosze do rozłożenia — to, co widzi kolektor na zakładce ZWROTY. */
/**
 * Co hala ma dziś do rozłożenia.
 *
 * ODPAD NIE JEST PRACĄ HALI. Koszyk oceniony „utylizacja" jedzie MM
 * na magazyn odpadu i ma ze stanu ZEJŚĆ — odłożony na regał wróciłby do
 * sprzedaży, a przy okazji wpisałby złomowi adres pickingowy do kartoteki.
 *
 * Co dalej dzieje się z odpadem, zostaje decyzją procesową biura: dokumentu
 * zejścia ze stanu (RW) ta aplikacja nie wystawia.
 */
export function koszeDlaKolektora(): WierszListyKoszy[] {
  /* KOSZYK WIRTUALNY TEŻ NIE. Po zamknięciu rodzi MM, a halę
     rozkłada kosz z tego dokumentu — obecny tu dawałby dwie jednostki pracy
     na jeden towar. Biuro widzi go dalej w
     `listaKoszy`, bo tam śledzi jego dokument. */
  return listaKoszy().filter(
    (k) => k.status === "zamkniety" && k.rodzaj !== RODZAJ_KARTON && k.rodzaj !== RODZAJ_ODPAD
      && !k.wirtualny
  );
}

/**
 * Kartony na zakładce KARTON — otwarte RAZEM z zatwierdzonymi.
 *
 * Zakładka pokazuje obie fazy jednej roboty: pudło, do którego się jeszcze
 * dokłada, i pudło czekające na półki. Rozdzielenie ich na dwie listy kazałoby
 * szukać własnego kartonu w dwóch miejscach zależnie od tego, czy ktoś zdążył
 * go zatwierdzić.
 */
export function kartonyDlaKolektora(): WierszListyKoszy[] {
  return listaKoszy().filter(
    (k) => k.rodzaj === RODZAJ_KARTON && k.status !== "rozlozony" && k.status !== "anulowany"
  );
}

export function szczegolKosza(koszId: number): SzczegolKosza {
  const kosz = wierszKosza(koszId);
  const wiersze = db()
    .prepare(
      `SELECT p.*, q.status AS mm_status, q.sgt_doc_number AS mm_numer
       FROM kosz_pozycja p LEFT JOIN sfera_queue q ON q.id = p.mm_queue_id
       WHERE p.kosz_id = ?`
    )
    .all(koszId) as Array<Record<string, unknown>>;

  /* Komplet jednym zapytaniem na każdą z trzech rzeczy — kosz odświeża się
     po KAŻDYM odłożeniu, więc pytanie per wiersz zjadałoby budżet trasy. */
  const twIds = wiersze.map((w) => w.tw_id as number);
  const adresy = adresyOczekiwane(twIds);
  const wszystkieAdresy = adresyWszystkie(twIds);
  const jednostki = subiekt.jednostkiDlaTowarow(twIds);
  const stany = stanyNiezerowe(twIds);
  const rozbite: PozycjaKosza[] = wiersze.map((w) => ({
    sklejone: [],
    id: w.id as number,
    twId: w.tw_id as number,
    symbol: w.symbol as string,
    nazwa: w.nazwa as string,
    ilosc: w.ilosc as number,
    status: w.status as string,
    unit: jednostki.get(w.tw_id as number) ?? "",
    stany: stany.get(w.tw_id as number) ?? [],
    /* W pętli po pozycjach jak przy dostawach: `adnotacjaStrefy` czyta mapę
       w pamięci, więc jest O(1). Gdyby zaczęła dotykać bazy, to miejsce
       zamieni się w N+1 — wtedy trzeba wariantu zbiorczego. */
    ...(() => {
      const a = adnotacjaStrefy(w.tw_id as number);
      return a ? { zlotaStrefa: a } : {};
    })(),
    /* Pozycja tknięta pokazuje SWÓJ zapis — to, co człowiek zrobił; reszta
       adres żywy. Ten sam podział co `adresLinii` przy dostawach. */
    lokOczekiwana: (w.lok_faktyczna as string) ?? adresy.get(w.tw_id as number) ?? null,
    /* Komplet adresów jedzie NIEZALEŻNIE od tego, czy pozycja jest tknięta:
       to nie jest zapis pracy, tylko odpowiedź na pytanie „gdzie ten towar
       jeszcze leży" — a ono nie przestaje mieć sensu po odłożeniu. */
    lokalizacje: wszystkieAdresy.get(w.tw_id as number) ?? [],
    lokFaktyczna: (w.lok_faktyczna as string) ?? null,
    odlozonoPrzez: (w.odlozono_przez as string) ?? null,
    odlozonoAt: (w.odlozono_at as string) ?? null,
    powod: (w.powod as string) ?? null,
    pozniejAt: (w.pozniej_at as string) ?? null,
    zalatwioneAt: (w.zalatwione_at as string) ?? null,
    zalatwionePrzez: (w.zalatwione_przez as string) ?? null,
    zalatwioneNotatka: (w.zalatwione_notatka as string) ?? null,
    mmStatus: (w.mm_status as string) ?? null,
    mmNumer: (w.mm_numer as string) ?? null,
  }));
  /* ── Ten sam towar z dwóch zwrotów to JEDNA linijka ───────────────────────
     Zgłoszenie z hali brzmiało tak: „ten sam symbol trzy razy pod rząd, trzy
     razy ta sama półka". Koszyk trzyma wiersz na każdą pozycję zwrotu, bo tym
     wierszem wraca ślad na oś zwrotu — ale magazynier niesie te trzy sztuki
     w jednej ręce i idzie z nimi RAZ. Na dokument MM i tak wchodzą zsumowane
     (`koszyk-mm.ts`), więc rozbicie żyło wyłącznie na ekranie.

     Sklejamy WYŁĄCZNIE wiersze nieodróżnialne: ten sam towar, ten sam stan,
     ten sam adres, ten sam powód pominięcia, ta sama odpowiedź na „później"
     i TA SAMA ODPOWIEDŹ BIURA na pominięcie. Ostatni człon nie jest
     ozdobny: kolektor pokazuje przy pominięciu zdanie biura, a sklejenie dwóch
     wierszy z różnymi odpowiedziami schowałoby jedną z nich — czyli wróciłoby
     do stanu, który tamto wydanie właśnie naprawiło.

     Dzięki temu licznik ODŁOŻONE x/y nie skacze w trakcie pracy — gdyby
     sklejać tylko czekające, mianownik rósłby z każdym odłożeniem.

     Sklejona linijka rusza się CAŁA: odłożenie, pominięcie, „później"
     i cofnięcie biorą rodzeństwo z `rodzenstwo()`. Inaczej ekran pokazywałby
     trzy sztuki, a zapisywałby jedną.                                        */
  const klucz = (w: Record<string, unknown>): string => [
    w.tw_id, w.status, (w.lok_faktyczna as string) ?? "",
    w.pozniej_at ? "P" : "", (w.powod as string) ?? "",
    (w.zalatwione_at as string) ?? "", (w.zalatwione_notatka as string) ?? "",
    (w.zalatwione_przez as string) ?? "",
  ].join("|");
  const grupy = new Map<string, PozycjaKosza>();
  for (let i = 0; i < rozbite.length; i++) {
    const k = klucz(wiersze[i]);
    const lider = grupy.get(k);
    if (!lider) { grupy.set(k, rozbite[i]); continue; }
    lider.ilosc += rozbite[i].ilosc;
    lider.sklejone.push(rozbite[i].id);
  }
  const pozycje: PozycjaKosza[] = [...grupy.values()];

  /* ── Kolejność listy kosza ────────────────────────────────────────────────
     Trzy grupy, od tego, co jeszcze do zrobienia, po to, co już zrobione:

       1. pozycje CZEKAJĄCE w kolejności alejkowej — to trasa przez halę,
       2. odłożone NA PÓŹNIEJ, w kolejności klikania „później",
       3. ZROBIONE (odłożone i pominięte) w kolejności wykonania.

     Zrobione zjeżdżają na dół jak przy rozkładaniu dostaw: lista ma
     odpowiadać na pytanie „co jeszcze zostało" bez przewijania przez robotę
     już wykonaną.

     Znacznik czasu zamiast flagi (jak przy „później"), więc ostatnio odłożona
     stoi na samym końcu — tam, gdzie szuka się jej, żeby cofnąć zły skan.

     Sortujemy TU, a nie na kolektorze, bo tę samą listę czyta panel biura
     (`/api/biuro/kosze/:id`). Dwa niezależne sortowania rozjechałyby się przy
     pierwszej zmianie jednego z nich — powód i cena tej zasady stoją przy
     `porownajAlejkowo` w services/dostawa-adresy.ts.                        */
  const zrobionaAt = new Map(
    wiersze.map((w) => [
      w.id as number,
      ((w.odlozono_at as string) ?? (w.pominieto_at as string) ?? "") as string,
    ])
  );
  const grupa = (p: PozycjaKosza): number => (p.status === "todo" ? (p.pozniejAt ? 1 : 0) : 2);
  pozycje.sort((a, b) => {
    if (grupa(a) !== grupa(b)) return grupa(a) - grupa(b);
    if (grupa(a) === 2) {
      const kiedy = (zrobionaAt.get(a.id) ?? "").localeCompare(zrobionaAt.get(b.id) ?? "");
      if (kiedy !== 0) return kiedy;
    } else if (a.pozniejAt && b.pozniejAt) {
      const kiedy = a.pozniejAt.localeCompare(b.pozniejAt);
      if (kiedy !== 0) return kiedy;
    }
    return porownajAlejkowo(
      { locExpected: a.lokOczekiwana, sym: a.symbol },
      { locExpected: b.lokOczekiwana, sym: b.symbol }
    );
  });
  const powrot = kosz.powrot_queue_id
    ? (db()
        .prepare("SELECT status, sgt_doc_number AS numer FROM sfera_queue WHERE id=?")
        .get(kosz.powrot_queue_id) as { status: string; numer: string | null } | undefined)
    : undefined;
  /* Zwroty wnoszące pozycje — z numerem korekty, bo to on trzyma dokument MM. */
  const zwroty = (db().prepare(
    `SELECT DISTINCT z.id AS id,
            COALESCE(z.reference_number, z.external_id) AS numer,
            z.korekta_numer AS korekta
       FROM kosz_pozycja p
       JOIN zwrot_klienta_pozycja zp ON zp.id = p.zwrot_pozycja_id
       JOIN zwrot_klienta z ON z.id = zp.zwrot_id
      WHERE p.kosz_id = ? ORDER BY z.id`).all(koszId) as
    Array<{ id: number; numer: string; korekta: string | null }>)
    .map((z) => ({ id: Number(z.id), numer: String(z.numer), korektaNumer: z.korekta ?? null }));

  return {
    mmNumer: kosz.mm_numer ?? null,
    doEdycji: kosz.status !== "otwarty" && (kosz.rodzaj ?? "zwroty") !== RODZAJ_KARTON
      && koszDoEdycji(db(), koszId),
    zwroty,
    powrot: powrot ? { status: powrot.status, numer: powrot.numer ?? null } : null,
    brakiMm: brakiMm(db(), [kosz.mm_queue_id, kosz.powrot_queue_id,
      ...wiersze.map((w) => w.mm_queue_id as number | null)]
      .filter((x): x is number => x != null).map(Number)),
    rodzaj: kosz.rodzaj ?? "zwroty",
    anulowanoAt: kosz.anulowano_at ?? null,
    anulowanoPrzez: kosz.anulowano_przez ?? null,
    id: kosz.id,
    kod: kosz.kod,
    status: kosz.status,
    utworzonoAt: kosz.utworzono_at,
    zamknietoAt: kosz.zamknieto_at,
    zamknietoPrzez: kosz.zamknieto_przez,
    rozlozonoAt: kosz.rozlozono_at,
    rozlozonoPrzez: kosz.rozlozono_przez,
    pozycje,
    odlozonych: pozycje.filter((p) => p.status === "done").length,
  };
}
