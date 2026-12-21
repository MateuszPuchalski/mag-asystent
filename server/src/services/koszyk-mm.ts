import { type Db, transaction } from "../db/db.js";
import {
  koszDoEdycji, uniewaznijZadanieMm, type RodzajKosza, magazynDocelowy,
} from "./koszyk-wspolny.js";
import { skladPozycji } from "./komplety.js";
import { outletSkladnikow } from "./koszyk-sklad.js";
import { logEvent } from "./events.js";
import { enqueueMM } from "./queue.js";
import { config } from "../config.js";

/* ── Koszyk zwrotów: zamknięcie i dokument MM ────────────────────────────────
   Od zamkniętego pudła do przesunięcia w Subiekcie: bramka korekt, kolejka
   Sfery i wiązanie z dokumentem. Skład pudła zmieniają pozostałe pliki
   `koszyk-*.ts` i `kosze-zwrotow.ts`.                                         */

/** Kto podpisuje wypuszczenie MM po dojściu ostatniej korekty. Nie człowiek —
    to nie on kliknął; ten sam wzorzec co `AUTOMAT` w `services/sygnatury.ts`. */
const AUTOMAT_KOREKTY = "automat (komplet korekt)";

/**
 * Przelicza zawartość zamkniętego kosza od nowa, ze zwrotów.
 *
 * Kosz stoi zamknięty, czekając na komplet korekt, a pomyłkę w rozbiciu
 * zestawu trzeba móc odkręcić w aplikacji.
 *
 * PRZELICZENIE, A NIE EDYCJA WIERSZY. Ręczne dopisywanie kartotek do MM
 * byłoby drugą drogą obok `skladPozycji` — i drugim miejscem, w którym na
 * papier trafia towar, którego nikt nie zwrócił. Źródłem zostaje ocena
 * „na stan" i rozbicie z paragonu.
 *
 * Pozycje bez zwrotu (kartony, koszyki z dokumentu) NIE SĄ tu ruszane: nie ma
 * ich z czego przeliczyć, a skasowanie zostawiłoby pudło bez zawartości.
 */
export function przeliczKosz(
  database: Db, koszId: number, kto: { id: number; name: string },
): { przed: number; po: number; kartotek: number } {
  return transaction(database, () => {
    const k = database.prepare("SELECT id, kod, status FROM kosz WHERE id=?").get(koszId) as
      { id: number; kod: string; status: string } | undefined;
    if (!k) throw new Error("Nie znam takiego koszyka zwrotów.");
    if (!koszDoEdycji(database, koszId)) {
      throw new Error(`Koszyk ${k.kod} ma już dokument MM — jego zawartości aplikacja nie zmieni.`);
    }

    const wiersze = database.prepare(
      `SELECT id, zwrot_pozycja_id FROM kosz_pozycja WHERE kosz_id=? ORDER BY id`)
      .all(koszId) as Array<{ id: number; zwrot_pozycja_id: number | null }>;
    const przed = wiersze.length;
    /* KOLEJNOŚĆ ZWROTÓW ZOSTAJE. Pozycje wracają w tej samej kolejności, w jakiej
       biuro je oceniało — magazynier rozkłada pudło po kartce, a przestawiona
       lista kazałaby mu szukać. */
    const zwrotowe = [...new Set(wiersze
      .map((w) => w.zwrot_pozycja_id).filter((x): x is number => x != null))];
    if (!zwrotowe.length) {
      throw new Error(`Koszyk ${k.kod} nie ma pozycji ze zwrotów — nie ma czego przeliczyć.`);
    }

    const usun = database.prepare("DELETE FROM kosz_pozycja WHERE id=?");
    for (const w of wiersze) if (w.zwrot_pozycja_id != null) usun.run(w.id);

    const wstaw = database.prepare(
      `INSERT INTO kosz_pozycja(kosz_id, tw_id, symbol, nazwa, ilosc, zwrot_pozycja_id)
       VALUES (?,?,?,?,?,?)`);
    let kartotek = 0;
    const pominiete: number[] = [];
    for (const pozycjaId of zwrotowe) {
      const sklad = skladPozycji(database, pozycjaId);
      /* Pozycja, której dziś nie umiemy rozłożyć, NIE WRACA do pudła po cichu:
         zniknięcie z dokumentu jest widoczne, a wiersz z jedną kartoteką
         zamiast trzech — nie. Zdanie o niej idzie do dziennika. */
      if (!sklad.skladniki.length) { pominiete.push(pozycjaId); continue; }
      /* Ptaszki przeliczenie kasuje, outletu nie. Odłożenie składnika to
         decyzja o sztuce, która leży już przy regale, nie w pudle. */
      const naOutlet = outletSkladnikow(database, pozycjaId);
      for (const sk of sklad.skladniki) {
        if (naOutlet.has(sk.twId)) continue;
        wstaw.run(koszId, sk.twId, sk.symbol, sk.nazwa, sk.ilosc, pozycjaId);
        kartotek++;
      }
    }

    uniewaznijZadanieMm(database, koszId, kto);
    logEvent("kosz_zwrotow_przeliczony", kto.name, null,
      { koszId, kod: k.kod, przed, po: kartotek, pominiete }, kto.id, database);
    return { przed, po: kartotek, kartotek };
  })();
}

/**
 * Zwroty wnoszące pozycje do koszyka, którym BRAKUJE numeru korekty.
 *
 * `LEFT JOIN` świadomie: `zwroty:reset` kasuje zwroty, zostawiając
 * pozycje zamkniętych koszyków jako snapshot z wiszącym `zwrot_pozycja_id`.
 * Wiersz bez zwrotu NIE BLOKUJE — koszyk czekający wiecznie na dokument, po
 * którym nie ma śladu, jest gorszy niż wypuszczony.
 */
export function brakujaceKorekty(database: Db, koszId: number): Array<{
  zwrotId: number; numer: string;
}> {
  return (database.prepare(
    `SELECT DISTINCT p.zwrot_id AS zwrot_id,
            COALESCE(z.reference_number, z.external_id) AS numer
       FROM kosz_pozycja kp
       JOIN zwrot_klienta_pozycja p ON p.id = kp.zwrot_pozycja_id
       JOIN zwrot_klienta z ON z.id = p.zwrot_id
      WHERE kp.kosz_id = ? AND z.korekta_numer IS NULL
      ORDER BY p.zwrot_id`).all(koszId) as Array<{ zwrot_id: number; numer: string }>)
    .map((w) => ({ zwrotId: Number(w.zwrot_id), numer: w.numer }));
}

/**
 * Wkłada MM koszyka do kolejki. Oddaje `id` zadania.
 *
 * Wołają to DWIE drogi: zamknięcie koszyka, którego korekty już są,
 * i późniejsze wypuszczenie po dopisaniu ostatniego numeru.
 */
function zakolejkujMm(
  database: Db, k: { id: number; kod: string; rodzaj: RodzajKosza },
  kto: { id: number | null; name: string }, at: string,
): number {
  const pozycje = database.prepare(
    "SELECT tw_id, ilosc FROM kosz_pozycja WHERE kosz_id=?")
    .all(k.id) as Array<{ tw_id: number; ilosc: number }>;

  /* Pozycje SUMUJĄ SIĘ po kartotece. Ten sam towar z dwóch różnych zwrotów
     to jedna linia dokumentu — Subiekt przyjąłby i dwie, ale magazynier
     liczyłby wtedy ten sam symbol dwa razy przy tym samym regale. */
  const wgTowaru = new Map<number, number>();
  for (const p of pozycje) {
    wgTowaru.set(Number(p.tw_id), (wgTowaru.get(Number(p.tw_id)) ?? 0) + Number(p.ilosc));
  }
  const items = [...wgTowaru].map(([twId, qty]) => ({ twId, qty }));

  /* Przez `enqueueMM`, nie własnym INSERT-em: niezmiennik o kształcie
     zadania MM stoi przy `enqueueMM`. Zadanie jest WIELOPOZYCYJNE i bez `twId`:
     jeden koszyk to jeden dokument i jedna kartka dla magazyniera. Guard
     kolejności nic przez to nie traci, bo MM idzie Z magazynu głównego —
     na bufor zwrotów albo na odpad — i sprzedawalnym towaru nie czyni. */
  const odpad = k.rodzaj === "odpad";
  const queueId = enqueueMM(config.magId.MAG, magazynDocelowy(k.rodzaj), items, {
    createdBy: kto.name,
    /* JAWNY `null` automatu ma przeżyć: `wypuscGotoweKoszyki` biegnie także
       z wnętrza żądania, tuż po tym, jak człowiek wpisał numer korekty. */
    createdByRef: kto.id,
    createdAt: at,
    /* Etykieta MÓWI, DOKĄD jedzie. Magazynier bierze kartkę i idzie: „regał
       zwrotów" i „magazyn odpadu" to dwa różne końce hali, a dokument MM sam
       z siebie tego nie powie. */
    label: `${odpad ? "Koszyk odpadu" : "Koszyk zwrotów"} ${k.kod}`,
    detail: `${items.length} kartotek ${odpad ? "na magazyn odpadu" : "na regał zwrotów"}`,
  }, database);

  database.prepare("UPDATE kosz SET mm_queue_id=? WHERE id=?").run(queueId, k.id);
  return queueId;
}

/**
 * Wypuszcza MM koszyków, którym doszedł ostatni brakujący numer korekty.
 *
 * Oddaje liczbę wypuszczonych — takt ma powiedzieć, ile pracy zdjął.
 *
 * IDEMPOTENCJA STOI NA `mm_queue_id`. Koszyk z wypełnioną kolumną jest poza
 * zasięgiem tej funkcji, bo dwa takty w tej samej sekundzie dałyby dwa
 * dokumenty MM na jeden fizyczny kosz — a magazynier dostałby dwie kartki
 * i rozłożyłby towar raz.
 */
export function wypuscGotoweKoszyki(database: Db, teraz = new Date()): number {
  /* OBA RODZAJE. Bramka korekty obowiązuje odpad tak samo jak
     zwroty: towar wraca na magazyn główny dopiero po korekcie, więc MM na
     odpad zdjęłoby stan, którego jeszcze nie ma.

     TAKŻE KOSZ JUŻ ROZŁOŻONY. Zamknięcie jest czynnością fizyczną, więc hala
     rozkłada kosz, zanim biuro wpisze korekty. Bez tego kosz rozłożony przed
     korektą tracił swoje MM, a MM powrotne zdejmowało z regału zwrotów stan,
     którego tam nie było. `powrot_poza_aplikacja` odsiewa kosze rozliczone ręką przez biuro
     — dokument wystawiony dziś przesunąłby ich towar drugi raz. */
  const czekajace = database.prepare(
    `SELECT id, kod, rodzaj FROM kosz
      WHERE status IN ('zamkniety','rozlozony') AND powrot_poza_aplikacja = 0
        AND mm_dok_id IS NULL AND mm_queue_id IS NULL
        AND rodzaj IN ('zwroty','odpad') ORDER BY id`)
    .all() as Array<{ id: number; kod: string; rodzaj: RodzajKosza }>;

  let wypuszczone = 0;
  for (const k of czekajace) {
    if (brakujaceKorekty(database, Number(k.id)).length > 0) continue;
    /* PUSTY KOSZ NIE DOSTAJE DOKUMENTU. Z kosza zamkniętego bez dokumentu
       da się wyjąć pozycje, a MM bez ani jednej linii Sfera i tak odrzuci. */
    const { n } = database.prepare(
      "SELECT COUNT(*) AS n FROM kosz_pozycja WHERE kosz_id=?").get(k.id) as { n: number };
    if (!n) continue;
    /* Każdy koszyk WŁASNĄ transakcją: jeden wywrócony nie ma prawa zabrać
       pozostałych. */
    transaction(database, () => {
      const queueId = zakolejkujMm(database,
        { id: Number(k.id), kod: k.kod, rodzaj: k.rodzaj },
        { id: null, name: AUTOMAT_KOREKTY }, teraz.toISOString());
      logEvent("kosz_zwrotow_wypuszczony", AUTOMAT_KOREKTY, null,
        { koszId: Number(k.id), kod: k.kod, queueId }, undefined, database);
    })();
    wypuszczone++;
  }
  return wypuszczone;
}

export interface KoszykCzekajacy {
  id: number;
  kod: string;
  /** Zwroty czy odpad — ekran mówi, na który koniec hali czeka papier. */
  rodzaj: RodzajKosza;
  zamknietoAt: string;
  /** Zwroty bez numeru korekty — człowiek ma wiedzieć, czego szukać. */
  brakuje: Array<{ zwrotId: number; numer: string }>;
  /**
   * Odmowa Sfery, gdy zadanie MM stanęło w błędzie — inaczej `null`.
   *
   * Niepusta wartość znaczy też, że zadanie WCIĄŻ WISI przy koszu: dopóki
   * wisi, nie ma czego wypuszczać i przycisk „wystaw" nie ma tu prawa stać.
   */
  blad: string | null;
  /**
   * CAŁA zawartość pudła, nie tylko wiersze dołożone ręką: koszyk odbity od
   * Sfery na wierszu z oceny musi mieć krzyżyk na tym ekranie.
   *
   * `zeZwrotu` zostaje, bo zdjęcie takiego wiersza cofa przy okazji ocenę —
   * i ekran ma to powiedzieć PRZED kliknięciem, a nie po nim.
   */
  pozycje: Array<{
    pozycjaId: number; symbol: string; nazwa: string; ilosc: number; zeZwrotu: boolean;
    /**
     * Ile TEGO towaru leży na magazynie, z którego MM ma go zabrać.
     *
     * Sfera odrzuca dokument zdaniem „Brak towaru w magazynie" i NIE MÓWI,
     * którego. Liczba stąd wskazuje wiersz palcem — a zdejmuje się go tym samym
     * krzyżykiem, który już przy nim stoi.
     */
    stanMag: number;
    /** Czy tego wiersza NIE DA SIĘ przesunąć: na magazynie jest go za mało. */
    brakNaMag: boolean;
    /** Ile z `stanMag` jest zarezerwowane — zarezerwowanego MM nie zabierze. */
    rezerwacja: number;
    /**
     * Na magazynie JEST, ale wolnego (stan − rezerwacje) za mało.
     * Osobno od `brakNaMag`, bo naprawa jest inna: zdjąć rezerwację
     * w Subiekcie, a nie wyjmować towar z pudła.
     */
    brakWolnego: boolean;
  }>;
}

/* ── Jedno pudło, jedno imię ────────────────────────────────────────────────
   Koszyk „Z-7" i kosz z jego dokumentu „1209" to jeden fizyczny karton.
   Dwa kosze na niego to dwie jednostki pracy: pierwsza bez odłożeń, druga
   bez zamknięcia, a raport cyklu zszywa je heurystyką po czasie.

   Dlatego hala, skanując kartkę albo etykietę, otwiera SAM koszyk, który
   wystawił ten dokument — z jego zawartością, historią i kodem.

   WIĄZANIE PRZY SKANIE, nie taktem w tle. Nic przed skanem nie potrzebuje
   dokumentu przy koszyku: trasę powrotu, rekoncyliację i blokadę edycji
   rozstrzyga `mm_queue_id`. Takt w tle ścigał się z halą, a każdy przegrany
   wyścig zostawiał sobowtóra i wpis w dzienniku co minutę.

   PO PEŁNYM NUMERZE, nie po samej liczbie. `sgt_doc_number` niesie to, co
   oddała Sfera („MM 1209/MAG/2026"), a liczba z numeru powtarza się co rok.
   Dopasowanie po niej zderzyłoby dzisiejszy karton z zeszłorocznym.          */

/**
 * Przypina dokument MM do koszyka, który go wystawił.
 *
 * Oddaje `id` związanego koszyka albo `null`, gdy dokumentu nie wystawił
 * żaden koszyk (kosz z Subiekta) albo gdy ma go już inny kosz.
 *
 * IDEMPOTENTNE przez `mm_dok_id IS NULL` w warunku UPDATE, a cudzy kosz
 * z tym dokumentem blokuje wiązanie w tym samym zapytaniu: dwa kosze z jednym
 * `mm_dok_id` dałyby dwa wiersze w liście przyjęć i drugie MM powrotne.
 */
export function zwiazKoszykZDokumentem(
  database: Db, dok: { dok_id: number; nr_pelny: string; mag_z: number | null }, autor: string,
): number | null {
  const k = database.prepare(
    `SELECT k.id, k.kod FROM kosz k JOIN sfera_queue q ON q.id = k.mm_queue_id
      WHERE k.mm_dok_id IS NULL AND q.type='mm' AND q.status='done'
        AND q.sgt_doc_number = ?
      ORDER BY k.id DESC LIMIT 1`).get(dok.nr_pelny) as { id: number; kod: string } | undefined;
  if (!k) return null;

  /* `mm_mag_z` RAZEM z dokumentem: tak kosz niesie kierunek dokumentu tak
     samo jak kosz założony z kartki, choć trasę koszyka i tak wyznacza
     `mm_queue_id` (`trasaPowrotu` w `kosz-powrot.ts`). */
  const r = database.prepare(
    `UPDATE kosz SET mm_dok_id=?, mm_numer=?, mm_mag_z=?
      WHERE id=? AND mm_dok_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM kosz z WHERE z.mm_dok_id = ?)`)
    .run(dok.dok_id, dok.nr_pelny, dok.mag_z, k.id, dok.dok_id);
  if (Number(r.changes) === 0) return null;
  logEvent("kosz_zwrotow_zwiazany", autor, null,
    { koszId: k.id, kod: k.kod, dokId: Number(dok.dok_id), numer: dok.nr_pelny,
      magZ: dok.mag_z },
    undefined, database);
  return Number(k.id);
}

/**
 * Koszyki zamknięte BEZ DOKUMENTU — wszystko, co jeszcze czeka na człowieka
 * albo na papier.
 *
 * Także kosz z kompletem korekt i zadaniem MM odrzuconym przez Sferę: bez
 * niego dokumentu nie ma, pudło stoi, a panel milczy. Cisza jest tu gorsza
 * od złej wiadomości.
 *
 * TRZY STANY, JEDEN PASEK. Kosz bez dokumentu czeka dokładnie na jedno z:
 * brakującą korektę, poprawkę zawartości po odmowie Sfery, albo na samo
 * wypuszczenie MM (po poprawce zadanie znika i nikt go nie ponawia aż do
 * następnego taktu wypuszczania). Osobny ekran na każdy z nich kazałby zgadywać,
 * na który patrzeć.
 *
 * Kosza z zadaniem W TOKU tu nie ma i nie powinno być: papier jest w drodze,
 * a jedyną odpowiedzią byłoby „czekaj".
 */
/**
 * Z którego magazynu miała zabrać towar ta MM.
 *
 * Z ZADANIA, nie z konfiguracji: koszyk odpadu i koszyk zwrotów jadą dziś
 * z tego samego magazynu, ale zadanie zna swój `magFrom` na pewno, a
 * konfiguracja mogła się w międzyczasie zmienić. Kosz bez zadania jeszcze go
 * nie ma — wtedy zostaje magazyn główny, bo stamtąd MM koszyka wychodzi.
 */
function magazynZrodlowy(payload: string | null): number {
  if (!payload) return config.magId.MAG;
  try {
    const p = JSON.parse(payload) as { magFrom?: number };
    return Number(p.magFrom) || config.magId.MAG;
  } catch {
    /* Uszkodzony payload nie ma prawa zabrać paska: pytamy o magazyn główny. */
    return config.magId.MAG;
  }
}

export function koszykiBezDokumentu(database: Db): KoszykCzekajacy[] {
  /* Ten sam zbiór co w `wypuscGotoweKoszyki`, z rozłożonymi włącznie i z jedną
     różnicą: zadanie w BŁĘDZIE nie wyklucza kosza. Tamta funkcja pomija go
     słusznie (nie wolno wystawiać drugiego dokumentu obok wiszącego zadania),
     ale ekran ma go pokazać właśnie dlatego, że sam się już nie odblokuje. */
  const kosze = database.prepare(
    `SELECT k.id, k.kod, k.zamknieto_at, k.rodzaj, q.error_msg AS blad, q.payload
       FROM kosz k LEFT JOIN sfera_queue q ON q.id = k.mm_queue_id
      WHERE k.status IN ('zamkniety','rozlozony') AND k.powrot_poza_aplikacja = 0
        AND k.mm_dok_id IS NULL AND k.rodzaj IN ('zwroty','odpad')
        AND (k.mm_queue_id IS NULL OR q.status = 'error')
      ORDER BY k.id`)
    .all() as Array<{ id: number; kod: string; zamknieto_at: string;
      rodzaj: RodzajKosza; blad: string | null; payload: string | null }>;
  const wiersze = database.prepare(
    `SELECT kp.id, kp.tw_id, kp.symbol, kp.nazwa, kp.ilosc, kp.zwrot_pozycja_id,
            COALESCE(st.stan, 0) AS stan, COALESCE(st.stan_rez, 0) AS rez
       FROM kosz_pozycja kp
       LEFT JOIN sgt_stan st ON st.tw_id = kp.tw_id AND st.mag_id = ?
      WHERE kp.kosz_id = ? ORDER BY kp.id`);
  return kosze.map((k) => {
    const lista = wiersze.all(magazynZrodlowy(k.payload), k.id) as Array<
      { id: number; tw_id: number; symbol: string; nazwa: string; ilosc: number;
        zwrot_pozycja_id: number | null; stan: number; rez: number }>;
    /* ── SUMA PO KARTOTECE, NIE PO WIERSZU ────────────────────────────────
       Dwa zwroty tej samej kartoteki po sztuce przechodziłyby wierszem przy
       stanie 1, a MM prosi o dwie. Subiekt nie zabierze też zarezerwowanego
       towaru, więc dostępne to stan − rezerwacje. */
    const suma = new Map<number, number>();
    for (const p of lista) suma.set(Number(p.tw_id), (suma.get(Number(p.tw_id)) ?? 0) + Number(p.ilosc));
    return {
      id: Number(k.id), kod: k.kod, zamknietoAt: k.zamknieto_at, rodzaj: k.rodzaj,
      brakuje: brakujaceKorekty(database, Number(k.id)),
      blad: k.blad ?? null,
      pozycje: lista.map((p) => {
        const potrzeba = suma.get(Number(p.tw_id)) ?? Number(p.ilosc);
        const brakNaMag = Number(p.stan) < potrzeba;
        return {
          pozycjaId: Number(p.id), symbol: p.symbol, nazwa: p.nazwa, ilosc: Number(p.ilosc),
          zeZwrotu: p.zwrot_pozycja_id !== null,
          stanMag: Number(p.stan),
          brakNaMag,
          rezerwacja: Number(p.rez),
          brakWolnego: !brakNaMag && Number(p.stan) - Number(p.rez) < potrzeba,
        };
      }),
    };
  });
}

/**
 * Koszyki zamknięte, którym brakuje korekt — do pokazania w panelu.
 *
 * Bez tego czekanie byłoby ciszą: kosz stoi zamknięty, dokumentu nie ma,
 * a nikt nie wie, na czym stoi sprawa. Kubełek DO KOREKTY zbiera tę samą
 * pracę, więc to jedno zdanie przy koszyku, nie nowy ekran.
 *
 * WĘŻSZY WIDOK tej samej listy co `wypuscGotoweKoszyki`, więc filtr, nie
 * drugie zapytanie. Czyta to `reconcile`, który mówi „brakuje: ..." i o koszu
 * bez brakującego numeru nie miałby co powiedzieć.
 */
export function koszykiCzekajaceNaKorekty(database: Db): KoszykCzekajacy[] {
  return koszykiBezDokumentu(database)
    .filter((k) => k.brakuje.length > 0 && k.blad === null);
}

/**
 * Wypuszcza MM koszyka MIMO BRAKUJĄCYCH KOREKT.
 *
 * Bramka korekt zostaje domyślna i słuszna — to jest wyjście awaryjne obok
 * niej, nie jej zdjęcie.
 *
 * CO TO KOSZTUJE, powiedziane wprost, bo płaci to magazyn. MM zdejmuje towar
 * z magazynu GŁÓWNEGO, a ze zwrotu towar trafia tam dopiero po korekcie
 * wystawionej w Subiekcie. Dokument wypuszczony wcześniej idzie na stan,
 * którego jeszcze nie ma: Sfera odrzuci go przy braku stanu albo — gdy
 * Subiekt dopuszcza ujemne — zepchnie stan pod zero. Droga jest więc ŚWIADOMA
 * i zostawia ślad z imionami zwrotów.
 *
 * KIEDY MA SENS. Korekta bywa wystawiona poza aplikacją albo wystawi się za
 * chwilę, a kosz fizycznie stoi na drodze i blokuje pracę hali. Człowiek przy
 * biurku wie to, czego baza nie wie — i to on bierze decyzję na siebie.
 *
 * JEDNA DROGA NA OBA STANY. Kosz otwarty zamyka się po drodze; kosz już
 * zamknięty albo rozłożony dostaje sam dokument.
 *
 * CZEGO NIE FORSUJE: kosza z dokumentem (papier już wyszedł), kosza pustego
 * (dokument bez linii nie jest dokumentem) i kosza rozliczonego poza
 * aplikacją (jego towar przesunął już ktoś ręką).
 */
export function wypuscMmMimoKorekt(
  database: Db, koszId: number, kto: { id: number; name: string }, teraz = new Date(),
): { koszId: number; kod: string; queueId: number; pominietoKorekt: number } {
  return transaction(database, () => {
    const k = database.prepare(
      `SELECT id, kod, status, rodzaj, powrot_poza_aplikacja, mm_dok_id, mm_queue_id
         FROM kosz WHERE id=?`).get(koszId) as {
      id: number; kod: string; status: string; rodzaj: RodzajKosza;
      powrot_poza_aplikacja: number; mm_dok_id: number | null; mm_queue_id: number | null;
    } | undefined;
    if (!k) throw new Error("Nie znam takiego koszyka zwrotów.");
    if (k.mm_dok_id !== null || k.mm_queue_id !== null) {
      throw new Error(`Koszyk ${k.kod} ma już dokument MM — nie ma czego wypuszczać.`);
    }
    if (Number(k.powrot_poza_aplikacja) === 1) {
      throw new Error(`Koszyk ${k.kod} rozliczono poza aplikacją — jego towar już wrócił.`);
    }
    /* Karton nie jedzie na MM w ogóle: towar nie opuścił magazynu,
       więc nie ma czego przesuwać i forsowanie niczego by nie odblokowało. */
    if (k.rodzaj !== "zwroty" && k.rodzaj !== "odpad") {
      throw new Error(`Koszyk ${k.kod} nie jedzie na MM — dokumentu nie ma i nie będzie.`);
    }

    const pozycji = (database.prepare(
      "SELECT COUNT(*) AS n FROM kosz_pozycja WHERE kosz_id=?")
      .get(koszId) as { n: number }).n;
    if (!pozycji) throw new Error(`Koszyk ${k.kod} jest pusty — nie ma z czego wystawić MM.`);

    const at = teraz.toISOString();
    if (k.status === "otwarty") {
      database.prepare(
        `UPDATE kosz SET status='zamkniety', zamknieto_at=?, zamknieto_przez=?
          WHERE id=?`).run(at, kto.name, koszId);
    }

    const braki = brakujaceKorekty(database, koszId);
    const queueId = zakolejkujMm(database,
      { id: koszId, kod: k.kod, rodzaj: k.rodzaj }, kto, at);

    /* ŚLAD Z IMIONAMI, nie samą liczbą. Gdy MM wywróci się na braku stanu,
       pierwsze pytanie brzmi „na czyją korektę nie doczekaliśmy" — i wtedy
       zdarzenie ma na nie odpowiedzieć bez odtwarzania stanu bazy sprzed
       wypuszczenia. Numery zwrotów daną osobową nie są. */
    logEvent("kosz_zwrotow_mm_mimo_korekt", kto.name, null,
      { koszId, kod: k.kod, pozycji, queueId,
        pominietoKorekt: braki.length, zwroty: braki.map((b) => b.numer) },
      kto.id, database);
    return { koszId, kod: k.kod, queueId, pominietoKorekt: braki.length };
  })();
}

/**
 * Zamyka koszyk. Dokument MM wychodzi DOPIERO PO KOREKTACH.
 *
 * MM zdejmuje towar z magazynu GŁÓWNEGO, a towar ze zwrotu trafia tam dopiero
 * po korekcie albo zwrocie do paragonu w Subiekcie. Kolejność to „paczka
 * wraca, korekta, MM na bufor" (`docs/obsluga-klienta.md`).
 *
 * Kosz staje się `zamkniety` OD RAZU, bo zamknięcie jest czynnością FIZYCZNĄ:
 * kosz się zapełnił, więc odchodzi od biurka. Wiązanie tego z papierologią
 * zatrzymywałoby pracę hali na decyzji, która jej nie dotyczy.
 *
 * Pusty kosz odmawia. Dokument bez pozycji nie jest dokumentem, a Sfera i tak
 * odrzuciłaby go dopiero w workerze — czyli po tym, jak operator odszedłby
 * od biurka.
 */
export function zamknijKosz(
  database: Db, koszId: number, kto: { id: number; name: string }, teraz = new Date(),
): {
  koszId: number; kod: string; pozycji: number;
  queueId: number | null; brakujeKorekt: number;
} {
  return transaction(database, () => {
    const k = database.prepare(
      "SELECT id, kod, status, rodzaj FROM kosz WHERE id=? AND mm_dok_id IS NULL")
      .get(koszId) as
      { id: number; kod: string; status: string; rodzaj: RodzajKosza } | undefined;
    if (!k) throw new Error("Nie znam takiego koszyka zwrotów.");
    if (k.status !== "otwarty") throw new Error(`Koszyk ${k.kod} jest już ${k.status}.`);

    const pozycje = database.prepare(
      "SELECT tw_id, ilosc FROM kosz_pozycja WHERE kosz_id=?")
      .all(koszId) as Array<{ tw_id: number; ilosc: number }>;
    if (!pozycje.length) {
      throw new Error(`Koszyk ${k.kod} jest pusty — nie ma z czego wystawić MM.`);
    }

    const at = teraz.toISOString();
    database.prepare(
      `UPDATE kosz SET status='zamkniety', zamknieto_at=?, zamknieto_przez=?
        WHERE id=?`).run(at, kto.name, koszId);

    /* Komplet korekt sprawdzamy PO zamknięciu, na zapisanym już koszu: gdy
       niczego nie brakuje, MM wychodzi w tej samej transakcji. */
    const braki = brakujaceKorekty(database, koszId);
    const queueId = braki.length === 0
      ? zakolejkujMm(database, { id: koszId, kod: k.kod, rodzaj: k.rodzaj }, kto, at)
      : null;

    logEvent("kosz_zwrotow_zamkniety", kto.name, null,
      { koszId, kod: k.kod, pozycji: pozycje.length, queueId,
        brakujeKorekt: braki.length },
      kto.id, database);
    return {
      koszId, kod: k.kod, pozycji: pozycje.length, queueId, brakujeKorekt: braki.length,
    };
  })();
}
