import { type Rola, ROLE_BIUROWE } from "./users.js";
import type { DeliveryDocument, DeliveryView, DeliveryLineView } from "../types.js";
import { dokumentyPozaWertis } from "./dostawa-poza-wertis.js";
import { subiekt } from "../context.js";
import { db, nowIso, transaction } from "../db/db.js";
import { ktorzyMajaLogo } from "./logo-dostawcy.js";
import { wyjatkiOtwarteWgDokumentu } from "./problems.js";
import { config } from "../config.js";
import { pomijanaPozycja } from "../pomijane.js";
import { pickingLoc } from "../locs.js";
import { TERMINAL_LINE } from "./dostawa-linia.js";
import { logEvent } from "./events.js";
import { adresyOczekiwane, pozycjaNietknieta, porownajAlejkowo } from "./dostawa-adresy.js";
import {
  zgloszeniaDoWycofania, cofnijDlaLinii, odlozeniaLinii, mozliwoscOtwarcia,
} from "./cofanie-dostawy.js";
import { adnotacjaStrefy } from "./zbiorki.js";
import { notatkiDokumentu } from "./notatki.js";

/* ── Tryb A: rozkładanie faktur zakupu ───────────────────────────────────────
   Jednostką pracy jest DOKUMENT (D2), nie sesja.

   Skutek magazynowy niesie sam dokument w Subiekcie (księgowany wprost na MAG),
   więc zapisujemy WYŁĄCZNIE lokalizację (D1) — zero MM, zero waiting_for_doc,
   zero zależności od bufora; dostawę można rozkładać, zanim księgowość
   zaksięguje FZ.                                                              */

/**
 * Numer faktury dostawcy czyta wyłącznie biuro (decyzja właściciela).
 *
 * Kolektor dostaje tę samą listę dostaw, ale numer hurtowni nie jest mu do
 * niczego potrzebny: reklamuje biuro. Zerujemy go na serwerze, bo pole
 * schowane tylko w przeglądarce dalej jedzie do każdego urządzenia w hali.
 */
export function numerDostawcyDlaRoli<T extends { nrDostawcy: string | null }>(
  wiersz: T, rola: Rola | undefined
): T {
  return rola && ROLE_BIUROWE.includes(rola) ? wiersz : { ...wiersz, nrDostawcy: null };
}

/**
 * Lista faktur zakupu (N dni) z postępem liczonym z delivery_line.
 *
 * Dostawy oznaczone jako rozłożone POZA WERTIS wypadają z listy w całości.
 * Nie „wyszarzone na dole", tylko nieobecne: to nie jest praca ukończona,
 * tylko praca, której ta aplikacja nigdy nie dostała, a lista rozkładania
 * odpowiada wyłącznie na pytanie „co mam zrobić".
 *
 * Odsiew stoi TUTAJ, a nie w kolektorze, i to jest decyzja o wdrożeniu:
 * `stanDokumentu` w module `:core` zna trzy stany i nieznany status wrzuciłaby
 * do „w toku", czyli na sam GÓRĘ listy. Zmiana po stronie serwera działa
 * z APK, który magazynierzy mają w rękach dzisiaj — bez czekania na MDM.
 */
export function listDocuments(days = 14): DeliveryDocument[] {
  const poza = dokumentyPozaWertis();
  const docs = subiekt.listDeliveryDocuments(days).filter((d) => !poza.has(d.dok_id));
  const progress = db()
    .prepare(
      `SELECT d.id AS deliveryId,
              d.sgt_dok_id AS dokId,
              COUNT(l.id) AS total,
              SUM(CASE WHEN l.status IN ('done','skipped','problem') THEN 1 ELSE 0 END) AS done,
              d.status AS status
       FROM delivery d LEFT JOIN delivery_line l ON l.delivery_id = d.id
       GROUP BY d.id`
    )
    .all() as Array<{ deliveryId: number; dokId: number; total: number; done: number; status: string }>;
  const byDoc = new Map(progress.map((p) => [p.dokId, p]));
  const pozycje = subiekt.countPositionsByDoc();
  /* Jedno zapytanie na CAŁĄ listę, nie jedno na wiersz — kolektor dostaje
     gotową odpowiedź „czy pytać o logo" i nie strzela w serwer serią 404. */
  const zLogo = ktorzyMajaLogo(docs.map((d) => d.kh_id ?? 0));
  const wyjatki = wyjatkiOtwarteWgDokumentu(docs.map((d) => d.dok_id));

  return docs.map((d) => {
    const p = byDoc.get(d.dok_id);
    const positions = pozycje.get(d.dok_id) ?? 0;
    return {
      dokId: d.dok_id,
      typ: d.typ,
      nrPelny: d.nr_pelny,
      nrDostawcy: d.nr_oryg ?? null,
      dataWyst: d.data_wyst,
      dostawca: d.dostawca ?? "",
      khId: d.kh_id ?? null,
      maLogo: d.kh_id != null && zLogo.has(d.kh_id),
      wyjatkiOtwarte: wyjatki.get(d.dok_id) ?? 0,
      positions,
      /** dokument w buforze jest normalnie dostępny do pracy (D1) */
      wBuforze: !!d.w_buforze,
      wPrzyjeciach: d.mag_id !== config.magId.MAG,
      linesTotal: p?.total ?? 0,
      linesDone: p?.done ?? 0,
      status: p?.status ?? null,
    };
  });
}

/**
 * Usuwa z otwartych dostaw nietknięte pozycje usługowe.
 *
 * Wiersz `PRZESYŁKA` w snapshocie nie jest stanem faktury, a dostawa raz
 * otwarta nie wraca do gałęzi snapshotującej. Bez tego zostałaby dostawa,
 * której NIE DA SIĘ domknąć, bo zaległa pozycja jest niemożliwa do odłożenia.
 *
 * Kasujemy WYŁĄCZNIE linie nietknięte (`todo`, zero odłożone, bez blokady).
 * Ruszona linia to ślad ludzkiej decyzji i jej skasowanie byłoby zacieraniem
 * śladu, a nie sprzątaniem.
 */
function usunPozycjeUslugowe(deliveryId: number): void {
  const linie = db()
    .prepare(
      `SELECT id, tw_symbol FROM delivery_line
       WHERE delivery_id = ? AND status = 'todo' AND COALESCE(ilosc_odlozona, 0) = 0`
    )
    .all(deliveryId) as Array<{ id: number; tw_symbol: string }>;
  const doKasacji = linie.filter((l) => pomijanaPozycja(l.tw_symbol));
  if (doKasacji.length === 0) return;
  const del = db().prepare("DELETE FROM delivery_line WHERE id = ?");
  transaction(db(), () => {
    for (const l of doKasacji) del.run(l.id);
  })();
}

/** Pozycja dokumentu po agregacji i odsiewie — tak, jak wejdzie do snapshotu. */
export interface PozycjaSnapshotu {
  twId: number;
  sym: string;
  nazwa: string;
  qtyDoc: number;
  locExpected: string | null;
}

/**
 * Co wejdzie (albo weszło) do snapshotu dokumentu. CZYTA, niczego nie zapisuje.
 *
 * Wołają to snapshot przy otwieraniu i podgląd biura dla nietkniętego
 * dokumentu. Gdyby każdy liczył zestaw wierszy po swojemu, biuro i hala
 * patrzyłyby na dwie różne faktury.
 *
 * Fallbacki (`?? String(twId)`, `?? ""`) są częścią kontraktu, nie ostrożnością:
 * kartoteka potrafi zniknąć z read-modelu między importami, a wtedy obie strony
 * muszą zmyślić DOKŁADNIE tak samo.
 */
export function pozycjeSnapshotu(dokId: number): PozycjaSnapshotu[] {
  /* Agregacja tego samego towaru (różne partie/ceny → jedna linia robocza).
     Magazynier ma przed sobą JEDNĄ paletę, więc widzi towar raz, z sumą.
     W Subiekcie duplikat jest normalny: dwie ceny, dwie partie, dwa wiersze. */
  const agg = new Map<number, number>();
  for (const p of subiekt.getDocumentPositions(dokId)) {
    agg.set(p.tw_id, (agg.get(p.tw_id) ?? 0) + p.ilosc);
  }
  const out: PozycjaSnapshotu[] = [];
  for (const [twId, qty] of agg) {
    const t = subiekt.getProductById(twId);
    // pozycja usługowa (`PRZESYŁKA`) nie wchodzi do rozkładania — uzasadnienie
    // i cena tej decyzji stoją w `src/pomijane.ts`
    if (pomijanaPozycja(t?.symbol)) continue;
    out.push({
      twId,
      sym: t?.symbol ?? String(twId),
      nazwa: t?.nazwa ?? "",
      qtyDoc: qty,
      locExpected: pickingLoc(t?.lokalizacja),
    });
  }
  return out;
}

/**
 * Otwórz (lub wznów) rozkładanie dokumentu. Pozycje są snapshotowane w chwili
 * otwarcia — jeśli księgowość zmieni FZ w trakcie, praca się nie rozjeżdża.
 */
export function openDelivery(dokId: number, user: string): number {
  const existing = db()
    .prepare("SELECT id, status FROM delivery WHERE sgt_dok_id = ?")
    .get(dokId) as { id: number; status: string } | undefined;
  if (existing) {
    /* Dostawa zamknięta jako rozłożona poza WERTIS NIE otwiera się skanem.
       Ciche wskrzeszenie omijałoby rolę i powód, na których cała ta operacja
       stoi — a wskrzeszony dokument nie ma ani jednej linii, więc kolektor
       pokazałby pustą listę pracy i wyglądałoby to na awarię. */
    if (existing.status === "external") {
      throw new Error(
        "Dostawa jest oznaczona jako rozłożona poza WERTIS — cofa ją biuro w panelu: /obsluga → DOSTAWY"
      );
    }
    usunPozycjeUslugowe(existing.id);
    return existing.id;
  }

  const doc = subiekt.getDocument(dokId);
  if (!doc) throw new Error("Nie znaleziono dokumentu");

  // Magazyn skutku jest SNAPSHOTOWANY razem z pozycjami: decyduje o tym, czy
  // po rozłożeniu potrzebny jest MM. Gdyby czytać go na bieżąco z read-modelu,
  // przeksięgowanie dokumentu w połowie pracy zmieniałoby reguły w jej trakcie.
  const id = Number(
    db()
      .prepare(
        `INSERT INTO delivery(sgt_dok_id, sgt_dok_numer, dostawca, data_dok, source_mag_id, status, opened_at, nr_oryg)
         VALUES (?,?,?,?,?, 'open', ?, ?)`
      )
      .run(doc.dok_id, doc.nr_pelny, doc.dostawca ?? "", doc.data_wyst, doc.mag_id, nowIso(), doc.nr_oryg ?? null)
      .lastInsertRowid
  );

  /* Zestaw wierszy liczy `pozycjeSnapshotu` — ta sama funkcja, z której czyta
     podgląd biura. Odpytywanie adaptera dzieje się PRZED transakcją, więc
     transakcja obejmuje już tylko zapisy. */
  const pozycje = pozycjeSnapshotu(dokId);
  const ins = db().prepare(
    `INSERT INTO delivery_line(delivery_id, tw_id, tw_symbol, tw_nazwa, ilosc_dok, lok_oczekiwana)
     VALUES (?,?,?,?,?,?)`
  );
  transaction(db(), () => {
    for (const p of pozycje) {
      ins.run(id, p.twId, p.sym, p.nazwa, p.qtyDoc, p.locExpected);
    }
  })();

  logEvent("delivery_open", user, null, { deliveryId: id, dokId });
  return id;
}

/**
 * Widok dostawy. Linie sortowane po lokalizacji docelowej (magazynier chodzi
 * alejkami, nie w kolejności z faktury), pozycje BEZ lokalizacji na końcu —
 * to są SKU wymagające decyzji, nie rutyny.
 */
/**
 * Kody kreskowe pozycji — do rozpoznania skanu BEZ SIECI na kolektorze.
 *
 * Bufor offline umiał zapisać odłożenie, ale rozpoznanie towaru szło
 * wyłącznie do serwera. W martwej strefie Wi-Fi nie dało się więc otworzyć
 * pozycji, a bufor ratował tylko tę otwartą przed zanikiem sieci. Kolektor
 * dostaje kody razem z listą i dopasowuje skan lokalnie, gdy serwer milczy.
 * EAN z kartoteki plus kody nadane w WERTIS — obie drogi zna `resolveScan`.
 */
function kodyTowarow(twIds: number[]): Map<number, string[]> {
  const out = new Map<number, string[]>();
  if (twIds.length === 0) return out;
  const dziury = twIds.map(() => "?").join(",");
  const dodaj = (tw: number, kod: string | null) => {
    const k = (kod ?? "").trim();
    if (!k) return;
    const lista = out.get(tw) ?? [];
    if (!lista.includes(k)) lista.push(k);
    out.set(tw, lista);
  };
  for (const r of db()
    .prepare(`SELECT tw_id, ean FROM sgt_towar WHERE tw_id IN (${dziury})`)
    .all(...twIds) as Array<{ tw_id: number; ean: string | null }>) {
    dodaj(r.tw_id, r.ean);
  }
  for (const r of db()
    .prepare(`SELECT tw_id, ean FROM ean_alias WHERE tw_id IN (${dziury})`)
    .all(...twIds) as Array<{ tw_id: number; ean: string }>) {
    dodaj(r.tw_id, r.ean);
  }
  return out;
}

export function getDelivery(id: number): DeliveryView | undefined {
  const d = db().prepare("SELECT * FROM delivery WHERE id = ?").get(id) as
    | {
        id: number;
        sgt_dok_id: number;
        sgt_dok_numer: string;
        dostawca: string | null;
        data_dok: string | null;
        source_mag_id: number | null;
        status: string;
        nr_przesylki: string | null;
        kurier_protokol: string | null;
      }
    | undefined;
  if (!d) return undefined;

  const rows = db()
    .prepare("SELECT * FROM delivery_line WHERE delivery_id = ?")
    .all(id) as Array<any>;

  /* Stany do panelu odkładania — komplet jednym zapytaniem (patrz adapter).
     SUROWE, bez korekty o kolejkę: przy półce liczy się to, co fizycznie
     stoi w regale, a nie to, co czeka na zapis do Subiekta. Rezerwacje też
     są tu nieistotne — towar zarezerwowany nadal zajmuje miejsce. */
  const twIds = rows.map((r) => r.tw_id as number);
  const stany = subiekt.stanyDlaTowarow(twIds);
  /* Jednostki tym samym trybem co stany: jedno zapytanie na całą listę.
     Kolektor podpisuje nimi każdą ilość. */
  const jednostki = subiekt.jednostkiDlaTowarow(twIds);
  // pozycja nietknięta bierze adres ŻYWY — powód i cena przy `adresyOczekiwane`
  const adresy = adresyOczekiwane(twIds);
  const zgloszenia = zgloszeniaDoWycofania(id);
  const kody = kodyTowarow(twIds);

  const lines: DeliveryLineView[] = rows
    .map((r) => {
      const oczekiwany = pozycjaNietknieta(r) ? adresy.get(r.tw_id) ?? null : r.lok_oczekiwana;
      return {
        id: r.id,
        twId: r.tw_id,
        sym: r.tw_symbol,
        name: r.tw_nazwa,
        qtyDoc: r.ilosc_dok,
        qtyDone: r.ilosc_odlozona,
        unit: jednostki.get(r.tw_id) ?? "",
        locExpected: oczekiwany,
        locActual: r.lok_faktyczna,
        status: r.status,
        doneAt: r.done_at ?? null,
        stanMag: stany.get(r.tw_id)?.mag ?? 0,
        stanMgp: stany.get(r.tw_id)?.mgp ?? 0,
        /** litera alejki — nagłówek sekcji na liście */
        aisle: oczekiwany ? String(oczekiwany)[0] : null,
        /* Podpowiedź przeslotowania — ta sama, którą niesie karta towaru.
           W pętli po pozycjach ŚWIADOMIE: `adnotacjaStrefy` czyta mapę
           w pamięci (cache kandydatów z TTL 10 min), więc jest O(1). Gdyby
           kiedykolwiek zaczęła dotykać bazy, to miejsce zamieni się w N+1
           na trzydziestu pozycjach — wtedy trzeba wariantu zbiorczego,
           wzorem `adresyOczekiwane` wyżej. */
        zlotaStrefa: adnotacjaStrefy(r.tw_id) ?? undefined,
        cofnij: cofnijDlaLinii(r),
        odlozenia: odlozeniaLinii(r),
        zgloszenie: zgloszenia.get(r.id) ?? null,
        kody: kody.get(r.tw_id) ?? [],
      };
    })
    .sort(porownajAlejkowo);

  // linia z problemem wychodzi z rutyny alejkowej (żyje dalej na liście wyjątków),
  // więc liczy się do postępu jak rozstrzygnięta — ZAKOŃCZ nie ma na nią czekać,
  // a zgłaszający nie ma za zgłoszenie płacić rutyną (D8)
  const done = lines.filter((l) => TERMINAL_LINE.has(l.status)).length;
  const problems = lines.filter((l) => l.status === "problem").length;
  return {
    id: d.id,
    dokId: d.sgt_dok_id,
    nrPelny: d.sgt_dok_numer,
    dostawca: d.dostawca ?? "",
    dataWyst: d.data_dok ?? "",
    status: d.status,
    progress: { total: lines.length, done, remaining: lines.length - done, problems },
    /* NULL, gdy dostawa zaksięgowała się wprost na halę — wtedy nie ma czego
       przesuwać i kolektor chowa cały skrót. Kontener stoi na MGP i zostawia
       stan do przeniesienia, więc niesie tu swój magazyn. */
    sourceMagId:
      d.source_mag_id != null && d.source_mag_id !== config.magId.MAG ? d.source_mag_id : null,
    pomiarWymagany: config.pomiarPrzyDostawie,
    // null tu znaczy „jeszcze nie pytano" — kolektor pyta wtedy i tylko wtedy
    nrPrzesylki: d.nr_przesylki ?? null,
    kurierProtokol: d.kurier_protokol ?? null,
    notatki: notatkiDokumentu(d.sgt_dok_id),
    otwarcie: d.status === "done" ? mozliwoscOtwarcia(d.id) : null,
    lines,
  };
}

/**
 * Który wiersz dostawy otwiera skan danego towaru — reguła S26.
 *
 * Ten sam towar potrafi stać w dokumencie w DWÓCH wierszach. Ostatni wiersz
 * bez patrzenia na status robiłby pierwszy nieosiągalnym skanem.
 *
 * Reguła jest ta sama co przy wejściu z karty towaru (`wybierzPozycjeTowaru`
 * w `:core`): pierwszy wiersz, przy którym JEST co robić, a gdy takiego nie
 * ma — pierwszy w ogóle. Dwie różne reguły otwierałyby dwa różne wiersze
 * zależnie od drogi wejścia.
 */
export function wierszeTowarow<T extends { tw_id: number; status: string }>(linie: T[]): Map<number, T> {
  const m = new Map<number, T>();
  const doRoboty = (l: T) => l.status === "todo" || l.status === "partial";
  for (const l of linie) {
    const obecny = m.get(l.tw_id);
    if (!obecny || (!doRoboty(obecny) && doRoboty(l))) m.set(l.tw_id, l);
  }
  return m;
}
