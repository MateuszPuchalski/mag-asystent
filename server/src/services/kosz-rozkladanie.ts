import { subiekt } from "../context.js";
import { aliasKodu } from "./ean-alias.js";
import { db, nowIso, transaction } from "../db/db.js";
import { BladKosza, wierszKosza } from "./kosz-wspolne.js";
import { validateDeliveryLocation, adresyOczekiwane } from "./dostawa-adresy.js";
import { parseLocs } from "../locs.js";
import { enqueueSetLocation } from "./queue.js";
import { config } from "../config.js";
import { sladZKosza } from "./zwrot-slad.js";
import { logEvent } from "./events.js";
import { type SzczegolKosza, szczegolKosza } from "./kosze.js";
import { zakolejkujPowrot } from "./kosz-powrot.js";

/* ── Rozkładanie kosza na hali ───────────────────────────────────────────────
   Skan towaru, odłożenie, pominięcie i zakończenie. Drogi powrotne z tych
   ruchów stoją w `kosz-cofanie.ts`.                                        */

/**
 * Skan towaru w otwartym koszu na kolektorze → która pozycja.
 *
 * Ta sama drabinka co globalny skan (EAN → alias → symbol), ale wynik szuka
 * się wyłącznie WŚRÓD POZYCJI KOSZA: skan cudzego towaru ma powiedzieć
 * „nie z tego kosza", a nie otworzyć przypadkową kartę.
 */
/**
 * Kod z ręki albo ze skanera → towar. EAN, alias EAN, symbol — w tej kolejności.
 *
 * Jedno miejsce dla kosza i dla kartonu, bo to JEDNA gramatyka:
 * magazynier robi ten sam ruch przy obu pudłach i rozjazd w rozpoznawaniu
 * znaczyłby, że ten sam kod raz działa, a raz nie.
 */
export function towarZKodu(code: string) {
  const raw = code.trim();
  const p = subiekt.getProductByEan(raw) ?? (aliasKodu(raw) ? subiekt.getProductById(aliasKodu(raw)!.twId) : undefined);
  return p ?? subiekt.getProductBySymbol(raw.toUpperCase()) ?? subiekt.getProductBySymbol(raw);
}

export function skanTowaruKosza(
  koszId: number,
  code: string
): { pozycjaId: number } | { poza: true; symbol: string } | { nieznany: true } {
  const tw = towarZKodu(code);
  if (!tw) return { nieznany: true };
  const poz = db()
    .prepare(
      "SELECT id FROM kosz_pozycja WHERE kosz_id = ? AND tw_id = ? AND status='todo' ORDER BY id LIMIT 1"
    )
    .get(koszId, tw.tw_id) as { id: number } | undefined;
  if (!poz) return { poza: true, symbol: tw.symbol };
  return { pozycjaId: poz.id };
}

/**
 * Odłożenie pozycji kosza pod zeskanowany adres.
 *
 * Zapis adresu do kartoteki idzie TYLKO przy zmianie i PRZED zadaniem MM
 * (kolejność wstawienia + guard po tw_id) — towar nie ma prawa stać się
 * sprzedawalny pod adresem, którego jeszcze nie ma w Subiekcie.
 */
/**
 * Czym potwierdzono adres odłożenia.
 *
 *   polka → zeskanowano etykietę regału; adres jest ZWERYFIKOWANY fizycznie,
 *   towar → drugi skan tego samego towaru; adres wzięty z ekranu, bez półki,
 *   wpis  → adres wpisany albo zatwierdzony przyciskiem ODŁÓŻ TUTAJ.
 */
export type Potwierdzenie = "polka" | "towar" | "wpis";

export const POTWIERDZENIA: readonly Potwierdzenie[] = ["polka", "towar", "wpis"] as const;

/**
 * Wiersze kosza NIEODRÓŻNIALNE na ekranie od tego jednego.
 *
 * Ten sam klucz co przy sklejaniu w `szczegolKosza` — i to jest cała treść tej
 * funkcji. Gdyby oba miejsca liczyły grupę własnym warunkiem, rozjechałyby się
 * przy pierwszej poprawce jednego z nich, a objawem byłaby linijka „3 szt."
 * zapisująca jedną sztukę. Wynik zawiera wiersz pytany i jest po `id`, więc
 * pierwszy element jest zawsze liderem widocznym na ekranie.
 */
export function rodzenstwo(p: Record<string, unknown>): Array<{ id: number; ilosc: number }> {
  return db()
    .prepare(
      `SELECT id, ilosc FROM kosz_pozycja
        WHERE kosz_id = ? AND tw_id = ? AND status = ?
          AND COALESCE(lok_faktyczna, '') = ?
          AND (CASE WHEN pozniej_at IS NULL THEN 0 ELSE 1 END) = ?
          AND COALESCE(powod, '') = ?
          AND COALESCE(zalatwione_at, '') = ?
          AND COALESCE(zalatwione_notatka, '') = ?
          AND COALESCE(zalatwione_przez, '') = ?
        ORDER BY id`
    )
    .all(
      p.kosz_id as number, p.tw_id as number, p.status as string,
      (p.lok_faktyczna as string) ?? "", p.pozniej_at ? 1 : 0, (p.powod as string) ?? "",
      (p.zalatwione_at as string) ?? "", (p.zalatwione_notatka as string) ?? "",
      (p.zalatwione_przez as string) ?? "",
    ) as Array<{ id: number; ilosc: number }>;
}

export function odlozPozycje(
  pozycjaId: number,
  lokalizacja: string,
  autor: string,
  potwierdzenie: Potwierdzenie = "polka"
): { ok: true; mismatch: boolean } {
  const p = db().prepare("SELECT * FROM kosz_pozycja WHERE id = ?").get(pozycjaId) as
    | Record<string, unknown>
    | undefined;
  if (!p) throw new BladKosza(404, `Pozycja ${pozycjaId} nie istnieje`);
  const kosz = wierszKosza(p.kosz_id as number);
  if (kosz.status !== "zamkniety") {
    throw new BladKosza(400, "Kosz nie jest w rozkładaniu — otwarty dokłada, rozłożony skończył");
  }
  /* Pozycja odłożona daje się POPRAWIĆ — to nie jest to samo co cofnięcie.
     Zły regał zeskanowany pomyłkowo prostuje się skanem właściwego: nowy adres
     nadpisuje stary i w koszu, i w kartotece. Odmowa zostawiałaby magazyniera
     z towarem na złej półce i bez wyjścia, bo COFNIJ po zapisie do Subiekta
     jest zamknięte. Dopóki kosz jest w rozkładaniu, poprawianie własnej
     pomyłki nie wymaga niczyjej zgody — tak samo jak korekta ilości przy
     dostawie. */
  const poprawka = p.status === "done";

  const code = lokalizacja.trim().toUpperCase();
  const locErr = validateDeliveryLocation(code);
  if (locErr) throw new BladKosza(400, locErr);

  const twId = p.tw_id as number;
  const oczekiwany = adresyOczekiwane([twId]).get(twId) ?? null;
  const mismatch = !!oczekiwany && oczekiwany !== code;

  const t = subiekt.getProductById(twId);
  const current = parseLocs(t?.lokalizacja);
  let locQueueId: number | null = null;
  if (current[0] !== code) {
    // towar wraca na INNĄ półkę niż zna kartoteka → nowy adres pickingowy
    const newLocs = Array.from(new Set([code, ...current.slice(1)]));
    locQueueId = enqueueSetLocation(
      twId,
      newLocs.join(" ").slice(0, config.locFieldLimit),
      {
        createdBy: autor,
        twId,
        /* Symbol z kosza, gdy kartoteki nie znamy: towar zablokowany
           w Subiekcie nie wchodzi do importu, a biuro czytające kolejkę ma
           zobaczyć symbol z dokumentu, nie goły identyfikator. */
        label: "Lokalizacja · " + (t?.symbol || (p.symbol as string) || twId),
        detail: `${code} (kosz ${kosz.kod})`,
      },
      { locsPrzed: t?.lokalizacja ?? "", zrodlo: "kosz" }
    );
  }

  /* CAŁA SKLEJONA LINIJKA. Zadanie adresu powstało WYŻEJ i jest
     jedno na cały ruch — po drugie i trzecie kartoteka i tak miałaby już nowy
     adres, więc byłyby to zadania bez treści. Wiersze dostają jeden `loc_queue_id`,
     dzięki czemu cofnięcie anuluje ten sam zapis, który odłożenie zamówiło. */
  const grupa = rodzenstwo(p);
  const teraz = nowIso();
  /* `powod=NULL` cofa pominięcie: magazynier, który jednak znalazł towar,
     ma go po prostu odłożyć, a nie szukać osobnego „cofnij". */
  const zapis = db().prepare(
    `UPDATE kosz_pozycja SET status='done', powod=NULL, pominieto_at=NULL, pozniej_at=NULL,
            zalatwione_at=NULL, zalatwione_przez=NULL, zalatwione_notatka=NULL,
            lok_faktyczna=?, odlozono_at=?, odlozono_przez=?, loc_queue_id=? WHERE id=?`);
  for (const w of grupa) {
    zapis.run(code, teraz, autor, locQueueId, w.id);
    /* ŚLAD NA OSI ZWROTU idzie PER WIERSZ, bo każdy z nich należy do
       innego zwrotu. Biuro patrzące na zwrot widzi, że towar wrócił na półkę
       i na którą — bez tego pytanie „gdzie to leży" kończyło się w Subiekcie
       albo telefonem na halę. Kosz bez zwrotu (z dokumentu MM, karton) nie ma
       gdzie tego dopisać i to nie jest awaria. */
    sladZKosza(db(), w.id, "rozlozenie",
      `Towar wrócił na półkę ${code} (kosz ${kosz.kod})`,
      { koszId: kosz.id, kod: kosz.kod, lokalizacja: code, twId, poprawka },
      autor, teraz);
  }

  /* `manual_entry` WYŁĄCZNIE przy wpisie z klawiatury. To zdarzenie zasila
     dwa raporty (`services/raporty.ts`): udział wejść ręcznych per kod, czyli
     etykiety do przedruku, oraz kolumnę „ręczne" w raporcie wydajności
     pracownika. Drugi skan towaru nie jest ani wpisem, ani nieudanym
     skanem etykiety — a jest drogą wygodną, więc wpadając tam zgłaszałby
     półki, których nikt nie dotykał, i robił z magazyniera maszynistkę. */
  if (potwierdzenie === "wpis") {
    logEvent("manual_entry", autor, twId, { code, kind: "LOC", zrodlo: "kosz" });
  }
  /* JEDNO ZDARZENIE NA RUCH CZŁOWIEKA, nie na wiersz bazy. Trzy wpisy w tej
     samej sekundzie zawyżyłyby tempo w raporcie wydajności — a tam kierunek
     błędu jest wybrany świadomie: zaniżamy, bo zawyżone tempo trafia do
     rozmowy o pracy (`services/raporty.ts`). Wiersze stoją w `pozycje`, więc
     audyt dalej wie, czego ten ruch dotyczył. */
  logEvent(poprawka ? "kosz_putaway_poprawka" : "kosz_putaway", autor, twId, {
    koszId: kosz.id,
    pozycjaId,
    ...(grupa.length > 1 ? { pozycje: grupa.map((w) => w.id) } : {}),
    qty: grupa.reduce((n, w) => n + Number(w.ilosc), 0),
    location: code,
    expected: oczekiwany,
    /* CZYM potwierdzono adres. Bez tego pola dziennik nie odróżnia odłożenia
       SPRAWDZONEGO skanem półki od potwierdzonego bez patrzenia na etykietę —
       a to jest pierwsze pytanie po „towar leży na złej półce". Klucz nie
       nazywa się `zrodlo`, bo tamten w sąsiednich zdarzeniach znaczy EKRAN
       (`kosz`, `dostawa`, `przesuniecie`) i jedno słowo niosłoby dwa sensy. */
    potwierdzenie,
    ...(poprawka ? { poprzedni: (p.lok_faktyczna as string) ?? null } : {}),
  });
  if (mismatch) {
    // częstotliwość per lokalizacja = ten sam raport przepełnionych gniazd
    logEvent("location_mismatch", autor, twId, { pozycjaId, expected: oczekiwany, actual: code, zrodlo: "kosz" });
  }
  return { ok: true, mismatch };
}

/**
 * „Wrócę do tego" — pozycja zjeżdża na koniec listy i tyle.
 *
 * To NIE jest pominięcie i różnica jest istotna dla biura: pominięcie znaczy
 * „tego towaru w koszu nie ma" i trafia na listę spraw do wyjaśnienia, a to
 * znaczy tylko „nie teraz" — regał zastawiony, towar na dnie kosza, po drodze
 * coś pilniejszego. Kosz nadal czeka na tę pozycję i ZAKOŃCZ jej nie przepuści.
 *
 * Znacznik czasu zamiast flagi: druga pozycja odłożona na później staje ZA
 * pierwszą, a ponowne kliknięcie tej samej przesuwa ją na sam koniec.
 */
export function przesunNaKoniec(pozycjaId: number, autor: string): SzczegolKosza {
  const d = db();
  const p = d.prepare("SELECT * FROM kosz_pozycja WHERE id = ?").get(pozycjaId) as
    | Record<string, unknown>
    | undefined;
  if (!p) throw new BladKosza(404, `Pozycja ${pozycjaId} nie istnieje`);
  if (p.status !== "todo") {
    throw new BladKosza(400, "Na koniec listy odkłada się pozycję, która wciąż czeka");
  }
  const kosz = wierszKosza(p.kosz_id as number);
  if (kosz.status !== "zamkniety") throw new BladKosza(400, "Kosz nie jest w rozkładaniu");

  /* Cała sklejona linijka i TEN SAM znacznik czasu: rodzeństwo ma
     zostać razem także na końcu listy, a dwa znaczniki rozbiłyby je na dwie
     pozycje stojące obok siebie. */
  const grupa = rodzenstwo(p);
  const teraz = nowIso();
  const przesun = d.prepare("UPDATE kosz_pozycja SET pozniej_at=? WHERE id=?");
  for (const w of grupa) przesun.run(teraz, w.id);
  logEvent("kosz_pozycja_na_pozniej", autor, p.tw_id as number, {
    koszId: kosz.id,
    pozycjaId,
    ...(grupa.length > 1 ? { pozycje: grupa.map((w) => w.id) } : {}),
    symbol: p.symbol,
  });
  return szczegolKosza(kosz.id);
}

/** Powody pominięcia, które kolektor podaje z listy; „inny" niesie wpis ręczny. */
/**
 * Pominięcie pozycji, której magazynier nie ma jak odłożyć.
 *
 * Bez tego jedna pozycja bez towaru blokowałaby ZAKOŃCZ, a kosz wracałby do
 * biura bez śladu, CZEGO w nim zabrakło.
 *
 * Powód jest OBOWIĄZKOWY, bo to jedyna treść tego zgłoszenia: biuro dostanie
 * kosz niekompletny i musi wiedzieć, czy szukać towaru, czy reklamacji.
 * Idempotentne — drugi klik na tej samej pozycji zmienia wyłącznie powód.
 */
export function pominPozycjeKosza(
  pozycjaId: number,
  powod: string,
  autor: string
): { ok: true } {
  const tresc = (powod ?? "").trim().slice(0, 200);
  if (!tresc) throw new BladKosza(400, "Podaj powód pominięcia — biuro dostanie kosz niekompletny");

  const d = db();
  const p = d.prepare("SELECT * FROM kosz_pozycja WHERE id = ?").get(pozycjaId) as
    | Record<string, unknown>
    | undefined;
  if (!p) throw new BladKosza(404, `Pozycja ${pozycjaId} nie istnieje`);
  const kosz = wierszKosza(p.kosz_id as number);
  if (kosz.status !== "zamkniety") {
    throw new BladKosza(400, "Kosz nie jest w rozkładaniu — otwarty dokłada, rozłożony skończył");
  }
  if (p.status === "done") {
    throw new BladKosza(400, "Pozycja jest odłożona — pomijanie dotyczy towaru, którego nie ma");
  }

  /* Pominięcie ZERUJE załatwienie: skoro hala zgłasza brak drugi raz, sprawa
     wraca na listę biura, choćby ktoś zamknął ją wcześniej. */
  const grupa = rodzenstwo(p);
  const teraz = nowIso();
  const pomin = d.prepare(
    `UPDATE kosz_pozycja SET status='skipped', powod=?, pominieto_at=?,
            zalatwione_at=NULL, zalatwione_przez=NULL, zalatwione_notatka=NULL
     WHERE id=?`);
  for (const w of grupa) {
    pomin.run(tresc, teraz, w.id);
    /* Pominięcie mówi biuru rzecz, o którą samo by nie zapytało: towaru,
       który zwrot zapowiadał, w koszu nie było. Ślad idzie PER WIERSZ, bo
       każdy należy do innego zwrotu i każdy z tych klientów czeka na
       rozstrzygnięcie. */
    sladZKosza(db(), w.id, "kosz_pominiety",
      `Hala nie znalazła towaru w koszu ${kosz.kod}: ${tresc}`,
      { koszId: kosz.id, kod: kosz.kod, powod: tresc, twId: p.tw_id }, autor, teraz);
  }
  logEvent("kosz_pozycja_pominieta", autor, p.tw_id as number, {
    koszId: kosz.id,
    kod: kosz.kod,
    pozycjaId,
    ...(grupa.length > 1 ? { pozycje: grupa.map((w) => w.id) } : {}),
    symbol: p.symbol,
    powod: tresc,
  });
  return { ok: true };
}

export function zakonczKosz(koszId: number, autor: string): SzczegolKosza {
  const kosz = wierszKosza(koszId);
  if (kosz.status === "rozlozony") return szczegolKosza(koszId); // drugie kliknięcie
  if (kosz.status !== "zamkniety") throw new BladKosza(400, "Kosz nie jest w rozkładaniu");
  const pozycje = db()
    .prepare("SELECT id, tw_id, symbol, ilosc, status FROM kosz_pozycja WHERE kosz_id = ?")
    .all(koszId) as Array<{ id: number; tw_id: number; symbol: string; ilosc: number; status: string }>;
  /* Pominięta jest stanem KOŃCOWYM, tak samo jak przy dostawach. Blokowanie
     nią zakończenia karałoby zgłaszającego brak — a wtedy nikt by go nie
     zgłaszał i kosz wracałby do biura bez śladu, czego zabrakło. */
  const braki = pozycje.filter((p) => p.status !== "done" && p.status !== "skipped");
  if (braki.length > 0) {
    throw new BladKosza(400, `Nieodłożone pozycje: ${braki.map((b) => b.symbol || b.tw_id).join(", ")}`);
  }
  const odlozone = pozycje.filter((p) => p.status === "done");
  const pominiete = pozycje.length - odlozone.length;

  const d = db();
  /* KTÓRY KOSZ KOLEJKUJE DOKUMENT — dwie drogi, nie trzy.

     KARTON: towar w ogóle nie opuścił magazynu. Ktoś zebrał go pod
     zamówienie, pakujący odłożył do pudła, a teraz wraca na półkę. Tu nie ma
     czego przesuwać i nigdy nie będzie.

     Każdy inny kosz cofa bufor sam, złożony w panelu i z dokumentu MM. Różni
     je wyłącznie kierunek (`trasaPowrotu`). Zamówienie idzie
     PO zapisaniu koszyka jako rozłożonego i POZA transakcją: wstawienie wiersza
     kolejki nie ma prawa wywrócić zamknięcia pracy hali, a gdy adresy jeszcze
     nie weszły, dokument zamówi `wypuscPowrotyKoszy`. */
  transaction(d, () => {
    d.prepare("UPDATE kosz SET status='rozlozony', rozlozono_at=?, rozlozono_przez=? WHERE id=?")
      .run(nowIso(), autor, koszId);
    logEvent("kosz_rozlozony", autor, null, {
      koszId,
      kod: kosz.kod,
      pozycji: pozycje.length,
      pominietych: pominiete,
      mmDokId: kosz.mm_dok_id,
    });
  })();
  /* Poza transakcją i pod parasolem: kosz jest już rozłożony, a nieudane
     zamówienie dokumentu ma zostawić ślad w logu, nie cofnąć pracy hali.
     Rekoncyliacja i tak wypisze kosz bez powrotu. */
  try {
    zakolejkujPowrot(koszId, autor);
  } catch (e) {
    console.error(`[kosz] powrót ${koszId} nie doszedł:`, e instanceof Error ? e.message : e);
  }
  return szczegolKosza(koszId);
}
