import { type Db, db, transaction } from "../db/db.js";
import { config } from "../config.js";
import { BladKosza } from "./kosz-wspolne.js";
import { logEvent } from "./events.js";

/* ── Dokumenty MM kosza, które nie przeszły ──────────────────────────────────
   Czego zabrakło w Subiekcie, zdjęcie towaru z dokumentu i ponowienie.     */

/**
 * Kłopot z dokumentem MM kosza.
 *
 * Biuro sprawdza po nim stany z Subiektem. Wiersz kolejki mówi wyłącznie, jak skończyło się OSTATNIE podejście. MM odrzucona i przepuszczona
 * PONÓW-em wygląda w nim jak każda inna udana, a właśnie po takiej stany
 * bywają rozjechane: Sfera potrafi odmówić w pół zapisu albo worker padnie po
 * `Zapisz()`. Pamięć o tym trzyma dziennik zdarzeń (`queue_retry`,
 * `queue_failed`, `queue_ponowione_recznie`), więc stamtąd czytamy.
 */
export interface ProblemMm {
  /** Ile nieudanych podejść zapisał dziennik (bez czekania na otwarty dokument). */
  prob: number;
  /** Treść ostatniej odmowy — pierwsze, czego szuka się w Subiekcie. */
  ostatniBlad: string | null;
  ostatnioAt: string;
  /** Zadanie MM kosza stoi TERAZ w błędzie — nic jeszcze nie weszło. */
  nierozwiazany: boolean;
  /**
   * Zadanie po odmowie czeka w kolejce na kolejną próbę. Kosz 1205:
   * karta mówiła „MM weszło po błędzie", a powrót dopiero czekał na ponowienie.
   * Weszło to dopiero `done` — i tylko wtedy zostaje samo sprawdzenie stanów.
   */
  ponawiane: boolean;
}

/**
 * Kartoteka, której na magazynie źródłowym MM brakuje wolnego stanu.
 *
 * Sfera odmawia jednym zdaniem na cały dokument. Porównanie zadania
 * z read-modelem stanów wskazuje linię: potrzeba z MM, stan i rezerwacja na
 * magazynie, z którego MM zdejmuje. Rezerwacji Subiekt nie przesunie.
 */
export interface BrakMm {
  twId: number;
  symbol: string | null;
  nazwa: string | null;
  magazyn: string;
  potrzeba: number;
  stan: number;
  rezerwacja: number;
}

/**
 * Braki wolnego stanu dla zadań MM, które jeszcze nie weszły.
 * Pusta lista znaczy „read-model nie widzi braku" — wtedy przyczyna leży poza
 * nim: import stanów nie doszedł albo Sfera odmawia z innego powodu.
 */
export function brakiMm(database: Db, queueIds: number[]): BrakMm[] {
  if (!queueIds.length) return [];
  const zadania = database.prepare(
    `SELECT id, payload FROM sfera_queue
      WHERE type='mm' AND status IN ('pending','processing','waiting_for_doc','error')
        AND id IN (SELECT value FROM json_each(?))`)
    .all(JSON.stringify([...new Set(queueIds)])) as Array<{ id: number; payload: string }>;
  const stan = database.prepare(
    `SELECT COALESCE(st.stan, 0) AS stan, COALESCE(st.stan_rez, 0) AS rez,
            t.symbol, t.nazwa, m.kod AS mag
       FROM (SELECT ? AS tw_id, ? AS mag_id) x
       LEFT JOIN sgt_stan st ON st.tw_id = x.tw_id AND st.mag_id = x.mag_id
       LEFT JOIN sgt_towar t ON t.tw_id = x.tw_id
       LEFT JOIN sgt_magazyn m ON m.mag_id = x.mag_id`);
  const braki: BrakMm[] = [];
  for (const z of zadania) {
    let p: { magFrom?: number; items?: Array<{ twId?: number; qty?: number }> };
    try { p = JSON.parse(z.payload); } catch { continue; }
    const mag = Number(p.magFrom);
    if (!mag || !Array.isArray(p.items)) continue;
    /* Po kartotece, nie po linii — ta sama zasada co przy MM na regał. */
    const wg = new Map<number, number>();
    for (const i of p.items) {
      if (i?.twId == null) continue;
      wg.set(Number(i.twId), (wg.get(Number(i.twId)) ?? 0) + Number(i.qty ?? 0));
    }
    for (const [twId, potrzeba] of wg) {
      const w = stan.get(twId, mag) as
        { stan: number; rez: number; symbol: string | null; nazwa: string | null; mag: string | null };
      if (Number(w.stan) - Number(w.rez) >= potrzeba) continue;
      braki.push({ twId, symbol: w.symbol ?? null, nazwa: w.nazwa ?? null,
        magazyn: w.mag ?? `magazyn ${mag}`, potrzeba,
        stan: Number(w.stan), rezerwacja: Number(w.rez) });
    }
  }
  return braki;
}

/**
 * Kosze rozłożone ponad dobę temu, którym nie powstało MM powrotne.
 *
 * JEDNA DEFINICJA DLA DWÓCH MIEJSC: rekoncyliacji (`koszeBezPowrotu`
 * w `reconcile.ts`) i znacznika na liście koszy. Druga kopia warunku
 * rozjechałaby raport z ekranem przy pierwszej zmianie.
 *
 * Doba zapasu, bo powrót czeka świadomie na zapis adresów. Poza listą: kosz
 * rozliczony ręką, karton, odpad i kosz z aplikacji, którego MM na regał
 * jeszcze nie weszło — tam przyczynę mówi inny sygnał.
 */
/**
 * Dlaczego MM powrotne nie powstało — dwie przyczyny prowadzą w dwa miejsca.
 * `adresy`: zapis adresu czeka albo stoi w błędzie, a powrót wyjdzie sam po
 * nim. `kierunek`: aplikacja nie zna magazynu źródłowego dokumentu i powrotu
 * NIE wystawi nigdy — robi go biuro w Subiekcie (`trasaPowrotu`). `nieznany`:
 * żadne z dwóch; powrót powinien był wyjść przy ostatnim takcie.
 */
export type PowodBezPowrotu = "adresy" | "kierunek" | "nieznany";

export function koszeBezPowrotu(
  database: Db = db(), teraz = new Date(),
): Array<{ id: number; kod: string; rozlozonoAt: string; powod: PowodBezPowrotu }> {
  const wiersze = (database.prepare(
    `SELECT id, kod, rozlozono_at, mm_dok_id, mm_mag_z, mm_queue_id FROM kosz
      WHERE status='rozlozony' AND powrot_queue_id IS NULL
        AND powrot_poza_aplikacja = 0
        AND rodzaj NOT IN ('karton','odpad')
        AND (mm_dok_id IS NOT NULL
             OR mm_queue_id IN (SELECT id FROM sfera_queue WHERE status='done'))
        AND rozlozono_at < ?
        AND EXISTS (SELECT 1 FROM kosz_pozycja p
                     WHERE p.kosz_id = kosz.id AND p.status='done')
      ORDER BY rozlozono_at`)
    .all(new Date(teraz.getTime() - 86_400_000).toISOString()) as Array<{ id: number; kod: string;
      rozlozono_at: string; mm_dok_id: number | null; mm_mag_z: number | null; mm_queue_id: number | null }>);
  const wDrodze = database.prepare(
    `SELECT COUNT(*) AS n FROM kosz_pozycja p JOIN sfera_queue q ON q.id = p.loc_queue_id
      WHERE p.kosz_id = ? AND q.status IN ('pending','processing','error')`);
  return wiersze.map((k) => {
    /* Ten sam warunek co w `trasaPowrotu` — tam kosz z dokumentu bez
       znanego magazynu źródłowego dostaje `null` i zostaje biuru. */
    const bezKierunku = k.mm_queue_id == null && k.mm_dok_id != null
      && (!Number(k.mm_mag_z ?? 0) || Number(k.mm_mag_z) === config.magId.ZWROTY);
    const powod: PowodBezPowrotu = bezKierunku ? "kierunek"
      : Number((wDrodze.get(k.id) as { n: number }).n) > 0 ? "adresy" : "nieznany";
    return { id: Number(k.id), kod: String(k.kod), rozlozonoAt: String(k.rozlozono_at), powod };
  });
}

/** Jak daleko wstecz szukamy kłopotów z MM. Starsze sprawdził już remanent. */
const PROBLEM_MM_DNI = 90;

/**
 * Kosze, których zadania MM miały kłopot — mapa po id kosza.
 *
 * Zadanie należy do kosza przez trzy kolumny: MM koszyka wirtualnego
 * (`kosz.mm_queue_id`), MM powrotne z bufora (`kosz.powrot_queue_id`) i MM
 * pojedynczych pozycji na regał (`kosz_pozycja.mm_queue_id`). Każda z nich to
 * ruch stanu w Subiekcie, więc każda się liczy.
 *
 * CZEKANIE NA OTWARTY DOKUMENT (`blokada`) NIE JEST KŁOPOTEM. Worker ponawia
 * wtedy bez zużycia próby i nic w Subiekcie się nie zmienia — liczone
 * zalewałoby listę koszami, przy których nie ma czego sprawdzać.
 */
export function problemyMm(database: Db = db(), teraz = new Date()): Map<number, ProblemMm> {
  const kosz = new Map<number, number>();
  for (const k of database.prepare(
    "SELECT id, mm_queue_id, powrot_queue_id FROM kosz").all() as Array<Record<string, unknown>>) {
    if (k.mm_queue_id != null) kosz.set(Number(k.mm_queue_id), Number(k.id));
    if (k.powrot_queue_id != null) kosz.set(Number(k.powrot_queue_id), Number(k.id));
  }
  for (const p of database.prepare(
    "SELECT kosz_id, mm_queue_id FROM kosz_pozycja WHERE mm_queue_id IS NOT NULL")
    .all() as Array<Record<string, unknown>>) {
    kosz.set(Number(p.mm_queue_id), Number(p.kosz_id));
  }
  const wynik = new Map<number, ProblemMm>();
  if (!kosz.size) return wynik;

  const od = new Date(teraz.getTime() - PROBLEM_MM_DNI * 86_400_000).toISOString();
  const zdarzenia = database.prepare(
    `SELECT type, payload, created_at FROM events
      WHERE type IN ('queue_retry','queue_failed','queue_ponowione_recznie') AND created_at >= ?
      ORDER BY created_at ASC, id ASC`).all(od) as Array<{ type: string; payload: string | null; created_at: string }>;
  for (const e of zdarzenia) {
    let d: Record<string, unknown>;
    try { d = JSON.parse(e.payload ?? "{}") as Record<string, unknown>; } catch { continue; }
    const koszId = kosz.get(Number(d.queueId));
    if (koszId === undefined || d.blokada === true) continue;
    /* Ręczne PONÓW nie niesie typu zadania — należy do kosza przez numer. */
    if (e.type !== "queue_ponowione_recznie" && d.typ !== "mm") continue;
    const byl = wynik.get(koszId);
    wynik.set(koszId, {
      prob: (byl?.prob ?? 0) + (e.type === "queue_ponowione_recznie" ? 0 : 1),
      ostatniBlad: typeof d.blad === "string" ? d.blad : byl?.ostatniBlad ?? null,
      ostatnioAt: e.created_at,
      nierozwiazany: false,
      ponawiane: false,
    });
  }
  /* STAN TERAZ z wiersza kolejki, nie z dziennika: ostatnie zdarzenie nie
     mówi, czy ktoś potem kliknął PONÓW. */
  const idy = [...kosz.keys()];
  for (const q of database.prepare(
    `SELECT id, error_msg, processed_at FROM sfera_queue
      WHERE type='mm' AND status='error' AND id IN (SELECT value FROM json_each(?))`)
    .all(JSON.stringify(idy)) as Array<{ id: number; error_msg: string | null; processed_at: string | null }>) {
    const koszId = kosz.get(Number(q.id))!;
    const byl = wynik.get(koszId);
    wynik.set(koszId, {
      prob: Math.max(byl?.prob ?? 0, 1),
      ostatniBlad: byl?.ostatniBlad ?? q.error_msg,
      ostatnioAt: byl?.ostatnioAt ?? q.processed_at ?? teraz.toISOString(),
      nierozwiazany: true,
      ponawiane: false,
    });
  }
  /* PONAWIANE: zadanie po odmowie czeka na następną próbę. Tylko
     tam, gdzie kłopot już jest — świeże zadanie w kolejce kłopotem nie jest. */
  for (const q of database.prepare(
    `SELECT id FROM sfera_queue
      WHERE type='mm' AND status IN ('pending','processing','waiting_for_doc')
        AND id IN (SELECT value FROM json_each(?))`)
    .all(JSON.stringify(idy)) as Array<{ id: number }>) {
    const koszId = kosz.get(Number(q.id))!;
    const byl = wynik.get(koszId);
    if (byl && !byl.nierozwiazany) byl.ponawiane = true;
  }
  return wynik;
}

/**
 * Treść, którą worker Sfery zostawia na zadaniu zastanym w trakcie zapisu.
 * Po niej `Zapisz()` mógł zdążyć — ponowienie bez sprawdzenia dubluje MM.
 */
const PRZERWANE_W_ZAPISIE = /przerwany w trakcie zapisu/i;

/**
 * Zdjęcie jednej kartoteki z MM kosza, które jeszcze nie weszło.
 *
 * Sfera odmawia CAŁEGO dokumentu za jedną linię bez wolnego stanu, więc
 * reszta kartotek czekałaby na jedną zarezerwowaną. Zdjęta linia wychodzi
 * z treści zadania; reszta dokumentu idzie dalej — przy zadaniu w kolejce
 * sama, przy błędzie po „Ponów MM". Zadanie bez ostatniej linii jest anulowane.
 *
 * TOWAR ZOSTAJE NA MAGAZYNIE ŹRÓDŁOWYM. Pozycja kosza stoi dalej jako
 * odłożona, bo fizycznie leży na półce — stan przesuwa się ręką w Subiekcie,
 * gdy przeszkoda zejdzie. Dlatego zdarzenie niesie ilość i magazyn: to jedyny
 * ślad, że ten ruch trzeba jeszcze zrobić.
 *
 * ZADANIA W ZAPISIE NIE RUSZAMY. Worker mógł już zbudować dokument z dawnej
 * treści — zmiana pod nim rozjechałaby bazę z Subiektem. Warunek statusu
 * stoi w samym `UPDATE`, więc wyścig z workerem kończy się odmową, nie zapisem.
 */
export function usunZMmKosza(
  database: Db, koszId: number, twId: number, kto: string,
): { zadan: number; anulowanych: number; ilosc: number; magazyn: number | null } {
  const kosz = database.prepare("SELECT id, kod, mm_queue_id, powrot_queue_id FROM kosz WHERE id=?")
    .get(koszId) as { id: number; kod: string; mm_queue_id: number | null; powrot_queue_id: number | null } | undefined;
  if (!kosz) throw new BladKosza(404, "Nie ma takiego kosza");
  const idy = [kosz.mm_queue_id, kosz.powrot_queue_id,
    ...(database.prepare("SELECT mm_queue_id FROM kosz_pozycja WHERE kosz_id=? AND mm_queue_id IS NOT NULL")
      .all(koszId) as Array<{ mm_queue_id: number }>).map((p) => p.mm_queue_id)]
    .filter((x): x is number => x != null);
  const zadania = (idy.length === 0 ? [] : database.prepare(
    `SELECT id, status, payload FROM sfera_queue
      WHERE type='mm' AND status NOT IN ('done','cancelled')
        AND id IN (SELECT value FROM json_each(?))`)
    .all(JSON.stringify([...new Set(idy)])) as Array<{ id: number; status: string; payload: string }>)
    .filter((z) => {
      try {
        return (JSON.parse(z.payload).items ?? []).some((i: { twId?: number }) => Number(i?.twId) === twId);
      } catch { return false; }
    });
  if (!zadania.length) {
    throw new BladKosza(409, "Tej kartoteki nie ma w żadnym MM kosza, które czeka na zapis.");
  }
  if (zadania.some((z) => z.status === "processing")) {
    throw new BladKosza(409, "Worker Sfery właśnie zapisuje to MM — spróbuj za chwilę.");
  }
  let ilosc = 0;
  let magazyn: number | null = null;
  let anulowanych = 0;
  transaction(database, () => {
    for (const z of zadania) {
      const p = JSON.parse(z.payload) as { magFrom?: number; items: Array<{ twId: number; qty: number }> };
      ilosc += p.items.filter((i) => Number(i.twId) === twId).reduce((s, i) => s + Number(i.qty), 0);
      magazyn = p.magFrom ?? magazyn;
      const reszta = p.items.filter((i) => Number(i.twId) !== twId);
      const r = reszta.length
        ? database.prepare(`UPDATE sfera_queue SET payload=? WHERE id=?
            AND status IN ('pending','error','waiting_for_doc')`)
          .run(JSON.stringify({ ...p, items: reszta }), z.id)
        : database.prepare(`UPDATE sfera_queue SET status='cancelled', processed_at=?
            WHERE id=? AND status IN ('pending','error','waiting_for_doc')`)
          .run(new Date().toISOString(), z.id);
      if (Number(r.changes) === 0) {
        throw new BladKosza(409, "Worker Sfery właśnie wziął to MM — spróbuj za chwilę.");
      }
      if (!reszta.length) anulowanych++;
    }
    logEvent("kosz_mm_pozycja_zdjeta", kto, twId,
      { koszId, kod: kosz.kod, zadania: zadania.map((z) => z.id), ilosc, magazyn, anulowanych },
      undefined, database);
  })();
  return { zadan: zadania.length, anulowanych, ilosc, magazyn };
}

/**
 * Ponowienie wszystkich MM kosza, które stoją w błędzie.
 *
 * Kosz z dokumentu miewa MM na każdą pozycję osobno, więc
 * PONÓW z kolejki kazał szukać kilku zadań po numerach. Tu jeden ruch na kosz.
 * Zadanie wraca do kolejki dokładnie tak, jak po PONÓW w kolejce: próby od
 * zera, bez treści błędu, z wpisem `queue_ponowione_recznie` w dzienniku.
 *
 * PRZERWANE W ZAPISIE WYMAGAJĄ POTWIERDZENIA. Worker po restarcie oznacza tak
 * zadanie, przy którym Subiekt mógł zdążyć zapisać dokument, a nasza baza nie.
 * Ślepe ponowienie wystawiłoby drugie MM i drugi raz przesunęło stany — czyli
 * dokładnie to, czego biuro szuka w tym kubełku. Odmowa mówi więc, co
 * sprawdzić, a drugi ruch z `sprawdzono` bierze odpowiedzialność na człowieka.
 */
export function ponowMmKosza(
  database: Db, koszId: number, kto: string, sprawdzono = false,
): { ponowione: number } {
  const kosz = database.prepare("SELECT id, kod, mm_queue_id, powrot_queue_id FROM kosz WHERE id=?")
    .get(koszId) as { id: number; kod: string; mm_queue_id: number | null; powrot_queue_id: number | null } | undefined;
  if (!kosz) throw new BladKosza(404, "Nie ma takiego kosza");
  const idy = [kosz.mm_queue_id, kosz.powrot_queue_id,
    ...(database.prepare("SELECT mm_queue_id FROM kosz_pozycja WHERE kosz_id=? AND mm_queue_id IS NOT NULL")
      .all(koszId) as Array<{ mm_queue_id: number }>).map((p) => p.mm_queue_id)]
    .filter((x): x is number => x != null);
  const bledne = idy.length === 0 ? [] : database.prepare(
    `SELECT id, error_msg FROM sfera_queue
      WHERE type='mm' AND status='error' AND id IN (SELECT value FROM json_each(?))`)
    .all(JSON.stringify([...new Set(idy)])) as Array<{ id: number; error_msg: string | null }>;
  if (!bledne.length) throw new BladKosza(409, "Żadne MM tego kosza nie stoi w błędzie — nie ma czego ponawiać.");
  const przerwane = bledne.filter((z) => PRZERWANE_W_ZAPISIE.test(z.error_msg ?? ""));
  if (przerwane.length && !sprawdzono) {
    throw new BladKosza(409,
      `${przerwane.length === 1 ? "Jedno MM przerwano" : `${przerwane.length} MM przerwano`} w trakcie zapisu. ` +
      "Sprawdź w Subiekcie, czy dokument nie powstał — ponowienie wystawiłoby go drugi raz.");
  }
  transaction(database, () => {
    const wznow = database.prepare(
      `UPDATE sfera_queue SET status='pending', attempts=0, error_msg=NULL,
         next_attempt_at=NULL, processed_at=NULL WHERE id=? AND status='error'`);
    for (const z of bledne) {
      wznow.run(z.id);
      /* Ten sam wpis co PONÓW z kolejki — `problemyMm` liczy po nim ślad. */
      logEvent("queue_ponowione_recznie", kto, null, { queueId: z.id }, undefined, database);
    }
    logEvent("kosz_mm_ponowione", kto, null,
      { koszId, kod: kosz.kod, zadan: bledne.length, przerwanych: przerwane.length }, undefined, database);
  })();
  return { ponowione: bledne.length };
}
