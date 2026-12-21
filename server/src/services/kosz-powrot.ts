import { db } from "../db/db.js";
import { type WierszKosza, wierszKosza, RODZAJ_KARTON, RODZAJ_ODPAD } from "./kosz-wspolne.js";
import { config } from "../config.js";
import { enqueueMM } from "./queue.js";
import { logEvent } from "./events.js";

/**
 * Zakończenie rozkładania: bufor cofa się SAM. Zatwierdzenie rozłożenia na
 * kolektorze kolejkuje MM ZWROTY→MAG i nikt niczego nie pilnuje ręką.
 */
/* ── Powrót z bufora: MM ZWROTY→MAG ──────────────────────────────────────────
   Bez tego STAN zostawałby na regale zwrotów: towar leżałby w hali
   niesprzedawalny, dopóki biuro nie wystawi drugiego dokumentu ręką.

   ZADANIE POWSTAJE PO ADRESACH, nie przed nimi. Niezmiennik „adres przed
   sprzedawalnością" (`services/queue.ts`, `sfera-worker/sql/pick_mm_*.sql`)
   pilnuje po kolumnie `tw_id`, więc MM wielopozycyjne przechodzi obok
   bramki. Dlatego zależność rozstrzygamy WCZEŚNIEJ: dopóki choć jedno
   zadanie adresu z tego kosza czeka, jest w robocie albo stoi w błędzie,
   dokument nie powstaje wcale. Kosz czeka wtedy na `wypuscPowrotyKoszy`.

   `cancelled` NIE blokuje — człowiek świadomie wycofał zapis adresu, tak samo
   jak w guardzie workera.

   POMINIĘTE POZYCJE NIE WRACAJĄ. Magazynier zgłosił, że towaru w koszu nie
   było; przesunięcie zdjęłoby z regału zwrotów stan, którego nikt nie
   przeniósł. Zostają na regale i na liście pominięć dla biura. */

/** Zadania adresów z tego kosza, które jeszcze nie weszły do Subiekta. */
function adresyWDrodze(koszId: number): number {
  return Number(
    (
      db()
        .prepare(
          `SELECT COUNT(*) AS n FROM kosz_pozycja p
             JOIN sfera_queue q ON q.id = p.loc_queue_id
            WHERE p.kosz_id = ? AND q.status IN ('pending','processing','error')`
        )
        .get(koszId) as { n: number }
    ).n
  );
}

/**
 * Dokąd cofa się bufor — i czy w ogóle wiadomo dokąd.
 *
 * Kosz złożony w aplikacji ma trasę z konfiguracji: sam wysłał towar
 * MAG→ZWROTY (`kosze-zwrotow.ts`), więc wraca tą samą drogą w drugą stronę.
 * Kosz z dokumentu wraca TAM, SKĄD PRZYJECHAŁ — magazynem docelowym jest
 * `mm_mag_z`, czyli `dok_MagId` tamtego przesunięcia. Wzięcie zamiast tego
 * `config.magId.MAG` byłoby zgadywaniem: filtr importu pilnuje wyłącznie
 * ODBIORCY dokumentu (`MAG_ID_ZWROTY`), o nadawcy nie mówi nic.
 *
 * Źródłem jest `config.magId.ZWROTY` także dla kosza z dokumentu i to nie jest
 * skrót — importer bierze wyłącznie dokumenty z tym odbiorcą, więc towar leży
 * na tym regale z definicji.
 *
 * Brak `mm_mag_z` (stary kosz, dokument dawno poza oknem importu) oddaje
 * `null` i to jest decyzja: dokument wystawiony na zgadnięty magazyn przesuwa
 * towar naprawdę. Kosz zgłosi się wtedy w rekoncyliacji jako
 * `kosz_bez_powrotu` i zamknie go biuro ręką.
 */
function trasaPowrotu(k: WierszKosza): { zMagazynu: number; doMagazynu: number } | null {
  /* KOSZYK Z PANELU MA TRASĘ Z KONFIGURACJI, także po związaniu
     z dokumentem. To MY zleciliśmy tamto MM i wiemy, że poszło MAG→ZWROTY
     (`zakolejkujMm`), więc `mm_mag_z` niczego tu nie dodaje — a bywa PUSTE,
     bo kolumna read-modelu jest nullowalna. Bez tego warunku powrót nie
     wychodziłby wcale, a towar zostawał na regale zwrotów. */
  if (k.mm_queue_id !== null) {
    return { zMagazynu: config.magId.ZWROTY, doMagazynu: config.magId.MAG };
  }
  if (k.mm_dok_id === null) {
    return { zMagazynu: config.magId.ZWROTY, doMagazynu: config.magId.MAG };
  }
  const magZ = Number(k.mm_mag_z ?? 0);
  if (!magZ || magZ === config.magId.ZWROTY) {
    console.warn(
      `[kosz] powrót ${k.kod}: nie znam magazynu źródłowego dokumentu ` +
        `${k.mm_numer ?? k.mm_dok_id} — dokument wystawia biuro.`
    );
    return null;
  }
  return { zMagazynu: config.magId.ZWROTY, doMagazynu: magZ };
}

/**
 * Zamawia MM powrotne dla rozłożonego kosza.
 *
 * Oddaje `id` zadania albo `null`, gdy powrót temu koszowi się nie należy
 * (karton, odpad, sam pominięty towar, nieznany kierunek) albo gdy adresy
 * jeszcze nie weszły. Idempotentne: drugi przebieg widzi `powrot_queue_id`.
 */
export function zakolejkujPowrot(koszId: number, autor: string): number | null {
  const k = wierszKosza(koszId);
  if (k.powrot_queue_id) return k.powrot_queue_id;
  if (k.powrot_poza_aplikacja) return null;
  if (k.status !== "rozlozony") return null;
  if (k.rodzaj === RODZAJ_KARTON || k.rodzaj === RODZAJ_ODPAD) return null;
  const trasa = trasaPowrotu(k);
  if (!trasa) return null;
  if (adresyWDrodze(koszId) > 0) return null;
  /* POWRÓT PO PRZYJEŹDZIE. Kosz złożony w aplikacji wysyła towar na regał
     WŁASNYM MM (`kosze-zwrotow.ts`), a to MM czeka na komplet korekt. Hala
     rozkłada kosz wcześniej, bo zamknięcie jest czynnością fizyczną.

     Powrót zamówiony od razu zdejmowałby z regału zwrotów stan, którego tam
     nie ma. Czeka więc, aż tamto MM wejdzie do Subiekta, i wychodzi
     z `wypuscPowrotyKoszy`. Kosz z dokumentu przyjechał cudzym MM i nie czeka. */
  if (k.mm_dok_id === null) {
    const naRegal = k.mm_queue_id === null ? undefined
      : db().prepare("SELECT status FROM sfera_queue WHERE id = ?").get(k.mm_queue_id) as
        | { status: string }
        | undefined;
    if (naRegal?.status !== "done") return null;
  }

  const odlozone = db()
    .prepare("SELECT tw_id, ilosc FROM kosz_pozycja WHERE kosz_id = ? AND status='done'")
    .all(koszId) as Array<{ tw_id: number; ilosc: number }>;
  if (odlozone.length === 0) return null;

  /* Pozycje SUMUJĄ SIĘ po kartotece — ten sam towar z dwóch zwrotów to jedna
     linia dokumentu, tak samo jak przy MM na bufor (`kosze-zwrotow.ts`). */
  const wgTowaru = new Map<number, number>();
  for (const p of odlozone) {
    wgTowaru.set(Number(p.tw_id), (wgTowaru.get(Number(p.tw_id)) ?? 0) + Number(p.ilosc));
  }
  const items = [...wgTowaru].map(([twId, qty]) => ({ twId, qty }));

  const queueId = enqueueMM(trasa.zMagazynu, trasa.doMagazynu, items, {
    createdBy: autor,
    label: `MM powrót · kosz ${k.kod}`,
    detail: `${items.length} kartotek z regału zwrotów na magazyn ${trasa.doMagazynu}`,
  });
  db().prepare("UPDATE kosz SET powrot_queue_id=? WHERE id=?").run(queueId, koszId);
  logEvent("kosz_powrot_mm", autor, null, {
    koszId,
    kod: k.kod,
    queueId,
    kartotek: items.length,
    mmDokId: k.mm_dok_id,
    doMagazynu: trasa.doMagazynu,
  });
  return queueId;
}

/** Kto podpisuje powrót wypuszczony po zapisaniu adresów. Nie człowiek. */
export const AUTOMAT_POWROTU = "automat (adresy zapisane)";

/**
 * Kosze rozłożone, którym powrót jeszcze się nie należał — próba druga.
 *
 * Woła to worker po każdym zapisanym adresie: to jedyny moment, w którym
 * warunek może się zmienić. Osobnego tickera nie zakładamy, bo zależność
 * jest zdarzeniem, a nie upływem czasu.
 */
export function wypuscPowrotyKoszy(autor = AUTOMAT_POWROTU): number {
  const kosze = db()
    .prepare(
      `SELECT id FROM kosz
        WHERE status='rozlozony' AND powrot_queue_id IS NULL
          AND powrot_poza_aplikacja = 0
          AND rodzaj NOT IN (?, ?)`
    )
    .all(RODZAJ_KARTON, RODZAJ_ODPAD) as Array<{ id: number }>;
  let wypuszczonych = 0;
  for (const k of kosze) {
    /* Kosz idzie WŁASNĄ próbą: jeden wywrócony (skasowana kartoteka, zepsuty
       wiersz) nie ma prawa zabrać pozostałych. */
    try {
      if (zakolejkujPowrot(k.id, autor) !== null) wypuszczonych++;
    } catch (e) {
      console.error(`[kosz] powrót ${k.id} nie doszedł:`, e instanceof Error ? e.message : e);
    }
  }
  return wypuszczonych;
}
